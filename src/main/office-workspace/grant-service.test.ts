import { describe, expect, it, vi } from "vitest";
import { OfficeWorkspaceGrantService } from "./grant-service";

const identity = {
  providerDeviceId: "office-device",
  consumerDeviceId: "home-device",
  runtimeId: "winpc-pi",
  taskId: "task-1",
  runId: "run-1",
  workspaceId: "workspace-1",
};

function create(
  service: OfficeWorkspaceGrantService,
  overrides: Partial<Parameters<OfficeWorkspaceGrantService["create"]>[0]> = {},
): ReturnType<OfficeWorkspaceGrantService["create"]> {
  return service.create({
    ...identity,
    permissionMode: "full_access",
    expiresAt: Date.now() + 60_000,
    ...overrides,
  });
}

describe("OfficeWorkspaceGrantService", () => {
  it("issues scoped Grants and resolves only the exact identity", () => {
    const service = new OfficeWorkspaceGrantService(() => 100);
    const grant = create(service, {
      permissionMode: "safe_write",
      expiresAt: 200,
    });
    expect(grant.scopes).toEqual([
      "workspace.read",
      "workspace.write",
      "git.read",
      "git.write",
    ]);
    expect(service.resolve(grant.grantId, identity)).toMatchObject({
      grantId: grant.grantId,
      runId: "run-1",
    });
    expect(() =>
      service.resolve(grant.grantId, { ...identity, runId: "run-2" }),
    ).toThrow(/Run does not match/);
  });

  it("does not let requested scopes exceed the permission preset", () => {
    const service = new OfficeWorkspaceGrantService();
    expect(() =>
      create(service, {
        permissionMode: "analysis",
        requestedScopes: ["workspace.read", "workspace.write"],
      }),
    ).toThrow(/exceed/);
    expect(() =>
      create(service, {
        permissionMode: "safe_write",
        requestedScopes: [
          "workspace.read",
          "workspace.write",
          "process.execute",
        ],
      }),
    ).toThrow(/exceed/);
  });

  it("revokes before notifying listeners and rejects reuse", async () => {
    const service = new OfficeWorkspaceGrantService();
    const grant = create(service);
    const listener = vi.fn();
    service.onRevoke(listener);
    expect(await service.revoke(grant.grantId, "grant_revoked")).toBe(true);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ grantId: grant.grantId }),
      "grant_revoked",
    );
    expect(() => service.resolve(grant.grantId, identity)).toThrow(/revoked/);
  });

  it("revokes every Grant for a completed Run without affecting another Run", async () => {
    const service = new OfficeWorkspaceGrantService();
    const first = create(service);
    const second = create(service, { taskId: "task-2", runId: "run-2" });
    expect(await service.revokeRun("run-1")).toBe(1);
    expect(service.listForRun("run-1")).toHaveLength(0);
    expect(service.listForRun("run-2")[0]?.grantId).toBe(second.grantId);
    expect(first.grantId).not.toBe(second.grantId);
  });

  it("checks expiry and invalid limits", () => {
    let now = 100;
    const service = new OfficeWorkspaceGrantService(() => now);
    const grant = create(service, { expiresAt: 101 });
    now = 101;
    expect(() => service.resolve(grant.grantId, identity)).toThrow(/expired/);
    expect(() =>
      create(service, { maxOperationBytes: 2 * 1024 * 1024 }),
    ).toThrow(/byte limit/);
    expect(() => create(service, { maxConcurrentExecutions: 0 })).toThrow(
      /concurrency/,
    );
  });
});
