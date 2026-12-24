import { useState } from "react";
import { ChevronRight } from "../../assets/icons";
import { useI18n } from "../../components/useI18n";
import { ReasoningRow, ToolActivityGroup } from "./HistoryRow";
import {
  MessageRow,
  AvatarSpacer,
  HermesAvatar,
  formatRuntimeDuration,
} from "./MessageRow";
import type {
  ChatMessage,
  ChatBubbleMessage,
  ChatMessageAgentIdentity,
  ToolCallMessage,
  ToolResultMessage,
} from "./types";

export type TraceMessage = Extract<
  ChatMessage,
  { kind: "reasoning" | "tool_call" | "tool_result" }
>;
export function isTraceMessage(message: ChatMessage): message is TraceMessage {
  return (
    message.kind === "reasoning" ||
    message.kind === "tool_call" ||
    message.kind === "tool_result"
  );
}

type TraceItem =
  | TraceMessage
  | (ChatBubbleMessage & { kind: "assistant"; assistantProgress: true });
export function isTraceItem(message: ChatMessage): message is TraceItem {
  return (
    isTraceMessage(message) ||
    (message.kind === "assistant" &&
      message.role === "agent" &&
      message.assistantProgress === true)
  );
}

/** One completed execution's optional process, with its answer kept outside. */
export function ExecutionTraceGroup({
  items,
  durationMs,
  showAvatar,
  identity,
  onAvatarClick,
}: {
  items: TraceItem[];
  durationMs?: number;
  showAvatar: boolean;
  identity: ChatMessageAgentIdentity;
  onAvatarClick?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<"unopened" | "open" | "closed">(
    "unopened",
  );
  const open = state === "open";
  const thoughtCount = items.filter((item) => item.kind === "reasoning").length;
  const callCount = new Set(
    items
      .filter(
        (item) => item.kind === "tool_call" || item.kind === "tool_result",
      )
      .map((item) => item.callId),
  ).size;
  const rows: React.JSX.Element[] = [];
  // Do not build hidden tool/reasoning DOM on initial transcript mount.
  // Keep it mounted after first expansion to preserve the nested open state.
  for (let i = 0; state !== "unopened" && i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === "assistant") {
      rows.push(
        <MessageRow
          key={item.id}
          msg={item}
          isLast={false}
          isLoading={false}
          showAvatar={false}
          onApprove={() => {}}
          onDeny={() => {}}
        />,
      );
    } else if (item.kind === "reasoning") {
      rows.push(<ReasoningRow key={item.id} msg={item} showAvatar={false} />);
    } else {
      const tools: (ToolCallMessage | ToolResultMessage)[] = [];
      while (
        i < items.length &&
        (items[i].kind === "tool_call" || items[i].kind === "tool_result")
      )
        tools.push(items[i++] as ToolCallMessage | ToolResultMessage);
      i -= 1;
      rows.push(
        <ToolActivityGroup key={item.id} items={tools} showAvatar={false} />,
      );
    }
  }
  return (
    <div
      className={`chat-message chat-message-agent chat-message-history chat-execution-trace${showAvatar ? "" : " chat-message--grouped"}`}
    >
      {showAvatar ? (
        <HermesAvatar
          name={identity.agentName}
          avatar={identity.agentAvatar}
          color={identity.agentColor}
          kind={identity.agentKind}
          location={identity.agentLocation}
          onClick={onAvatarClick}
        />
      ) : (
        <AvatarSpacer />
      )}
      <div className="chat-agent-message-content">
        {showAvatar && (
          <span className="chat-agent-name">{identity.agentName}</span>
        )}
        <button
          type="button"
          className="chat-execution-trace-summary"
          aria-expanded={open}
          onClick={() =>
            setState((value) => (value === "open" ? "closed" : "open"))
          }
        >
          <span className="chat-execution-trace-title">
            {t("chat.executionTrace.title")}
          </span>
          {thoughtCount > 0 && (
            <span>
              {t("chat.executionTrace.thoughts", { count: thoughtCount })}
            </span>
          )}
          {callCount > 0 && (
            <span>{t("chat.executionTrace.calls", { count: callCount })}</span>
          )}
          {durationMs !== undefined && (
            <span className="chat-execution-trace-duration">
              {formatRuntimeDuration(durationMs, t)}
            </span>
          )}
          <ChevronRight
            size={14}
            className={`chat-execution-trace-chevron${open ? " chat-execution-trace-chevron--open" : ""}`}
          />
        </button>
        <div className="chat-execution-trace-items" hidden={!open}>
          {rows}
        </div>
      </div>
    </div>
  );
}
