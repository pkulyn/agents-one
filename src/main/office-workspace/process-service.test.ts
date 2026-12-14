import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  officeWorkspaceScopesForPermission,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceProcessStartRequest,
} from "../../shared/office-workspace";
import { OfficeWorkspaceProcessService } from "./process-service";

let root = "";
let service: OfficeWorkspaceProcessService;

function grant(
  overrides: Partial<OfficeWorkspaceGrant> = {},
): OfficeWorkspaceGrant {
  return {
    schema: 1,
    grantId: "grant-process",
    providerDeviceId: "office-device",
    consumerDeviceId: "home-device",
    runtimeId: "winpc-pi",
    taskId: "task-1",
    runId: "run-1",
    workspaceId: "workspace-1",
    permissionMode: "full_access",
    scopes: officeWorkspaceScopesForPermission("full_access"),
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    maxOperationBytes: 1024 * 1024,
    maxConcurrentExecutions: 1,
    approvalPolicy: "run",
    ...overrides,
  };
}

function startRequest(
  overrides: Partial<OfficeWorkspaceProcessStartRequest> = {},
): OfficeWorkspaceProcessStartRequest {
  return {
    protocolVersion: 1,
    sessionId: "session-1",
    grantId: "grant-process",
    requestId: "process-request",
    idempotencyKey: "process-idempotency",
    sequence: 1,
    operation: "workspace.process.start",
    cwd: "docs",
    command: process.platform === "win32" ? "Get-Location" : "pwd",
    shell: process.platform === "win32" ? "powershell" : "bash",
    executionKind: "terminal",
    timeoutMs: 10_000,
    ...overrides,
  };
}

async function waitForCompleted(executionId: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const output = service.output(grant(), {
      protocolVersion: 1,
      sessionId: "session-1",
      grantId: "grant-process",
      requestId: "poll",
      idempotencyKey: "poll",
      sequence: 1,
      operation: "workspace.process.output",
      executionId,
      cursor: 0,
      maxBytes: 65536,
    });
    if (output.receipt?.status !== "running") return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("process did not complete");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "office-workspace-process-"));
  mkdirSync(join(root, "docs"), { recursive: true });
  service = new OfficeWorkspaceProcessService({
    rootPath: root,
    providerDeviceId: "office-device",
  });
});

afterEach(async () => {
  await service.dispose();
  rmSync(root, { recursive: true, force: true });
});

describe("OfficeWorkspaceProcessService", () => {
  it("asks the Office user before each command when the Grant requires it", async () => {
    const approvals: string[] = [];
    const deniedService = new OfficeWorkspaceProcessService({
      rootPath: root,
      providerDeviceId: "office-device",
      approveCommand: async (_grant, request, cwdAlias) => {
        approvals.push(`${cwdAlias}:${request.command}`);
        return false;
      },
    });
    const denied = await deniedService.start(
      grant({ approvalPolicy: "command" }),
      startRequest(),
    );
    expect(denied.status).toBe("denied");
    expect(denied.data?.executionId).toBeUndefined();
    expect(approvals).toHaveLength(1);
    await deniedService.dispose();

    const allowedService = new OfficeWorkspaceProcessService({
      rootPath: root,
      providerDeviceId: "office-device",
      approveCommand: async () => true,
    });
    const allowed = await allowedService.start(
      grant({ approvalPolicy: "command" }),
      startRequest(),
    );
    expect(allowed.status).toBe("succeeded");
    expect(allowed.data?.executionId).toBeTruthy();
    await allowedService.dispose();
  });

  it("does not spawn an approved command after its Run was stopped", async () => {
    let answer!: (allow: boolean) => void;
    const approval = new Promise<boolean>((resolve) => {
      answer = resolve;
    });
    const stopped = new OfficeWorkspaceProcessService({
      rootPath: root,
      providerDeviceId: "office-device",
      approveCommand: () => approval,
    });
    const starting = stopped.start(
      grant({ approvalPolicy: "command" }),
      startRequest(),
    );
    await stopped.dispose();
    answer(true);
    await expect(starting).resolves.toMatchObject({
      status: "denied",
      summary: "Workspace Grant is no longer available for execution.",
    });
    expect((await starting).data?.executionId).toBeUndefined();
  });

  it("runs a process in the Office project and returns output plus a receipt", async () => {
    const started = await service.start(grant(), startRequest());
    expect(started.status).toBe("succeeded");
    const executionId = started.data?.executionId;
    expect(executionId).toBeTruthy();
    expect(started.receipt).toMatchObject({
      executedByDeviceId: "office-device",
      cwdAlias: "docs",
      status: "running",
    });

    await waitForCompleted(executionId!);
    const output = service.output(grant(), {
      protocolVersion: 1,
      sessionId: "session-1",
      grantId: "grant-process",
      requestId: "output-1",
      idempotencyKey: "output-1",
      sequence: 2,
      operation: "workspace.process.output",
      executionId: executionId!,
      cursor: 0,
    });
    expect(output.status).toBe("succeeded");
    expect(output.data?.chunks).toContain(join(root, "docs"));
    expect(output.receipt).toMatchObject({
      status: "passed",
      exitCode: 0,
    });
  });

  it("rejects process execution without the explicit scope", async () => {
    const denied = await service.start(
      grant({
        permissionMode: "safe_write",
        scopes: officeWorkspaceScopesForPermission("safe_write"),
      }),
      startRequest(),
    );
    expect(denied.status).toBe("denied");
    expect(denied.summary).toMatch(/process\.execute/);
  });

  it("cancels a running process and exposes a cancelled receipt", async () => {
    const command =
      process.platform === "win32" ? "Start-Sleep -Seconds 30" : "sleep 30";
    const started = await service.start(
      grant(),
      startRequest({ command, timeoutMs: 60_000 }),
    );
    const executionId = started.data?.executionId;
    expect(executionId).toBeTruthy();
    await service.cancel(grant(), executionId!);
    const output = service.output(grant(), {
      protocolVersion: 1,
      sessionId: "session-1",
      grantId: "grant-process",
      requestId: "output-cancelled",
      idempotencyKey: "output-cancelled",
      sequence: 2,
      operation: "workspace.process.output",
      executionId: executionId!,
      cursor: 0,
    });
    expect(output.receipt?.status).toBe("cancelled");
    expect(output.receipt?.signal).toBe("cancelled_by_owner");
  });

  it("stops a shell descendant before it can write after cancellation", async () => {
    const makeChild =
      "const f=require('node:fs');f.writeFileSync('started','1');setTimeout(()=>f.writeFileSync('late','1'),2400)";
    const exe = process.execPath.replaceAll("\\", "/");
    const command =
      process.platform === "win32"
        ? `& "${exe}" -e "${makeChild}"`
        : `"${exe}" -e "${makeChild}"`;
    const started = await service.start(grant(), startRequest({ command }));
    expect(started.status).toBe("succeeded");
    await vi.waitFor(
      () => expect(existsSync(join(root, "docs", "started"))).toBe(true),
      { timeout: 1800 },
    );
    if (process.platform === "win32") vi.stubEnv("PATH", join(root, "no-bin"));
    try {
      await service.dispose();
    } finally {
      vi.unstubAllEnvs();
    }
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(existsSync(join(root, "docs", "late"))).toBe(false);
  }, 9_000);

  it("rejects a foreign Grant and an escaped cwd", async () => {
    const foreign = await service.start(
      grant(),
      startRequest({ grantId: "other-grant" }),
    );
    expect(foreign.status).toBe("denied");

    const escaped = await service.start(
      grant(),
      startRequest({ cwd: "../outside" }),
    );
    expect(escaped.status).toBe("denied");
  });
});
