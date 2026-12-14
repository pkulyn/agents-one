import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceBridge } from "../src/workspace-bridge.mjs";

function setup(options) {
  let now = 1_000;
  const bridge = createWorkspaceBridge({ now: () => now, ...options });
  bridge.registerGrant({
    grantId: "grant-1",
    runId: "run-1",
    runtimeId: "winpc-pi",
    expiresAt: 5_000,
  });
  return {
    bridge,
    setNow(value) {
      now = value;
    },
  };
}

function request(id, idempotencyKey = id) {
  return {
    requestId: id,
    idempotencyKey,
    operation: "workspace.read",
    path: "docs/note.md",
  };
}

test("queues one request at a time and returns a stable result", () => {
  const { bridge } = setup();
  assert.equal(bridge.enqueue("grant-1", request("req-1")).duplicate, false);
  assert.equal(bridge.enqueue("grant-1", request("req-2")).duplicate, false);
  const first = bridge.pull("grant-1");
  assert.equal(first.request.requestId, "req-1");
  assert.equal(first.request.path, "docs/note.md");
  assert.equal(bridge.pull("grant-1").request, null);
  bridge.complete("grant-1", {
    requestId: "req-1",
    status: "succeeded",
    summary: "read",
  });
  assert.deepEqual(bridge.getResult("grant-1", "req-1"), {
    requestId: "req-1",
    status: "succeeded",
    summary: "read",
    completedAt: 1_000,
  });
  assert.equal(bridge.pull("grant-1").request.requestId, "req-2");
});

test("deduplicates by idempotency key and rejects changed retries", () => {
  const { bridge } = setup();
  assert.equal(
    bridge.enqueue("grant-1", request("req-1", "idem")).duplicate,
    false,
  );
  const duplicate = bridge.enqueue("grant-1", request("req-1", "idem"));
  assert.equal(duplicate.duplicate, true);
  assert.throws(
    () => bridge.enqueue("grant-1", request("req-2", "idem")),
    /idempotency key was reused/,
  );
});

test("requeues an expired lease without losing the request", () => {
  const { bridge, setNow } = setup({ leaseMs: 100 });
  bridge.enqueue("grant-1", request("req-1"));
  bridge.pull("grant-1");
  setNow(1_100);
  const recovered = bridge.pull("grant-1");
  assert.equal(recovered.request.requestId, "req-1");
});

test("revokes pending, leased and completed state", () => {
  const { bridge } = setup();
  bridge.enqueue("grant-1", request("req-1"));
  bridge.pull("grant-1");
  bridge.revokeGrant("grant-1");
  assert.throws(() => bridge.getState("grant-1"), /not found|revoked/);
});

test("fails closed on expired grants and invalid result identity", () => {
  const { bridge, setNow } = setup();
  bridge.enqueue("grant-1", request("req-1"));
  assert.throws(
    () => bridge.complete("grant-1", { requestId: "req-2" }),
    /does not match/,
  );
  setNow(5_001);
  assert.throws(() => bridge.pull("grant-1"), /expired|not found/);
});

test("restores queued, leased and completed state after a Host restart", () => {
  const first = setup({ leaseMs: 100 });
  first.bridge.enqueue("grant-1", request("req-1"));
  first.bridge.enqueue("grant-1", request("req-2"));
  assert.equal(first.bridge.pull("grant-1").request.requestId, "req-1");
  first.bridge.complete("grant-1", {
    requestId: "req-1",
    status: "succeeded",
    summary: "read",
  });
  first.bridge.pull("grant-1");
  const snapshot = first.bridge.snapshot();

  let now = 1_000;
  const second = createWorkspaceBridge({ now: () => now, leaseMs: 100 });
  second.restore(snapshot);
  assert.equal(second.getResult("grant-1", "req-1").status, "succeeded");
  assert.equal(second.enqueue("grant-1", request("req-1")).duplicate, true);
  assert.equal(second.pull("grant-1").request, null);
  now = 1_100;
  assert.equal(second.pull("grant-1").request.requestId, "req-2");
});

test("long poll returns as soon as a request is queued", async () => {
  const { bridge } = setup();
  const started = Date.now();
  const pending = bridge.pullLong("grant-1", 2_000);
  setTimeout(() => bridge.enqueue("grant-1", request("req-long")), 20);
  const pulled = await pending;
  assert.equal(pulled.request.requestId, "req-long");
  assert.ok(Date.now() - started < 1_000, "the wait must end on enqueue");
});

test("long poll answers empty after its timeout", async () => {
  const { bridge } = setup();
  const pulled = await bridge.pullLong("grant-1", 30);
  assert.equal(pulled.request, null);
  assert.equal(pulled.retryAfterMs, 1_000);
});

test("long poll returns an already queued request immediately", async () => {
  const { bridge } = setup();
  bridge.enqueue("grant-1", request("req-ready"));
  const pulled = await bridge.pullLong("grant-1", 2_000);
  assert.equal(pulled.request.requestId, "req-ready");
});

test("waitForResult resolves when the Office side completes the request", async () => {
  const { bridge } = setup();
  bridge.enqueue("grant-1", request("req-wait"));
  const pulled = bridge.pull("grant-1");
  const waiting = bridge.waitForResult(
    "grant-1",
    pulled.request.requestId,
    2_000,
  );
  setTimeout(
    () =>
      bridge.complete("grant-1", {
        requestId: pulled.request.requestId,
        status: "succeeded",
        summary: "done",
      }),
    20,
  );
  const result = await waiting;
  assert.equal(result.status, "succeeded");
  assert.equal(result.summary, "done");
});

test("waitForResult resolves an already completed request", async () => {
  const { bridge } = setup();
  bridge.enqueue("grant-1", request("req-done"));
  const pulled = bridge.pull("grant-1");
  bridge.complete("grant-1", {
    requestId: pulled.request.requestId,
    status: "succeeded",
    summary: "immediate",
  });
  const result = await bridge.waitForResult(
    "grant-1",
    pulled.request.requestId,
    1_000,
  );
  assert.equal(result.summary, "immediate");
});

test("revoking a Grant immediately rejects both kinds of waiter", async () => {
  const { bridge } = setup();
  const pull = assert.rejects(bridge.pullLong("grant-1"), /revoked/);
  const result = assert.rejects(
    bridge.waitForResult("grant-1", "req"),
    /revoked/,
  );
  bridge.revokeGrant("grant-1");
  await Promise.all([pull, result]);
});

test("an aborted long poll cannot lease work intended for the next pull", async () => {
  const { bridge } = setup();
  const controller = new AbortController();
  const pending = assert.rejects(
    bridge.pullLong("grant-1", 2_000, controller.signal),
    /aborted/,
  );
  controller.abort();
  bridge.enqueue("grant-1", request("next"));
  await pending;
  assert.equal(bridge.pull("grant-1").request.requestId, "next");
});

test("result waiting ends at expiry without an exception escaping the timer", async () => {
  const { bridge, setNow } = setup();
  setNow(4_980);
  const pending = assert.rejects(
    bridge.waitForResult("grant-1", "req", 2_000),
    /expired/,
  );
  setNow(5_001);
  const keepAlive = setTimeout(() => {}, 300);
  try {
    await pending;
  } finally {
    clearTimeout(keepAlive);
  }
});
