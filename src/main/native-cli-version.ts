import { execFile } from "node:child_process";

interface CachedVersion {
  checkedAt: number;
  value: string | undefined;
}

const VERSION_CACHE_MS = 5 * 60_000;
const cache = new Map<string, CachedVersion>();

function versionFromOutput(output: string): string | undefined {
  const match = output.match(/\b(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match?.[1];
}

/**
 * Read a local CLI's own reported version. This is display metadata only; a
 * failure must never affect readiness or execution.
 */
export async function detectNativeCliVersion(
  command: string,
): Promise<string | undefined> {
  const normalized = command.trim();
  if (!normalized) return undefined;
  const cached = cache.get(normalized);
  if (cached && Date.now() - cached.checkedAt < VERSION_CACHE_MS) {
    return cached.value;
  }
  const executable =
    process.platform === "win32"
      ? `"${normalized.replaceAll('"', "")}"`
      : normalized;
  const value = await new Promise<string | undefined>((resolve) => {
    execFile(
      executable,
      ["--version"],
      {
        timeout: 4_000,
        windowsHide: true,
        maxBuffer: 64 * 1024,
        shell: process.platform === "win32",
      },
      (error, stdout, stderr) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(versionFromOutput(`${stdout}\n${stderr}`));
      },
    );
  });
  cache.set(normalized, { checkedAt: Date.now(), value });
  return value;
}

/** The executable used to report each local CLI's native version. */
export function localNativeVersionCommand(runtime: {
  kind: string;
  location: string;
  config: { executablePath?: string };
}): string | undefined {
  if (runtime.location !== "local") return undefined;
  const configured = runtime.config.executablePath?.trim();
  switch (runtime.kind) {
    case "pi":
      return configured || "pi";
    case "codex":
      return configured || "codex";
    case "claude-code":
      return configured || "claude";
    case "opencode":
      return configured || "opencode";
    case "antigravity":
      return configured || "agy";
    default:
      return undefined;
  }
}
