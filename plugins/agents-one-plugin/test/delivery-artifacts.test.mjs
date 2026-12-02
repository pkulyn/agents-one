import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  artifactMimeForPath,
  deliveryFilesFromOutput,
  publishDeclaredOfficeDeliveries,
} from "../src/adapters/delivery-artifacts.mjs";

test("parses declared delivery blocks and ignores prose links", () => {
  const files = deliveryFilesFromOutput(
    [
      "已完成。",
      "[交付物]",
      "路径：/office-workspace/report.md",
      "SHA-256：" + "a".repeat(64),
      "变更摘要：生成报告",
      "[交付物]",
      "路径: notes.txt",
    ].join("\n"),
  );
  assert.deepEqual(files, [
    { path: "/office-workspace/report.md", sha256: "a".repeat(64) },
    { path: "notes.txt" },
  ]);
  assert.equal(artifactMimeForPath("report.md"), "text/markdown");
  assert.equal(artifactMimeForPath("data.json"), "application/json");
});

test("publishes declared files that the bridge did not observe", async () => {
  const bytes = Buffer.from("hello delivery");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const published = [];
  const bridge = {
    async readFile(path) {
      assert.equal(path, "/office-workspace/out.md");
      return { path: "out.md", bytes };
    },
  };
  await publishDeclaredOfficeDeliveries({
    bridge,
    output: [
      "[交付物]",
      "路径：/office-workspace/out.md",
      "SHA-256：" + sha256,
      "变更摘要：out",
    ].join("\n"),
    publishArtifact: async (artifact) => published.push(artifact),
  });
  assert.equal(published.length, 1);
  assert.equal(published[0].name, "out.md");
  assert.equal(published[0].mime, "text/markdown");
  assert.equal(published[0].sha256, sha256);
  assert.equal(published[0].bytes.toString(), "hello delivery");
});

test("rejects a declared checksum mismatch without failing the turn", async () => {
  const errors = [];
  const published = [];
  await publishDeclaredOfficeDeliveries({
    bridge: {
      async readFile() {
        return { path: "out.txt", bytes: Buffer.from("actual") };
      },
    },
    output: ["[交付物]", "路径：out.txt", "SHA-256：" + "0".repeat(64)].join(
      "\n",
    ),
    publishArtifact: async (artifact) => published.push(artifact),
    onError: (message) => errors.push(message),
  });
  assert.equal(published.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /SHA-256/);
});
