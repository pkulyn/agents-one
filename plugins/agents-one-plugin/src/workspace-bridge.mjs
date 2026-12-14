const MAX_PENDING_PER_GRANT = 128;
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_RESULT_TTL_MS = 10 * 60_000;

function text(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`${label} is invalid.`);
  return value.trim();
}

/**
 * Host-side queue for Office-pulled workspace operations. The Host owns no
 * project bytes: it only holds bounded requests and result receipts until the
 * Office device pulls/returns them.
 */
export function createWorkspaceBridge({
  now = Date.now,
  leaseMs = DEFAULT_LEASE_MS,
  resultTtlMs = DEFAULT_RESULT_TTL_MS,
  maxPendingPerGrant = MAX_PENDING_PER_GRANT,
  onChange,
} = {}) {
  const grants = new Map();
  // Waiters let a long poll return as soon as work arrives instead of
  // sleeping a fixed interval, and let a caller await one result directly.
  const pullWaiters = new Map();
  const resultWaiters = new Map();

  function wakePullWaiters(grantId, error) {
    const waiters = pullWaiters.get(grantId);
    if (!waiters) return;
    pullWaiters.delete(grantId);
    for (const waiter of waiters) waiter(error);
  }

  function wakeResultWaiters(grantId, requestId) {
    const waiters = resultWaiters.get(grantId);
    if (!waiters) return;
    const pending = waiters.get(requestId);
    if (!pending) return;
    waiters.delete(requestId);
    if (!waiters.size) resultWaiters.delete(grantId);
    for (const waiter of pending) waiter();
  }

  function invalidateWaiters(grantId, error) {
    wakePullWaiters(grantId, error);
    const byRequest = resultWaiters.get(grantId);
    resultWaiters.delete(grantId);
    for (const pending of byRequest?.values() || []) {
      for (const waiter of pending) waiter(error);
    }
  }

  function waitForChange(grant, waiters, cleanup, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      const finish = (error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        waiters.delete(finish);
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const abort = () => finish(new Error("Workspace operation aborted."));
      const duration =
        grant.expiresAt === null
          ? timeoutMs
          : Math.min(timeoutMs, Math.max(0, grant.expiresAt - now()));
      const timer = setTimeout(finish, duration);
      timer.unref?.();
      waiters.add(finish);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }

  function changed() {
    try {
      onChange?.();
    } catch {
      /* Host persistence owns its own error reporting. */
    }
  }

  function restoredEntry(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    try {
      const payload =
        value.payload &&
        typeof value.payload === "object" &&
        !Array.isArray(value.payload)
          ? value.payload
          : null;
      return {
        requestId: text(value.requestId, "Workspace request id"),
        idempotencyKey: text(value.idempotencyKey, "Workspace idempotency key"),
        operation: text(value.operation, "Workspace operation", 64),
        payload: payload || {},
        queuedAt:
          typeof value.queuedAt === "number" && Number.isFinite(value.queuedAt)
            ? value.queuedAt
            : now(),
        leasedAt:
          typeof value.leasedAt === "number" && Number.isFinite(value.leasedAt)
            ? value.leasedAt
            : null,
      };
    } catch {
      return null;
    }
  }

  function pruneResults(grant) {
    const cutoff = now() - resultTtlMs;
    for (const [requestId, entry] of grant.results) {
      if (entry.completedAt < cutoff) grant.results.delete(requestId);
    }
  }

  function grantOrThrow(grantId) {
    const grant = grants.get(grantId);
    if (!grant)
      throw new Error("Workspace Grant was not found or was revoked.");
    if (grant.expiresAt !== null && grant.expiresAt <= now()) {
      grants.delete(grantId);
      const error = new Error("Workspace Grant expired.");
      invalidateWaiters(grantId, error);
      throw error;
    }
    return grant;
  }

  function registerGrant(input) {
    const grantId = text(input?.grantId, "Workspace Grant id");
    const runId = text(input?.runId, "Workspace Run id");
    const runtimeId = text(input?.runtimeId, "Workspace Runtime id");
    const expiresAt =
      input.expiresAt === null || input.expiresAt === undefined
        ? null
        : input.expiresAt;
    if (
      expiresAt !== null &&
      (!Number.isSafeInteger(expiresAt) || expiresAt <= now())
    )
      throw new Error("Workspace Grant expiry is invalid.");
    const existing = grants.get(grantId);
    if (existing) {
      if (existing.runId !== runId || existing.runtimeId !== runtimeId)
        throw new Error("Workspace Grant identity does not match.");
      return { grantId, runId, runtimeId, expiresAt: existing.expiresAt };
    }
    grants.set(grantId, {
      grantId,
      runId,
      runtimeId,
      expiresAt,
      pending: [],
      inFlight: null,
      results: new Map(),
      idempotency: new Map(),
    });
    changed();
    return { grantId, runId, runtimeId, expiresAt };
  }

  function revokeGrant(grantId) {
    const revoked = grants.delete(grantId);
    if (revoked) {
      invalidateWaiters(grantId, new Error("Workspace Grant was revoked."));
      changed();
    }
    return { revoked };
  }

  function enqueue(grantId, request) {
    const grant = grantOrThrow(grantId);
    pruneResults(grant);
    const requestId = text(request?.requestId, "Workspace request id");
    const idempotencyKey = text(
      request?.idempotencyKey,
      "Workspace idempotency key",
    );
    const prior = grant.idempotency.get(idempotencyKey);
    if (prior) {
      if (prior.requestId !== requestId)
        throw new Error("Workspace idempotency key was reused.");
      return { ...prior, duplicate: true };
    }
    if (grant.pending.length >= maxPendingPerGrant)
      throw new Error("Workspace Grant queue is full.");
    const entry = {
      requestId,
      idempotencyKey,
      operation: text(request?.operation, "Workspace operation", 64),
      payload: request,
      queuedAt: now(),
      leasedAt: null,
    };
    grant.pending.push(entry);
    grant.idempotency.set(idempotencyKey, entry);
    changed();
    wakePullWaiters(grantId);
    return { requestId, operation: entry.operation, duplicate: false };
  }

  function pull(grantId) {
    const grant = grantOrThrow(grantId);
    pruneResults(grant);
    if (grant.inFlight && now() - grant.inFlight.leasedAt >= leaseMs) {
      grant.pending.unshift({
        ...grant.inFlight,
        leasedAt: null,
      });
      grant.inFlight = null;
      changed();
    }
    if (grant.inFlight) {
      return { request: null, retryAfterMs: 1_000 };
    }
    const next = grant.pending.shift();
    if (!next) return { request: null, retryAfterMs: 1_000 };
    next.leasedAt = now();
    grant.inFlight = next;
    changed();
    return {
      request: {
        requestId: next.requestId,
        idempotencyKey: next.idempotencyKey,
        operation: next.operation,
        ...next.payload,
      },
      retryAfterMs: 0,
    };
  }

  function complete(grantId, result) {
    const grant = grantOrThrow(grantId);
    const requestId = text(result?.requestId, "Workspace request id");
    if (!grant.inFlight || grant.inFlight.requestId !== requestId)
      throw new Error("Workspace result does not match the pulled request.");
    const entry = {
      ...result,
      requestId,
      completedAt: now(),
    };
    grant.results.set(requestId, entry);
    grant.inFlight = null;
    changed();
    wakeResultWaiters(grantId, requestId);
    return entry;
  }

  function getResult(grantId, requestId) {
    const grant = grantOrThrow(grantId);
    pruneResults(grant);
    return grant.results.get(text(requestId, "Workspace request id")) || null;
  }

  function getState(grantId) {
    const grant = grantOrThrow(grantId);
    return {
      grantId: grant.grantId,
      runId: grant.runId,
      runtimeId: grant.runtimeId,
      pending: grant.pending.length,
      inFlight: Boolean(grant.inFlight),
      results: grant.results.size,
    };
  }

  function snapshot() {
    return {
      grants: [...grants.values()].slice(0, 256).map((grant) => ({
        grantId: grant.grantId,
        runId: grant.runId,
        runtimeId: grant.runtimeId,
        expiresAt: grant.expiresAt,
        pending: grant.pending.map((entry) => ({ ...entry })),
        inFlight: grant.inFlight ? { ...grant.inFlight } : null,
        results: [...grant.results.values()].map((entry) => ({ ...entry })),
        idempotency: [...grant.idempotency.entries()].map(([key, entry]) => [
          key,
          entry.requestId,
        ]),
      })),
    };
  }

  function restore(state) {
    if (!state || typeof state !== "object" || !Array.isArray(state.grants))
      return { restored: 0 };
    const nowTs = now();
    const restored = new Map();
    for (const raw of state.grants.slice(0, 256)) {
      if (!raw || typeof raw !== "object") continue;
      try {
        const grantId = text(raw.grantId, "Workspace Grant id");
        const runId = text(raw.runId, "Workspace Run id");
        const runtimeId = text(raw.runtimeId, "Workspace Runtime id");
        const expiresAt = raw.expiresAt === null ? null : Number(raw.expiresAt);
        if (
          expiresAt !== null &&
          (!Number.isSafeInteger(expiresAt) || expiresAt <= nowTs)
        )
          continue;
        const pending = (Array.isArray(raw.pending) ? raw.pending : [])
          .slice(0, maxPendingPerGrant)
          .map(restoredEntry)
          .filter(Boolean);
        const inFlight = restoredEntry(raw.inFlight);
        const results = new Map();
        for (const item of Array.isArray(raw.results)
          ? raw.results.slice(0, maxPendingPerGrant)
          : []) {
          if (!item || typeof item !== "object") continue;
          try {
            const requestId = text(item.requestId, "Workspace request id");
            results.set(requestId, {
              ...item,
              requestId,
              completedAt:
                typeof item.completedAt === "number" &&
                Number.isFinite(item.completedAt)
                  ? item.completedAt
                  : nowTs,
            });
          } catch {
            /* skip invalid result */
          }
        }
        const entriesByRequest = new Map();
        for (const entry of [...pending, ...(inFlight ? [inFlight] : [])])
          entriesByRequest.set(entry.requestId, entry);
        const idempotency = new Map();
        for (const pair of Array.isArray(raw.idempotency)
          ? raw.idempotency.slice(0, maxPendingPerGrant * 2)
          : []) {
          if (!Array.isArray(pair) || typeof pair[0] !== "string") continue;
          let requestId;
          try {
            requestId = text(pair[1], "Workspace request id");
          } catch {
            continue;
          }
          const entry =
            entriesByRequest.get(requestId) || results.get(requestId);
          idempotency.set(pair[0], entry || { requestId });
        }
        restored.set(grantId, {
          grantId,
          runId,
          runtimeId,
          expiresAt,
          pending,
          inFlight,
          results,
          idempotency,
        });
      } catch {
        /* a corrupt Grant must not poison the others */
      }
    }
    for (const id of grants.keys()) {
      invalidateWaiters(id, new Error("Workspace Grant state was replaced."));
    }
    grants.clear();
    for (const [id, grant] of restored) grants.set(id, grant);
    return { restored: restored.size };
  }

  return {
    /**
     * Long-poll variant of pull: return as soon as a request is queued, or
     * after timeoutMs with the ordinary empty response.
     */
    async pullLong(grantId, timeoutMs = 15_000, signal) {
      if (signal?.aborted) throw new Error("Workspace operation aborted.");
      const grant = grantOrThrow(grantId);
      const immediate = pull(grantId);
      if (immediate.request || timeoutMs <= 0) return immediate;
      const waiters = pullWaiters.get(grantId) || new Set();
      pullWaiters.set(grantId, waiters);
      await waitForChange(
        grant,
        waiters,
        () => {
          if (!waiters.size && pullWaiters.get(grantId) === waiters)
            pullWaiters.delete(grantId);
        },
        timeoutMs,
        signal,
      );
      if (signal?.aborted) throw new Error("Workspace operation aborted.");
      if (grantOrThrow(grantId) !== grant)
        throw new Error("Workspace Grant state was replaced.");
      return pull(grantId);
    },
    /** Resolve one result as soon as the Office side submits it. */
    async waitForResult(grantId, requestId, timeoutMs = 15 * 60_000, signal) {
      if (signal?.aborted) throw new Error("Workspace operation aborted.");
      const grant = grantOrThrow(grantId);
      const existing = getResult(grantId, requestId);
      if (existing) return existing;
      const byRequest = resultWaiters.get(grantId) || new Map();
      resultWaiters.set(grantId, byRequest);
      const waiters = byRequest.get(requestId) || new Set();
      byRequest.set(requestId, waiters);
      await waitForChange(
        grant,
        waiters,
        () => {
          if (!waiters.size && byRequest.get(requestId) === waiters)
            byRequest.delete(requestId);
          if (!byRequest.size && resultWaiters.get(grantId) === byRequest)
            resultWaiters.delete(grantId);
        },
        timeoutMs,
        signal,
      );
      if (signal?.aborted) throw new Error("Workspace operation aborted.");
      if (grantOrThrow(grantId) !== grant)
        throw new Error("Workspace Grant state was replaced.");
      return getResult(grantId, requestId);
    },
    registerGrant,
    revokeGrant,
    enqueue,
    pull,
    complete,
    getResult,
    getState,
    snapshot,
    restore,
  };
}
