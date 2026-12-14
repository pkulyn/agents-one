import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const script = fileURLToPath(
  new URL("../src/adapters/opencode-office-mcp.mjs", import.meta.url),
);

function startMcp(env) {
  const child = spawn(process.execPath, [script], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  let buffer = "";
  const frames = [];
  const waiters = [];
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const frame = JSON.parse(line);
      frames.push(frame);
      const index = waiters.findIndex((waiter) => waiter.id === frame.id);
      if (index >= 0) waiters.splice(index, 1)[0].resolve(frame);
    }
  });
  let nextId = 1;
  return {
    child,
    frames,
    request(message) {
      const id = nextId++;
      return new Promise((resolve) => {
        waiters.push({ id, resolve });
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id, ...message })}\n`,
        );
      });
    },
    close() {
      child.kill();
    },
  };
}

test("delivery-only MCP exposes deliver_file and publishes through the bridge", async () => {
  const delivered = [];
  const delivery = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      delivered.push({
        token: request.headers["x-agents-one-delivery-token"],
        body: JSON.parse(raw),
      });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          delivered: true,
          route: "host",
          id: "artifact_1",
          name: "report.md",
          path: "/host/report.md",
          size: 10,
          sha256: "c".repeat(64),
        }),
      );
    });
  });
  await new Promise((resolve) => delivery.listen(0, "127.0.0.1", resolve));
  const address = delivery.address();
  const mcp = startMcp({
    AGENTS_ONE_OFFICE_BRIDGE_URL: "",
    AGENTS_ONE_OFFICE_BRIDGE_TOKEN: "",
    AGENTS_ONE_DELIVERY_BRIDGE_URL: `http://127.0.0.1:${address.port}`,
    AGENTS_ONE_DELIVERY_BRIDGE_TOKEN: "delivery-token",
  });
  try {
    await mcp.request({
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {} },
    });
    const listed = await mcp.request({ method: "tools/list", params: {} });
    assert.deepEqual(
      listed.result.tools.map((tool) => tool.name),
      ["deliver_file"],
    );
    assert.equal(listed.result.tools[0].annotations.readOnlyHint, true);

    const called = await mcp.request({
      method: "tools/call",
      params: {
        name: "deliver_file",
        arguments: { path: "/host/report.md", label: "report.md" },
      },
    });
    assert.match(called.result.content[0].text, /已回传/);
    assert.equal(called.result.isError, undefined);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].token, "delivery-token");
    assert.deepEqual(delivered[0].body, {
      path: "/host/report.md",
      label: "report.md",
    });

    const unknown = await mcp.request({
      method: "tools/call",
      params: { name: "read", arguments: { path: "a.md" } },
    });
    assert.equal(unknown.result.isError, true);
  } finally {
    mcp.close();
    await new Promise((resolve) => delivery.close(resolve));
  }
});
