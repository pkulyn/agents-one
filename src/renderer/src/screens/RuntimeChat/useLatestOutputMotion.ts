import { useEffect, useRef, useState } from "react";
import type { AgentRuntimeRun } from "../../../../shared/agent-runtimes";

import { isPlatformLifecycleProgress } from "./runtimeChatMessageAdapter";

const ACTIVE_WINDOW_MS = 3_000;

/** Ignore polling, startup placeholders and heartbeats. Repeated snapshots do not restart the ring. */
function outputRevision(run: AgentRuntimeRun): string {
  let latest;
  for (let index = (run.events?.length ?? 0) - 1; index >= 0; index -= 1) {
    const event = run.events![index];
    if (
      (event.type === "progress" && !isPlatformLifecycleProgress(event)) ||
      event.type === "tool_call" ||
      event.type === "tool_result"
    ) {
      latest = event;
      break;
    }
  }
  const output = run.output || "";
  return output || latest
    ? JSON.stringify([
        run.id,
        output.length,
        output.slice(-128),
        latest?.id,
        (latest?.detail ?? latest?.summary)?.length,
        (latest?.detail ?? latest?.summary)?.slice(-192),
      ])
    : "";
}

export function useLatestOutputMotion(runs: AgentRuntimeRun[]): boolean {
  const revisions = JSON.stringify(
    runs
      .filter((run) => run.status === "running")
      .map(outputRevision)
      .filter(Boolean)
      .sort(),
  );
  const previous = useRef<string[]>([]);
  const expiry = useRef<number | undefined>(undefined);
  const [recent, setRecent] = useState(false);
  useEffect(() => {
    const next = JSON.parse(revisions) as string[];
    const changed = next.some(
      (revision) => !previous.current.includes(revision),
    );
    previous.current = next;
    if (!next.length) {
      window.clearTimeout(expiry.current);
      setRecent(false);
    } else if (changed) {
      window.clearTimeout(expiry.current);
      setRecent(true);
      expiry.current = window.setTimeout(
        () => setRecent(false),
        ACTIVE_WINDOW_MS,
      );
    }
  }, [revisions]);
  useEffect(
    () => () => {
      window.clearTimeout(expiry.current);
      previous.current = [];
    },
    [],
  );
  return revisions !== "[]" && recent;
}
