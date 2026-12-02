import {
  isOfficeWorkspaceGrantActive,
  OFFICE_WORKSPACE_PROTOCOL_VERSION,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceRequest,
  type OfficeWorkspaceResult,
} from "../../shared/office-workspace";
import type { OfficeWorkspaceExecutor } from "./executor";

export interface OfficeWorkspacePullResponse {
  request: OfficeWorkspaceRequest | null;
  retryAfterMs: number;
}

export interface OfficeWorkspacePullTransport {
  pull(grant: OfficeWorkspaceGrant): Promise<OfficeWorkspacePullResponse>;
  submitResult(
    grant: OfficeWorkspaceGrant,
    result: OfficeWorkspaceResult,
  ): Promise<void>;
}

export interface OfficeWorkspacePullSchedulerOptions {
  now?: () => number;
  minRetryMs?: number;
  maxRetryMs?: number;
  onResult?: (
    grant: OfficeWorkspaceGrant,
    result: OfficeWorkspaceResult,
  ) => void;
  onError?: (grant: OfficeWorkspaceGrant, error: Error) => void;
}

interface ActivePull {
  stopped: boolean;
  done: Promise<void>;
}

/**
 * One sequential Office pull loop per Grant. Office executes only the operation
 * returned by the Host queue; it never executes Host-supplied shell outside the
 * process service and always submits a receipt/result for a started operation.
 */
export class OfficeWorkspacePullScheduler {
  private readonly active = new Map<string, ActivePull>();
  private readonly now: () => number;
  private readonly minRetryMs: number;
  private readonly maxRetryMs: number;

  constructor(
    private readonly options: OfficeWorkspacePullSchedulerOptions = {},
  ) {
    this.now = options.now || Date.now;
    this.minRetryMs = Math.max(50, options.minRetryMs || 250);
    this.maxRetryMs = Math.max(this.minRetryMs, options.maxRetryMs || 10_000);
  }

  start(
    grant: OfficeWorkspaceGrant,
    executor: OfficeWorkspaceExecutor,
    transport: OfficeWorkspacePullTransport,
  ): Promise<void> {
    const existing = this.active.get(grant.grantId);
    if (existing) return existing.done;
    const state = { stopped: false } as ActivePull;
    state.done = this.loop(grant, executor, transport, state).finally(() => {
      if (this.active.get(grant.grantId) === state)
        this.active.delete(grant.grantId);
    });
    this.active.set(grant.grantId, state);
    return state.done;
  }

  stop(grantId: string): void {
    const state = this.active.get(grantId);
    if (state) state.stopped = true;
  }

  async stopAll(): Promise<void> {
    const done = [...this.active.values()].map((state) => {
      state.stopped = true;
      return state.done;
    });
    await Promise.allSettled(done);
    this.active.clear();
  }

  isRunning(grantId: string): boolean {
    return this.active.has(grantId);
  }

  private async loop(
    grant: OfficeWorkspaceGrant,
    executor: OfficeWorkspaceExecutor,
    transport: OfficeWorkspacePullTransport,
    state: ActivePull,
  ): Promise<void> {
    let errorDelay = this.minRetryMs;
    while (!state.stopped && isOfficeWorkspaceGrantActive(grant, this.now())) {
      let pulled: OfficeWorkspacePullResponse;
      try {
        pulled = await transport.pull(grant);
        errorDelay = this.minRetryMs;
      } catch (error) {
        this.reportError(
          grant,
          error instanceof Error ? error : new Error(String(error)),
        );
        await this.sleep(errorDelay);
        errorDelay = Math.min(errorDelay * 2, this.maxRetryMs);
        continue;
      }
      if (state.stopped) return;
      if (!pulled.request) {
        await this.sleep(
          Math.max(
            this.minRetryMs,
            Math.min(pulled.retryAfterMs || this.minRetryMs, this.maxRetryMs),
          ),
        );
        continue;
      }
      let result: OfficeWorkspaceResult;
      try {
        result = await executor.execute(grant, pulled.request);
      } catch (error) {
        result = {
          protocolVersion: OFFICE_WORKSPACE_PROTOCOL_VERSION,
          requestId: pulled.request.requestId,
          status: "failed",
          summary:
            error instanceof Error
              ? error.message
              : "Office workspace operation failed.",
        };
      }
      try {
        await transport.submitResult(grant, result);
        this.options.onResult?.(grant, result);
      } catch (error) {
        this.reportError(
          grant,
          error instanceof Error ? error : new Error(String(error)),
        );
        // The Host request remains leased and will be requeued after lease
        // expiry. Stop this loop to avoid executing the same write twice
        // without an explicit reconciliation.
        return;
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    });
  }

  private reportError(grant: OfficeWorkspaceGrant, error: Error): void {
    this.options.onError?.(grant, error);
  }
}
