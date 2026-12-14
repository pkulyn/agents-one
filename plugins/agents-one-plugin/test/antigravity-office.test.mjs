import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createAntigravityAcpAdapter as createAdapter } from "../src/adapters/antigravity-acp.mjs";
import { trackAdapters } from "./helpers/track-adapters.mjs";

const { factory: createAntigravityAcpAdapter, disposeAll } =
  trackAdapters(createAdapter);
after(disposeAll);

const program = String.raw`
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const send = frame => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const result = (id, value) => send({ id, result: value });
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", async line => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return result(message.id, { protocolVersion: 1 });
  if (message.method === "session/new") {
    fs.writeFileSync("antigravity-session.json", JSON.stringify(message.params));
    const server = message.params.mcpServers?.[0];
    const env = Object.fromEntries((server?.env || []).map(item => [item.name, item.value]));
    if (!env.AGENTS_ONE_OFFICE_BRIDGE_URL) throw Error("missing Office MCP");
    const response = await fetch(env.AGENTS_ONE_OFFICE_BRIDGE_URL + "/call", {
      method: "POST",
      headers: { "content-type": "application/json", "x-agents-one-office-token": env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN },
      body: JSON.stringify({ action: "write", args: { path: "/office-workspace/antigravity.txt", content: "antigravity-office" } }),
    });
    if (!response.ok) throw Error("Office write failed");
    return result(message.id, { sessionId: "agy-office-session" });
  }
  if (message.method === "session/prompt") {
    send({ method: "session/update", params: { sessionId: "agy-office-session", update: { sessionUpdate: "tool_call", toolCallId: "mcp-1", title: "Run mcp_office_write", kind: "other", status: "completed" } } });
    send({ method: "session/update", params: { sessionId: "agy-office-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "已生成文档。\n[交付物]\n路径：/office-workspace/declared.md\n变更摘要：declared" } } } });
    return result(message.id, { stopReason: "end_turn" });
  }
});
`;

test("Antigravity injects Office MCP into the ACP session and publishes writes", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "antigravity-office-"));
  const results = new Map();
  const writes = [];
  const workspaceBridge = {
    enqueue(_grantId, request) {
      writes.push(request);
      const data =
        request.operation === "workspace.read"
          ? {
              content:
                request.encoding === "base64"
                  ? Buffer.from("antigravity-office", "utf8").toString("base64")
                  : "antigravity-office",
              sha256: "a".repeat(64),
              absolutePath: `/office-workspace/${request.path}`,
            }
          : request.operation === "workspace.write"
            ? { path: request.path, sha256: "b".repeat(64) }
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
  const artifacts = [];
  const adapter = createAntigravityAcpAdapter({
    warm: false,
    executablePath: process.execPath,
    executableArgs: ["-e", program],
    workspaceRoot: workspace,
    promptTimeoutMs: 10_000,
    allowWorkspaceWrites: true,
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
        workspaceBridge,
        emit: () => undefined,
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
    const session = JSON.parse(
      readFileSync(join(workspace, "antigravity-session.json"), "utf8"),
    );
    assert.equal(session.mcpServers[0].name, "office");
    assert.equal(session.mcpServers[0].type, "stdio");
    assert.equal(
      writes.find((request) => request.operation === "workspace.write").path,
      "antigravity.txt",
    );
    assert.deepEqual(
      artifacts.map((artifact) => [artifact.name, artifact.bytes.toString()]),
      [
        ["antigravity.txt", "antigravity-office"],
        ["declared.md", "antigravity-office"],
      ],
    );
  } finally {
    if (started) await adapter.cancelRun(started.vendorRunId);
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("ACP delivery-only servers and unrelated native tools are not Office grants", async () => {
  const { markOfficeTool } = await import("../src/adapters/opencode-acp.mjs");
  const run = {};
  for (const [title, granted, expected] of [
    ["Run mcp_office_write", false, false],
    ["Run update_steps", true, false],
    ["news On Web", true, false],
    ["Run mcp_office_write", true, true],
  ]) {
    const tool = { callId: "test" };
    markOfficeTool(run, { title }, tool, granted);
    assert.equal(!!tool.office, expected);
  }
  const result = { callId: "test" };
  markOfficeTool(run, {}, result, true);
  assert.equal(result.office, true);
});
