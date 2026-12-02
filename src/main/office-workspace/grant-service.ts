import { randomUUID } from "node:crypto";
import {
  assertOfficeWorkspaceGrantIdentity,
  isOfficeWorkspaceGrantActive,
  officeWorkspaceScopesForPermission,
  OFFICE_WORKSPACE_SCOPES,
  type OfficeWorkspaceGrant,
  type OfficeWorkspacePermissionMode,
  type OfficeWorkspaceScope,
} from "../../shared/office-workspace";

export interface CreateOfficeWorkspaceGrantInput {
  providerDeviceId: string;
  consumerDeviceId: string;
  runtimeId: string;
  taskId: string;
  runId: string;
  workspaceId: string;
  permissionMode: OfficeWorkspacePermissionMode;
  requestedScopes?: OfficeWorkspaceScope[];
  expiresAt: number | null;
  maxOperationBytes?: number;
  maxConcurrentExecutions?: number;
  approvalPolicy?: OfficeWorkspaceGrant["approvalPolicy"];
}

export interface OfficeWorkspaceGrantIdentity {
  providerDeviceId: string;
  consumerDeviceId: string;
  runtimeId: string;
  taskId?: string;
  runId?: string;
  workspaceId?: string;
}

const DEFAULT_MAX_OPERATION_BYTES = 256 * 1024;
const HARD_MAX_OPERATION_BYTES = 1024 * 1024;

function required(value: string, label: string): string {
  const text = value?.trim();
  if (!text || text.length > 256) throw new Error(`${label} is invalid.`);
  return text;
}

/**
 * Owns live Grants in Main. Persistence and revocation receipts are added by
 * the connector layer; this service never treats a permission label as an
 * implicit scope and revokes before deleting a Grant.
 */
export class OfficeWorkspaceGrantService {
  private readonly grants = new Map<string, OfficeWorkspaceGrant>();
  private readonly revokeListeners = new Set<
    (grant: OfficeWorkspaceGrant, reason: string) => void | Promise<void>
  >();

  constructor(private readonly now: () => number = Date.now) {}

  create(input: CreateOfficeWorkspaceGrantInput): OfficeWorkspaceGrant {
    const preset = officeWorkspaceScopesForPermission(input.permissionMode);
    const requested = input.requestedScopes || preset;
    const scopes = [...new Set(requested)];
    if (
      scopes.length === 0 ||
      scopes.some(
        (scope) =>
          !OFFICE_WORKSPACE_SCOPES.includes(scope) || !preset.includes(scope),
      )
    ) {
      throw new Error("Workspace Grant scopes exceed the selected permission.");
    }
    if (
      input.expiresAt !== null &&
      (!Number.isInteger(input.expiresAt) || input.expiresAt <= this.now())
    )
      throw new Error("Workspace Grant expiry is invalid.");
    const maxOperationBytes =
      input.maxOperationBytes ?? DEFAULT_MAX_OPERATION_BYTES;
    if (
      !Number.isInteger(maxOperationBytes) ||
      maxOperationBytes <= 0 ||
      maxOperationBytes > HARD_MAX_OPERATION_BYTES
    )
      throw new Error("Workspace Grant byte limit is invalid.");
    const maxConcurrentExecutions = input.maxConcurrentExecutions ?? 1;
    if (
      !Number.isInteger(maxConcurrentExecutions) ||
      maxConcurrentExecutions < 1 ||
      maxConcurrentExecutions > 8
    )
      throw new Error("Workspace Grant process concurrency is invalid.");
    const grant: OfficeWorkspaceGrant = {
      schema: 1,
      grantId: `workspace-grant-${randomUUID()}`,
      providerDeviceId: required(input.providerDeviceId, "Provider device id"),
      consumerDeviceId: required(input.consumerDeviceId, "Consumer device id"),
      runtimeId: required(input.runtimeId, "Runtime id"),
      taskId: required(input.taskId, "Task id"),
      runId: required(input.runId, "Run id"),
      workspaceId: required(input.workspaceId, "Workspace id"),
      permissionMode: input.permissionMode,
      scopes,
      createdAt: this.now(),
      expiresAt: input.expiresAt,
      maxOperationBytes,
      maxConcurrentExecutions,
      approvalPolicy: input.approvalPolicy || "run",
    };
    this.grants.set(grant.grantId, grant);
    return { ...grant, scopes: [...grant.scopes] };
  }

  resolve(
    grantId: string,
    expected: OfficeWorkspaceGrantIdentity,
  ): OfficeWorkspaceGrant {
    const grant = this.grants.get(grantId);
    if (!grant)
      throw new Error("Workspace Grant was not found or was revoked.");
    if (!isOfficeWorkspaceGrantActive(grant, this.now()))
      throw new Error("Workspace Grant has expired or was revoked.");
    assertOfficeWorkspaceGrantIdentity(grant, expected);
    return { ...grant, scopes: [...grant.scopes] };
  }

  async revoke(grantId: string, reason = "revoked"): Promise<boolean> {
    const grant = this.grants.get(grantId);
    if (!grant) return false;
    this.grants.delete(grantId);
    await Promise.all(
      [...this.revokeListeners].map((listener) =>
        Promise.resolve(listener(grant, reason)).catch(() => undefined),
      ),
    );
    return true;
  }

  async revokeRun(runId: string, reason = "run_finished"): Promise<number> {
    const matches = [...this.grants.values()].filter(
      (grant) => grant.runId === runId,
    );
    let revoked = 0;
    for (const grant of matches) {
      if (await this.revoke(grant.grantId, reason)) revoked += 1;
    }
    return revoked;
  }

  onRevoke(
    listener: (
      grant: OfficeWorkspaceGrant,
      reason: string,
    ) => void | Promise<void>,
  ): () => void {
    this.revokeListeners.add(listener);
    return () => this.revokeListeners.delete(listener);
  }

  listForRun(runId: string): OfficeWorkspaceGrant[] {
    return [...this.grants.values()]
      .filter((grant) => grant.runId === runId)
      .map((grant) => ({ ...grant, scopes: [...grant.scopes] }));
  }
}
