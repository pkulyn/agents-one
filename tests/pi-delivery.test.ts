import { expect, it } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  linkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiWrites, piWrittenDocument } from "../src/main/pi-delivery";

it("requires a completed native write inside the project or private Pi cwd, and rejects hard links and failed calls", () => {
  const tmp = mkdtempSync(join(tmpdir(), "pi-doc-test-"));
  try {
    const cwd = join(tmp, "cwd");
    mkdirSync(cwd);
    writeFileSync(join(tmp, "outside.md"), "outside");
    linkSync(join(tmp, "outside.md"), join(cwd, "link.md"));
    const writes = new PiWrites();
    for (const path of [
      "failed.md",
      "ok.md",
      "script.js",
      "link.md",
      "../outside.md",
    ]) {
      if (!path.includes("link") && !path.includes("outside"))
        writeFileSync(join(cwd, path), "fixture");
      writes.observe({
        type: "tool_execution_start",
        toolName: "write",
        toolCallId: path,
        args: { path },
      });
      writes.observe({
        type: "tool_execution_end",
        toolName: "write",
        toolCallId: path,
        isError: path === "failed.md",
      });
    }
    expect(writes.artifacts(cwd)).toEqual([
      expect.objectContaining({
        kind: "file",
        relativePath: "ok.md",
        size: 7,
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ]);
    expect(piWrittenDocument(cwd, join(tmp, "outside.md"))).toBeUndefined();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
