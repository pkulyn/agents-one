import { describe, expect, it, vi } from "vitest";
import {
  officeWorkspaceScopesForPermission,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceRequest,
} from "../../shared/office-workspace";
import type { OfficeWorkspaceExecutor } from "./executor";
import {
  OfficeWorkspacePullScheduler,
  type OfficeWorkspacePullTransport,
} from "./pull-scheduler";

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

function readRequest(): OfficeWorkspaceRequest {
  return {
    protocolVersion: 1,
    sessionId: "session-1",
    grantId: "grant-1",
    requestId: "request-1",
    idempotencyKey: "request-1",
    sequence: 1,
    operation: "workspace.read",
    path: "docs/note.md",
  };
}

describe("OfficeWorkspacePullScheduler", () => {
  it("pulls one operation, executes it and submits exactly one result", async () => {
    const requests = [readRequest()];
    const transport: OfficeWorkspacePullTransport = {
      pull: vi.fn(async () => ({
        request: requests.shift() || null,
        retryAfterMs: 10_000,
      })),
      submitResult: vi.fn(async () => undefined),
    };
    const executor = {
      execute: vi.fn(async () => ({
        protocolVersion: 1 as const,
        requestId: "request-1",
        status: "succeeded" as const,
        summary: "read complete",
      })),
    } as unknown as OfficeWorkspaceExecutor;
    const scheduler = new OfficeWorkspacePullScheduler({
      minRetryMs: 10,
      onResult: (_grant, result) => {
        expect(result.status).toBe("succeeded");
        scheduler.stop("grant-1");
      },
    });
    await scheduler.start(grant(), executor, transport);
    expect(executor.execute).toHaveBeenCalledOnce();
    expect(transport.submitResult).toHaveBeenCalledOnce();
    expect(scheduler.isRunning("grant-1")).toBe(false);
  });

  it("does not pull after a grant expires", async () => {
    let now = 1_000;
    const transport: OfficeWorkspacePullTransport = {
      pull: vi.fn(),
      submitResult: vi.fn(),
    };
    const scheduler = new OfficeWorkspacePullScheduler({
      now: () => now,
    });
    const expired = { ...grant(), expiresAt: 2_000 };
    now = 2_001;
    await scheduler.start(expired, {} as OfficeWorkspaceExecutor, transport);
    expect(transport.pull).not.toHaveBeenCalled();
  });

  it("stops without re-executing when result delivery fails", async () => {
    const transport: OfficeWorkspacePullTransport = {
      pull: vi.fn(async () => ({ request: readRequest(), retryAfterMs: 10 })),
      submitResult: vi.fn(async () => {
        throw new Error("host unavailable");
      }),
    };
    const executor = {
      execute: vi.fn(async () => ({
        protocolVersion: 1 as const,
        requestId: "request-1",
        status: "succeeded" as const,
        summary: "read complete",
      })),
    } as unknown as OfficeWorkspaceExecutor;
    const onError = vi.fn();
    const scheduler = new OfficeWorkspacePullScheduler({
      minRetryMs: 10,
      onError,
    });
    await scheduler.start(grant(), executor, transport);
    expect(executor.execute).toHaveBeenCalledOnce();
    expect(transport.pull).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ grantId: "grant-1" }),
      expect.objectContaining({ message: "host unavailable" }),
    );
  });

  it("backs off after pull errors instead of spinning", async () => {
    const transport: OfficeWorkspacePullTransport = {
      pull: vi
        .fn()
        .mockRejectedValueOnce(new Error("temporary"))
        .mockResolvedValueOnce({ request: readRequest(), retryAfterMs: 10 }),
      submitResult: vi.fn(async () => undefined),
    };
    const executor = {
      execute: vi.fn(async () => ({
        protocolVersion: 1 as const,
        requestId: "request-1",
        status: "succeeded" as const,
        summary: "read complete",
      })),
    } as unknown as OfficeWorkspaceExecutor;
    const scheduler = new OfficeWorkspacePullScheduler({
      minRetryMs: 5,
      maxRetryMs: 20,
      onResult: () => scheduler.stop("grant-1"),
      onError: () => undefined,
    });
    await scheduler.start(grant(), executor, transport);
    expect(transport.pull).toHaveBeenCalledTimes(2);
    expect(executor.execute).toHaveBeenCalledOnce();
  });
});
