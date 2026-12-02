import { spawnSync } from "node:child_process";

function terminate(child, signal) {
  if (process.platform === "win32" && Number.isSafeInteger(child.pid)) {
    // Codex/OpenCode native launchers can spawn their own child process. A
    // plain TerminateProcess on the wrapper leaves that child holding stdio.
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  try {
    child.kill(signal);
  } catch {
    /* The deadline reports unconfirmed teardown. */
  }
}

/** A kill request is not evidence that process handles have closed. */
export function createChildShutdown(
  child,
  { killAfterMs = 1500, timeoutMs = 5000 } = {},
) {
  let closed = false;
  let resolveClosed;
  const completion = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  child.once("close", () => {
    closed = true;
    resolveClosed();
  });
  let shutdown;
  return () => {
    if (shutdown) return shutdown;
    shutdown = (async () => {
      if (closed) return;
      let escalation, deadline;
      try {
        if (child.exitCode === null && child.signalCode === null)
          terminate(child);
        escalation = setTimeout(() => {
          if (!closed) terminate(child, "SIGKILL");
        }, killAfterMs);
        await Promise.race([
          completion,
          new Promise((_, reject) => {
            deadline = setTimeout(
              () => reject(Error("Native process shutdown timed out.")),
              timeoutMs,
            );
          }),
        ]);
      } finally {
        clearTimeout(escalation);
        clearTimeout(deadline);
      }
    })();
    return shutdown;
  };
}
