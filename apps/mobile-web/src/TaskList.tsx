import { ChevronRight, Folder, ListTodo, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import {
  codeOf,
  type Conversation,
  type OwnerApi,
  type Project,
  type Runtime,
} from "./mobile-api";
import { errorText, humanize } from "./feedback";
import { RuntimeAvatar, useRuntimeAvatars } from "./RuntimeIdentity";
import { usePreferences } from "./preferences";
import { refreshOutcome, useVisibleRefresh } from "./useVisibleRefresh";

export type TaskListSnapshot = {
  items: Conversation[];
  nextCursor: string | null;
};

export function TaskList({
  api,
  snapshot,
  openGroups,
  connected,
  readable,
  creatable,
  runtimes,
  projects,
  refreshVersion,
  open,
  create,
}: {
  api: OwnerApi;
  snapshot: React.RefObject<TaskListSnapshot | undefined>;
  openGroups: React.RefObject<Set<string | null>>;
  connected: boolean;
  readable: boolean;
  creatable: boolean;
  runtimes: Runtime[];
  projects: Project[];
  refreshVersion: number;
  open: (id: string, title: string) => void;
  create: () => void;
}): React.JSX.Element {
  const { t, language } = usePreferences();
  const [head, setHead] = useState(() => snapshot.current);
  const [older, setOlder] = useState<TaskListSnapshot>();
  const [problem, setProblem] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string | null>>(
    () => new Set(openGroups.current),
  );
  const refresh = useVisibleRefresh(
    connected && readable,
    12_000,
    async (signal) => {
      try {
        const page = await api.read(
          "ConversationPage",
          "conversations",
          signal,
          { limit: "30" },
        );
        if (signal.aborted) return;
        snapshot.current = page;
        setHead(page);
        setProblem(undefined);
      } catch (error) {
        if (signal.aborted) return;
        const code = codeOf(error);
        setProblem(code);
        return refreshOutcome(error);
      }
    },
  );
  useEffect(() => refresh(), [refresh, refreshVersion]);
  const cursor = older ? older.nextCursor : head?.nextCursor;
  async function more(): Promise<void> {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.read(
        "ConversationPage",
        "conversations",
        undefined,
        { limit: "30", cursor },
      );
      setOlder((previous) => ({
        items: [...(previous?.items ?? []), ...page.items],
        nextCursor: page.nextCursor,
      }));
    } catch (error) {
      const code = codeOf(error);
      if (code === "cursor_expired") setOlder(undefined);
      setProblem(code);
    } finally {
      setLoadingMore(false);
    }
  }
  const rows = [
    ...(head?.items ?? []),
    ...(older?.items ?? []).filter(
      (item) => !head?.items.some(({ id }) => id === item.id),
    ),
  ];
  const groups = new Map<string | null, Conversation[]>();
  for (const task of rows) {
    const key = task.projectId ?? null;
    const group = groups.get(key);
    if (group) group.push(task);
    else groups.set(key, [task]);
  }
  const avatars = useRuntimeAvatars(
    api,
    connected,
    runtimes,
    [...groups]
      .filter(([key]) => expanded.has(key))
      .flatMap(([, tasks]) => tasks.map((task) => task.runtimeId)),
  );
  return (
    <section aria-labelledby="tasks-title">
      <h1 id="tasks-title" className="sr-only">
        {t("Tasks")}
      </h1>
      <button
        className="new-task-entry"
        disabled={!creatable || !connected}
        onClick={create}
      >
        <Plus aria-hidden="true" /> {t("New task")}
      </button>
      {problem && (
        <p className="notice" role="alert">
          {t(errorText(problem))}
        </p>
      )}
      {!readable ? (
        <p className="quiet">
          {t("Task history is not available on this connection.")}
        </p>
      ) : !head ? (
        !problem && (
          <p className="quiet">
            {t(connected ? "Loading tasks…" : "Waiting for the computer…")}
          </p>
        )
      ) : !rows.length ? (
        <div className="panel empty">
          <ListTodo size={26} aria-hidden="true" />
          <p>{t("No tasks in this workspace yet.")}</p>
        </div>
      ) : (
        Array.from(groups, ([projectId, tasks]) => (
          <details
            className="task-group"
            key={JSON.stringify(projectId)}
            open={expanded.has(projectId)}
            onToggle={(event) => {
              const open = event.currentTarget.open;
              if (open) openGroups.current.add(projectId);
              else openGroups.current.delete(projectId);
              setExpanded((previous) => {
                if (previous.has(projectId) === open) return previous;
                const next = new Set(previous);
                if (open) next.add(projectId);
                else next.delete(projectId);
                return next;
              });
            }}
          >
            <summary>
              <ChevronRight className="group-chevron" aria-hidden="true" />
              <Folder aria-hidden="true" />
              {projectId === null
                ? t("No project")
                : (projects.find(({ id }) => id === projectId)?.name ??
                  t("Unknown project"))}
              <small>{tasks.length}</small>
            </summary>
            <ul className="task-list">
              {tasks.map((task) => {
                const status =
                  task.activity !== "idle"
                    ? task.activity
                    : task.lastRunStatus === "succeeded"
                      ? undefined
                      : task.lastRunStatus;
                const runtime = runtimes.find(
                  ({ id }) => id === task.runtimeId,
                );
                return (
                  <li key={task.id}>
                    <button onClick={() => open(task.id, task.title)}>
                      <RuntimeAvatar
                        runtime={runtime}
                        name={runtime?.name ?? t("Runtime")}
                        src={avatars.get(task.runtimeId)}
                        key={avatars.get(task.runtimeId)}
                      />
                      <span className="task-main">
                        <span className="task-title">{task.title}</span>
                        <span className="task-meta">
                          {runtime?.name ?? t("Runtime")}
                          {status && ` · ${t(humanize(status))}`}
                        </span>
                      </span>
                      <time className="quiet" dateTime={task.updatedAt}>
                        {new Date(task.updatedAt).toLocaleDateString(language, {
                          month: "short",
                          day: "numeric",
                        })}
                      </time>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        ))
      )}
      {cursor && (
        <button
          className="secondary more"
          disabled={!connected || loadingMore}
          onClick={() => void more()}
        >
          {t(loadingMore ? "Loading…" : "More tasks")}
        </button>
      )}
    </section>
  );
}
