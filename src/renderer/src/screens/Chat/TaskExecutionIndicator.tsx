import { useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";

export function formatTaskElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const pair = (value: number): string => String(value).padStart(2, "0");
  return `${pair(Math.floor(seconds / 3600))}:${pair(Math.floor(seconds / 60) % 60)}:${pair(seconds % 60)}`;
}

export function TaskExecutionIndicator({
  startedAt,
}: {
  startedAt: number | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const [localStart] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="chat-task-execution">
      <span className="chat-task-execution-signal" aria-hidden="true" />
      <strong role="status">{t("chat.taskExecution.running")}</strong>
      <span className="chat-task-execution-elapsed">
        {t("chat.taskExecution.elapsed")}
        <span role="timer" aria-live="off">
          {formatTaskElapsed(now - (startedAt ?? localStart))}
        </span>
      </span>
    </div>
  );
}
