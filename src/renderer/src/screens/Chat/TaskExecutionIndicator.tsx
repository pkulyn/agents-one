import { useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function formatTaskElapsed(
  milliseconds: number,
  t: Translate,
  precision: "second" | "tenth" = "second",
): string {
  const duration = Math.max(0, milliseconds);
  if (precision === "tenth" && duration < 100)
    return t("chat.taskExecution.underTenth");
  const seconds = Math.floor(duration / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder =
    precision === "tenth"
      ? ((Math.floor(duration / 100) % 600) / 10).toFixed(1)
      : seconds % 60;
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
  precision = "second",
}: {
  startedAt: number;
  endedAt?: number;
  precision?: "second" | "tenth";
}): React.JSX.Element {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);
  const isRunning = endedAt === undefined;
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const timer = window.setInterval(
      () => setNow(Date.now()),
      precision === "tenth" ? 100 : 1000,
    );
    return () => window.clearInterval(timer);
  }, [isRunning, precision]);
  return (
    <span className="chat-elapsed-time" role="timer" aria-live="off">
      {formatTaskElapsed((endedAt ?? now) - startedAt, t, precision)}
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
