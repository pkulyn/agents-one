import {
  ArrowLeftRight,
  ChevronRight,
  Monitor,
  RefreshCw,
  Settings,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  codeOf,
  MobileWebError,
  OwnerApi,
  type ActiveSession,
  type Bootstrap,
} from "./mobile-api";
import { errorText } from "./feedback";
import { useOperations, createdConversation } from "./useOperations";
import { refreshOutcome, useVisibleRefresh } from "./useVisibleRefresh";
import { TaskList, type TaskListSnapshot } from "./TaskList";
import { NewTask } from "./TaskForms";
import { TaskDetail, type FirstDraft, type TaskPreview } from "./TaskDetail";
import type { Catalog } from "./policies";
import { ComputerPlatform, Wordmark } from "./ComputerIdentity";
import { MobileSettings } from "./MobileSettings";
import { aliasKey, readAlias, saveAlias, usePreferences } from "./preferences";

const emptyCatalog: Catalog = { runtimes: [], projects: [], policies: [] };
const browserOnline = (): boolean => navigator.onLine;
function subscribeNetwork(update: () => void): () => void {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}
type Screen =
  | { kind: "computers" | "list" | "create" }
  | { kind: "settings"; from: "computers" | "list" }
  | { kind: "detail"; id: string; title?: string; preview?: TaskPreview };

export function Workspace({
  session,
  firstAlias,
  consumeFirstAlias,
  onUnauthorized,
  onLogout,
}: {
  session: ActiveSession;
  firstAlias?: { binding: string; name: string };
  consumeFirstAlias: () => void;
  onUnauthorized: () => void;
  onLogout: () => void;
}): React.JSX.Element {
  const { t } = usePreferences();
  const displayBinding = aliasKey(session.owner);
  const [alias, setAlias] = useState("");
  const {
    csrfToken,
    owner: { ownerId, spaceId, label },
  } = session;
  const api = useMemo(
    () => new OwnerApi({ ownerId, spaceId, label }, csrfToken, onUnauthorized),
    [ownerId, spaceId, label, csrfToken, onUnauthorized],
  );
  const [screen, navigate] = useState<Screen>({ kind: "computers" });
  const [connection, setConnection] = useState<Bootstrap>();
  const [readProblem, setProblem] = useState<string>();
  const networkAvailable = useSyncExternalStore(
    subscribeNetwork,
    browserOnline,
  );
  const problem = networkAvailable ? readProblem : "connection_unavailable";
  const [bindingChanged, setBindingChanged] = useState(false);
  const initialEpoch = useRef<string>(undefined);
  const [readGrace, setReadGrace] = useState(false);
  const readGraceTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(readGraceTimer.current), []);
  const taskSnapshot = useRef<TaskListSnapshot>(undefined);
  const openTaskGroups = useRef(new Set<string | null>());
  const recentTasks = useRef(
    new Map<string, { data: TaskPreview; expires: number }>(),
  );
  const rememberTask = (preview: TaskPreview): void => {
    if (
      preview.messages.reduce((n, message) => n + message.content.length, 0) >
      120_000
    )
      return;
    const id = preview.conversation.id;
    recentTasks.current.delete(id);
    recentTasks.current.set(id, {
      data: preview,
      expires: Date.now() + 120_000,
    });
    if (recentTasks.current.size > 4)
      recentTasks.current.delete(recentTasks.current.keys().next().value!);
  };
  const openTask = (id: string, title: string): void => {
    const saved = recentTasks.current.get(id);
    if (saved && saved.expires <= Date.now()) recentTasks.current.delete(id);
    navigate({
      kind: "detail",
      id,
      title,
      preview: recentTasks.current.get(id)?.data,
    });
  };
  const invalidateBinding = (): void => {
    recentTasks.current.clear();
    openTaskGroups.current.clear();
    taskSnapshot.current = undefined;
    setBindingChanged(true);
  };
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [catalogProblem, setCatalogProblem] = useState<string>();
  const [firstDraft, setFirstDraft] = useState<FirstDraft>();
  const [starting, setStarting] = useState(false);
  const newIntent = useRef<AbortController>(undefined);
  useEffect(() => () => newIntent.current?.abort(), []);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const back = (): void => {
    newIntent.current?.abort();
    setStarting(false);
    navigate({ kind: "list" });
  };
  const newTask = (): void => navigate({ kind: "create" });

  const refresh = useVisibleRefresh(!bindingChanged, 12_000, async (signal) => {
    try {
      const snapshot = await api.bootstrap(signal);
      if (signal.aborted) return;
      if (initialEpoch.current && snapshot.dataEpoch !== initialEpoch.current) {
        invalidateBinding();
        return;
      }
      if (!initialEpoch.current) {
        setAlias(
          firstAlias?.binding === displayBinding
            ? saveAlias(displayBinding, firstAlias.name)
            : readAlias(displayBinding),
        );
        consumeFirstAlias();
      }
      initialEpoch.current = snapshot.dataEpoch;
      setConnection(snapshot);
      if (snapshot.ownerSpace.online) {
        window.clearTimeout(readGraceTimer.current);
        setReadGrace(true);
        readGraceTimer.current = window.setTimeout(
          () => setReadGrace(false),
          30_000,
        );
      }
      setProblem(snapshot.ownerSpace.online ? undefined : "owner_offline");
      if (!snapshot.ownerSpace.online) return "retry";
    } catch (error) {
      if (signal.aborted) return;
      const code = codeOf(error);
      if (code === "binding_changed") invalidateBinding();
      else setProblem(code);
      return refreshOutcome(error);
    }
  });
  // Keep the verified task view usable through a single transient read failure.
  // Every write still requires its own fresh binding check before dispatch.
  const recovering =
    networkAvailable &&
    !!problem &&
    ["connection_unavailable", "owner_unavailable"].includes(problem) &&
    readGrace;
  const connected =
    !!connection?.ownerSpace.online &&
    (!problem || problem === "rate_limited" || recovering) &&
    !bindingChanged;
  const capable = (scope: Bootstrap["capabilities"][number]): boolean =>
    !!connection?.capabilities.includes(scope) &&
    (session.scopes?.includes(scope) ?? true);
  const readable = capable("conversation:read");
  const creatable =
    capable("conversation:create") &&
    connection?.ownerSpace.executionAvailable === true;
  const canAdvance =
    capable("conversation:advance") &&
    connection?.ownerSpace.executionAvailable === true;
  const canStop = capable("conversation:advance") || capable("schedule:cancel");
  const refreshCatalog = useVisibleRefresh(
    connected && readable,
    45_000,
    async (signal) => {
      if (starting) return "retry";
      async function all<T>(
        page: (
          cursor?: string,
        ) => Promise<{ items: T[]; nextCursor: string | null }>,
      ): Promise<{ items: T[]; partial: boolean }> {
        const items: T[] = [];
        let cursor: string | undefined;
        for (let index = 0; index < 5; index++) {
          const next = await page(cursor);
          items.push(...next.items);
          if (!next.nextCursor) return { items, partial: false };
          cursor = next.nextCursor;
        }
        return { items, partial: true };
      }
      const paging = (cursor?: string): Record<string, string> => ({
        limit: String(connection?.limits.maxPageSize ?? 50),
        ...(cursor && { cursor }),
      });
      try {
        const [runtimes, projects, policies] = await Promise.all([
          all((cursor) => api.runtimes(signal, paging(cursor))),
          all((cursor) =>
            api.read("ProjectPage", "projects", signal, paging(cursor)),
          ),
          all((cursor) =>
            api.read(
              "ExecutionPolicyPage",
              "execution-policies",
              signal,
              paging(cursor),
            ),
          ),
        ]);
        if (signal.aborted) return;
        setCatalog({
          runtimes: runtimes.items,
          projects: projects.items,
          policies: policies.items,
        });
        setCatalogProblem(
          [runtimes, projects, policies].some(({ partial }) => partial)
            ? "partial"
            : undefined,
        );
      } catch (error) {
        if (signal.aborted) return;
        const code = codeOf(error);
        const recovery = refreshOutcome(error);
        if (!recovery) setCatalog(emptyCatalog);
        setCatalogProblem(code);
        return recovery;
      }
    },
  );
  const operations = useOperations(
    api,
    session.receiptScope,
    initialEpoch.current,
    connected,
    invalidateBinding,
    () => {
      // The write already verified the Owner epoch via bootstrap. Refresh the
      // affected task, not a second copy of the periodic connection read.
      setRefreshVersion((value) => value + 1);
    },
  );
  const { latest } = operations;
  const phase = latest?.receipt?.status ?? latest?.phase;
  const actionStatus =
    phase === "sending"
      ? "Sending to the computer…"
      : phase === "applied"
        ? "Applied by the computer. Check the task for run status."
        : phase === "rejected"
          ? errorText(latest?.receipt?.error?.code ?? latest?.error ?? "")
          : phase === "accepted" || phase === "applying"
            ? "Message sent. Waiting for the agent…"
            : "Still checking whether the message was sent. Please do not send it again.";

  const computerName = alias || connection?.ownerSpace.label || label;
  const connectionText = t(
    recovering
      ? "Reconnecting…"
      : connected
        ? "Connected"
        : problem || bindingChanged
          ? "Unavailable"
          : "Checking connection",
  );
  const computers = (): void => navigate({ kind: "computers" });
  const settings = (): void =>
    navigate({
      kind: "settings",
      from: screen.kind === "computers" ? "computers" : "list",
    });
  const refreshComputer = (): void => {
    refresh();
    // List refresh is not a request to reload all three execution catalogs.
    if (screen.kind === "create" || !catalog.runtimes.length) refreshCatalog();
    if (operations.waiting) operations.checkReceipt();
    setRefreshVersion((v) => v + 1);
  };
  const refreshButton = (
    <button
      className="icon-button"
      aria-label={t("Refresh computer")}
      onClick={refreshComputer}
      disabled={bindingChanged}
    >
      <RefreshCw aria-hidden="true" />
    </button>
  );
  const settingsButton = (
    <button
      className="icon-button"
      aria-label={t("Settings")}
      onClick={settings}
    >
      <Settings aria-hidden="true" />
    </button>
  );
  const status = (
    <span className="connection" role="status">
      <i className={connected ? "online" : ""} />
      {connectionText}
    </span>
  );
  const notices = (
    <>
      {(bindingChanged ||
        (problem && !(connected && problem === "rate_limited"))) && (
        <p
          role={recovering ? "status" : "alert"}
          className={recovering ? "quiet connection-retry" : "notice"}
        >
          {t(
            recovering
              ? "Reconnecting…"
              : errorText(bindingChanged ? "binding_changed" : problem!),
          )}
        </p>
      )}
      {!bindingChanged && latest && phase === "rejected" && (
        <div className="notice operation" role="alert">
          {t(actionStatus)}
        </div>
      )}
      {!bindingChanged &&
        latest &&
        (phase === "sending" ||
          (operations.waiting &&
            (screen.kind !== "detail" || phase === "unconfirmed"))) && (
          <span className="operation-status quiet" role="status">
            {t(
              latest.action === "createTurn"
                ? actionStatus
                : phase === "sending"
                  ? "Sending to the computer…"
                  : "Still checking the result…",
            )}
          </span>
        )}
      {!bindingChanged &&
        phase === "applied" &&
        latest?.action !== "setConversationModel" && (
          <span className="sr-only" role="status">
            {t(actionStatus)}
          </span>
        )}
      {!bindingChanged &&
        catalogProblem &&
        !(
          refreshOutcome(new MobileWebError(catalogProblem)) &&
          (problem || catalog.runtimes.length > 0)
        ) &&
        (screen.kind === "create" || screen.kind === "detail") && (
          <p className="notice">
            {catalogProblem === "partial"
              ? t("Only the first pages of execution choices are shown.")
              : `${t("Execution choices could not be refreshed.")} ${t(errorText(catalogProblem))}`}
          </p>
        )}
    </>
  );

  return (
    <main className="workspace" data-screen={screen.kind}>
      {screen.kind === "computers" ? (
        <>
          <header className="app-bar">
            <Wordmark />
            <div className="device-tools">
              {refreshButton}
              {settingsButton}
            </div>
          </header>
          <section
            className="content device-page"
            aria-labelledby="computers-title"
          >
            <h1 id="computers-title">{t("Select computer")}</h1>
            {notices}
            {!bindingChanged && (
              <>
                <button className="computer-choice" onClick={back}>
                  <span className="device-identity">
                    <ComputerPlatform
                      platform={
                        connection?.ownerSpace.platform ??
                        session.owner.platform
                      }
                    />
                    <strong>{computerName}</strong>
                  </span>
                  {status}
                  <ChevronRight aria-hidden="true" />
                </button>
              </>
            )}
          </section>
        </>
      ) : screen.kind === "settings" ? (
        <MobileSettings
          name={computerName}
          alias={alias}
          canEditAlias={!!connection && !bindingChanged}
          onAlias={(value) => setAlias(saveAlias(displayBinding, value))}
          onComputers={computers}
          backTo={
            bindingChanged || screen.from === "computers"
              ? "Select computer"
              : "Tasks"
          }
          onBack={
            bindingChanged || screen.from === "computers" ? computers : back
          }
          onLogout={onLogout}
        />
      ) : (
        <>
          {(screen.kind === "list" || bindingChanged) && (
            <header className="app-bar workspace-bar">
              <button
                className="active-computer"
                onClick={computers}
                aria-label={`${t("Select computer")} · ${computerName}`}
              >
                <Monitor aria-hidden="true" />
                <span className="active-computer-label">
                  <strong>{computerName}</strong>
                  {status}
                </span>
                <ArrowLeftRight
                  className="device-switch-icon"
                  aria-hidden="true"
                />
              </button>
              {refreshButton}
              {settingsButton}
            </header>
          )}
          {bindingChanged ? (
            <div className="content">{notices}</div>
          ) : screen.kind === "detail" ? (
            <TaskDetail
              key={screen.id}
              api={api}
              id={screen.id}
              title={screen.title}
              preview={screen.preview}
              remember={rememberTask}
              discard={(id) => {
                recentTasks.current.delete(id);
              }}
              catalog={catalog}
              connected={connected && readable}
              canAdvance={canAdvance}
              canStop={canStop}
              blocked={operations.blocked}
              stopRequested={(id) =>
                operations.completed.some(
                  (entry) =>
                    entry.action === "cancelRun" &&
                    entry.target === id &&
                    entry.receipt?.status === "applied",
                )
              }
              maxText={connection?.limits.maxTextCharacters ?? 50_000}
              refreshVersion={refreshVersion}
              firstDraft={firstDraft?.id === screen.id ? firstDraft : undefined}
              clearFirstDraft={(id) =>
                setFirstDraft((draft) => (draft?.id === id ? undefined : draft))
              }
              back={back}
              reconnect={refreshComputer}
              notices={notices}
              ownerProblem={!!problem}
              awaitingResponse={
                latest?.action === "createTurn" &&
                latest.target === screen.id &&
                (phase === "accepted" || phase === "applying")
              }
              submit={operations.submit}
            />
          ) : (
            <div className="content">
              {notices}
              {screen.kind === "list" && (
                <TaskList
                  api={api}
                  snapshot={taskSnapshot}
                  openGroups={openTaskGroups}
                  connected={connected}
                  readable={readable || !connection}
                  creatable={creatable}
                  runtimes={catalog.runtimes}
                  projects={catalog.projects}
                  refreshVersion={refreshVersion}
                  open={openTask}
                  create={newTask}
                />
              )}
              {screen.kind === "create" && (
                <NewTask
                  catalog={catalog}
                  maxText={connection?.limits.maxTextCharacters ?? 50_000}
                  blocked={
                    !connected || !creatable || operations.blocked || starting
                  }
                  back={back}
                  create={(mutation, text) => {
                    newIntent.current?.abort();
                    const intent = new AbortController();
                    newIntent.current = intent;
                    void operations.submit(mutation, (receipt, direct) => {
                      const id = createdConversation(receipt)!;
                      if (intent.signal.aborted) return;
                      const showTask = (unsent: boolean): void => {
                        if (intent.signal.aborted) return;
                        if (unsent)
                          setFirstDraft({
                            id,
                            text,
                            policyId: mutation.executionPolicyId,
                          });
                        navigate({ kind: "detail", id, title: mutation.title });
                      };
                      // A recovered receipt proves creation, not a request to
                      // resume an earlier send. Keep an unsent draft for review.
                      if (!direct || !canAdvance) {
                        showTask(true);
                        return;
                      }
                      setStarting(true);
                      void (async () => {
                        let applied = false;
                        try {
                          let revision =
                            receipt.resultRef?.conversationRevision;
                          if (!revision) {
                            // Older owners did not include the persisted revision.
                            const row = await api.conversation(
                              id,
                              intent.signal,
                            );
                            if (
                              row.id !== id ||
                              row.runtimeId !== mutation.runtimeId ||
                              (row.projectId ?? null) !== mutation.projectId ||
                              !row.allowedActions.includes("advance")
                            )
                              return;
                            revision = row.revision;
                          }
                          if (
                            intent.signal.aborted ||
                            document.visibilityState !== "visible"
                          )
                            return;
                          // Fresh epoch, independent key, and Owner revision &
                          // policy checks still apply. Detail GETs can wait.
                          await operations.submit(
                            {
                              action: "createTurn",
                              conversationId: id,
                              revision,
                              projectId: mutation.projectId,
                              executionPolicyId: mutation.executionPolicyId,
                              text,
                            },
                            () => {
                              applied = true;
                              setFirstDraft((draft) =>
                                draft?.id === id ? undefined : draft,
                              );
                            },
                            intent.signal,
                          );
                        } catch {
                          // Preserve the draft; do not create or send a second time.
                        } finally {
                          if (!intent.signal.aborted) {
                            showTask(!applied);
                            setStarting(false);
                          }
                        }
                      })();
                    });
                  }}
                />
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}
