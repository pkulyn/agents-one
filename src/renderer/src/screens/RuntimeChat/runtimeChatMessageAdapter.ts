import { runtimeModelFailureKind } from "../../../../shared/runtime-model-errors";
import {
  parseRuntimeQuestion,
  stripRuntimeDeliveryBlocks,
} from "../../../../shared/runtime-question";
import type {
  AgentRuntimeArtifact,
  AgentRuntimeEvent,
} from "../../../../shared/agent-runtimes";
import type { RuntimeConversationMessage } from "../../../../shared/runtime-conversations";
import type {
  Attachment,
  ChatBubbleMessage,
  ChatMessage,
  ClarifyMessage,
  ReasoningMessage,
  ToolCallMessage,
  ToolResultMessage,
  ChatMessageAgentIdentity,
} from "../Chat/types";
import { isSyntheticRemoteReasoningSummary } from "../../../../shared/agent-event-stream";
import { runtimeArtifactMediaUri } from "../Chat/mediaUtils";

export interface RuntimeChatMessageAdapterOptions {
  conversationId?: string;
  /**
   * Runtime protocol markers (for example collaboration proposals) can be
   * removed before the native MessageRow renders the assistant bubble.
   */
  getAgentContent?: (message: RuntimeConversationMessage) => string;
  /** Live events keep their last tool call open until a result arrives. */
  live?: boolean;
  idPrefix?: string;
  /** Identity of the Runtime that produced a live or durable event trace. */
  agentIdentity?: ChatMessageAgentIdentity;
  /** Localizes platform-authored fallback rows; Runtime-authored text is unchanged. */
  translate?: (key: string, options?: Record<string, unknown>) => string;
}

const DEFAULT_PLATFORM_TEXT: Record<string, string> = {
  "runtimeChat.events.noDetail": "运行时未提供详细信息。",
  "runtimeChat.events.cancelled": "任务已取消",
  "runtimeChat.events.wordInputError":
    "无法读取 Word 文档，请确认文件有效、未加密，并使用 .docx 格式。",
  "runtimeChat.events.modelErrors.quota":
    "模型额度已用尽或达到调用上限，请更换可用模型或检查额度后重试。",
  "runtimeChat.events.modelErrors.auth":
    "模型认证失败，请检查 API 密钥或登录状态后重试。",
  "runtimeChat.events.modelErrors.model":
    "当前模型不可用或不支持本轮附件，请更换支持该输入的模型。",
  "runtimeChat.events.modelErrors.network":
    "模型服务连接失败，请检查网络或服务状态后重试。",
  "runtimeChat.events.modelsUnavailable":
    "OpenCode 暂无可用模型，请检查模型权限或额度后重试。",
  "runtimeChat.events.timedOut": "任务已超时，请重试。",
  "runtimeChat.events.inactive":
    "智能体已 10 分钟无响应，可继续等待或停止后重试。",
  "runtimeChat.events.traceUnavailable": "思考记录未上报",
  "runtimeChat.events.executionTraceUnavailable":
    "执行记录 · 未上报思考或工具调用",
  "runtimeChat.events.toolsWithoutReasoning":
    "该智能体的运行服务本轮提供了工具调用记录，但没有提供可展示的思考摘要。",
  "runtimeChat.events.lifecycleOnly":
    "该智能体的运行服务本轮只返回了生命周期和最终答复，没有提供可展示的思考摘要或工具调用事件。",
};

function platformText(
  options: Pick<RuntimeChatMessageAdapterOptions, "translate">,
  key: string,
): string {
  return options.translate?.(key) || DEFAULT_PLATFORM_TEXT[key] || key;
}

function identityForMessage(
  message: RuntimeConversationMessage,
): ChatMessageAgentIdentity | undefined {
  if (!message.agentRuntimeId) return undefined;
  return {
    agentRuntimeId: message.agentRuntimeId,
    ...(message.agentName ? { agentName: message.agentName } : {}),
    agentAvatar: message.agentAvatar ?? null,
    ...(message.agentColor ? { agentColor: message.agentColor } : {}),
    ...(message.collaborationRole
      ? { collaborationRole: message.collaborationRole }
      : {}),
    ...(message.collaborationAssignmentId
      ? { collaborationAssignmentId: message.collaborationAssignmentId }
      : {}),
  };
}

function withIdentity<T extends ChatMessage>(
  message: T,
  identity?: ChatMessageAgentIdentity,
): T {
  return identity ? { ...message, ...identity } : message;
}

function normalizedSummary(summary: string): string {
  return summary.replace(/\s+/g, " ").trim();
}

/** Pi (and a few CLI versions) emit cumulative reasoning snapshots. */
function isReasoningSnapshotOf(left: string, right: string): boolean {
  const a = normalizedSummary(left)
    .replace(/^Pi 思考：/, "")
    .toLowerCase();
  const b = normalizedSummary(right)
    .replace(/^Pi 思考：/, "")
    .toLowerCase();
  return Boolean(a && b && a !== b && (a.startsWith(b) || b.startsWith(a)));
}

/** Recover a stable human-readable tool name from legacy flat summaries. */
export function toolNameFromRuntimeSummary(summary: string): string {
  const value = normalizedSummary(summary);
  const match =
    value.match(/(?:MCP|技能|工具|受控工作区)\s+([^：:.。\s]+)/i) ||
    value.match(/正在调用\s*([^：:.。\s]+)/i) ||
    value.match(/调用\s+([^：:.。\s]+)/i) ||
    value.match(/已收到\s*([^：:.。\s]+)结果/i) ||
    value.match(/已完成\s*([^：:.。\s]+)/i);
  return match?.[1]?.trim() || "工具";
}

function nativeToolName(name: string): string {
  if (/^(bash|cmd|shell|terminal|command|命令)$/i.test(name)) {
    return "Terminal";
  }
  if (/^(read|read_file|workspace_read)$/i.test(name)) return "Read File";
  if (/^(write|write_file|edit|workspace_write)$/i.test(name))
    return "Write File";
  if (name === "workspace_list") return "List Files";
  if (name === "workspace_search") return "Search Files";
  if (name === "workspace_delete") return "Delete File";
  return name;
}

function toolArgumentsFromSummary(summary: string): string {
  const value = normalizedSummary(summary);
  const separator = value.search(/[：:]/);
  if (separator < 0) return value;
  return value.slice(separator + 1).trim() || value;
}

interface RuntimeToolEvidence {
  name: string;
  callId?: string;
  input?: string;
  output?: string;
  office?: boolean;
}

function runtimeToolEvidence(event: AgentRuntimeEvent): RuntimeToolEvidence {
  const tool = event.tool;
  return {
    name: nativeToolName(
      tool?.name || toolNameFromRuntimeSummary(event.summary),
    ),
    ...(tool?.callId ? { callId: tool.callId } : {}),
    ...(tool?.office ? { office: true } : {}),
    ...(tool?.inputSummary
      ? { input: tool.inputSummary }
      : event.type === "tool_call"
        ? { input: toolArgumentsFromSummary(event.summary) }
        : {}),
    ...(tool?.outputSummary
      ? { output: tool.outputSummary }
      : event.type === "tool_result"
        ? { output: event.detail || event.summary }
        : {}),
  };
}

function eventDetail(
  event: AgentRuntimeEvent,
  options: Pick<RuntimeChatMessageAdapterOptions, "translate"> = {},
): string {
  return (
    event.detail?.trim() ||
    normalizedSummary(event.summary) ||
    platformText(options, "runtimeChat.events.noDetail")
  );
}

const HIDDEN_PLATFORM_PROGRESS = new Set([
  "已建立不会自动到期的受控本机工作区授权；任务结束或取消时撤销。",
  "本轮未授予远程工作区权限，已按普通只读对话执行。",
]);

export function isPlatformLifecycleProgress(event: AgentRuntimeEvent): boolean {
  const summary = normalizedSummary(event.summary);
  return (
    HIDDEN_PLATFORM_PROGRESS.has(summary) ||
    /^(?:one_model_call|one_compaction_|one_.*retry|one_session_)/.test(
      event.code || "",
    ) ||
    /^One 模型调用 \d+\/\d+/.test(summary) ||
    /^(?:Gateway 状态查询暂时失败|办公端工作区连接暂时失败)/.test(summary)
  );
}

function isImageArtifact(artifact: AgentRuntimeArtifact): boolean {
  return Boolean(
    artifact.id &&
    ((artifact.mime || "").toLowerCase().startsWith("image/") ||
      /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(artifact.label)),
  );
}

function runtimeArtifactMediaTokens(
  execution: RuntimeConversationMessage["execution"],
): string {
  return (execution?.artifacts || [])
    .filter(isImageArtifact)
    .map((artifact) => {
      return `MEDIA:\`${runtimeArtifactMediaUri(
        execution!.runId,
        artifact.id!,
        artifact.label,
      )}\``;
    })
    .join("\n");
}

const EXPLICIT_MEDIA_TOKEN_RE =
  /MEDIA[：:][ \t]*(?:`[^`\n]+`|"[^"\n]+"|'[^'\n]+'|\S+)/gi;

/** Remove remote/private paths once their Artifact API copy is available. */
function removeRemoteArtifactMediaTokens(
  content: string,
  execution: RuntimeConversationMessage["execution"],
): string {
  if (!execution?.artifacts?.some(isImageArtifact)) return content;
  return content
    .replace(EXPLICIT_MEDIA_TOKEN_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function runtimeArtifactAttachments(
  execution: RuntimeConversationMessage["execution"],
): Attachment[] {
  return (execution?.artifacts || [])
    .filter(
      (artifact) =>
        artifact.id &&
        !artifact.content &&
        artifact.kind !== "diff" &&
        !isImageArtifact(artifact),
    )
    .map((artifact, index) => ({
      id: `runtime-artifact-${artifact.id || index}`,
      kind: "path-ref" as const,
      name: artifact.label,
      mime: artifact.mime || "application/octet-stream",
      size: artifact.size || 0,
      runtimeArtifact: {
        runId: execution!.runId,
        artifactId: artifact.id!,
        ...(artifact.sourcePath ? { sourcePath: artifact.sourcePath } : {}),
        ...(artifact.sourceMachine
          ? { sourceMachine: artifact.sourceMachine }
          : {}),
        ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}),
      },
    }));
}

function runtimeEventMessages(
  events: AgentRuntimeEvent[],
  options: Pick<
    RuntimeChatMessageAdapterOptions,
    "live" | "idPrefix" | "agentIdentity" | "translate"
  > = {},
): ChatMessage[] {
  const prefix = options.idPrefix || "runtime";
  const messages: ChatMessage[] = [];
  const callIndexes = new Map<string, number>();
  const callIndexesById = new Map<string, number>();
  const activeCallNames: string[] = [];

  const findCallIndex = (
    name: string,
    callId?: string,
    allowLatestFallback = true,
  ): number | undefined => {
    if (callId) {
      const byId = callIndexesById.get(callId);
      if (byId !== undefined) return byId;
    }
    const direct = callIndexes.get(name);
    if (direct !== undefined) return direct;
    if (!allowLatestFallback) return undefined;
    return activeCallNames
      .slice()
      .reverse()
      .map((candidate) => callIndexes.get(candidate))
      .find((index): index is number => index !== undefined);
  };

  let timedReasoning: ReasoningMessage["timing"];
  let timedReasoningRow: ReasoningMessage | undefined;
  let lastReasoningAt: number | undefined;
  const finishReasoning = (timestamp?: number): void => {
    if (!timedReasoning) return;
    const end =
      typeof timestamp === "number" &&
      Number.isFinite(timestamp) &&
      timestamp >= timedReasoning.startedAt
        ? timestamp
        : lastReasoningAt !== undefined &&
            lastReasoningAt > timedReasoning.startedAt
          ? lastReasoningAt
          : undefined;
    if (end !== undefined) timedReasoning.endedAt = end;
    else if (timedReasoningRow) delete timedReasoningRow.timing;
    timedReasoning = undefined;
    timedReasoningRow = undefined;
    lastReasoningAt = undefined;
  };

  for (const event of events) {
    const id = `${prefix}:event:${event.id}`;
    if (event.code === "runtime_inactive") continue;
    if (
      [
        "tool_call",
        "tool_result",
        "message",
        "completed",
        "error",
        "cancelled",
        "timed_out",
      ].includes(event.type)
    ) {
      finishReasoning(event.createdAt);
    }
    if (
      event.type === "message" &&
      event.code === "user_input" &&
      event.detail?.trim()
    ) {
      messages.push({
        id,
        kind: "user",
        role: "user",
        content: event.detail,
        timestamp: event.createdAt,
      });
      continue;
    }
    if (
      event.type === "message" &&
      event.code === "assistant_progress" &&
      event.detail?.trim()
    ) {
      messages.push(
        withIdentity(
          {
            id,
            kind: "assistant",
            role: "agent",
            content: event.detail,
            assistantProgress: true,
            timestamp: event.createdAt,
          },
          options.agentIdentity,
        ),
      );
      continue;
    }
    if (event.type === "progress") {
      if (isPlatformLifecycleProgress(event)) continue;
      const previous = messages.at(-1);
      const detail = eventDetail(event, options);
      if (
        previous?.kind === "reasoning" &&
        (!previous.timing || previous.timing.endedAt === undefined)
      ) {
        if (
          timedReasoning &&
          Number.isFinite(event.createdAt) &&
          event.createdAt >= timedReasoning.startedAt
        )
          lastReasoningAt = Math.max(
            lastReasoningAt ?? event.createdAt,
            event.createdAt,
          );
        if (isReasoningSnapshotOf(previous.text, detail)) {
          previous.text =
            detail.length > previous.text.length ? detail : previous.text;
          continue;
        }
        // Pi streams reasoning as token-sized deltas rather than cumulative
        // snapshots. Keep one reasoning block until a tool event interrupts it;
        // otherwise the transcript shows dozens of one-word "思考" rows.
        if (detail && detail !== previous.text) {
          previous.text = `${previous.text.trimEnd()} ${detail}`.trim();
          continue;
        }
        if (!detail) continue;
      }
      finishReasoning();
      timedReasoning = Number.isFinite(event.createdAt)
        ? { startedAt: event.createdAt }
        : undefined;
      lastReasoningAt = timedReasoning?.startedAt;
      const message: ReasoningMessage = {
        id,
        kind: "reasoning",
        role: "agent",
        text: detail,
        ...(timedReasoning ? { timing: timedReasoning } : {}),
      };
      const row = withIdentity(message, options.agentIdentity);
      timedReasoningRow = timedReasoning ? row : undefined;
      messages.push(row);
      continue;
    }

    if (event.type === "tool_call") {
      const evidence = runtimeToolEvidence(event);
      const callId = evidence.callId || `${prefix}:call:${event.id}`;
      const existingIndex = callIndexesById.get(callId);
      const existing =
        existingIndex === undefined ? undefined : messages[existingIndex];
      if (existing?.kind === "tool_call" && existingIndex !== undefined) {
        existing.name = evidence.name;
        if (evidence.input) existing.args = evidence.input;
        if (evidence.office) existing.office = true;
        existing.status = options.live ? "running" : "completed";
        callIndexes.set(evidence.name, existingIndex);
        continue;
      }
      const message: ToolCallMessage = {
        id,
        kind: "tool_call",
        role: "agent",
        callId,
        name: evidence.name,
        args: evidence.input || toolArgumentsFromSummary(event.summary),
        status: options.live ? "running" : "completed",
        ...(evidence.office ? { office: true } : {}),
      };
      callIndexes.set(evidence.name, messages.length);
      callIndexesById.set(callId, messages.length);
      activeCallNames.push(evidence.name);
      messages.push(withIdentity(message, options.agentIdentity));
      continue;
    }

    if (event.type === "tool_result") {
      const evidence = runtimeToolEvidence(event);
      const callIndex = findCallIndex(evidence.name, evidence.callId);
      const call = callIndex === undefined ? undefined : messages[callIndex];
      const callId =
        evidence.callId ||
        (call && call.kind === "tool_call"
          ? call.callId
          : `${prefix}:call:${event.id}`);
      if (call && call.kind === "tool_call" && callIndex !== undefined) {
        (messages[callIndex] as ToolCallMessage).status = "completed";
      }
      const result: ToolResultMessage = {
        id,
        kind: "tool_result",
        role: "agent",
        callId,
        name: call && call.kind === "tool_call" ? call.name : evidence.name,
        content: evidence.output || eventDetail(event, options),
        ...(evidence.office || (call?.kind === "tool_call" && call.office)
          ? { office: true }
          : {}),
      };
      messages.push(withIdentity(result, options.agentIdentity));
      continue;
    }

    if (event.type === "error" || event.type === "timed_out") {
      const evidence = runtimeToolEvidence(event);
      const rawName =
        event.tool?.name || toolNameFromRuntimeSummary(event.summary);
      const callIndex = findCallIndex(
        evidence.name,
        evidence.callId,
        rawName === "工具",
      );
      const call = callIndex === undefined ? undefined : messages[callIndex];
      if (call && call.kind === "tool_call") {
        call.status = "failed";
      }
      continue;
    }

    if (event.type === "artifact_published") {
      continue;
    }
  }

  if (!options.live) finishReasoning();
  return messages;
}

/** Platform task notices belong in one agent bubble, never event cards. */
function taskNoticeKey(events: AgentRuntimeEvent[]): string | undefined {
  const terminal = [...events]
    .reverse()
    .find((event) =>
      ["cancelled", "timed_out", "completed", "error"].includes(event.type),
    );
  if (terminal?.type === "cancelled") return "runtimeChat.events.cancelled";
  if (terminal?.type === "timed_out") return "runtimeChat.events.timedOut";
  return undefined;
}

function fallbackTaskNoticeKey(content: string): string | undefined {
  const value = content.trim().replace(/[.!。！]+$/u, "");
  if (value.startsWith("[Word input error]"))
    return "runtimeChat.events.wordInputError";
  if (value.startsWith("[OpenCode models unavailable]"))
    return "runtimeChat.events.modelsUnavailable";
  if (
    /^(?:Runtime task was cancelled|Task cancelled|cancelled|任务已取消)$/i.test(
      value,
    )
  ) {
    return "runtimeChat.events.cancelled";
  }
  if (
    /^(?:Runtime task exceeded \d+ms|Runtime task timed out|Task timed out|timed_out|任务已超时(?:，请重试)?)$/i.test(
      value,
    )
  ) {
    return "runtimeChat.events.timedOut";
  }
  return undefined;
}

function runtimeConversationMessage(
  message: RuntimeConversationMessage,
  options: RuntimeChatMessageAdapterOptions,
): ChatBubbleMessage {
  const isUser = message.role === "user";
  const isControlMessage =
    message.role === "system" || Boolean(message.controlAudit);
  const content =
    !isUser && options.getAgentContent
      ? options.getAgentContent(message)
      : message.content;
  const mediaTokens = isUser
    ? ""
    : options.conversationId
      ? ""
      : runtimeArtifactMediaTokens(message.execution);
  const attachments: Attachment[] = isUser
    ? (message.attachments ?? [])
    : options.conversationId
      ? []
      : runtimeArtifactAttachments(message.execution);
  const modelFailureKind = message.execution?.events?.some(
    (event) => event.type === "error" && !event.tool,
  )
    ? runtimeModelFailureKind(content)
    : undefined;
  const noticeKey =
    !isUser && !isControlMessage
      ? taskNoticeKey(message.execution?.events || []) ||
        fallbackTaskNoticeKey(content) ||
        (modelFailureKind
          ? `runtimeChat.events.modelErrors.${modelFailureKind}`
          : undefined)
      : undefined;
  const localizedContent = noticeKey
    ? [
        fallbackTaskNoticeKey(content) || modelFailureKind
          ? ""
          : content.trim(),
        platformText(options, noticeKey),
      ]
        .filter(Boolean)
        .join("\n\n")
    : content;
  const displayContent = isUser
    ? content
    : removeRemoteArtifactMediaTokens(localizedContent, message.execution);
  const startedAt = message.execution?.startedAt;
  const completedAt = message.execution?.completedAt;
  const durationMs =
    typeof startedAt === "number" &&
    typeof completedAt === "number" &&
    completedAt >= startedAt
      ? completedAt - startedAt
      : undefined;
  return {
    id: message.id,
    kind: isUser ? "user" : "assistant",
    role: isUser ? "user" : "agent",
    content: [displayContent, mediaTokens].filter(Boolean).join("\n"),
    ...(!isUser && !isControlMessage && options.conversationId
      ? {
          fileDelivery: {
            conversationId: options.conversationId,
            messageId: message.id,
            artifacts: message.execution?.artifacts || [],
          },
        }
      : {}),
    ...(attachments.length ? { attachments } : {}),
    timestamp: message.createdAt,
    ...(isControlMessage ? { isControlMessage: true } : {}),
    ...(durationMs !== undefined
      ? {
          runtimeMeta: {
            durationMs,
          },
        }
      : {}),
    ...identityForMessage(message),
  };
}

/**
 * Convert the durable Runtime conversation into the same message union used
 * by the mature native Chat surface. Keeping this adapter pure makes it easy
 * to test provider compatibility without mounting Electron UI.
 */
export function runtimeConversationToChatMessages(
  messages: RuntimeConversationMessage[],
  options: RuntimeChatMessageAdapterOptions = {},
): ChatMessage[] {
  const result: ChatMessage[] = [];
  const replies = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "agent" && message.execution?.runId) {
      const key = JSON.stringify([
        message.execution.runId,
        message.agentRuntimeId,
        message.collaborationAssignmentId,
      ]);
      if (replies.get(key) === message.content) continue;
      replies.set(key, message.content);
    }
    if (
      message.controlAudit?.outcome === "handled" &&
      ["model", "thinking"].includes(message.controlAudit.command)
    )
      continue;
    if (
      message.role === "agent" &&
      message.execution &&
      message.execution.events?.length
    ) {
      const visibleEvents = (message.execution.events || []).filter(
        (event) =>
          event.type !== "progress" ||
          !isSyntheticRemoteReasoningSummary(event.summary, message.content),
      );
      result.push(
        ...runtimeEventMessages(visibleEvents, {
          idPrefix: `${message.id}:${message.execution.runId}`,
          agentIdentity: identityForMessage(message),
          translate: options.translate,
        }),
      );
    }
    result.push(runtimeConversationMessage(message, options));
  }
  return result;
}

/** Convert the currently running flat event timeline into native history rows. */
export function runtimeEventsToChatMessages(
  events: AgentRuntimeEvent[],
  options: Pick<
    RuntimeChatMessageAdapterOptions,
    "live" | "idPrefix" | "agentIdentity" | "translate"
  > = {},
): ChatMessage[] {
  const messages = runtimeEventMessages(events, options);
  const noticeKey =
    taskNoticeKey(events) ||
    (options.live &&
    events.some((event) => event.code === "runtime_inactive") &&
    !events.some((event) => ["completed", "error"].includes(event.type))
      ? "runtimeChat.events.inactive"
      : undefined);
  const modelFailure = [...events]
    .reverse()
    .find(
      (event) =>
        event.type === "error" &&
        !event.tool &&
        (event.code === "model_request_failed" ||
          runtimeModelFailureKind(event.detail || event.summary)),
    );
  const failureKind =
    modelFailure &&
    runtimeModelFailureKind(modelFailure.detail || modelFailure.summary);
  const noticeContent = noticeKey
    ? platformText(options, noticeKey)
    : modelFailure
      ? failureKind
        ? platformText(options, `runtimeChat.events.modelErrors.${failureKind}`)
        : modelFailure.detail || modelFailure.summary
      : undefined;
  if (noticeContent) {
    messages.push(
      withIdentity<ChatBubbleMessage>(
        {
          id: `${options.idPrefix || "runtime"}:task-notice`,
          kind: "assistant",
          role: "agent",
          content: noticeContent,
        },
        options.agentIdentity,
      ),
    );
  }
  return messages;
}

/**
 * Turn a provider-authored question block into the same inline card used by
 * the built-in clarify path. The block is stripped from the visible answer;
 * only the latest unanswered agent reply keeps an interactive card. Once the
 * user's answer exists as a later user message, the card is no longer shown.
 */
export function attachRuntimeQuestions(messages: ChatMessage[]): ChatMessage[] {
  let lastAgentIndex = -1;
  let lastUserIndex = -1;
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index].role === "user") lastUserIndex = index;
    if (
      messages[index].role === "agent" &&
      ((messages[index] as { kind?: string }).kind === undefined ||
        (messages[index] as { kind?: string }).kind === "assistant")
    )
      lastAgentIndex = index;
  }
  if (lastAgentIndex < 0) return messages;
  const result: ChatMessage[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (
      message.role !== "agent" ||
      !("content" in message) ||
      typeof message.content !== "string"
    ) {
      result.push(message);
      continue;
    }
    const parsed = parseRuntimeQuestion(message.content);
    const displayContent = stripRuntimeDeliveryBlocks(parsed.displayContent);
    if (displayContent !== message.content) {
      result.push({ ...message, content: displayContent } as ChatMessage);
    } else {
      result.push(message);
    }
    if (!parsed.question) continue;
    const identity = message as ChatMessageAgentIdentity;
    // Strip the marker from every historical reply, but only the latest
    // unanswered agent reply keeps an interactive card.
    if (index !== lastAgentIndex || index < lastUserIndex) continue;
    const clarify: ClarifyMessage = {
      id: `${message.id}:question`,
      kind: "clarify",
      role: "agent",
      requestId: `runtime-question:${message.id}`,
      question: parsed.question.question,
      choices: parsed.question.choices,
      resolved: false,
      ...(identity.agentRuntimeId
        ? { agentRuntimeId: identity.agentRuntimeId }
        : {}),
      ...(identity.agentName ? { agentName: identity.agentName } : {}),
      ...(identity.agentAvatar !== undefined
        ? { agentAvatar: identity.agentAvatar }
        : {}),
      ...(identity.agentColor ? { agentColor: identity.agentColor } : {}),
      ...(identity.collaborationRole
        ? { collaborationRole: identity.collaborationRole }
        : {}),
    };
    result.push(clarify);
  }
  return result;
}
