import assert from "node:assert/strict";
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
        request.operation === "workspace.read"
          ? { content: "office-content", sha256: "a".repeat(64) }
          : request.operation === "workspace.list"
            ? { entries: [{ path: "docs/note.md", type: "file", size: 14 }] }
            : request.operation === "workspace.search"
              ? {
                  entries: [{ path: "docs/note.md", type: "file", size: 14 }],
                  ...(request.contentMatches
                    ? {
                        matches: [
                          {
                            path: "docs/note.md",
                            line: 1,
                            text: "office-content",
                          },
                        ],
                      }
                    : {}),
                }
              : request.operation === "workspace.write"
                ? { path: request.path, sha256: "b".repeat(64) }
                : request.operation === "workspace.process.start"
                  ? { executionId: "exec-1", nextCursor: 0 }
                  : request.operation === "workspace.process.output"
                    ? {
                        executionId: "exec-1",
                        chunks: "[stdout] office-pwd\n",
                        nextCursor: 1,
                      }
                    : {};
      const result = {
        protocolVersion: 1,
        requestId: request.requestId,
        status: "succeeded",
        summary: "fixture",
        data,
        ...(request.operation.startsWith("workspace.process.")
          ? {
              receipt: {
                executionId: "exec-1",
                grantId,
                runId: "run-1",
                operationId: request.requestId,
                executedByDeviceId: "office-device",
                workspaceId: "workspace-1",
                cwdAlias: ".",
                commandDigest: "c".repeat(64),
                startedAt: new Date().toISOString(),
                ...(request.operation === "workspace.process.output"
                  ? {
                      endedAt: new Date().toISOString(),
                      exitCode: 0,
                      status: "passed",
                    }
                  : { status: "running" }),
              },
            }
          : {}),
      };
      setTimeout(() => results.set(request.requestId, result), 0);
    },
    getResult(grantId, requestId) {
      return results.get(requestId);
    },
  };
}

test("Pi Office bridge maps virtual paths and executes through the Host queue", async () => {
  const queue = fakeQueue();
  const bridge = createPiOfficeBridge({
    workspaceBridge: queue,
    grantId: "grant-1",
    hostCwd: process.cwd(),
    officeRoot: `${process.cwd()}/separate-project`,
    scopes: ["workspace.read", "workspace.write", "process.execute"],
    token: "bridge-token",
  });
  const url = await bridge.listen();
  try {
    const call = async (action, args, token = "bridge-token") => {
      const response = await fetch(`${url}/call`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-agents-one-office-token": token,
        },
        body: JSON.stringify({ action, args }),
      });
      return { status: response.status, body: await response.json() };
    };
    assert.deepEqual(
      (await call("read", { path: "/office-workspace/docs/note.md" })).body,
      {
        data: "office-content",
      },
    );
    assert.deepEqual(
      (await call("list", { path: "/office-workspace" })).body.data.entries,
      [{ path: "docs/note.md", type: "file", size: 14 }],
    );
    assert.deepEqual(
      (
        await call("search", {
          path: "/office-workspace",
          query: "office",
          contentMatches: true,
          limit: 5,
        })
      ).body.data.matches,
      [{ path: "docs/note.md", line: 1, text: "office-content" }],
    );
    assert.equal(
      (await call("exists", { path: "/office-workspace/docs/note.md" })).body
        .data,
      true,
    );
    for (const path of [
      `${process.cwd()}/docs/note.md`,
      "C:/office-workspace/docs/note.md",
      `${process.cwd()}/separate-project/docs/note.md`,
    ]) {
      assert.equal((await call("read", { path })).status, 200);
      assert.equal(queue.requests.at(-1).path, "docs/note.md");
    }
    assert.equal(
      (await call("read", { path: "/office-workspace/../other" })).status,
      500,
    );
    const searchRequest = queue.requests.find(
      (request) => request.operation === "workspace.search",
    );
    assert.equal(searchRequest.path, ".");
    assert.equal(searchRequest.query, "office");
    assert.equal(searchRequest.contentMatches, true);
    assert.equal(searchRequest.limit, 5);
    assert.equal(
      (
        await call("write", {
          path: "/office-workspace/docs/note.md",
          content: "next",
        })
      ).status,
      200,
    );
    const exec = async (args, token = "bridge-token") => {
      const response = await fetch(`${url}/exec`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-agents-one-office-token": token,
        },
        body: JSON.stringify({ args }),
      });
      const text = await response.text();
      const frames = text
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      return { status: response.status, frames };
    };
    const processResult = await exec({
      command: "pwd",
      cwd: "/office-workspace",
      timeout: 5,
    });
    assert.equal(processResult.status, 200);
    assert.match(
      processResult.frames
        .filter((frame) => frame.type === "data")
        .map((frame) => frame.data)
        .join(""),
      /office-pwd/,
    );
    assert.equal(
      processResult.frames.find((frame) => frame.type === "exit")?.exitCode,
      0,
    );
    assert.equal(
      (await call("read", { path: "/office-workspace/docs/note.md" }, "wrong"))
        .status,
      401,
    );
  } finally {
    await bridge.close();
  }
});

test("Pi Office bridge rejects path escape and unauthorized process action", async () => {
  const bridge = createPiOfficeBridge({
    workspaceBridge: fakeQueue(),
    grantId: "grant-1",
    hostCwd: process.cwd(),
    scopes: ["workspace.read"],
    token: "bridge-token",
  });
  const url = await bridge.listen();
  try {
    const call = async (action, args) => {
      const response = await fetch(`${url}/call`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-agents-one-office-token": "bridge-token",
        },
        body: JSON.stringify({ action, args }),
      });
      return { status: response.status, body: await response.json() };
    };
    assert.equal((await call("read", { path: "/outside/file" })).status, 500);
    const exec = await fetch(`${url}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agents-one-office-token": "bridge-token",
      },
      body: JSON.stringify({
        args: { command: "pwd", cwd: "." },
      }),
    });
    assert.equal(exec.status, 403);
  } finally {
    await bridge.close();
  }
});
