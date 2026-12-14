import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import {
  configuredModel,
  createOpenCodeAcpAdapter as createAdapter,
  model,
} from "../src/adapters/opencode-acp.mjs";
import { trackAdapters } from "./helpers/track-adapters.mjs";

const { factory: createOpenCodeAcpAdapter, disposeAll } =
  trackAdapters(createAdapter);
after(disposeAll);
import { officeProgram } from "./fixtures/acp-office.mjs";

function officeWorkspaceBridge() {
  const requests = [];
  const results = new Map();
  return {
    requests,
    enqueue(grantId, request) {
      requests.push({ grantId, ...request });
      let data = {};
      let receipt;
      if (request.operation === "workspace.read") {
        data = { content: "line1\nline2\nline3", sha256: "a".repeat(64) };
      } else if (request.operation === "workspace.write") {
        data = { path: request.path, sha256: "b".repeat(64) };
      } else if (request.operation === "workspace.process.start") {
        data = { executionId: "exec-1", nextCursor: 0 };
        receipt = { status: "running" };
      } else if (request.operation === "workspace.process.output") {
        data = {
          executionId: "exec-1",
          chunks: "office-output\n",
          nextCursor: 1,
          truncated: false,
        };
        receipt = { status: "passed", exitCode: 0 };
      } else if (request.operation === "workspace.process.cancel") {
        receipt = { status: "cancelled" };
      }
      setTimeout(
        () =>
          results.set(request.requestId, {
            protocolVersion: 1,
            requestId: request.requestId,
            status: "succeeded",
            summary: "fixture",
            data,
            ...(receipt ? { receipt } : {}),
          }),
        0,
      );
    },
    getResult(_grantId, requestId) {
      return results.get(requestId);
    },
  };
}

test("OpenCode ACP routes fs and terminal requests through Office", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "opencode-office-"));
  const bridge = officeWorkspaceBridge();
  const artifacts = [];
  const events = [];
  const adapter = createOpenCodeAcpAdapter({
    warm: false,
    executablePath: process.execPath,
    acpArgs: ["-e", officeProgram()],
    workspaceRoot: workspace,
    promptTimeoutMs: 10_000,
  });
  let started;
  try {
    started = await adapter.startRun(
      {
        input: { text: "office" },
        execution: { permissionMode: "full_access" },
        officeWorkspace: {
          grantId: "grant-office",
          scopes: ["workspace.read", "workspace.write", "process.execute"],
          virtualCwd: "/office-workspace",
        },
      },
      {
        workspaceBridge: bridge,
        emit: (event) => events.push(event),
        publishArtifact: (artifact) => artifacts.push(artifact),
      },
    );
    const deadline = Date.now() + 10_000;
    let result;
    do {
      result = await adapter.getRun(started.vendorRunId);
      if (result.status !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    } while (Date.now() < deadline);
    assert.equal(result.status, "succeeded", result.error);
    const init = JSON.parse(
      readFileSync(join(workspace, "acp-init.json"), "utf8"),
    );
    assert.deepEqual(init.params.clientCapabilities, {
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true,
    });
    const config = JSON.parse(init.config);
    assert.equal(config.tools.bash, false);
    assert.equal(config.tools.write, false);
    assert.equal(config.mcp.office.type, "local");
    assert.ok(config.mcp.office.command[1].endsWith("opencode-office-mcp.mjs"));
    const calls = JSON.parse(
      readFileSync(join(workspace, "acp-result.json"), "utf8"),
    );
    assert.equal(calls.read.result.content, "line2");
    assert.deepEqual(calls.write.result, {});
    assert.match(calls.output.result.output, /office-output/);
    assert.equal(calls.exit.result.exitCode, 0);
    assert.deepEqual(calls.release.result, {});
    assert.equal(
      bridge.requests.find((request) => request.operation === "workspace.write")
        ?.path,
      "b.txt",
    );
    assert.ok(
      bridge.requests.some(
        (request) =>
          request.operation === "workspace.process.start" &&
          request.command.includes("echo"),
      ),
    );
    assert.deepEqual(
      artifacts.map((artifact) => [artifact.name, artifact.bytes.toString()]),
      [["b.txt", "written"]],
    );
  } finally {
    if (started) await adapter.cancelRun(started.vendorRunId);
    rmSync(workspace, { recursive: true, force: true });
  }
});

const modelCatalogProgram = String.raw`
const { createInterface } = require("node:readline");
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ id: message.id, result: { protocolVersion: 1 } });
  if (message.method === "session/new") {
    return send({
      id: message.id,
      result: {
        sessionId: "catalog-session",
        configOptions: [{
          id: "model",
          category: "model",
          currentValue: "opencode-go/deepseek-v4.1-flash",
          options: [
            { value: "opencode-go/deepseek-v4.1-flash", name: "OpenCode Go/DeepSeek V4.1 Flash" },
            { value: "opencode-go/glm-5.3" }
          ]
        }]
      }
    });
  }
});
`;

test("OpenCode lists selectable models from ACP config options", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "opencode-models-"));
  const adapter = createOpenCodeAcpAdapter({
    warm: false,
    executablePath: process.execPath,
    acpArgs: ["-e", modelCatalogProgram],
    workspaceRoot: workspace,
  });
  try {
    assert.deepEqual(await adapter.listModels(), [
      {
        id: "opencode-go/deepseek-v4.1-flash",
        displayName: "OpenCode Go/DeepSeek V4.1 Flash",
        isDefault: true,
      },
      { id: "opencode-go/glm-5.3" },
    ]);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

const probeProgram = String.raw`
const { createInterface } = require("node:readline");
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { protocolVersion: 1, agentInfo: { name: "OpenCode", version: "1.19.6" } } });
  }
});
`;

test("OpenCode reports Go quota windows from its native usage API", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "opencode-usage-"));
  const adapter = createOpenCodeAcpAdapter({
    warm: false,
    executablePath: process.execPath,
    acpArgs: ["-e", probeProgram],
    workspaceRoot: workspace,
  });
  const originalFetch = globalThis.fetch;
  const originalAuth = process.env.OPENCODE_AUTH_CONTENT;
  process.env.OPENCODE_AUTH_CONTENT = JSON.stringify({
    "opencode-go": { type: "api", key: "test-only-not-a-real-key" },
  });
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "https://opencode.ai/zen/go/v1/usage");
    return new Response(
      JSON.stringify({
        usage: {
          rolling: { percent: 41, resetsAt: "2026-11-30T04:00:00.000Z" },
          weekly: { percent: 62, resetsAt: "2026-12-06T00:00:00.000Z" },
          monthly: { percent: 23 },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  try {
    const probe = await adapter.probe();
    assert.equal(probe.healthy, true);
    assert.equal(probe.capabilities.nativeAuth.state, "authenticated");
    assert.equal(probe.capabilities.nativeAuth.method, "api_key");
    assert.deepEqual(
      probe.capabilities.usageLimits.windows.map((window) => [
        window.kind,
        window.usedPercent,
      ]),
      [
        ["session", 41],
        ["weekly", 62],
        ["monthly", 23],
      ],
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalAuth === undefined) delete process.env.OPENCODE_AUTH_CONTENT;
    else process.env.OPENCODE_AUTH_CONTENT = originalAuth;
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("ACP model application prefers the native config response", () => {
  assert.deepEqual(
    configuredModel(
      {
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: "provider/native-model",
          },
        ],
      },
      model("provider/requested-model"),
    ),
    { provider: "provider", id: "native-model" },
  );
});

const modelRunProgram = String.raw`
const { writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
if (process.argv.includes("--model")) process.exit(3);
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    return send({ id: message.id, result: { protocolVersion: 1 } });
  }
  if (message.method === "session/new") {
    return send({
      id: message.id,
      result: {
        sessionId: "model-run-session",
        configOptions: [{ id: "model", category: "model", currentValue: "provider/requested-model", options: [{ value: "provider/requested-model" }] }]
      }
    });
  }
  if (message.method === "session/set_config_option") {
    writeFileSync("model-request.json", JSON.stringify(message.params));
    return send({
      id: message.id,
      result: { configOptions: [{ id: "model", category: "model", currentValue: "provider/native-model", options: [] }] }
    });
  }
  if (message.method === "session/prompt") {
    return send({ id: message.id, result: { stopReason: "end_turn" } });
  }
});
`;

test("OpenCode applies the requested model without an unsupported CLI flag", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "opencode-model-run-"));
  const adapter = createOpenCodeAcpAdapter({
    warm: false,
    executablePath: process.execPath,
    acpArgs: ["-e", modelRunProgram],
    workspaceRoot: workspace,
    promptTimeoutMs: 10_000,
  });
  let started;
  try {
    started = await adapter.startRun(
      {
        input: { text: "model run" },
        model: "provider/requested-model",
        execution: { permissionMode: "analysis" },
      },
      { emit: () => undefined },
    );
    const deadline = Date.now() + 10_000;
    let state;
    do {
      state = await adapter.getRun(started.vendorRunId);
      if (state.status !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    } while (Date.now() < deadline);
    assert.equal(state.status, "succeeded", state.error);
    assert.deepEqual(state.model, {
      provider: "provider",
      id: "native-model",
    });
    assert.deepEqual(
      JSON.parse(readFileSync(join(workspace, "model-request.json"), "utf8")),
      {
        sessionId: "model-run-session",
        configId: "model",
        value: "provider/requested-model",
      },
    );
  } finally {
    if (started) await adapter.cancelRun(started.vendorRunId);
    rmSync(workspace, { recursive: true, force: true });
  }
});
