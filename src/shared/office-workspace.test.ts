import { describe, expect, it } from "vitest";
import {
  OFFICE_WORKSPACE_SCOPES,
  officeWorkspaceScopesForPermission,
  assertOfficeWorkspaceGrantIdentity,
  hasOfficeWorkspaceScope,
  isOfficeWorkspaceGrantActive,
  type OfficeWorkspaceGrant,
} from "./office-workspace";

function grant(
  overrides: Partial<OfficeWorkspaceGrant> = {},
): OfficeWorkspaceGrant {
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
    scopes: [...OFFICE_WORKSPACE_SCOPES],
    createdAt: 100,
    expiresAt: 200,
    maxOperationBytes: 256 * 1024,
    maxConcurrentExecutions: 1,
    approvalPolicy: "run",
    ...overrides,
  };
}

describe("office workspace contract", () => {
  it("maps permission labels to narrow, explicit scope sets", () => {
    expect(officeWorkspaceScopesForPermission("analysis")).toEqual([
      "workspace.read",
      "git.read",
    ]);
    expect(officeWorkspaceScopesForPermission("safe_write")).toEqual([
      "workspace.read",
      "workspace.write",
      "git.read",
      "git.write",
    ]);
    expect(officeWorkspaceScopesForPermission("full_access")).toEqual(
      OFFICE_WORKSPACE_SCOPES,
    );
    expect(officeWorkspaceScopesForPermission("analysis")).not.toContain(
      "workspace.delete",
    );
    expect(officeWorkspaceScopesForPermission("safe_write")).not.toContain(
      "process.execute",
    );
  });

  it("checks expiry and requested scopes without treating a label as authority", () => {
    const active = grant({ expiresAt: 101 });
    expect(isOfficeWorkspaceGrantActive(active, 100)).toBe(true);
    expect(isOfficeWorkspaceGrantActive(active, 101)).toBe(false);
    expect(hasOfficeWorkspaceScope(active, "process.execute")).toBe(true);

    const analysis = grant({
      permissionMode: "analysis",
      scopes: officeWorkspaceScopesForPermission("analysis"),
    });
    expect(hasOfficeWorkspaceScope(analysis, "workspace.write")).toBe(false);
    expect(hasOfficeWorkspaceScope(analysis, "process.execute")).toBe(false);
  });

  it("rejects a Grant reused for another device, Runtime, task, Run or project", () => {
    const active = grant();
    expect(() =>
      assertOfficeWorkspaceGrantIdentity(active, {
        providerDeviceId: "office-device",
        consumerDeviceId: "home-device",
        runtimeId: "winpc-pi",
        taskId: "task-1",
        runId: "run-1",
        workspaceId: "workspace-1",
      }),
    ).not.toThrow();

    for (const mismatch of [
      { providerDeviceId: "other-office" },
      { consumerDeviceId: "other-home" },
      { runtimeId: "winpc-codex" },
      { taskId: "task-2" },
      { runId: "run-2" },
      { workspaceId: "workspace-2" },
    ]) {
      expect(() =>
        assertOfficeWorkspaceGrantIdentity(active, {
          providerDeviceId: "office-device",
          consumerDeviceId: "home-device",
          runtimeId: "winpc-pi",
          taskId: "task-1",
          runId: "run-1",
          workspaceId: "workspace-1",
          ...mismatch,
        }),
      ).toThrow();
    }
  });
});
