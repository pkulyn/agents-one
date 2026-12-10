import { useEffect, useState } from "react";
import { usePreferences } from "./preferences";

export function TaskExecutionIndicator({
  startedAt,
}: {
  startedAt?: string | null;
}): React.JSX.Element {
  const { t } = usePreferences();
  const start = startedAt ? Date.parse(startedAt) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(start)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const remainder = String(seconds % 60).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  const elapsed =
    minutes >= 60
      ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${remainder}`
      : `${minutes}:${remainder}`;
  return (
    <div className="chat-task-execution">
      <span className="chat-task-execution-ring" aria-hidden="true" />
      <span className="chat-task-execution-label" role="status">
        {t("Task running")}
        <span className="chat-task-execution-sweep" aria-hidden="true">
          {t("Task running")}
        </span>
      </span>
      {Number.isFinite(start) && (
        <span className="chat-elapsed-time" role="timer" aria-live="off">
          {elapsed}
        </span>
      )}
    </div>
  );
}
