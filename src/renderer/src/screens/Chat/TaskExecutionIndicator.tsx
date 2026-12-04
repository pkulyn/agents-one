import { useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function formatTaskElapsed(milliseconds: number, t: Translate): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  if (hours)
    return t("chat.taskExecution.hours", {
      hours,
      minutes,
      seconds: remainder,
    });
  if (minutes)
    return t("chat.taskExecution.minutes", { minutes, seconds: remainder });
  return t("chat.taskExecution.seconds", { seconds: remainder });
}

export function ChatElapsedTime({
  startedAt,
  endedAt,
}: {
  startedAt: number;
  endedAt?: number;
}): React.JSX.Element {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);
  const isRunning = endedAt === undefined;
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);
  return (
    <span className="chat-elapsed-time" role="timer" aria-live="off">
      {formatTaskElapsed((endedAt ?? now) - startedAt, t)}
    </span>
  );
}

export function TaskExecutionIndicator({
  startedAt,
}: {
  startedAt: number | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const [localStart] = useState(Date.now);
  return (
    <div className="chat-task-execution">
      <span className="chat-task-execution-ring" aria-hidden="true" />
      <span className="chat-task-execution-label" role="status">
        {t("chat.taskExecution.running")}
        <span className="chat-task-execution-sweep" aria-hidden="true">
          {t("chat.taskExecution.running")}
        </span>
      </span>
      <ChatElapsedTime startedAt={startedAt ?? localStart} />
    </div>
  );
}
