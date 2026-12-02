import { createHash } from "node:crypto";

const DELIVERY_BLOCK = /\[(?:交付物|交付契约)\]/;

/** Read the bounded `[交付物]` declarations a Runtime appended to its answer. */
export function deliveryFilesFromOutput(output) {
  if (typeof output !== "string") return [];
  const files = [];
  for (const block of output.split(DELIVERY_BLOCK).slice(1).slice(0, 16)) {
    const pathMatch = /(?:^|\n)\s*(?:路径|Path)\s*[：:]\s*`?([^\n`]+)`?/i.exec(
      block,
    );
    if (!pathMatch) continue;
    const path = pathMatch[1].trim();
    if (!path || path.length > 4096) continue;
    const shaMatch = /SHA-256\s*[：:]\s*`?([a-f0-9]{64})`?/i.exec(block);
    files.push({
      path,
      ...(shaMatch ? { sha256: shaMatch[1].toLowerCase() } : {}),
    });
  }
  return files;
}

export function artifactMimeForPath(path) {
  switch (path.split(".").at(-1)?.toLowerCase()) {
    case "md":
    case "markdown":
      return "text/markdown";
    case "json":
      return "application/json";
    case "html":
    case "htm":
      return "text/html";
    case "css":
      return "text/css";
    case "js":
    case "mjs":
    case "cjs":
    case "ts":
    case "tsx":
    case "jsx":
      return "text/javascript";
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    default:
      return "text/plain";
  }
}

/**
 * Publish files a Runtime declared in its answer but created through a path
 * that the Office bridge did not observe (for example a shell redirect).
 * Paths are resolved inside the granted Office project; declared SHA-256
 * values are verified before publication.
 */
export async function publishDeclaredOfficeDeliveries({
  bridge,
  output,
  publishArtifact,
  published = new Set(),
  onError,
}) {
  if (!bridge || typeof publishArtifact !== "function") return [];
  const artifacts = [];
  for (const declared of deliveryFilesFromOutput(output)) {
    if (published.has(declared.path) || artifacts.length >= 16) continue;
    try {
      const loaded = await bridge.readFile(declared.path);
      if (published.has(loaded.path)) continue;
      const sha256 = createHash("sha256").update(loaded.bytes).digest("hex");
      if (declared.sha256 && declared.sha256 !== sha256) {
        onError?.(`交付物 SHA-256 校验失败：${loaded.path}`);
        continue;
      }
      await publishArtifact({
        name: loaded.path,
        mime: artifactMimeForPath(loaded.path),
        bytes: loaded.bytes,
        sha256,
      });
      published.add(loaded.path);
      published.add(declared.path);
      artifacts.push({ path: loaded.path, sha256 });
    } catch (error) {
      onError?.(error instanceof Error ? error.message : String(error));
    }
  }
  return artifacts;
}
