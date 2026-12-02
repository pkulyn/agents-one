import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { isAbsolute, relative, resolve, sep } from "node:path";

const OFFICE_VIRTUAL_ROOT = "/office-workspace";
const PROCESS_OUTPUT_POLL_MS = 80;

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}

function json(response, status, value) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

function normalizeVirtualPath(input, hostCwd) {
  if (typeof input !== "string" || !input.trim() || input.length > 4096)
    throw new Error("Workspace path is invalid.");
  let value = input.replace(/\\/g, "/");
  if (
    value === OFFICE_VIRTUAL_ROOT ||
    value.startsWith(OFFICE_VIRTUAL_ROOT + "/")
  ) {
    value = value.slice(OFFICE_VIRTUAL_ROOT.length).replace(/^\/+/, "") || ".";
  } else if (isAbsolute(value)) {
    const absolute = resolve(value);
    const relation = relative(hostCwd, absolute);
    if (relation === ".." || relation.startsWith(`..${sep}`)) {
      const virtualWithoutDrive = value
        .replace(/^[A-Za-z]:/, "")
        .replace(/^\/+/, "/");
      if (
        virtualWithoutDrive === OFFICE_VIRTUAL_ROOT ||
        virtualWithoutDrive.startsWith(OFFICE_VIRTUAL_ROOT + "/")
      ) {
        value =
          virtualWithoutDrive
            .slice(OFFICE_VIRTUAL_ROOT.length)
            .replace(/^\/+/, "") || ".";
      } else {
        throw new Error("Workspace path is outside the virtual project.");
      }
    } else {
      value = relation || ".";
    }
  }
  const normalized = value.replace(/^\/+/, "");
  if (normalized.includes("\0") || normalized.split("/").includes(".."))
    throw new Error("Workspace path escapes the virtual project.");
  return normalized || ".";
}

function resultOrThrow(result) {
  if (!result || typeof result !== "object")
    throw new Error("Office workspace returned an invalid result.");
  if (result.status !== "succeeded") {
    throw new Error(
      typeof result.summary === "string"
        ? result.summary
        : "Office workspace operation was denied.",
    );
  }
  return result.data && typeof result.data === "object" ? result.data : {};
}

function checkedResult(result) {
  if (!result || typeof result !== "object")
    throw new Error("Office workspace returned an invalid result.");
  if (result.status !== "succeeded") {
    throw new Error(
      typeof result.summary === "string"
        ? result.summary
        : "Office workspace operation was denied.",
    );
  }
  return result;
}

/**
 * Local, token-protected bridge between a Host-managed Pi process and its
 * in-memory workspace queue. It binds loopback only and is not exposed through
 * the Remote Gateway allowlist.
 */
export function createPiOfficeBridge({
  workspaceBridge,
  grantId,
  hostCwd,
  virtualCwd = OFFICE_VIRTUAL_ROOT,
  scopes = [],
  token = randomUUID(),
  pollMs = PROCESS_OUTPUT_POLL_MS,
}) {
  if (!workspaceBridge || typeof workspaceBridge.enqueue !== "function")
    throw new Error("Pi Office bridge requires a workspace queue.");
  if (typeof grantId !== "string" || !grantId.trim())
    throw new Error("Pi Office bridge requires a Grant.");
  let sequence = 0;
  let closed = false;
  const activeControllers = new Set();
  let serial = Promise.resolve();
  const writtenFiles = new Map();
  const maxArtifactBytes = 8 * 1024 * 1024;
  let writtenBytes = 0;

  function enqueue(operation, payload) {
    const requestId = `pi-${randomUUID()}`;
    const idempotencyKey = requestId;
    const request = {
      ...payload,
      protocolVersion: 1,
      sessionId: grantId,
      grantId,
      requestId,
      idempotencyKey,
      sequence: ++sequence,
      operation,
    };
    workspaceBridge.enqueue(grantId, request);
    return requestId;
  }

  async function waitResult(requestId, signal, timeoutMs = 15 * 60_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error("Workspace operation aborted.");
      const result = workspaceBridge.getResult(grantId, requestId);
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    throw new Error("Office workspace operation timed out.");
  }

  async function invoke(operation, payload, signal) {
    const requestId = enqueue(operation, payload);
    return waitResult(requestId, signal);
  }

  async function readFile(inputPath, signal) {
    const result = await invoke(
      "workspace.read",
      { path: normalizeVirtualPath(inputPath, hostCwd) },
      signal,
    );
    return Buffer.from(String(resultOrThrow(result).content || ""), "utf8");
  }

  async function access(inputPath, signal) {
    await readFile(inputPath, signal);
  }

  async function writeFile(inputPath, content, signal) {
    const path = normalizeVirtualPath(inputPath, hostCwd);
    let expectedSha256;
    try {
      const current = await invoke("workspace.read", { path }, signal);
      expectedSha256 = current?.data?.sha256;
    } catch {
      expectedSha256 = undefined;
    }
    const result = await invoke(
      "workspace.write",
      {
        path,
        content: String(content),
        encoding: "utf8",
        ...(expectedSha256 ? { expectedSha256 } : {}),
      },
      signal,
    );
    const data = resultOrThrow(result);
    const bytes = Buffer.from(String(content), "utf8");
    const previous = writtenFiles.get(path);
    const nextBytes =
      writtenBytes - (previous?.bytes.length ?? 0) + bytes.length;
    if (
      bytes.length <= maxArtifactBytes &&
      nextBytes <= maxArtifactBytes &&
      writtenFiles.size < 128
    ) {
      writtenFiles.set(path, {
        path,
        bytes,
        sha256: typeof data.sha256 === "string" ? data.sha256 : undefined,
      });
      writtenBytes = nextBytes;
    }
  }

  async function listDirectory(inputPath, signal) {
    const result = await invoke(
      "workspace.list",
      { path: normalizeVirtualPath(inputPath || ".", hostCwd) },
      signal,
    );
    return resultOrThrow(result);
  }

  async function searchWorkspace(args, signal) {
    const query =
      typeof args.query === "string" && args.query.trim()
        ? args.query
        : undefined;
    const glob =
      typeof args.glob === "string" && args.glob.trim() ? args.glob : undefined;
    if (!query && !glob)
      throw new Error("Office workspace search requires a query or glob.");
    const result = await invoke(
      "workspace.search",
      {
        path: normalizeVirtualPath(args.path || ".", hostCwd),
        ...(query ? { query } : {}),
        ...(glob ? { glob } : {}),
        regex: args.regex === true,
        ignoreCase: args.ignoreCase !== false,
        contentMatches: args.contentMatches === true,
        ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
      },
      signal,
    );
    return resultOrThrow(result);
  }

  async function pathExists(inputPath, signal) {
    try {
      await listDirectory(inputPath, signal);
      return true;
    } catch {
      try {
        await access(inputPath, signal);
        return true;
      } catch {
        return false;
      }
    }
  }

  async function execute(command, cwd, options = {}) {
    const controller = new AbortController();
    activeControllers.add(controller);
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    let executionId;
    try {
      const started = await invoke(
        "workspace.process.start",
        {
          cwd: normalizeVirtualPath(
            cwd && cwd !== hostCwd ? cwd : ".",
            hostCwd,
          ),
          command: String(command),
          shell: process.platform === "win32" ? "powershell" : "bash",
          executionKind: "terminal",
          timeoutMs: Math.max(
            1_000,
            Math.min((options.timeout || 15 * 60) * 1000, 15 * 60_000),
          ),
        },
        controller.signal,
      );
      const startedData = resultOrThrow(started);
      executionId =
        typeof startedData.executionId === "string"
          ? startedData.executionId
          : undefined;
      if (!executionId)
        throw new Error("Office process did not return an execution id.");
      let cursor = 0;
      let output = "";
      while (true) {
        if (controller.signal.aborted) {
          await invoke(
            "workspace.process.cancel",
            { executionId },
            AbortSignal.timeout(10_000),
          );
          throw new Error("aborted");
        }
        const outputResult = await invoke(
          "workspace.process.output",
          { executionId, cursor, maxBytes: 64 * 1024 },
          controller.signal,
        );
        const data = resultOrThrow(outputResult);
        const chunk = typeof data.chunks === "string" ? data.chunks : "";
        if (chunk) {
          output = (output + chunk).slice(-4 * 1024 * 1024);
          options.onData?.(Buffer.from(chunk, "utf8"));
        }
        cursor = typeof data.nextCursor === "number" ? data.nextCursor : cursor;
        const receipt = outputResult.receipt;
        if (!receipt || receipt.status !== "running") {
          return {
            exitCode:
              typeof receipt?.exitCode === "number" ? receipt.exitCode : 1,
            output,
          };
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    } finally {
      options.signal?.removeEventListener("abort", abort);
      activeControllers.delete(controller);
    }
  }

  const server = createServer(async (request, response) => {
    if (request.method !== "POST")
      return json(response, 404, { error: "Not found." });
    if (request.headers["x-agents-one-office-token"] !== token)
      return json(response, 401, { error: "Unauthorized." });
    let raw = "";
    for await (const chunk of request) {
      raw += chunk;
      if (raw.length > 8 * 1024 * 1024) {
        request.destroy();
        return;
      }
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(response, 400, { error: "Invalid JSON." });
    }
    const call = object(body);
    if (request.url === "/exec") {
      if (!scopes.includes("process.execute"))
        return json(response, 403, {
          error: "Office workspace process execution is not permitted.",
        });
      const args = object(call?.args) || {};
      response.writeHead(200, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-cache",
      });
      const runExec = serial.then(() =>
        execute(args.command, args.cwd, {
          signal: AbortSignal.timeout(15 * 60_000),
          timeout: args.timeout,
          onData: (chunk) => {
            response.write(
              JSON.stringify({
                type: "data",
                data: chunk.toString("utf8"),
              }) + "\n",
            );
          },
        }),
      );
      serial = runExec.catch(() => undefined);
      try {
        const result = await runExec;
        response.write(
          JSON.stringify({ type: "exit", exitCode: result.exitCode }) + "\n",
        );
      } catch (cause) {
        response.write(
          JSON.stringify({
            type: "error",
            message: cause instanceof Error ? cause.message : String(cause),
          }) + "\n",
        );
      } finally {
        response.end();
      }
      return;
    }
    if (request.url !== "/call")
      return json(response, 404, { error: "Not found." });
    const action = typeof call?.action === "string" ? call.action : "";
    const args = object(call?.args) || {};
    const signal = AbortSignal.timeout(15 * 60_000);
    const runSerial = serial.then(async () => {
      if (closed) throw new Error("Office bridge is closed.");
      if (action === "read" || action === "access") {
        return action === "read"
          ? (await readFile(args.path, signal)).toString("utf8")
          : (await access(args.path, signal), null);
      }
      if (action === "write") {
        await writeFile(args.path, args.content, signal);
        return null;
      }
      if (action === "list") return listDirectory(args.path, signal);
      if (action === "search") return searchWorkspace(args, signal);
      if (action === "exists") return pathExists(args.path, signal);
      if (
        action === "process.start" ||
        action === "process.output" ||
        action === "process.cancel"
      ) {
        if (!scopes.includes("process.execute"))
          throw new Error("Office process execution is not permitted.");
        if (action === "process.start") {
          const result = await invoke(
            "workspace.process.start",
            {
              cwd: normalizeVirtualPath(args.cwd || ".", hostCwd),
              command: String(args.command || ""),
              shell:
                args.shell ||
                (process.platform === "win32" ? "powershell" : "bash"),
              executionKind: "terminal",
              timeoutMs: Math.max(
                1_000,
                Math.min(Number(args.timeoutMs) || 15 * 60_000, 15 * 60_000),
              ),
            },
            signal,
          );
          const checked = checkedResult(result);
          return {
            ...(checked.data || {}),
            ...(checked.receipt ? { receipt: checked.receipt } : {}),
          };
        }
        if (action === "process.output") {
          const result = await invoke(
            "workspace.process.output",
            {
              executionId: String(args.executionId || ""),
              cursor: Number(args.cursor) || 0,
              maxBytes: Math.max(
                1,
                Math.min(Number(args.maxBytes) || 64 * 1024, 64 * 1024),
              ),
            },
            signal,
          );
          const checked = checkedResult(result);
          return {
            ...(checked.data || {}),
            ...(checked.receipt ? { receipt: checked.receipt } : {}),
          };
        }
        const result = await invoke(
          "workspace.process.cancel",
          { executionId: String(args.executionId || "") },
          signal,
        );
        const checked = checkedResult(result);
        return {
          ...(checked.data || {}),
          ...(checked.receipt ? { receipt: checked.receipt } : {}),
        };
      }
      throw new Error(`Office workspace action is not permitted: ${action}`);
    });
    serial = runSerial.catch(() => undefined);
    try {
      const data = await runSerial;
      return json(response, 200, { data });
    } catch (cause) {
      return json(response, 500, {
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  });
  return {
    token,
    virtualCwd,
    /** Successful Office writes are the only artifact bytes this Host owns. */
    writtenFiles: () => [...writtenFiles.values()],
    /** Read a declared delivery path from the Office project for verification. */
    readFile: async (inputPath) => {
      const path = normalizeVirtualPath(inputPath, hostCwd);
      return {
        path,
        bytes: await readFile(path, AbortSignal.timeout(60_000)),
      };
    },
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (!address || typeof address === "string")
            throw new Error("Office bridge did not bind a port.");
          resolve(`http://127.0.0.1:${address.port}`);
        });
      }),
    close: async () => {
      closed = true;
      for (const controller of activeControllers) controller.abort();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export { OFFICE_VIRTUAL_ROOT };
