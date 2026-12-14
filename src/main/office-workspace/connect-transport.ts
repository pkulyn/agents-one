import {
  OFFICE_WORKSPACE_OPERATIONS,
  OFFICE_WORKSPACE_PROTOCOL_VERSION,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceOperation,
  type OfficeWorkspaceRequest,
  type OfficeWorkspaceResult,
} from "../../shared/office-workspace";
import {
  getAgentsOneOfficeWorkspaceResult,
  pullAgentsOneOfficeWorkspaceRequest,
  registerAgentsOneOfficeWorkspaceGrant,
  revokeAgentsOneOfficeWorkspaceGrant,
  submitAgentsOneOfficeWorkspaceResult,
  type AgentsOneRemoteGatewayAuth,
  type AgentsOneRemoteGatewayConfig,
} from "../agents-one-remote-gateway";
import type {
  OfficeWorkspacePullResponse,
  OfficeWorkspacePullTransport,
} from "./pull-scheduler";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max = 256): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max
    ? value.trim()
    : undefined;
}

/** Validate the Host-provided request before any Office executor sees it. */
export function parseOfficeWorkspacePullBody(
  value: unknown,
  grant: OfficeWorkspaceGrant,
): OfficeWorkspacePullResponse {
  const body = record(value);
  if (!body) throw new Error("Workspace pull returned an invalid body.");
  const retryAfterMs =
    typeof body.retryAfterMs === "number" && Number.isFinite(body.retryAfterMs)
      ? Math.max(0, Math.min(body.retryAfterMs, 60_000))
      : 1_000;
  if (!body.request) return { request: null, retryAfterMs };
  const request = record(body.request);
  if (!request) throw new Error("Workspace pull request is invalid.");
  if (
    request.protocolVersion !== undefined &&
    request.protocolVersion !== OFFICE_WORKSPACE_PROTOCOL_VERSION
  )
    throw new Error("Workspace request protocol is unsupported.");
  if (request.grantId !== undefined && request.grantId !== grant.grantId)
    throw new Error("Workspace request Grant does not match.");
  const requestId = text(request.requestId);
  const idempotencyKey = text(request.idempotencyKey);
  const operation = text(request.operation, 64) as
    | OfficeWorkspaceOperation
    | undefined;
  if (
    !requestId ||
    !idempotencyKey ||
    !operation ||
    !OFFICE_WORKSPACE_OPERATIONS.includes(operation) ||
    !Number.isSafeInteger(request.sequence) ||
    (request.sequence as number) < 0
  )
    throw new Error("Workspace request envelope is invalid.");
  return {
    request: {
      ...request,
      protocolVersion: OFFICE_WORKSPACE_PROTOCOL_VERSION,
      sessionId: text(request.sessionId) || grant.grantId,
      grantId: grant.grantId,
      requestId,
      idempotencyKey,
      sequence: request.sequence as number,
      operation,
    } as OfficeWorkspaceRequest,
    retryAfterMs,
  };
}

/**
 * Office-side transport for the Host pull/results queue. It reuses the same
 * persistent Connect client as normal Run requests when deployed over Connect.
 */
export class ConnectOfficeWorkspacePullTransport implements OfficeWorkspacePullTransport {
  constructor(
    private readonly config: AgentsOneRemoteGatewayConfig,
    private readonly auth?: AgentsOneRemoteGatewayAuth,
  ) {}

  async register(grant: OfficeWorkspaceGrant): Promise<void> {
    await registerAgentsOneOfficeWorkspaceGrant(
      this.config,
      {
        grantId: grant.grantId,
        runId: grant.runId,
        runtimeId: grant.runtimeId,
        expiresAt: grant.expiresAt,
      },
      this.auth,
    );
  }

  async pull(
    grant: OfficeWorkspaceGrant,
  ): Promise<OfficeWorkspacePullResponse> {
    // The Host holds an idle pull open, so the request must outlive the hold.
    const response = await pullAgentsOneOfficeWorkspaceRequest(
      {
        ...this.config,
        timeoutMs: Math.max(this.config.timeoutMs || 0, 30_000),
      },
      grant.grantId,
      this.auth,
    );
    return parseOfficeWorkspacePullBody(response.body, grant);
  }

  async submitResult(
    grant: OfficeWorkspaceGrant,
    result: OfficeWorkspaceResult,
  ): Promise<void> {
    // A transient relay 503 must not strand a completed Office operation: the
    // Host keeps the request in flight and the remote agent otherwise waits for
    // its turn timeout. Retry the idempotent result delivery, and verify via
    // GET when the POST response was lost after the Host committed it.
    const deadline = Date.now() + 30_000;
    let delay = 250;
    let lastError: Error | undefined;
    while (true) {
      try {
        await submitAgentsOneOfficeWorkspaceResult(
          this.config,
          grant.grantId,
          result,
          this.auth,
        );
        return;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        const existing = await getAgentsOneOfficeWorkspaceResult(
          this.config,
          grant.grantId,
          result.requestId,
          this.auth,
        ).catch(() => null);
        if (existing) return;
        if (Date.now() >= deadline) throw lastError;
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 2_000);
      }
    }
  }

  async revoke(grantId: string): Promise<void> {
    await revokeAgentsOneOfficeWorkspaceGrant(this.config, grantId, this.auth);
  }
}
