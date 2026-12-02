import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createRemoteGatewayPlugin } from "../src/remote-gateway-plugin.mjs";

async function createFixture() {
  const plugin = createRemoteGatewayPlugin({
    agent: { id: "host", kind: "test" },
    token: "test-token",
    adapter: {
      capabilities: { officeWorkspace: true },
      startRun: async () => ({}),
      cancelRun: async () => true,
    },
    runtimes: [
      { runtimeId: "rt-1", displayName: "Runtime 1" },
      { runtimeId: "rt-2", displayName: "Runtime 2" },
    ],
  });
  plugin.server.listen(0, "127.0.0.1");
  await once(plugin.server, "listening");
  const base = `http://127.0.0.1:${plugin.server.address().port}`;
  return { plugin, base };
}

async function request(
  base,
  path,
  { method = "GET", runtimeId = "rt-1", body } = {},
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: "Bearer test-token",
      ...(runtimeId ? { "x-agents-one-runtime-id": runtimeId } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
}

test("Host exposes Grant queue, pull, result and revoke routes", async () => {
  const { plugin, base } = await createFixture();
  try {
    const capabilities = await request(base, "/capabilities");
    assert.equal(capabilities.status, 200);
    assert.equal(
      capabilities.body.capabilities.officeWorkspaceBridge.enabled,
      true,
    );
    assert.ok(
      capabilities.body.capabilities.officeWorkspaceBridge.operations.includes(
        "workspace.process.start",
      ),
    );

    const registered = await request(base, "/workspace-grants", {
      method: "POST",
      body: {
        grantId: "grant-1",
        runId: "run-1",
        runtimeId: "rt-1",
        expiresAt: Date.now() + 60_000,
      },
    });
    assert.equal(registered.status, 201);

    plugin.workspaceBridge.enqueue("grant-1", {
      requestId: "request-1",
      idempotencyKey: "request-1",
      operation: "workspace.read",
      path: "docs/note.md",
    });
    const pulled = await request(base, "/workspace-grants/grant-1/pull", {
      method: "POST",
    });
    assert.equal(pulled.status, 200);
    assert.equal(pulled.body.request.requestId, "request-1");
    assert.equal(pulled.body.request.path, "docs/note.md");

    const completed = await request(base, "/workspace-grants/grant-1/results", {
      method: "POST",
      body: {
        result: {
          requestId: "request-1",
          status: "succeeded",
          summary: "Read docs/note.md.",
        },
      },
    });
    assert.equal(completed.status, 200);
    const result = await request(
      base,
      "/workspace-grants/grant-1/results/request-1",
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "succeeded");

    const wrongRuntime = await request(base, "/workspace-grants/grant-1/pull", {
      method: "POST",
      runtimeId: "rt-2",
    });
    assert.equal(wrongRuntime.status, 404);

    const revoked = await request(base, "/workspace-grants/grant-1/revoke", {
      method: "POST",
    });
    assert.equal(revoked.status, 200);
    const afterRevoke = await request(base, "/workspace-grants/grant-1/pull", {
      method: "POST",
    });
    assert.equal(afterRevoke.status, 404);
  } finally {
    await plugin.close();
  }
});

test("Host restores workspace Grants and pending requests from state", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "workspace-routes-state-"));
  const statePath = join(root, "host.json");
  const create = () =>
    createRemoteGatewayPlugin({
      agent: { id: "host", kind: "test" },
      token: "test-token",
      adapter: {
        capabilities: { officeWorkspace: true },
        startRun: async () => ({}),
      },
      runtimes: [{ runtimeId: "rt-1", displayName: "Runtime 1" }],
      statePath,
    });
  try {
    const first = create();
    first.workspaceBridge.registerGrant({
      grantId: "grant-state",
      runId: "run-state",
      runtimeId: "rt-1",
      expiresAt: Date.now() + 60_000,
    });
    first.workspaceBridge.enqueue("grant-state", {
      requestId: "request-state",
      idempotencyKey: "request-state",
      operation: "workspace.read",
      path: "docs/note.md",
    });
    const second = create();
    const pulled = second.workspaceBridge.pull("grant-state");
    assert.equal(pulled.request.requestId, "request-state");
    assert.equal(pulled.request.path, "docs/note.md");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Host exposes a bounded model catalogue for the selected Runtime", async () => {
  const { once } = await import("node:events");
  const plugin = createRemoteGatewayPlugin({
    agent: { id: "host", kind: "test" },
    token: "test-token",
    adapter: {
      capabilities: {},
      startRun: async () => ({}),
      listModels: async () => [
        {
          id: "provider/model-a",
          provider: "provider",
          displayName: "Model A",
        },
        { id: "", displayName: "invalid" },
      ],
    },
    runtimes: [{ runtimeId: "rt-1", displayName: "Runtime 1" }],
  });
  plugin.server.listen(0, "127.0.0.1");
  await once(plugin.server, "listening");
  const base = `http://127.0.0.1:${plugin.server.address().port}`;
  try {
    const response = await request(base, "/models");
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.models, [
      {
        id: "provider/model-a",
        provider: "provider",
        displayName: "Model A",
      },
    ]);
  } finally {
    await plugin.close();
  }
});

test("Host exposes a live Runtime probe for auth and usage", async () => {
  const { once } = await import("node:events");
  const plugin = createRemoteGatewayPlugin({
    agent: { id: "host", kind: "test" },
    token: "test-token",
    adapter: {
      capabilities: { modelSelection: true },
      startRun: async () => ({}),
      async probe() {
        return {
          healthy: true,
          capabilities: {
            nativeAuth: {
              checkedAt: 1_795_000_000_000,
              state: "authenticated",
              method: "oauth",
            },
            usageLimits: {
              checkedAt: 1_795_000_000_000,
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 37,
                },
              ],
            },
          },
        };
      },
    },
    runtimes: [{ runtimeId: "rt-1", displayName: "Runtime 1" }],
  });
  plugin.server.listen(0, "127.0.0.1");
  await once(plugin.server, "listening");
  const base = `http://127.0.0.1:${plugin.server.address().port}`;
  try {
    const response = await request(base, "/probe");
    assert.equal(response.status, 200);
    assert.equal(response.body.runtimeId, "rt-1");
    assert.equal(response.body.capabilities.nativeAuth.state, "authenticated");
    assert.equal(
      response.body.capabilities.usageLimits.windows[0].usedPercent,
      37,
    );
  } finally {
    await plugin.close();
  }
});
