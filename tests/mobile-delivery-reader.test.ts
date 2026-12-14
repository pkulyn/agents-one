import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { readMobileDelivery } from "../src/main/mobile-control/read-delivery";
const resolveFile = vi.hoisted(() => vi.fn());
vi.mock("../src/main/conversation-files", () => ({
  resolveConversationFile: resolveFile,
}));
const root = mkdtempSync(join(tmpdir(), "mobile-read-test-"));
afterEach(() => rmSync(root, { recursive: true, force: true }));
it("reads only freshly verified bytes, masks credentials and rejects changed files of identical size", async () => {
  const path = join(root, "safe.md");
  const text = "# Test\nsecret=never-print-this";
  writeFileSync(path, text);
  resolveFile.mockResolvedValue({ path, size: text.length, name: "safe.md" });
  const read = (): Promise<{ text: string }> =>
    readMobileDelivery(
      "chat",
      "reply",
      {
        id: "item",
        size: text.length,
        sha256: createHash("sha256").update(text).digest("hex"),
        sourcePath: "D:/never/use.txt",
        kind: "file",
        label: "safe.md",
      },
      new AbortController().signal,
    );
  const preview = await read();
  expect(preview.text).toContain("# Test");
  expect(preview.text).not.toContain("never-print-this");
  expect(resolveFile).toHaveBeenCalledWith(
    { artifactId: "item", conversationId: "chat", messageId: "reply" },
    true,
  );
  writeFileSync(path, "x".repeat(text.length));
  await expect(read()).rejects.toThrow("changed");
});
