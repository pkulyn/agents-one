import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createPiOfficeBridge } from "../src/adapters/pi-office-bridge.mjs";

function fakeQueue() {
  const results = new Map();
  const requests = [];
  return {
    requests,
    enqueue(grantId, request) {
      requests.push(request);
      const data =
        request.operation === "workspace.search"
          ? {
              entries: [{ path: "docs/note.md", type: "file", size: 14 }],
              ...(request.contentMatches
                ? {
                    matches: [
                      {
                        path: "docs/note.md",
                        line: 2,
                        text: "const needle = 1;",
                      },
                    ],
                  }
                : {}),
            }
          : request.operation === "workspace.list"
            ? { entries: [{ path: "docs/note.md", type: "file", size: 14 }] }
            : {};
      const result = {
        protocolVersion: 1,
        requestId: request.requestId,
        status: "succeeded",
        summary: "fixture",
        data,
      };
      setTimeout(() => results.set(request.requestId, result), 0);
    },
    getResult(_grantId, requestId) {
      return results.get(requestId);
    },
  };
}

test("Office Pi extension registers grep/find and sends searches through the bridge", async () => {
  const queue = fakeQueue();
  const bridge = createPiOfficeBridge({
    workspaceBridge: queue,
    grantId: "grant-1",
    hostCwd: process.cwd(),
    scopes: ["workspace.read"],
    token: "bridge-token",
  });
  const url = await bridge.listen();
  const delivered = [];
  const deliveryServer = createServer((request, response) => {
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
          route: "office",
          name: "note.md",
          path: "D:/Demo/docs/note.md",
          size: 14,
          sha256: "b".repeat(64),
        }),
      );
    });
  });
  await new Promise((resolve) =>
    deliveryServer.listen(0, "127.0.0.1", resolve),
  );
  const deliveryAddress = deliveryServer.address();
  const previous = {
    url: process.env.AGENTS_ONE_OFFICE_BRIDGE_URL,
    token: process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN,
    cwd: process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD,
    deliveryUrl: process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL,
    deliveryToken: process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN,
  };
  process.env.AGENTS_ONE_OFFICE_BRIDGE_URL = url;
  process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN = bridge.token;
  process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD = "/office-workspace";
  process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL = `http://127.0.0.1:${deliveryAddress.port}`;
  process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN = "delivery-token";
  try {
    const module = await import(
      `../src/adapters/pi-office-workspace.mjs?test=${Date.now()}`
    );
    const tools = new Map();
    let beforeAgentStart;
    module.default({
      registerTool: (tool) => tools.set(tool.name, tool),
      on: (event, handler) => {
        if (event === "before_agent_start") beforeAgentStart = handler;
      },
    });
    assert.deepEqual([...tools.keys()].sort(), [
      "bash",
      "deliver_file",
      "edit",
      "find",
      "grep",
      "ls",
      "read",
      "write",
    ]);
    const listed = await tools
      .get("ls")
      .execute("list-1", { path: "." }, undefined);
    assert.match(listed.content[0].text, /note\.md/);
    assert.equal(
      queue.requests.filter((request) => request.operation === "workspace.list")
        .length,
      1,
    );
    const grep = await tools
      .get("grep")
      .execute(
        "grep-1",
        { pattern: "needle", path: "/office-workspace", glob: "*.md" },
        undefined,
      );
    assert.equal(grep.content[0].text, "docs/note.md:2: const needle = 1;");
    const grepCall = queue.requests.find(
      (request) => request.query === "needle",
    );
    assert.equal(grepCall.path, ".");
    assert.equal(grepCall.glob, "*.md");
    assert.equal(grepCall.regex, true);
    assert.equal(grepCall.contentMatches, true);

    const find = await tools
      .get("find")
      .execute("find-1", { pattern: "*.md", path: "." }, undefined, undefined, {
        cwd: process.cwd(),
      });
    assert.equal(find.content[0].text, "docs/note.md");
    assert.ok(
      queue.requests.some(
        (request) => request.glob === "*.md" && request.query === undefined,
      ),
    );

    const prompt = await beforeAgentStart({
      systemPrompt: `Current working directory: ${process.cwd()}`,
    });
    assert.match(
      prompt.systemPrompt,
      /Current working directory: \/office-workspace/,
    );
    assert.match(prompt.systemPrompt, /alias for the Office project root/);

    const delivery = await tools
      .get("deliver_file")
      .execute(
        "deliver-1",
        { path: "/office-workspace/docs/note.md", label: "交付.md" },
        undefined,
      );
    assert.match(delivery.content[0].text, /已回传/);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].token, "delivery-token");
    assert.deepEqual(delivered[0].body, {
      path: "/office-workspace/docs/note.md",
      label: "交付.md",
    });
  } finally {
    await bridge.close();
    await new Promise((resolve) => deliveryServer.close(resolve));
    if (previous.deliveryUrl === undefined)
      delete process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL;
    else process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL = previous.deliveryUrl;
    if (previous.deliveryToken === undefined)
      delete process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN;
    else process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN = previous.deliveryToken;
    if (previous.url === undefined)
      delete process.env.AGENTS_ONE_OFFICE_BRIDGE_URL;
    else process.env.AGENTS_ONE_OFFICE_BRIDGE_URL = previous.url;
    if (previous.token === undefined)
      delete process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN;
    else process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN = previous.token;
    if (previous.cwd === undefined)
      delete process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD;
    else process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD = previous.cwd;
  }
});
