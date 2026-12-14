import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import configurePiWorkspacePolicy from "../src/adapters/pi-workspace-policy.mjs";

// @lat: [[remote-cli-host#Remote CLI Host#Pi RPC protocol pilot#Delivery without a selected workspace]]
test("restricted Pi permits only in-workspace delivery with a configured bridge", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-delivery-policy-"));
  const workspace = join(root, "workspace");
  const keys = [
    "AGENTS_ONE_PI_WORKSPACE",
    "AGENTS_ONE_PI_MODE",
    "AGENTS_ONE_DELIVERY_BRIDGE_URL",
    "AGENTS_ONE_DELIVERY_BRIDGE_TOKEN",
  ];
  const saved = keys.map((key) => process.env[key]);
  try {
    mkdirSync(workspace);
    writeFileSync(join(workspace, "note.txt"), "fixture");
    writeFileSync(join(root, "outside.txt"), "not granted");
    process.env.AGENTS_ONE_PI_WORKSPACE = workspace;
    process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL = "http://127.0.0.1:1";
    process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN = "fixture";
    let handler;
    const pi = {
      on: (event, invoke) => {
        assert.equal(event, "tool_call");
        handler = invoke;
      },
      registerCommand(name) {
        assert.equal(name, "agents-one-host-policy");
      },
    };
    for (const mode of ["analysis", "safe_write"]) {
      process.env.AGENTS_ONE_PI_MODE = mode;
      configurePiWorkspacePolicy(pi);
      assert.equal(
        handler({ toolName: "web_search", input: { query: "news" } }),
        undefined,
      );
      assert.equal(
        handler({
          toolName: "deliver_file",
          input: { path: join(workspace, "note.txt") },
        }),
        undefined,
      );
      for (const path of [
        join(root, "outside.txt"),
        "../outside.txt",
        "missing.txt",
      ]) {
        assert.equal(
          handler({ toolName: "deliver_file", input: { path } }).block,
          true,
        );
      }
    }
    delete process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN;
    configurePiWorkspacePolicy(pi);
    assert.equal(
      handler({ toolName: "deliver_file", input: { path: "note.txt" } }).block,
      true,
    );
  } finally {
    keys.forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    });
    rmSync(root, { recursive: true, force: true });
  }
});
