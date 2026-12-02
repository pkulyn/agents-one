import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCodexAppServerAdapter } from "../src/adapters/codex-app-server.mjs";

const appServer = String.raw`
const { createInterface } = require("node:readline");
const send = frame => process.stdout.write(JSON.stringify(frame) + "\n");
const result = (id, value) => send({ id, result: value });
const notify = (method, params) => send({ method, params });
const session = "codex-office-session";
const turn = "codex-office-turn";
let office;
createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", async line => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") return result(id, { userAgent: "codex/fixture" });
  if (method === "thread/start") {
    if (params.sandbox !== "danger-full-access" || params.approvalPolicy !== "never")
      throw Error("Codex full access must use the native full sandbox");
    office = params.config?.mcp_servers?.office;
    if (!office?.env?.AGENTS_ONE_OFFICE_BRIDGE_URL) throw Error("missing Office MCP config");
    return result(id, { thread: { id: session, cwd: process.cwd() }, model: "fixture-model" });
  }
  if (method === "turn/start") {
    if (!params.input[0].text.includes("Office MCP tools")) throw Error("missing Office prompt");
    const response = await fetch(office.env.AGENTS_ONE_OFFICE_BRIDGE_URL + "/call", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agents-one-office-token": office.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN,
      },
      body: JSON.stringify({ action: "write", args: { path: "/office-workspace/codex.txt", content: "codex-office" } }),
    });
    if (!response.ok) throw Error("Office write failed");
    notify("item/agentMessage/delta", { threadId: session, turnId: turn, delta: "office written" });
    notify("item/started", { threadId: session, turnId: turn, item: { type: "mcpToolCall", id: "mcp-1", status: "inProgress" } });
    notify("item/completed", { threadId: session, turnId: turn, item: { type: "mcpToolCall", id: "mcp-1", status: "completed" } });
    notify("turn/completed", { threadId: session, turn: { id: turn, status: "completed" } });
    return result(id, { turn: { id: turn } });
  }
});
`;

test("Codex full_access uses Office MCP config and publishes Office writes", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "codex-office-"));
  const results = new Map();
  const writes = [];
  const workspaceBridge = {
    enqueue(_grantId, request) {
      writes.push(request);
      const data =
        request.operation === "workspace.read"
          ? { content: "codex-office", sha256: "a".repeat(64) }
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
  const events = [];
  const adapter = createCodexAppServerAdapter({
    executablePath: process.execPath,
    appServerArgs: ["-e", appServer],
    workspaceRoot: workspace,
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
        emit: (event) => events.push(event),
        publishArtifact: (artifact) => artifacts.push(artifact),
      },
    );
    const deadline = Date.now() + 5_000;
    let result;
    do {
      result = await adapter.getRun(started.vendorRunId);
      if (result.status !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    assert.equal(result.status, "succeeded", result.error);
    assert.equal(
      writes.find((item) => item.operation === "workspace.write").path,
      "codex.txt",
    );
    const tool = events.find((event) => event.type === "tool.completed");
    assert.equal(tool.data.tool.office, true);
    assert.deepEqual(
      artifacts.map((artifact) => [artifact.name, artifact.bytes.toString()]),
      [["codex.txt", "codex-office"]],
    );
  } finally {
    if (started) await adapter.cancelRun(started.vendorRunId);
    rmSync(workspace, { recursive: true, force: true });
  }
});
