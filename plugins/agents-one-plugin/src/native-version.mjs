import { execFile } from "node:child_process";

const cache = new Map();

function versionFromOutput(output) {
  const match = output.match(/\b(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match?.[1];
}

/**
 * Report the native provider/CLI version for display only. A failure never
 * affects execution or readiness.
 */
export function detectCommandVersion(command, args = ["--version"]) {
  const normalized = typeof command === "string" ? command.trim() : "";
  const normalizedArgs = args.filter(
    (value) => typeof value === "string" && value,
  );
  if (!normalized) return Promise.resolve(undefined);
  const key = JSON.stringify([normalized, normalizedArgs]);
  if (cache.has(key)) return cache.get(key);
  const executable =
    process.platform === "win32"
      ? `"${normalized.replaceAll('"', "")}"`
      : normalized;
  const pending = new Promise((resolve) => {
    execFile(
      executable,
      normalizedArgs,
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
  cache.set(key, pending);
  return pending;
}
