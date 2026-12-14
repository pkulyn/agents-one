import {
  FileText,
  ChevronDown,
  Brain,
  Activity,
  Folder,
  RefreshCw,
  Wrench,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  codeOf,
  MobileWebError,
  part,
  type Conversation,
  type Message,
  type Mutation,
  type OwnerApi,
  type Receipt,
  type Run,
} from "./mobile-api";
import { errorText, humanize } from "./feedback";
import { Back, Composer } from "./TaskForms";
import { ConversationModelPicker } from "./ConversationModelPicker";
import { eligiblePolicies, type Catalog } from "./policies";
import { conversationAccessModeForPolicy } from "../../../src/shared/conversation-access-mode";
import { RuntimeIdentity, useRuntimeAvatars } from "./RuntimeIdentity";
import { TaskExecutionIndicator } from "./TaskExecutionIndicator";
import { usePreferences } from "./preferences";
import { refreshOutcome, useVisibleRefresh } from "./useVisibleRefresh";

const problemStatuses = new Set<Run["status"]>([
  "failed",
  "cancelled",
  "timed_out",
  "review_required",
  "reconciliation_required",
]);

// Hide only matching trailing receipt lines. Prose, unmatched declarations
// and paths never become file capabilities.
function answerText(message: Message): string {
  if (!message.deliveries?.length) return message.content;
  return message.content.replace(
    /(?:^|\n)\[(?:交付物|交付契约)\][ \t]*\r?\n((?:[ \t]*(?:路径|SHA-?256|变更摘要|来源机器)[ \t]*[：:][^\n]*(?:\n|$))+)[ \t]*$/i,
    (block: string) => {
      const hashes = Array.from(
        block.matchAll(/SHA-?256[ \t]*[：:][ \t]*([a-f0-9]{64})[ \t]*\r?$/gim),
      );
      return hashes.length &&
        hashes.length ===
          (block.match(/^[ \t]*路径[ \t]*[：:]/gm)?.length ?? 0) &&
        hashes.every(([, hash]) =>
          message.deliveries?.some(
            (file) => file.sha256 === hash.toLowerCase(),
          ),
        )
        ? ""
        : block;
    },
  );
}

function DocumentReader({
  api,
  message,
  file,
}: {
  api: OwnerApi;
  message: Message;
  file: NonNullable<Message["deliveries"]>[number];
}): React.JSX.Element {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Conversation["documentPreview"]>();
  const [error, setError] = useState(false);
  const { id, conversationId } = message;
  const { sha256 } = file;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api
      .read(
        "Conversation",
        `conversations/${part(conversationId)}`,
        controller.signal,
        { previewMessage: id, previewHash: sha256 },
      )
      .then((row) => {
        if (controller.signal.aborted) return;
        const result = row.documentPreview;
        if (
          row.id !== conversationId ||
          result?.messageId !== id ||
          result.sha256 !== sha256
        )
          throw Error("mismatch");
        setPreview(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [api, open, id, conversationId, sha256]);
  return (
    <>
      <button
        className="read-delivery"
        type="button"
        aria-expanded={open}
        onClick={() => {
          setError(false);
          setPreview(undefined);
          setOpen(!open);
        }}
      >
        {t(open ? "Close document" : "Read document")}
      </button>
      {open && (
        <div className="delivery-reader" role="region" aria-label={file.name}>
          {error ? (
            t("Preview unavailable. Check the original file on the computer.")
          ) : !preview ? (
            t("Loading document…")
          ) : (
            <>
              {/\.(md|markdown)$/i.test(file.name) ? (
                <Markdown
                  skipHtml
                  remarkPlugins={[remarkGfm]}
                  components={{
                    img: () => null,
                    a: ({ children }) => <span>{children}</span>,
                  }}
                >
                  {preview.text}
                </Markdown>
              ) : (
                <pre>{preview.text}</pre>
              )}
              {preview.truncated && (
                <small>{t("Showing the first part only.")}</small>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
function DeliveryCards({
  message,
  api,
}: {
  message: Message;
  api: OwnerApi;
}): React.ReactNode {
  const { t } = usePreferences();
  return message.deliveries?.map((file, i) => (
    <details className="delivery-card" key={`${file.sha256}:${i}`}>
      <summary>
        <FileText aria-hidden="true" />
        <span>
          <strong>{file.name}</strong>
          <small>
            {[file.source, `${file.size.toLocaleString()} ${t("bytes")}`]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <ChevronDown aria-hidden="true" />
      </summary>
      {/\.(?:md|markdown|txt|csv|tsv|json|docx|xlsx|pptx|pdf)$/i.test(
        file.name,
      ) && (
        <DocumentReader
          key={`${message.id}:${file.sha256}`}
          api={api}
          file={file}
          message={message}
        />
      )}
      {file.summary && <p>{file.summary}</p>}
      {file.path && <code>{file.path}</code>}
      <code>SHA-256: {file.sha256}</code>
    </details>
  ));
}

function RunActivitySummary({ run }: { run: Run }): React.JSX.Element | null {
  const { t } = usePreferences();
  const activity = run.activity ?? [];
  const progress = activity.filter((event) => event.type === "progress");
  const thinking = progress.some((event) =>
    /think|reason|思考|推理/i.test(event.summary),
  );
  const tools = activity.filter((event) => event.type === "tool_call").length;
  const latest = activity.at(-1);
  if (!latest) return null;
  return (
    <div className="run-activity-summary">
      {progress.length > 0 && (
        <span>
          {thinking ? (
            <Brain aria-hidden="true" />
          ) : (
            <Activity aria-hidden="true" />
          )}
          {t(thinking ? "Thinking" : "Working")}
        </span>
      )}
      {tools > 0 && (
        <span>
          <Wrench aria-hidden="true" />
          {t("Tool calls")} {tools}
        </span>
      )}
      <small aria-live="polite">
        {latest.toolName
          ? `${latest.toolName} · ${t(latest.type === "tool_call" ? "Working" : "Tool step completed")}`
          : latest.summary.slice(0, 240)}
      </small>
    </div>
  );
}

export interface FirstDraft {
  id: string;
  text: string;
  policyId: string;
}
export interface TaskPreview {
  conversation: Conversation;
  messages: Message[];
  messagesRevision?: string;
  hasMoreBefore: boolean;
}
interface Detail extends TaskPreview {
  runs: Run[];
}

const messageNames: Record<Message["kind"], string> = {
  user: "You",
  assistant: "Assistant",
  control: "Task update",
  tool_summary: "Tool summary",
  error: "Error",
};

const terminal = ["succeeded", "failed", "cancelled", "timed_out"];

function subscribeOnline(changed: () => void): () => void {
  window.addEventListener("offline", changed);
  window.addEventListener("online", changed);
  return () => {
    window.removeEventListener("offline", changed);
    window.removeEventListener("online", changed);
  };
}

function verifyMessages(messages: Message[], id: string): void {
  if (messages.some((message) => message.conversationId !== id))
    throw new MobileWebError("protocol_incompatible");
}

export function TaskDetail({
  api,
  id,
  title,
  preview,
  remember,
  discard,
  catalog,
  connected,
  canAdvance,
  canStop,
  blocked,
  stopRequested,
  maxText,
  refreshVersion,
  firstDraft,
  clearFirstDraft,
  back,
  reconnect,
  notices,
  ownerProblem,
  awaitingResponse,
  submit,
}: {
  api: OwnerApi;
  id: string;
  title?: string;
  preview?: TaskPreview;
  remember: (preview: TaskPreview) => void;
  discard: (id: string) => void;
  catalog: Catalog;
  connected: boolean;
  canAdvance: boolean;
  canStop: boolean;
  blocked: boolean;
  stopRequested: (runId: string) => boolean;
  maxText: number;
  refreshVersion: number;
  firstDraft?: FirstDraft;
  clearFirstDraft: (id: string) => void;
  back: () => void;
  reconnect: () => void;
  notices: React.ReactNode;
  ownerProblem: boolean;
  awaitingResponse: boolean;
  submit: (
    mutation: Mutation,
    applied?: (receipt: Receipt) => void,
  ) => Promise<void>;
}): React.JSX.Element {
  const { t } = usePreferences();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const scroll = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);
  const [detail, setDetail] = useState<Detail | undefined>(() =>
    preview ? { ...preview, runs: [] } : undefined,
  );
  const [checkedThisOpen, setCheckedThisOpen] = useState(false);
  const [older, setOlder] = useState<{
    messages: Message[];
    hasMoreBefore: boolean;
  }>();
  const [runNeedsRefresh, setRunNeedsRefresh] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [historyProblem, setHistoryProblem] = useState<string>();
  const [pageProblem, setPageProblem] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [textInput, setText] = useState<string>();
  const text = textInput ?? firstDraft?.text ?? "";
  const observed = useRef<{ id: string; terminal?: Run }>(undefined);
  const path = `conversations/${part(id)}`;
  const loadModels = useCallback(
    (signal: AbortSignal) =>
      api.read(
        "ConversationModelOptions",
        `conversations/${part(id)}/models`,
        signal,
      ),
    [api, id],
  );

  const refresh = useVisibleRefresh(connected, 8_000, async (signal) => {
    try {
      const snapshot = await api.conversation(id, signal, !detail);
      const { recentMessages, liveRun, ...conversation } = snapshot;
      if (conversation.id !== id)
        throw new MobileWebError("protocol_incompatible");
      if (signal.aborted) return;
      setCheckedThisOpen(true);
      // Make the confirmed task and cached transcript available even if its
      // latest message page or live activity cannot be fetched immediately.
      setDetail((previous) => ({
        conversation,
        messages: previous?.messages ?? [],
        messagesRevision: previous?.messagesRevision,
        hasMoreBefore: previous?.hasMoreBefore ?? false,
        runs: previous?.runs ?? [],
      }));
      // An unchanged Owner revision represents the same persisted transcript.
      // Do not spend a read on the same page every time the composer polls.
      let page = {
        items: detail?.messages ?? [],
        hasMoreBefore: detail?.hasMoreBefore ?? false,
      };
      let pageRevision = detail?.messagesRevision;
      let pageRetry: ReturnType<typeof refreshOutcome> = undefined;
      let pageError: string | undefined;
      if (recentMessages) {
        verifyMessages(recentMessages.items, id);
        page = recentMessages;
        pageRevision = conversation.revision;
      } else if (pageRevision !== conversation.revision) {
        try {
          page = await api.read("MessagePage", `${path}/messages`, signal, {
            limit: "30",
          });
          verifyMessages(page.items, id);
          pageRevision = conversation.revision;
        } catch (error) {
          pageRetry = refreshOutcome(error);
          if (!pageRetry || signal.aborted) throw error;
          pageError = codeOf(error);
        }
      }
      if (signal.aborted) return;
      const transcript = {
        conversation,
        messages: page.items,
        messagesRevision: pageRevision,
        hasMoreBefore: page.hasMoreBefore,
      };
      if (!pageError) {
        remember(transcript);
        setDetail((previous) => ({
          ...transcript,
          runs: previous?.runs ?? [],
        }));
      }
      // The Owner removes finished IDs from the active list. Fetch the last
      // observed Run's terminal state instead of treating a stop receipt as one.
      const active = conversation.activeRunIds.slice(0, 8);
      const runIds = active.length
        ? active
        : observed.current
          ? [observed.current.id]
          : [];
      const runs = await Promise.allSettled(
        runIds.map(async (runId) => {
          if (!active.length && observed.current?.terminal?.runId === runId)
            return observed.current.terminal;
          const run =
            active.includes(runId) && liveRun?.runId === runId
              ? liveRun
              : await api.runActivity(runId, signal);
          if (
            run.runId !== runId ||
            run.conversationId !== id ||
            run.runtimeId !== conversation.runtimeId
          )
            throw new MobileWebError("protocol_incompatible");
          return run;
        }),
      );
      if (signal.aborted) return;
      const verifiedRuns = runs.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      const last = verifiedRuns[0];
      if (active.length || last) {
        observed.current = {
          id: active[0] ?? last.runId,
          ...(last &&
            terminal.includes(last.status) &&
            (!active.length || active[0] === last.runId) && { terminal: last }),
        };
      }
      setDetail({
        conversation,
        messages: page.items,
        messagesRevision: pageRevision,
        hasMoreBefore: page.hasMoreBefore,
        runs: verifiedRuns,
      });
      const retry = runs.find(
        (result) =>
          result.status === "rejected" && refreshOutcome(result.reason),
      );
      setRunNeedsRefresh(!navigator.onLine || !!retry);
      setProblem(undefined);
      setPageProblem(pageError);
      if (retry?.status === "rejected") return refreshOutcome(retry.reason);
      return (
        pageRetry ??
        (active.length === 1 && (!last || last.status === "running")
          ? "live_run"
          : undefined)
      );
    } catch (error) {
      if (signal.aborted) return;
      const code = codeOf(error);
      if (
        error instanceof MobileWebError &&
        [401, 403, 404].includes(error.status)
      ) {
        discard(id);
        setCheckedThisOpen(false);
        setDetail(undefined);
        setOlder(undefined);
      }
      setProblem(code);
      return refreshOutcome(error);
    }
  });
  useEffect(() => {
    const offline = (): void => setRunNeedsRefresh(true);
    window.addEventListener("offline", offline);
    return () => window.removeEventListener("offline", offline);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion]);

  const seenReplies = new Set<string>();
  const messages = [
    ...new Map(
      [...(older?.messages ?? []), ...(detail?.messages ?? [])].map(
        (message) => [message.id, message],
      ),
    ).values(),
  ]
    .filter((message) => {
      if (message.kind !== "assistant" || !message.runId) return true;
      const key = JSON.stringify([
        message.runId,
        message.runtimeId,
        message.content,
      ]);
      if (seenReplies.has(key)) return false;
      seenReplies.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        a.messageSeq.length - b.messageSeq.length ||
        a.messageSeq.localeCompare(b.messageSeq),
    );
  const hasMore = older?.hasMoreBefore ?? detail?.hasMoreBefore;
  async function more(): Promise<void> {
    if (loadingOlder || !messages[0]) return;
    setLoadingOlder(true);
    try {
      const page = await api.read(
        "MessagePage",
        `${path}/messages`,
        undefined,
        { limit: "30", beforeSeq: messages[0].messageSeq },
      );
      verifyMessages(page.items, id);
      setOlder((previous) => ({
        messages: [...page.items, ...(previous?.messages ?? [])],
        hasMoreBefore: page.hasMoreBefore,
      }));
      setHistoryProblem(undefined);
    } catch (error) {
      const code = codeOf(error);
      if (code === "cursor_expired") {
        setOlder(undefined);
        refresh();
      }
      setHistoryProblem(code);
    } finally {
      setLoadingOlder(false);
    }
  }

  const conversation = detail?.conversation;
  const runtime = catalog.runtimes.find(
    (runtime) => runtime.id === conversation?.runtimeId,
  );
  const projectName =
    conversation?.projectId &&
    catalog.projects.find(({ id }) => id === conversation.projectId)?.name;
  const syncedPolicyIds = conversation?.accessModePolicyIds;
  const syncMode = !!syncedPolicyIds?.length;
  const policies = eligiblePolicies(catalog, "advance").filter(
    (policy) =>
      policy.runtimeId === conversation?.runtimeId &&
      (policy.projectId ?? null) === (conversation.projectId ?? null) &&
      (!syncMode || syncedPolicyIds.includes(policy.id)),
  );
  const writable =
    canAdvance &&
    conversation?.sourceKind === "runtime_conversation" &&
    conversation.allowedActions.includes("advance") &&
    policies.length > 0;
  const visible = messages.filter((message) => message.visibleToUser);

  const images = useRuntimeAvatars(api, connected && online, catalog.runtimes, [
    ...(conversation ? [conversation.runtimeId] : []),
    ...visible.flatMap((message) =>
      message.kind === "assistant" && message.runtimeId
        ? [message.runtimeId]
        : [],
    ),
  ]);
  const verified =
    checkedThisOpen && connected && online && !problem && !runNeedsRefresh;
  const activeIds = conversation?.activeRunIds ?? [];
  const running =
    verified &&
    detail?.runs.find(
      (run) => run.status === "running" && activeIds.includes(run.runId),
    );
  const stops = canStop
    ? (detail?.runs ?? [])
        .filter(
          (run) =>
            activeIds.includes(run.runId) &&
            run.allowedActions.includes("cancel") &&
            ["queued", "running", "review_required"].includes(run.status),
        )
        .map((run) => ({
          id: run.runId,
          requested: stopRequested(run.runId),
          stop: () => void submit({ action: "cancelRun", runId: run.runId }),
        }))
    : [];
  const lastMessageId = visible.at(-1)?.id;
  const runningId = running ? running.runId : undefined;
  useLayoutEffect(() => {
    if (nearEnd.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [lastMessageId, runningId]);

  return (
    <section className="chat" aria-labelledby="detail-title">
      <header className="chat-header">
        <Back onClick={back} iconOnly />
        <div className="chat-title">
          <div>
            <h1 id="detail-title">
              {conversation?.title ?? title ?? t("Task details")}
            </h1>
            {projectName && (
              <p className="project-label quiet">
                <Folder aria-hidden="true" />
                {projectName}
              </p>
            )}
          </div>
        </div>
        <button
          className="icon-button"
          aria-label={t(connected ? "Refresh task" : "Refresh computer")}
          onClick={connected ? refresh : reconnect}
        >
          <RefreshCw aria-hidden="true" />
        </button>
      </header>
      <div className="chat-notices">{notices}</div>
      <div
        className="chat-body"
        ref={scroll}
        tabIndex={0}
        aria-label={t("Messages")}
        onScroll={(event) => {
          const pane = event.currentTarget;
          nearEnd.current =
            pane.scrollHeight - pane.scrollTop - pane.clientHeight < 48;
        }}
      >
        {problem &&
          !(ownerProblem && refreshOutcome(new MobileWebError(problem))) && (
            <p role="alert" className="notice">
              {t(errorText(problem))}
            </p>
          )}
        {!conversation || !detail ? (
          awaitingResponse ? (
            <p className="quiet" role="status">
              {t("Message sent. Waiting for the agent…")}
            </p>
          ) : (
            !problem && (
              <p className="quiet">
                {t(connected ? "Loading task…" : "Waiting for the computer…")}
              </p>
            )
          )
        ) : (
          <>
            {hasMore && (
              <button
                className="secondary more"
                disabled={!connected || loadingOlder}
                onClick={() => void more()}
              >
                {t(loadingOlder ? "Loading…" : "Earlier messages")}
              </button>
            )}
            {(historyProblem || pageProblem) && (
              <p className="notice" role="alert">
                {t(errorText(historyProblem ?? pageProblem!))}
              </p>
            )}
            {visible.length ? (
              <ol className="messages">
                {visible.map((message) => (
                  <li key={message.id} className={`message ${message.kind}`}>
                    <div
                      className={
                        message.kind === "user" ? "sr-only" : "message-from"
                      }
                    >
                      {message.kind === "assistant" ? (
                        <RuntimeIdentity
                          runtime={
                            message.runtimeId &&
                            message.runtimeId !== conversation.runtimeId
                              ? catalog.runtimes.find(
                                  ({ id }) => id === message.runtimeId,
                                )
                              : runtime
                          }
                          fallback="Assistant"
                          images={images}
                        />
                      ) : (
                        t(messageNames[message.kind])
                      )}
                    </div>
                    {message.kind === "assistant" ? (
                      <div className="message-markdown">
                        <Markdown
                          skipHtml
                          remarkPlugins={[remarkGfm]}
                          components={{
                            img: ({ alt }) => (alt ? <span>{alt}</span> : null),
                            a: ({ href, children }) =>
                              href && /^(https?:|mailto:)/i.test(href) ? (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  {children}
                                </a>
                              ) : (
                                <span>{children}</span>
                              ),
                            table: ({ children }) => (
                              <div className="markdown-table" tabIndex={0}>
                                <table>{children}</table>
                              </div>
                            ),
                          }}
                        >
                          {answerText(message)}
                        </Markdown>
                        <DeliveryCards api={api} message={message} />
                      </div>
                    ) : (
                      <p>{message.content}</p>
                    )}
                  </li>
                ))}
              </ol>
            ) : !awaitingResponse &&
              detail.messagesRevision === conversation.revision ? (
              <p className="quiet">{t("No visible messages yet.")}</p>
            ) : null}
            {(activeIds.length > 0 ||
              awaitingResponse ||
              detail.runs.some((run) => problemStatuses.has(run.status)) ||
              (conversation.lastRunStatus &&
                problemStatuses.has(conversation.lastRunStatus))) && (
              <div className="run-panel" aria-label={t("Run status")}>
                {(activeIds.length > 0 || awaitingResponse) && (
                  <div className="run-feedback">
                    <RuntimeIdentity
                      runtime={runtime}
                      fallback="Assistant"
                      images={images}
                    />
                    {running ? (
                      <>
                        <RunActivitySummary run={running} />
                        <TaskExecutionIndicator
                          key={running.runId}
                          startedAt={running.startedAt}
                        />
                      </>
                    ) : (
                      <p className="quiet" role="status">
                        {t(
                          !checkedThisOpen && activeIds.length
                            ? "Refreshing conversation…"
                            : !verified && activeIds.length
                              ? "Waiting for the connection to recover…"
                              : activeIds.length
                                ? "Task is active. Refreshing progress…"
                                : "Message sent. Waiting for the agent…",
                        )}
                      </p>
                    )}
                  </div>
                )}
                {detail.runs
                  .filter((run) => problemStatuses.has(run.status))
                  .map((run) => (
                    <p className="run-outcome quiet" key={run.runId}>
                      {t(humanize(run.status))}
                    </p>
                  ))}
                {!detail.runs.length &&
                  !activeIds.length &&
                  conversation.lastRunStatus &&
                  problemStatuses.has(conversation.lastRunStatus) && (
                    <p className="run-outcome quiet">
                      {t(humanize(conversation.lastRunStatus))}
                    </p>
                  )}
              </div>
            )}
            {writable && firstDraft && !blocked && (
              <p className="notice">
                {t("Task created. The first message was not sent.")}
              </p>
            )}
            {!writable && checkedThisOpen && (
              <p className="notice">
                {t(
                  firstDraft
                    ? "The task was created. Its first message has not been sent. Check execution availability on the computer."
                    : "This original task is read-only here. There is no compatible execution policy available for continuing it.",
                )}
              </p>
            )}
          </>
        )}
      </div>
      {conversation && (writable || stops.length > 0) && (
        <div className="composer-dock">
          <Composer
            text={awaitingResponse ? "" : text}
            setText={setText}
            options={policies}
            initialPolicyId={
              (syncMode ? undefined : firstDraft?.policyId) ??
              (conversation.accessMode
                ? policies.find(
                    ({ mode }) =>
                      conversationAccessModeForPolicy(mode) ===
                      conversation.accessMode,
                  )?.id
                : undefined)
            }
            changePolicy={
              syncMode
                ? (policy) => {
                    if (
                      conversationAccessModeForPolicy(policy.mode) !==
                      conversation.accessMode
                    )
                      void submit({
                        action: "setConversationAccessMode",
                        conversationId: id,
                        revision: conversation.revision,
                        executionPolicyId: policy.id,
                      });
                  }
                : undefined
            }
            model={conversation.model || runtime?.model}
            modelControl={
              conversation.canChooseModel ? (
                <ConversationModelPicker
                  label={
                    conversation.model || runtime?.model || t("Choose model")
                  }
                  disabled={blocked || !verified || activeIds.length > 0}
                  load={loadModels}
                  choose={(modelId) =>
                    void submit({
                      action: "setConversationModel",
                      conversationId: id,
                      revision: conversation.revision,
                      modelId,
                    })
                  }
                />
              ) : undefined
            }
            contextUsage={conversation.contextUsage}
            maxText={maxText}
            blocked={blocked || !verified}
            first={!!firstDraft && !awaitingResponse}
            writable={!!writable}
            sendBlocked={activeIds.length > 0}
            stops={stops}
            send={(policy, text) =>
              void submit(
                {
                  action: "createTurn",
                  conversationId: id,
                  revision: conversation.revision,
                  text,
                  projectId: conversation.projectId ?? null,
                  executionPolicyId: policy.id,
                },
                () => {
                  setText("");
                  clearFirstDraft(id);
                },
              )
            }
          />
        </div>
      )}
    </section>
  );
}
