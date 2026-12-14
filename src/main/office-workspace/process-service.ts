import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import {
  hasOfficeWorkspaceScope,
  isOfficeWorkspaceGrantActive,
  OFFICE_WORKSPACE_PROTOCOL_VERSION,
  type OfficeWorkspaceExecutionReceipt,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceProcessControlRequest,
  type OfficeWorkspaceProcessOutputRequest,
  type OfficeWorkspaceProcessStartRequest,
  type OfficeWorkspaceResult,
} from "../../shared/office-workspace";
import { resolveRemoteWorkspacePath } from "../remote-workspace-gateway";
import { terminateProcessTree } from "../process-control";

const MAX_COMMAND_CHARS = 32 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_EXECUTION_MS = 15 * 60 * 1000;
const MAX_OUTPUT_CHUNK_BYTES = 64 * 1024;

interface OutputChunk {
  sequence: number;
  stream: "stdout" | "stderr";
  text: string;
}

interface ExecutionRecord {
  executionId: string;
  grantId: string;
  runId: string;
  operationId: string;
  workspaceId: string;
  cwdAlias: string;
  commandDigest: string;
  startedAt: string;
  child: ChildProcessByStdio<null, Readable, Readable>;
  chunks: OutputChunk[];
  nextSequence: number;
  retainedBytes: number;
  outputTruncated: boolean;
  stdoutHash: ReturnType<typeof createHash>;
  stderrHash: ReturnType<typeof createHash>;
  status: OfficeWorkspaceExecutionReceipt["status"];
  endedAt?: string;
  exitCode?: number;
  signal?: string;
  terminationReason?: string;
  timer: ReturnType<typeof setTimeout>;
  settled: Promise<void>;
  resolveSettled: () => void;
}

export interface OfficeWorkspaceProcessServiceOptions {
  rootPath: string;
  providerDeviceId: string;
  maxOutputBytes?: number;
  maxExecutionMs?: number;
  now?: () => number;
  /** Office-local confirmation for command-level approval. */
  approveCommand?: (
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceProcessStartRequest,
    cwdAlias: string,
  ) => Promise<boolean>;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function result(
  requestId: string,
  status: OfficeWorkspaceResult["status"],
  summary: string,
  data?: OfficeWorkspaceResult["data"],
  receipt?: OfficeWorkspaceExecutionReceipt,
): OfficeWorkspaceResult {
  return {
    protocolVersion: OFFICE_WORKSPACE_PROTOCOL_VERSION,
    requestId,
    status,
    summary,
    ...(data ? { data } : {}),
    ...(receipt ? { receipt } : {}),
  };
}

function baseEnvironment(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "PATH",
    "Path",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HOME",
    "PSModulePath",
    "LANG",
    "LC_ALL",
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  for (const [key, value] of Object.entries(extra || {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || value.includes("\0"))
      throw new Error("Workspace environment variable is invalid.");
    if (process.platform !== "win32" || key.toUpperCase() !== "PATHEXT") {
      env[key] = value;
    }
  }
  // PowerShell uses PATHEXT to identify native applications. Without it, a
  // launched .exe can outlive its shell even for an ordinary foreground call.
  if (process.platform === "win32") {
    env.PATHEXT = process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD";
  }
  return env;
}

function shellCommand(request: OfficeWorkspaceProcessStartRequest): {
  executable: string;
  args: string[];
} {
  const windows = process.platform === "win32";
  const shell = request.shell || (windows ? "powershell" : "bash");
  if (shell === "powershell") {
    if (!windows) throw new Error("PowerShell is not available on this host.");
    return {
      executable: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
          request.command,
      ],
    };
  }
  if (shell === "cmd") {
    if (!windows) throw new Error("cmd.exe is not available on this host.");
    return {
      executable: "cmd.exe",
      args: ["/d", "/s", "/c", request.command],
    };
  }
  if (windows) {
    return { executable: "bash.exe", args: ["-lc", request.command] };
  }
  return { executable: "/bin/sh", args: ["-lc", request.command] };
}

/**
 * Owns Office-side process executions. It never exposes an arbitrary HTTP
 * handler; the bridge must validate the Grant and then call these methods.
 */
export class OfficeWorkspaceProcessService {
  private readonly executions = new Map<string, ExecutionRecord>();
  private disposed = false;
  private readonly now: () => number;
  private readonly maxOutputBytes: number;
  private readonly maxExecutionMs: number;

  constructor(private readonly options: OfficeWorkspaceProcessServiceOptions) {
    this.now = options.now || Date.now;
    this.maxOutputBytes = options.maxOutputBytes || DEFAULT_MAX_OUTPUT_BYTES;
    this.maxExecutionMs = options.maxExecutionMs || DEFAULT_MAX_EXECUTION_MS;
  }

  async start(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceProcessStartRequest,
  ): Promise<OfficeWorkspaceResult> {
    try {
      if (this.disposed)
        throw new Error("Workspace process service was stopped.");
      if (!isOfficeWorkspaceGrantActive(grant, this.now()))
        throw new Error("Workspace Grant has expired or was revoked.");
      if (request.grantId !== grant.grantId)
        throw new Error("Workspace request Grant does not match.");
      if (!hasOfficeWorkspaceScope(grant, "process.execute"))
        throw new Error("Workspace scope process.execute is not granted.");
      if (
        typeof request.command !== "string" ||
        !request.command.trim() ||
        request.command.length > MAX_COMMAND_CHARS ||
        request.command.includes("\0")
      )
        throw new Error("Workspace command is invalid.");
      if (
        !Number.isFinite(request.timeoutMs) ||
        request.timeoutMs <= 0 ||
        request.timeoutMs > this.maxExecutionMs
      )
        throw new Error("Workspace command timeout is invalid.");
      if (this.activeCount(grant.grantId) >= grant.maxConcurrentExecutions)
        throw new Error(
          "Workspace Grant reached its process concurrency limit.",
        );
      const cwd = resolveRemoteWorkspacePath(
        this.options.rootPath,
        request.cwd || ".",
        "Workspace process cwd",
      );
      if (
        grant.approvalPolicy === "command" &&
        !(await this.options.approveCommand?.(grant, request, cwd.relativePath))
      ) {
        return result(
          request.requestId,
          "denied",
          "The Office user denied this command.",
        );
      }
      // An approval dialog can outlive its Run. Do not spawn if cancellation
      // or expiry happened while awaiting the user's answer.
      if (this.disposed || !isOfficeWorkspaceGrantActive(grant, this.now()))
        throw new Error(
          "Workspace Grant is no longer available for execution.",
        );
      const env = baseEnvironment(request.envAllowlist);
      const { executable, args } = shellCommand(request);
      const executionId = `workspace-exec-${randomUUID()}`;
      const commandDigest = sha256(
        JSON.stringify({
          command: request.command,
          cwd: cwd.relativePath,
          kind: request.executionKind,
        }),
      );
      const child = spawn(executable, args, {
        cwd: cwd.absolutePath,
        env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
      let resolveSettled!: () => void;
      const settled = new Promise<void>((resolve) => {
        resolveSettled = resolve;
      });
      const record: ExecutionRecord = {
        executionId,
        grantId: grant.grantId,
        runId: grant.runId,
        operationId: request.requestId,
        workspaceId: grant.workspaceId,
        cwdAlias: cwd.relativePath.replace(/\\/g, "/"),
        commandDigest,
        startedAt: new Date(this.now()).toISOString(),
        child,
        chunks: [],
        nextSequence: 1,
        retainedBytes: 0,
        outputTruncated: false,
        stdoutHash: createHash("sha256"),
        stderrHash: createHash("sha256"),
        status: "running",
        timer: setTimeout(() => {
          void this.cancel(grant, executionId, "execution_timeout");
        }, request.timeoutMs),
        settled,
        resolveSettled,
      };
      record.timer.unref?.();
      this.executions.set(executionId, record);
      const append = (stream: "stdout" | "stderr", chunk: Buffer): void => {
        (stream === "stdout" ? record.stdoutHash : record.stderrHash).update(
          chunk,
        );
        if (record.retainedBytes >= this.maxOutputBytes) {
          record.outputTruncated = true;
          return;
        }
        const remaining = this.maxOutputBytes - record.retainedBytes;
        const retained = chunk.subarray(0, remaining);
        const text = retained.toString("utf8");
        if (!text) return;
        record.chunks.push({
          sequence: record.nextSequence++,
          stream,
          text,
        });
        record.retainedBytes += retained.length;
        if (retained.length < chunk.length) record.outputTruncated = true;
      };
      child.stdout.on("data", (chunk: Buffer) => append("stdout", chunk));
      child.stderr.on("data", (chunk: Buffer) => append("stderr", chunk));
      child.once("error", () => {
        if (record.status === "running") record.status = "failed";
      });
      child.once("close", (code, signal) => {
        clearTimeout(record.timer);
        record.exitCode = code ?? undefined;
        record.signal = signal || undefined;
        record.endedAt = new Date(this.now()).toISOString();
        if (record.status === "running")
          record.status = code === 0 ? "passed" : "failed";
        record.resolveSettled();
      });
      return result(
        request.requestId,
        "succeeded",
        "Workspace process started.",
        { executionId, nextCursor: 0 },
        this.receipt(record),
      );
    } catch (error) {
      return result(
        request.requestId,
        "denied",
        error instanceof Error ? error.message : "Workspace process failed.",
      );
    }
  }

  output(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceProcessOutputRequest,
  ): OfficeWorkspaceResult {
    const record = this.executions.get(request.executionId);
    if (!record || record.grantId !== grant.grantId)
      return result(
        request.requestId,
        "denied",
        "Workspace execution was not found.",
      );
    if (!isOfficeWorkspaceGrantActive(grant, this.now()))
      return result(
        request.requestId,
        "denied",
        "Workspace Grant expired or was revoked.",
      );
    if (!Number.isInteger(request.cursor) || request.cursor < 0)
      return result(
        request.requestId,
        "denied",
        "Workspace output cursor is invalid.",
      );
    const maxBytes = Math.min(
      request.maxBytes || MAX_OUTPUT_CHUNK_BYTES,
      MAX_OUTPUT_CHUNK_BYTES,
    );
    const pending = record.chunks.filter(
      (chunk) => chunk.sequence > request.cursor,
    );
    const selected: OutputChunk[] = [];
    let bytes = 0;
    for (const chunk of pending) {
      const size = Buffer.byteLength(chunk.text);
      if (selected.length > 0 && bytes + size > maxBytes) break;
      selected.push(chunk);
      bytes += size;
    }
    return result(
      request.requestId,
      "succeeded",
      selected.length
        ? `Read ${selected.length} output chunks.`
        : "No new output.",
      {
        executionId: record.executionId,
        chunks: selected
          .map((chunk) => `[${chunk.stream}] ${chunk.text}`)
          .join(""),
        nextCursor: selected.at(-1)?.sequence || request.cursor,
        ...(record.outputTruncated ? { truncated: true } : {}),
      },
      this.receipt(record),
    );
  }

  async cancel(
    grant: OfficeWorkspaceGrant,
    executionId: string,
    reason = "cancelled_by_owner",
  ): Promise<void> {
    const record = this.executions.get(executionId);
    if (!record || record.grantId !== grant.grantId) return;
    if (record.status === "running") {
      record.status = "cancelled";
      record.terminationReason = reason;
      await terminateProcessTree(record.child, {
        detached: process.platform !== "win32",
      });
      await record.settled;
      record.endedAt ||= new Date(this.now()).toISOString();
    }
    clearTimeout(record.timer);
  }

  async control(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceProcessControlRequest,
  ): Promise<OfficeWorkspaceResult> {
    const record = this.executions.get(request.executionId);
    if (!record || record.grantId !== grant.grantId)
      return result(
        request.requestId,
        "denied",
        "Workspace execution was not found.",
      );
    if (request.operation === "workspace.process.cancel") {
      await this.cancel(grant, request.executionId);
      return result(
        request.requestId,
        "succeeded",
        "Workspace execution cancelled.",
        { executionId: request.executionId },
        this.receipt(record),
      );
    }
    if (record.status === "running")
      return result(
        request.requestId,
        "denied",
        "Workspace execution is still running.",
      );
    this.executions.delete(request.executionId);
    return result(
      request.requestId,
      "succeeded",
      "Workspace execution released.",
      { executionId: request.executionId },
      this.receipt(record),
    );
  }

  async cancelAllForGrant(
    grantId: string,
    reason = "grant_revoked",
  ): Promise<void> {
    const ids = [...this.executions.values()]
      .filter(
        (record) => record.grantId === grantId && record.status === "running",
      )
      .map((record) => record.executionId);
    await Promise.all(
      ids.map((id) =>
        this.cancel({ grantId } as OfficeWorkspaceGrant, id, reason),
      ),
    );
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const ids = [...this.executions.values()]
      .filter((record) => record.status === "running")
      .map((record) => record.executionId);
    for (const id of ids) {
      const record = this.executions.get(id);
      if (record)
        await this.cancel(
          { grantId: record.grantId } as OfficeWorkspaceGrant,
          id,
          "service_disposed",
        );
    }
  }

  private activeCount(grantId: string): number {
    return [...this.executions.values()].filter(
      (record) => record.grantId === grantId && record.status === "running",
    ).length;
  }

  private receipt(record: ExecutionRecord): OfficeWorkspaceExecutionReceipt {
    return {
      executionId: record.executionId,
      grantId: record.grantId,
      runId: record.runId,
      operationId: record.operationId,
      executedByDeviceId: this.options.providerDeviceId,
      workspaceId: record.workspaceId,
      cwdAlias: record.cwdAlias,
      commandDigest: record.commandDigest,
      startedAt: record.startedAt,
      ...(record.endedAt ? { endedAt: record.endedAt } : {}),
      ...(record.exitCode !== undefined ? { exitCode: record.exitCode } : {}),
      ...(record.terminationReason
        ? { signal: record.terminationReason }
        : record.signal
          ? { signal: record.signal }
          : {}),
      stdoutSha256: record.stdoutHash.copy().digest("hex"),
      stderrSha256: record.stderrHash.copy().digest("hex"),
      status: record.status,
    };
  }
}
