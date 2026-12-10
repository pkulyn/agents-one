import type {
  AgentEventStreamModel,
  AgentEventStreamUsage,
} from "./agent-event-stream";
import type { RuntimeConversationMessage } from "./runtime-conversations";

export function lastConversationExecution(
  messages: readonly RuntimeConversationMessage[],
): RuntimeConversationMessage | undefined {
  return messages.findLast(({ execution }) =>
    Boolean(
      execution?.model ||
      execution?.actualModel ||
      execution?.usage ||
      execution?.isolation,
    ),
  );
}

export interface ConversationContextUsage {
  used: number;
  window: number;
  estimated: boolean;
  estimateSource: "compaction" | "metadata";
}

export function conversationContextUsage({
  messages,
  model,
  usage,
  usageReportedAt,
  local,
  resolvedWindow,
  heuristicWindow,
}: {
  messages: readonly RuntimeConversationMessage[];
  model?: AgentEventStreamModel;
  usage?: AgentEventStreamUsage;
  usageReportedAt: number;
  local: boolean;
  resolvedWindow?: number;
  heuristicWindow?: number;
}): ConversationContextUsage | null {
  const reportedWindow =
    usage?.contextWindowTokens ?? model?.contextWindowTokens;
  const fallbackWindow = local
    ? (resolvedWindow ?? heuristicWindow)
    : undefined;
  const compactionMessage = messages.findLast(
    ({ controlAudit }) =>
      controlAudit?.outcome === "handled" &&
      controlAudit.compaction?.tokensAfter !== undefined,
  );
  const compaction = compactionMessage?.controlAudit?.compaction;
  const compactedAt =
    compactionMessage?.controlAudit?.completedAt ||
    compactionMessage?.createdAt ||
    0;
  const useCompacted = !!compaction && compactedAt > usageReportedAt;
  const used = useCompacted
    ? compaction.tokensAfter
    : (usage?.contextUsedTokens ?? (local ? usage?.inputTokens : undefined));
  const window =
    (useCompacted ? compaction.contextWindowTokens || undefined : undefined) ??
    reportedWindow ??
    fallbackWindow;
  if (
    typeof window !== "number" ||
    !Number.isSafeInteger(window) ||
    window <= 0 ||
    typeof used !== "number" ||
    !Number.isSafeInteger(used) ||
    used < 0
  )
    return null;
  return {
    used,
    window,
    estimated:
      (reportedWindow === undefined &&
        resolvedWindow === undefined &&
        fallbackWindow !== undefined) ||
      (!useCompacted &&
        usage?.contextUsedTokens === undefined &&
        usage?.inputTokens !== undefined) ||
      (useCompacted && compaction.tokensAfterEstimated === true),
    estimateSource:
      useCompacted && compaction.tokensAfterEstimated
        ? "compaction"
        : "metadata",
  };
}
