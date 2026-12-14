import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { AgentRuntimeArtifact } from "../../shared/agent-runtimes";
import { redactSensitiveText } from "../../shared/redaction";
import { resolveConversationFile } from "../conversation-files";
import { officeText } from "./office-text";
import { readWordDocument } from "../one-runtime/document-tools";
import { extractOnePdf } from "../one-runtime/pdf-extract";

// On demand only. A card's displayed source path is never a file capability.
export async function readMobileDelivery(
  conversationId: string,
  messageId: string,
  artifact: AgentRuntimeArtifact,
  signal: AbortSignal,
): Promise<{ text: string; truncated: boolean }> {
  const { id, label, size, sha256 } = artifact;
  if (
    !id ||
    !size ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 50 * 1024 * 1024 ||
    !sha256 ||
    !/\.(?:md|markdown|txt|csv|tsv|json|docx|xlsx|pptx|pdf)$/i.test(label)
  )
    throw Error("unsupported");
  signal.throwIfAborted();
  const info = await resolveConversationFile(
    {
      conversationId,
      messageId,
      artifactId: id,
    },
    true,
  );
  if (!info || info.size !== size || info.name !== label)
    throw Error("missing");
  const file = await open(info.path, "r");
  let bytes: Buffer;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== size) throw Error("changed");
    bytes = Buffer.alloc(size);
    for (let n = 0; n < size; ) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(
        bytes,
        n,
        Math.min(size - n, 1024 * 1024),
        n,
      );
      if (!bytesRead) throw Error("short read");
      n += bytesRead;
    }
    if (
      (await file.stat()).size !== size ||
      createHash("sha256").update(bytes).digest("hex") !== sha256.toLowerCase()
    )
      throw Error("changed");
  } finally {
    await file.close();
  }
  signal.throwIfAborted();
  const text = /\.docx$/i.test(label)
    ? (await readWordDocument(bytes, signal)).value
    : /\.(pptx|xlsx)$/i.test(label)
      ? await officeText(bytes, /\.pptx$/i.test(label), signal)
      : /\.pdf$/i.test(label)
        ? (
            await extractOnePdf(
              join(__dirname, "one-pdf-worker.mjs"),
              bytes,
              signal,
            )
          ).text
        : new TextDecoder("utf-8", { fatal: true }).decode(
            bytes.subarray(0, 512 * 1024),
            { stream: bytes.length > 512 * 1024 },
          );
  if (!text.trim() || text.includes("\0")) throw Error("empty");
  const clean = redactSensitiveText(text);
  return { text: clean.slice(0, 120000), truncated: clean.length > 120000 };
}
