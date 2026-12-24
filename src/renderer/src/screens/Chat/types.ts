export type {
  Attachment,
  AttachmentKind,
} from "../../../../shared/attachments";

import type { Attachment } from "../../../../shared/attachments";
import type {
  AgentRuntimeKind,
  AgentRuntimeLocation,
} from "../../../../shared/agent-runtimes";

export interface ChatMessageAgentIdentity {
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  /** Provider kind/location drive the default official mark in chat rows. */
  agentKind?: AgentRuntimeKind;
  agentLocation?: AgentRuntimeLocation;
  collaborationRole?: string;
  collaborationAssignmentId?: string;
}

/**
 * Visible chat bubble (user or assistant). Used for live streaming and as
 * one of the variants of the broader `ChatMessage` history union.
 */
export interface ChatBubbleMessage {
  /** Derived file capabilities; never written back to conversation history. */
  fileDelivery?: {
    conversationId: string;
    messageId: string;
    artifacts: import("../../../../shared/agent-runtimes").AgentRuntimeArtifact[];
  };
  id: string;
  kind?: "user" | "assistant"; // optional for backward compat; absent ⇒ user/assistant by role
  role: "user" | "agent";
  content: string;
  attachments?: Attachment[];
  /** Renderer-local or streamed assistant failure metadata. */
  error?: string;
  /** True while an optimistic assistant bubble is still being finalized. */
  pending?: boolean;
  /** True for UI-only messages that do not have a canonical state.db row. */
  localOnly?: boolean;
  /** Renderer-local turn identity used to anchor local failures. */
  turnId?: string;
  /** Epoch-ms the message was recorded; surfaced as a hover timestamp. */
  timestamp?: number;
  /** Renderer-only progress row while a slash command is executing. */
  isSlashLoader?: boolean;
  /** Native tool-round commentary, not the final answer. */
  assistantProgress?: boolean;
  /** Platform command/result notices retain their text but not message chrome. */
  isControlMessage?: boolean;
  /** Runtime-provided execution facts retained for optional message metadata. */
  runtimeMeta?: {
    durationMs?: number;
  };
  /** Per-turn Runtime identity used by multi-agent conversations. */
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  agentKind?: AgentRuntimeKind;
  agentLocation?: AgentRuntimeLocation;
  collaborationRole?: string;
  collaborationAssignmentId?: string;
}

/**
 * Sub-row attached to an assistant turn, surfaced as a collapsible widget
 * in the chat transcript. Created by the main-process session loader from
 * the agent's state DB (`reasoning*` / `tool_calls` / `role='tool'` rows)
 * — none of these have a live-streaming counterpart in the desktop yet.
 */
export interface ReasoningMessage {
  id: string;
  kind: "reasoning";
  role: "agent";
  text: string;
  timing?: { startedAt: number; endedAt?: number };
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  agentKind?: AgentRuntimeKind;
  agentLocation?: AgentRuntimeLocation;
  collaborationRole?: string;
}

export interface ToolCallMessage {
  id: string;
  kind: "tool_call";
  role: "agent";
  callId: string;
  name: string;
  args: string;
  status?: "running" | "completed" | "failed";
  /** The tool executed on the Office workspace device, not the Runtime host. */
  office?: boolean;
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  agentKind?: AgentRuntimeKind;
  agentLocation?: AgentRuntimeLocation;
  collaborationRole?: string;
}

export interface ToolResultMessage {
  id: string;
  kind: "tool_result";
  role: "agent";
  callId: string;
  name: string;
  content: string;
  /** The tool executed on the Office workspace device, not the Runtime host. */
  office?: boolean;
  attachments?: Attachment[];
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  agentKind?: AgentRuntimeKind;
  agentLocation?: AgentRuntimeLocation;
  collaborationRole?: string;
}

/**
 * An inline clarifying question from the agent (`clarify.request`). Rendered as
 * a card in the transcript: choice buttons when `choices` is non-empty, else an
 * open-ended textarea, plus an auto-choose toggle and a skip ("let Hermes
 * decide") control. `resolved` flips once the user answers/skips so the card
 * disables its controls and shows the chosen answer.
 */
export interface ClarifyMessage {
  id: string;
  kind: "clarify";
  role: "agent";
  requestId: string;
  question: string;
  choices: string[];
  answer?: string;
  resolved?: boolean;
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  collaborationRole?: string;
}

/** Remote runtime notices are operational metadata, not assistant prose. */
export interface SystemMessage {
  id: string;
  kind: "system";
  role: "agent";
  title: string;
  detail: string;
  agentRuntimeId?: string;
  agentName?: string;
  agentAvatar?: string | null;
  agentColor?: string | null;
  collaborationRole?: string;
}

export type ChatMessage =
  | ChatBubbleMessage
  | ReasoningMessage
  | ToolCallMessage
  | ToolResultMessage
  | ClarifyMessage
  | SystemMessage;

export interface ActiveTurn {
  turnId: string;
  userId: string;
  startIndex: number;
  status: "running" | "failed" | "completed";
}

export interface ModelGroup {
  provider: string;
  providerLabel: string;
  models: {
    provider: string;
    model: string;
    label: string;
    baseUrl: string;
  }[];
}

export interface UsageState {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost?: number;
  /** Latest turn's prompt tokens = current context-window occupancy (NOT
   *  summed across turns, unlike promptTokens). Drives the context gauge. */
  contextTokens?: number;
  /** Model's total context window as reported by the backend gateway
   *  (`context_max` from the compressor) — the authoritative denominator for
   *  the gauge. Falls back to the static heuristic table when absent. */
  contextWindowTokens?: number;
  /** Latest turn's prompt-cache read/write tokens, if the provider reports them. */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}
