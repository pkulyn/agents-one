import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { after } from "node:test";
import { createPiRpcAdapter } from "../src/adapters/pi-rpc.mjs";
import { resolvePiToolPath } from "../src/adapters/pi-workspace-policy.mjs";

const nativeSession = "pi-native-fixture-id";
const server = String.raw`
const { createInterface } = require("node:readline");
const { writeFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(1);
const value = name => args[args.indexOf(name) + 1];
if (args.includes("auth")) {
  process.stdout.write(JSON.stringify({ status: "ready", provider: value("--provider"), authType: "api_key" }));
  process.exit(0);
}
if (process.env.AGENTS_ONE_TEST_SPAWN_LOG) require("fs").appendFileSync(process.env.AGENTS_ONE_TEST_SPAWN_LOG, "spawn\n");
const send = frame => process.stdout.write(JSON.stringify(frame) + "\n");
const response = (req, data) => send({ id: req.id, type: "response", command: req.type, success: true, data });
const sessionId = "pi-native-fixture-id";
let thought = "";
const resume = args.includes("--session");
const office = Boolean(process.env.AGENTS_ONE_OFFICE_BRIDGE_URL);
const fullAccess = process.env.AGENTS_ONE_PI_MODE === "full_access";
if (!args.some(x => x.includes("pi-web-search.mjs")) || ((office || !fullAccess) && !value("--tools").includes("web_search"))) throw Error("missing web search");
if (office) {
  if (!args.includes("--no-builtin-tools") || !value("--extension").includes("pi-office-workspace")) throw Error("missing Office extension");
} else if (!fullAccess && (!args.includes("--no-extensions") || !value("--extension").includes("pi-workspace-policy"))) throw Error("missing policy");
if (resume && !existsSync(value("--session"))) throw Error("missing native session file");
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", async line => {
  const request = JSON.parse(line);
  if (typeof request.id !== "string") throw Error("Pi request id must be string");
  switch (request.type) {
    case "get_commands":
      response(request, { commands: args.includes("missing-policy") ? [] : [
        { name: "agents-one-host-policy", source: "extension" },
      ] });
      break;
    case "get_state":
      response(request, { sessionId, model: { id: "fixture-model", provider: "fixture" }, thinkingLevel: thought || "low" });
      break;
    case "get_available_models":
      response(request, { models: [{ id: "fixture-model", provider: "fixture", name: "Fixture Model", thinkingLevelMap: { off: null, low: "low", high: "high" } }] });
      break;
    case "set_thinking_level":
      thought = request.level;
      response(request, {});
      break;
    case "get_session_stats":
      response(request, { contextUsage: { tokens: 100, contextWindow: 1000, percent: 10 } });
      break;
    case "prompt": {
      response(request, {});
      if (request.message === "office") {
        const bridge = process.env.AGENTS_ONE_OFFICE_BRIDGE_URL;
        const token = process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN;
        const call = async (action, args) => {
          const res = await fetch(bridge + "/call", {
            method: "POST",
            headers: { "content-type": "application/json", "x-agents-one-office-token": token },
            body: JSON.stringify({ action, args }),
          });
          if (!res.ok) throw Error("Office bridge call failed: " + await res.text());
          return res.json();
        };
        send({ type: "tool_execution_start", toolCallId: "office-writer", toolName: "write", args: { path: "/office-workspace/docs/note.md" } });
        const written = await call("write", { path: "/office-workspace/docs/note.md", content: "office-updated" });
        if (written.data !== null) throw Error("unexpected write data");
        const read = await call("read", { path: "/office-workspace/docs/note.md" });
        send({ type: "tool_execution_end", toolCallId: "office-writer", toolName: "write", isError: false });
        send({ type: "tool_execution_start", toolCallId: "delivery", toolName: "deliver_file", args: { path: "generated.txt" } });
        send({ type: "tool_execution_end", toolCallId: "delivery", toolName: "deliver_file", isError: false });
        send({ type: "tool_execution_start", toolCallId: "office-bash", toolName: "bash", args: { command: "pwd" } });
        send({ type: "tool_execution_update", toolCallId: "office-bash", toolName: "bash", args: { command: "pwd" }, partialResult: "[stdout] office output stream" });
        send({ type: "tool_execution_end", toolCallId: "office-bash", toolName: "bash", isError: false });
        send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: read.data + "\n[交付物]\n路径：/office-workspace/generated.txt\nSHA-256：0f9be292fd5be45b7d3340a7684500aed6be4a10bfe7bbbca9bd65139215d6da\n来源机器：Office\n变更摘要：bash 生成" } });
        send({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop", usage: { input: 5, output: 3, totalTokens: 8 } }] });
        break;
      }
      if (request.message === "progress" || request.message === "progress-only") {
        send({ type: "message_start", message: { role: "assistant" } });
        send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "正在核对" } });
        send({ type: "message_end", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "text", text: "正在核对" }, { type: "toolCall" }] } });
        if (request.message === "progress") {
          send({ type: "message_start", message: { role: "assistant" } });
          send({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "已核对" }] } });
        }
        send({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] });
        break;
      }
      // A continuation turn is identified by its message so a warm process
      // reused from the first turn answers like a resumed session.
      const continuation = resume || request.message === "continue";
      const output = (request.message === "pending" ? "waiting" : continuation ? "续聊" : "你好") + (thought ? ":" + thought : "");
      send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: output } });
      if (request.message === "pending") break;
      if (request.message === "write") {
        if (value("--tools").includes("bash") || !value("--tools").includes("write")) throw Error("incorrect write authority");
        const args = { path: "output.txt" };
        send({ type: "tool_execution_start", toolCallId: "writer", toolName: "write", args });
        writeFileSync(args.path, "fixture artifact");
        send({ type: "tool_execution_end", toolCallId: "writer", toolName: "write", isError: false });
      }
      writeFileSync(join(value("--session-dir"), "fixture_" + sessionId + ".jsonl"), "{}");
      send({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "思考完成" } });
      send({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop", usage: { input: 5, output: 3, totalTokens: 8 } }] });
      break;
    }
    case "abort":
      response(request, {});
      break;
  }
});
`;

const createdAdapters = [];
after(async () => {
  for (const adapter of createdAdapters) await adapter.dispose?.();
});

function fixture(missingPolicy = false) {
  const base = mkdtempSync(join(tmpdir(), "agents-one-pi-host-"));
  const workspaceRoot = join(base, "workspace");
  mkdirSync(workspaceRoot);
  const adapter = createPiRpcAdapter({
    executablePath: process.execPath,
    executableArgs: [
      "-e",
      server,
      "--",
      ...(missingPolicy ? ["missing-policy"] : []),
    ],
    workspaceRoot,
    sessionDirectory: join(base, "sessions"),
    allowedEnv: ["AGENTS_ONE_TEST_SPAWN_LOG"],
  });
  createdAdapters.push(adapter);
  const events = [];
  const artifacts = [];
  return {
    workspaceRoot,
    adapter,
    events,
    artifacts,
    start(text, mode = "analysis", sessionId, thinkingLevel) {
      return adapter.startRun(
        {
          input: { text },
          sessionId,
          ...(thinkingLevel ? { thinkingLevel } : {}),
          execution: { permissionMode: mode },
        },
        {
          emit: (event) => events.push(event),
          publishArtifact: (artifact) => artifacts.push(artifact),
        },
      );
    },
  };
}

async function waitFor({ adapter }, id, predicate) {
  for (let n = 0; n < 200; n++) {
    const result = await adapter.getRun(id);
    if (predicate(result)) return result;
    await delay(10);
  }
  assert.fail("Pi did not reach the expected run state");
}

test("Pi RPC discovers its policy and continues the same workspace session", async () => {
  const f = fixture();
  const probe = await f.adapter.probe();
  assert.equal(probe.healthy, true);
  assert.equal(probe.capabilities.nativeAuth.state, "authenticated");
  assert.equal(probe.capabilities.nativeAuth.method, "api_key");
  assert.deepEqual(await f.adapter.listModels(), [
    {
      id: "fixture/fixture-model",
      provider: "fixture",
      displayName: "Fixture Model",
      reasoningEfforts: ["low", "high"],
      isDefault: true,
    },
  ]);
  const started = await f.start("read");
  const first = await waitFor(
    f,
    started.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(first.status, "succeeded", first.error);
  assert.equal(first.sessionId, nativeSession);
  assert.equal(first.output, "你好");
  assert.equal(first.model.provider, "fixture");
  assert.equal(first.model.effectiveThinkingLevel, "low");
  const resumed = await f.start("continue", "analysis", first.sessionId);
  const second = await waitFor(
    f,
    resumed.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(second.status, "succeeded", second.error);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.output, "续聊");
  assert.equal(
    resolvePiToolPath(f.workspaceRoot, ["write"], "write", {
      path: "../other",
    }),
    undefined,
  );
  assert.equal(
    resolvePiToolPath(f.workspaceRoot, ["read"], "write", { path: "within" }),
    undefined,
  );
});

test("Pi applies the selected thinking level from model metadata", async () => {
  const f = fixture();
  const started = await f.start("read", "analysis", undefined, "high");
  const completed = await waitFor(
    f,
    started.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(completed.status, "succeeded", completed.error);
  assert.equal(completed.output, "你好:high");
  assert.equal(completed.model.effectiveThinkingLevel, "high");
});

test("Pi gates prompting on its policy, publishes confirmed writes and cancels an active turn", async () => {
  const missing = fixture(true);
  const denied = await missing.start("write", "safe_write");
  const stopped = await waitFor(
    missing,
    denied.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.match(stopped.error, /did not load the Host workspace policy/);
  assert.equal(missing.events.length, 0);

  const f = fixture();
  const started = await f.start("write", "safe_write");
  const ok = await waitFor(
    f,
    started.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(ok.status, "succeeded", ok.error);
  assert.deepEqual(
    f.artifacts.map((artifact) => [artifact.name, artifact.bytes.toString()]),
    [["output.txt", "fixture artifact"]],
  );
  // Pi must present reasoning, tool execution and usage exactly like the
  // OpenCode pilot does, so the desktop trace stays consistent per runtime.
  assert.deepEqual(
    f.events.map((x) => x.type),
    [
      "assistant.delta",
      "tool.started",
      "tool.completed",
      "reasoning.summary",
      "assistant.completed",
    ],
  );
  const toolStarted = f.events.find((x) => x.type === "tool.started");
  assert.equal(toolStarted.data.tool.inputSummary, '{"path":"output.txt"}');
  const reasoning = f.events.find((x) => x.type === "reasoning.summary");
  assert.equal(reasoning.data.reasoningSummary, "思考完成");
  const message = f.events.find((x) => x.type === "assistant.completed");
  assert.deepEqual(message.data.usage, {
    inputTokens: 5,
    outputTokens: 3,
    totalTokens: 8,
    contextUsedTokens: 100,
    contextWindowTokens: 1000,
  });
  const pending = await f.start("pending");
  await waitFor(f, pending.vendorRunId, (x) => x.output === "waiting");
  assert.equal(await f.adapter.cancelRun(pending.vendorRunId), true);
  assert.equal(
    (await f.adapter.getRun(pending.vendorRunId)).status,
    "cancelled",
  );
});

function officeQueue() {
  const results = new Map();
  const writes = [];
  return {
    writes,
    enqueue(grantId, request) {
      const fixtureContent =
        request.path === "generated.txt"
          ? "generated-by-bash"
          : "office-updated";
      const data =
        request.operation === "workspace.read"
          ? request.path === "generated.txt"
            ? {
                content:
                  request.encoding === "base64"
                    ? Buffer.from(fixtureContent, "utf8").toString("base64")
                    : fixtureContent,
                sha256:
                  "0f9be292fd5be45b7d3340a7684500aed6be4a10bfe7bbbca9bd65139215d6da",
              }
            : {
                content:
                  request.encoding === "base64"
                    ? Buffer.from(fixtureContent, "utf8").toString("base64")
                    : fixtureContent,
                sha256: "duplicate-check",
              }
          : request.operation === "workspace.write"
            ? (writes.push(request), { path: request.path })
            : request.operation === "workspace.list"
              ? { entries: [] }
              : {};
      setTimeout(
        () =>
          results.set(request.requestId, {
            protocolVersion: 1,
            requestId: request.requestId,
            status: "succeeded",
            summary: "fixture",
            data,
          }),
        0,
      );
    },
    getResult(_grantId, requestId) {
      return results.get(requestId);
    },
  };
}

test("Pi full_access routes file tools through the Office workspace queue", async () => {
  const f = fixture();
  const workspaceBridge = officeQueue();
  const started = await f.adapter.startRun(
    {
      input: { text: "office" },
      execution: { permissionMode: "full_access" },
      officeWorkspace: {
        grantId: "grant-1",
        scopes: ["workspace.read", "workspace.write", "process.execute"],
      },
    },
    {
      emit: (event) => f.events.push(event),
      publishArtifact: (artifact) => f.artifacts.push(artifact),
      workspaceBridge,
    },
  );
  const finished = await waitFor(
    f,
    started.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(finished.status, "succeeded", finished.error);
  assert.match(finished.output, /^office-updated\n\[交付物\]/);
  assert.ok(
    f.events.some(
      (event) =>
        event.type === "progress" &&
        /office output stream/.test(JSON.stringify(event.data)),
    ),
  );
  const bashCompleted = f.events.find(
    (event) =>
      event.type === "tool.completed" && event.data.tool.name === "bash",
  );
  assert.equal(
    bashCompleted?.data.tool.outputSummary,
    "[stdout] office output stream",
  );
  assert.equal(bashCompleted?.data.tool.office, true);
  assert.deepEqual(
    f.events
      .filter((e) => e.data?.tool?.name === "deliver_file")
      .map((e) => e.type),
    ["tool.started", "tool.completed"],
  );
  assert.equal(workspaceBridge.writes.length, 1);
  assert.equal(workspaceBridge.writes[0].path, "docs/note.md");
  assert.equal(workspaceBridge.writes[0].content, "office-updated");
  assert.deepEqual(
    f.artifacts.map((artifact) => [
      artifact.name,
      artifact.mime,
      artifact.bytes.toString(),
      artifact.sha256,
    ]),
    [
      ["docs/note.md", "text/markdown", "office-updated", undefined],
      [
        "generated.txt",
        "text/plain",
        "generated-by-bash",
        "0f9be292fd5be45b7d3340a7684500aed6be4a10bfe7bbbca9bd65139215d6da",
      ],
    ],
  );
});

test("Pi full_access runs natively without an Office Grant", async () => {
  const f = fixture();
  const started = await f.adapter.startRun(
    {
      input: { text: "native full" },
      execution: { permissionMode: "full_access" },
    },
    { emit: (event) => f.events.push(event) },
  );
  const finished = await waitFor(
    f,
    started.vendorRunId,
    (x) => x.status !== "running",
  );
  assert.equal(finished.status, "succeeded", finished.error);
  const completed = f.events.find(
    (event) => event.type === "assistant.completed",
  );
  assert.equal(completed?.data?.usage?.contextWindowTokens, 1000);
});

for (const [prompt, final] of [
  ["progress", "已核对"],
  ["progress-only", ""],
]) {
  test(`Pi keeps ${prompt} commentary separate from the final answer`, async () => {
    const f = fixture();
    const started = await f.start(prompt);
    const finished = await waitFor(
      f,
      started.vendorRunId,
      (run) => run.status !== "running",
    );
    assert.equal(finished.output || "", final);
    assert.deepEqual(
      f.events
        .filter((event) => event.data?.code === "assistant_progress")
        .map((event) => event.data.text),
      ["正在核对"],
    );
    assert.equal(
      f.events.find((event) => event.type === "assistant.completed")?.data
        .text || "",
      final,
    );
  });
}

test("Pi reuses a warm native process for a continuation turn", async () => {
  const log = join(
    mkdtempSync(join(tmpdir(), "agents-one-pi-spawns-")),
    "spawns.log",
  );
  process.env.AGENTS_ONE_TEST_SPAWN_LOG = log;
  const f = fixture();
  try {
    const started = await f.start("read");
    const first = await waitFor(
      f,
      started.vendorRunId,
      (x) => x.status !== "running",
    );
    assert.equal(first.status, "succeeded", first.error);
    const resumed = await f.start("continue", "analysis", first.sessionId);
    const second = await waitFor(
      f,
      resumed.vendorRunId,
      (x) => x.status !== "running",
    );
    assert.equal(second.status, "succeeded", second.error);
    assert.equal(second.sessionId, first.sessionId);
    const spawns = readFileSync(log, "utf8").trim().split("\n").length;
    assert.equal(spawns, 1, "the continuation must reuse the warm process");

    // A different native session must never reuse another session's process.
    const other = await f.start("read");
    await waitFor(f, other.vendorRunId, (x) => x.status !== "running");
    const afterNewSession = readFileSync(log, "utf8").trim().split("\n").length;
    assert.equal(afterNewSession, 2);
  } finally {
    delete process.env.AGENTS_ONE_TEST_SPAWN_LOG;
  }
});
