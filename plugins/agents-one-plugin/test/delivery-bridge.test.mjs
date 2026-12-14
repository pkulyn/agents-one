import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  artifactMimeForPath,
  createDeliveryBridge,
  officeRelativePath,
} from "../src/adapters/delivery-bridge.mjs";

function post(url, token, body) {
  return fetch(`${url}/deliver`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agents-one-delivery-token": token,
    },
    body: JSON.stringify(body),
  });
}

function officeFixture() {
  const calls = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const body = JSON.parse(raw || "{}");
      calls.push(body);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          data: {
            path: body.args.path,
            absolutePath: `D:/Projects/Demo/${body.args.path}`,
            name: body.args.path.split("/").at(-1),
            size: 12,
            sha256: "a".repeat(64),
          },
        }),
      );
    });
  });
  return { server, calls };
}

test("delivers an execution-host file as a published artifact once", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-host-"));
  const path = join(root, "report.md");
  writeFileSync(path, "# report\n", "utf8");
  const published = [];
  const bridge = createDeliveryBridge({
    hostWorkspace: root,
    publishArtifact: async (input) => {
      published.push(input);
      return { id: "artifact_1" };
    },
  });
  const url = await bridge.listen();
  try {
    const response = await post(url, bridge.token, { path });
    assert.equal(response.status, 200);
    const receipt = await response.json();
    assert.equal(receipt.route, "host");
    assert.equal(receipt.id, "artifact_1");
    assert.equal(receipt.size, 9);
    assert.equal(
      receipt.sha256,
      createHash("sha256").update("# report\n").digest("hex"),
    );
    assert.equal(published.length, 1);
    assert.equal(published[0].name, "report.md");
    assert.equal(published[0].mime, "text/markdown");

    const again = await post(url, bridge.token, { path });
    assert.equal((await again.json()).id, "artifact_1");
    assert.equal(published.length, 1, "identical retries must not duplicate");
    bridge.unbind();
    assert.equal((await post(url, bridge.token, { path })).status, 409);
    bridge.bind({
      hostWorkspace: root,
      publishArtifact: async () => ({ id: "second-turn" }),
    });
    assert.equal(
      (await (await post(url, bridge.token, { path })).json()).id,
      "second-turn",
    );
    assert.equal(
      published.length,
      1,
      "the old publisher is no longer callable",
    );
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects a missing token and a missing file", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-missing-"));
  const bridge = createDeliveryBridge({
    hostWorkspace: root,
    publishArtifact: async () => ({ id: "artifact_1" }),
  });
  const url = await bridge.listen();
  try {
    const unauthorized = await fetch(`${url}/deliver`, {
      method: "POST",
      body: JSON.stringify({ path: "x.md" }),
    });
    assert.equal(unauthorized.status, 401);
    const missing = await post(url, bridge.token, {
      path: join(root, "absent.md"),
    });
    assert.equal(missing.status, 500);
    assert.match(
      (await missing.json()).error,
      /not found on the execution host/,
    );
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("routes Office project paths to the desktop delivery operation", async () => {
  const fixture = officeFixture();
  await new Promise((resolve) =>
    fixture.server.listen(0, "127.0.0.1", resolve),
  );
  const address = fixture.server.address();
  const office = {
    url: `http://127.0.0.1:${address.port}`,
    token: "office-token",
    virtualCwd: "/office-workspace",
    rootPath: "D:/Projects/Demo",
  };
  const published = [];
  const bridge = createDeliveryBridge({
    hostWorkspace: "D:/HostWorkspace",
    office,
    publishArtifact: async (input) => {
      published.push(input);
      return { id: "artifact_unused" };
    },
  });
  const url = await bridge.listen();
  try {
    const virtual = await post(url, bridge.token, {
      path: "D:/Projects/Demo/docs/plan.md",
    });
    assert.equal(virtual.status, 200);
    const receipt = await virtual.json();
    assert.equal(receipt.route, "office");
    assert.equal(receipt.path, "D:/Projects/Demo/docs/plan.md");
    assert.equal(receipt.sha256, "a".repeat(64));
    assert.equal(fixture.calls[0].action, "deliver");
    assert.equal(fixture.calls[0].args.path, "docs/plan.md");

    const aliased = await post(url, bridge.token, {
      path: "/office-workspace/notes/todo.md",
    });
    assert.equal((await aliased.json()).route, "office");
    assert.equal(fixture.calls[1].args.path, "notes/todo.md");
    assert.equal(published.length, 0, "Office deliveries stay on the desktop");
  } finally {
    await bridge.close();
    await new Promise((resolve) => fixture.server.close(resolve));
  }
});

test("classifies Office roots, virtual aliases and Host files", () => {
  const office = {
    virtualCwd: "/office-workspace",
    rootPath: "D:/Projects/Demo",
  };
  assert.equal(officeRelativePath("/office-workspace", office), ".");
  assert.equal(
    officeRelativePath("/office-workspace/docs/a.md", office),
    "docs/a.md",
  );
  assert.equal(
    officeRelativePath("D:/Projects/Demo/docs/a.md", office),
    "docs/a.md",
  );
  assert.equal(
    officeRelativePath("D:\\Projects\\Demo\\docs\\a.md", office),
    "docs/a.md",
  );
  assert.equal(officeRelativePath("docs/a.md", office), "docs/a.md");
  assert.equal(officeRelativePath("D:/Elsewhere/a.md", office), undefined);
  assert.equal(artifactMimeForPath("a.PDF"), "application/pdf");
  assert.equal(
    artifactMimeForPath("a.docx"),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
  assert.equal(artifactMimeForPath("a.unknown"), "application/octet-stream");
});

test("rejects an oversized delivery request with 413", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-large-"));
  const bridge = createDeliveryBridge({
    hostWorkspace: root,
    publishArtifact: async () => ({ id: "artifact_1" }),
  });
  const url = await bridge.listen();
  try {
    const response = await post(url, bridge.token, {
      path: join(root, "x.md"),
      summary: "y".repeat(70_000),
    });
    assert.equal(response.status, 413);
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("falls back to the execution host for a plain relative path", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-fallback-"));
  writeFileSync(join(root, "generated.md"), "host file\n", "utf8");
  const office = createServer((_request, response) => {
    response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Workspace path is not a file." }));
  });
  await new Promise((resolve) => office.listen(0, "127.0.0.1", resolve));
  const address = office.address();
  const published = [];
  const bridge = createDeliveryBridge({
    hostWorkspace: root,
    office: {
      url: `http://127.0.0.1:${address.port}`,
      token: "office-token",
      virtualCwd: "/office-workspace",
      rootPath: "D:/Projects/Demo",
    },
    publishArtifact: async (input) => {
      published.push(input);
      return { id: "artifact_host" };
    },
  });
  const url = await bridge.listen();
  try {
    const response = await post(url, bridge.token, { path: "generated.md" });
    assert.equal(response.status, 200);
    const receipt = await response.json();
    assert.equal(receipt.route, "host");
    assert.equal(receipt.id, "artifact_host");
    assert.equal(published.length, 1);
    assert.equal(published[0].name, "generated.md");
    assert.ok(receipt.path.endsWith("generated.md"));

    const virtual = await post(url, bridge.token, {
      path: "/office-workspace/generated.md",
    });
    assert.equal(
      virtual.status,
      500,
      "a virtual Office alias must never fall back to the host",
    );
  } finally {
    await bridge.close();
    await new Promise((resolve) => office.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

test("publishes a separate card when only the display name changes", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-label-"));
  const path = join(root, "report.md");
  writeFileSync(path, "# report\n", "utf8");
  const published = [];
  const bridge = createDeliveryBridge({
    hostWorkspace: root,
    publishArtifact: async (input) => {
      published.push(input);
      return { id: `artifact_${published.length}` };
    },
  });
  const url = await bridge.listen();
  try {
    const first = await (
      await post(url, bridge.token, { path, label: "first.md" })
    ).json();
    const second = await (
      await post(url, bridge.token, { path, label: "second.md" })
    ).json();
    assert.notEqual(first.id, second.id);
    assert.equal(published.length, 2);
    assert.deepEqual(
      published.map((item) => item.name),
      ["first.md", "second.md"],
    );
    const repeat = await (
      await post(url, bridge.token, { path, label: "second.md" })
    ).json();
    assert.equal(repeat.id, second.id);
    assert.equal(published.length, 2, "identical retries stay idempotent");
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a restricted Pi bridge delivers inside its default workspace, never outside it", async () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-scope-"));
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  const inside = join(workspace, "fixture.md");
  const outside = join(root, "outside.md");
  writeFileSync(inside, "authorized test file");
  writeFileSync(outside, "different synthetic file");
  const published = [];
  const bridge = createDeliveryBridge({
    hostWorkspace: workspace,
    restrictHostWorkspace: true,
    publishArtifact: async (input) => {
      published.push(input);
      return { id: "fixture-artifact" };
    },
  });
  const url = await bridge.listen();
  try {
    assert.equal(
      (await post(url, bridge.token, { path: outside })).status,
      500,
    );
    assert.equal(
      (await post(url, bridge.token, { path: "../outside.md" })).status,
      500,
    );
    assert.deepEqual(published, []);
    const response = await post(url, bridge.token, { path: inside });
    assert.equal(response.status, 200);
    const info = await response.json();
    assert.equal(info.id, "fixture-artifact");
    assert.equal(
      info.sha256,
      createHash("sha256").update("authorized test file").digest("hex"),
    );
    assert.equal(published[0].sourcePath, inside);
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});
