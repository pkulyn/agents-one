import { describe, expect, it, vi } from "vitest";
import {
  officeWorkspaceScopesForPermission,
  type OfficeWorkspaceFileRequest,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceProcessStartRequest,
} from "../../shared/office-workspace";
import { OfficeWorkspaceExecutor } from "./executor";

function grant(): OfficeWorkspaceGrant {
  return {
    schema: 1,
    grantId: "grant-1",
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
  };
}

const envelope = {
  protocolVersion: 1,
  sessionId: "session-1",
  grantId: "grant-1",
  requestId: "request-1",
  idempotencyKey: "idem-1",
  sequence: 1,
} as const;

describe("OfficeWorkspaceExecutor", () => {
  it("dispatches file, process and unsupported Git operations", async () => {
    const files = {
      execute: vi.fn().mockReturnValue({
        protocolVersion: 1,
        requestId: "request-1",
        status: "succeeded",
        summary: "file",
      }),
    };
    const processes = {
      start: vi.fn().mockResolvedValue({
        protocolVersion: 1,
        requestId: "request-1",
        status: "succeeded",
        summary: "process",
      }),
      output: vi.fn(),
      control: vi.fn(),
    };
    const executor = new OfficeWorkspaceExecutor({
      files: files as never,
      processes: processes as never,
    });
    const activeGrant = grant();

    await executor.execute(activeGrant, {
      ...envelope,
      operation: "workspace.read",
      path: "docs/note.md",
    } satisfies OfficeWorkspaceFileRequest);
    expect(files.execute).toHaveBeenCalledOnce();

    await executor.execute(activeGrant, {
      ...envelope,
      operation: "workspace.process.start",
      cwd: ".",
      command: "npm test",
      timeoutMs: 10_000,
      executionKind: "test",
    } satisfies OfficeWorkspaceProcessStartRequest);
    expect(processes.start).toHaveBeenCalledOnce();

    const git = await executor.execute(activeGrant, {
      ...envelope,
      operation: "workspace.git.read",
      path: ".",
    });
    expect(git.status).toBe("denied");
    expect(git.summary).toMatch(/Structured Git/);
    expect(files.execute).toHaveBeenCalledTimes(1);
  });
});
