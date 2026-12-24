import {
  conversationContextUsage,
  lastConversationExecution,
} from "../../../../shared/conversation-composer-evidence";
import { useLatestOutputMotion } from "./useLatestOutputMotion";
import {
  readOneThinkingPreference,
  saveOneThinkingPreference,
} from "./oneThinkingPreference";
import { applyRuntimeModelPreferences } from "../Agents/runtimeModelPreferences";
import {
  collaborationSharesContext,
  findCollaborationRolePreset,
} from "../../../../shared/task-collaboration-presets";
import { recoverInterruptedCollaboration } from "./collaborationRecovery";
import { CollaborationProgress } from "./CollaborationProgress";
import { TaskModeControl } from "./TaskModeControl";
import { RuntimeModelPicker } from "./RuntimeModelPicker";
import { RuntimeInputQueue } from "./RuntimeInputQueue";
import {
  useRuntimeInputQueue,
  type PendingRuntimeInput,
} from "./useRuntimeInputQueue";
import {
  automaticRuntimeTaskMode,
  isRuntimePermissionFailure,
} from "../../../../shared/runtime-permissions";
import { isRemoteCliPilot } from "../../../../shared/runtime-adapters";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from "react";
import { Bot, Globe } from "../../assets/icons";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDown,
  Box,
  Brain,
  ChevronDown,
  Cloud,
  GitBranch,
  Monitor,
  ShieldQuestionMark,
  ShieldX,
  ShieldCheck,
  Users,
} from "lucide-react";
import { WebPreviewPanel } from "../Chat/WebPreviewPanel";
import { ChatInput, type ChatInputHandle } from "../Chat/ChatInput";
import type { SlashCommand } from "../Chat/slashCommands";
import type { ContextUsage } from "../Chat/ContextGauge";
import { ContextFolderChip } from "../Chat/ContextFolderChip";
import { WorktreePanel } from "../Chat/WorktreePanel";
import { contextWindowForModel } from "../Chat/contextWindows";
import { ChatEmptyState } from "../Chat/ChatEmptyState";
import { ConversationWorkspace } from "../Chat/ConversationWorkspace";
import { MessageList } from "../Chat/MessageList";
import {
  attachRuntimeQuestions,
  runtimeConversationToChatMessages,
  runtimeEventsToChatMessages,
} from "./runtimeChatMessageAdapter";
import { RuntimeConversationWriter } from "./runtimeConversationWriter";
import { TaskCollaborationArtifactPanel } from "../../components/TaskCollaborationArtifactPanel";
import { TaskCollaborationTimeline } from "../../components/TaskCollaborationTimeline";
import { useI18n } from "../../components/useI18n";
import { oneActiveProviderLabel } from "../../components/settings/one-model-provider-presets";
import { t as sharedTranslate } from "../../../../shared/i18n";
import type { Attachment } from "../../../../shared/attachments";
import { deriveAgentTransport } from "../../../../shared/agent-runtimes";
import type {
  AgentRuntimeDefinition,
  AgentRuntimeRun,
} from "../../../../shared/agent-runtimes";
import type {
  RuntimeCommandDescriptor,
  RuntimeCommandResult,
  RuntimeModelOption,
} from "../../../../shared/runtime-commands";
import type { RuntimeSkillDescriptor } from "../../../../shared/runtime-skills";
import type {
  ConversationEntryMeta,
  RuntimeConversationExecution,
  RuntimeConversation,
  RuntimeConversationMessage,
} from "../../../../shared/runtime-conversations";
import { isModelContextEntry } from "../../../../shared/runtime-conversations";
import type { ChatMessage, ChatMessageAgentIdentity } from "../Chat/types";
import type {
  TaskCollaborationAssignment,
  TaskCollaborationAcceptance,
  TaskCollaborationArtifact,
  TaskCollaborationExecution,
  TaskCollaborationIntervention,
  TaskCollaborationRoleRun,
  TaskCollaborationTimelineEvent,
} from "../../../../shared/task-collaboration";
import {
  parseTaskCollaborationProposal,
  orderTaskCollaborationAssignments,
  type TaskCollaborationProposal,
} from "../../../../shared/task-collaboration-proposals";
import { summarizeTaskOutput } from "../Chat/runtimeOutput";
import { dispatchAgentsOneEvent } from "../../utils/brandMigration";
import {
  buildTaskCollaborationGraph,
  hasExplicitTaskCollaborationDependencies,
  taskCollaborationDescendants,
} from "../../../../shared/task-collaboration-graph";

interface CollaborationLaunch {
  taskId?: string;
  assignments: TaskCollaborationAssignment[];
  projectWorkspaceId?: string;
  projectName?: string;
  /** Legacy path for records created before capability migration. */
  projectFolder?: string;
  /** The coordinator already produced the visible proposal/plan turn. */
  initialCoordinatorHandoff?: string;
}

interface ActiveCollaborationRun {
  assignmentId: string;
  role: string;
  runtimeId: string;
  run: AgentRuntimeRun;
}

interface RuntimeChatProps {
  runId: string;
  runtime: AgentRuntimeDefinition;
  profile: string;
  active?: boolean;
  initialConversationId?: string | null;
  initialRuntimeRunId?: string | null;
  initialRuntimeSessionId?: string | null;
  initialMessages?: RuntimeConversationMessage[];
  initialWorkspace?: string;
  initialWorkspaceId?: string;
  initialAccessMode?: "auto" | "analysis" | "full_access";
  collaboration?: {
    taskMode?: "single" | "collaboration";
    assignments: TaskCollaborationAssignment[];
    execution?: TaskCollaborationExecution;
    taskId?: string;
    projectWorkspaceId?: string;
    projectName?: string;
    projectFolder?: string;
  };
  runtimeCatalog?: Record<string, AgentRuntimeDefinition>;
  onLoadingChange?: (runId: string, loading: boolean) => void;
  onSessionIdChange?: (runId: string, sessionId: string | null) => void;
  onConversationIdChange?: (runId: string, conversationId: string) => void;
  onTitleChange?: (runId: string, title: string) => void;
  /** Opens the explicit collaboration proposal for this existing task. */
  onRequestCollaboration?: (
    proposal?: TaskCollaborationProposal,
    options?: { configureOnly?: boolean },
    project?: { workspaceId?: string; name?: string; legacyPath?: string },
  ) => void;
  onChangeToSingle?: (runtimeId: string) => Promise<void>;
  /** Persists a validated proposal and returns the launch owned by this task. */
  onStartCollaboration?: (
    proposal: TaskCollaborationProposal,
    project?: { workspaceId?: string; name?: string; legacyPath?: string },
  ) => Promise<CollaborationLaunch | null>;
}

interface CollaborationResume {
  assignmentId: string;
  execution: TaskCollaborationExecution;
  /** Resume after an already completed guided role instead of rerunning it. */
  startAfter?: boolean;
  /** Stop the dependency chain after this role answers the user. */
  holdAfterAssignmentId?: string;
  /** Intervention turn whose reply should be persisted with shared context. */
  interventionId?: string;
}

/** Resolve a real blocked predecessor, not an arbitrary active Runtime. */
function interventionBlocker(
  assignments: TaskCollaborationAssignment[],
  execution: TaskCollaborationExecution | undefined,
  targetId: string,
): TaskCollaborationRoleRun | undefined {
  if (!execution) return undefined;
  const active = assignments.filter((item) => item.runtimeId);
  const ordered = hasExplicitTaskCollaborationDependencies(active)
    ? active
    : orderTaskCollaborationAssignments(active);
  const graph = buildTaskCollaborationGraph(ordered);
  const runs = new Map(
    execution.roleRuns.map((run) => [run.assignmentId, run]),
  );
  const visited = new Set<string>();
  const first = (id: string): TaskCollaborationRoleRun | undefined => {
    if (visited.has(id)) return undefined;
    visited.add(id);
    for (const dependency of graph.dependenciesById.get(id) || []) {
      const run = runs.get(dependency);
      if (run && run.status !== "succeeded") return first(dependency) || run;
    }
    return undefined;
  };
  return first(targetId);
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function newConversationId(): string {
  return `runtime-conv-${newId()}`;
}

function newMessage(
  role: RuntimeConversationMessage["role"],
  content: string,
  execution?: RuntimeConversationMessage["execution"],
): RuntimeConversationMessage {
  const meta: ConversationEntryMeta =
    role === "user"
      ? {
          audience: ["model", "user"],
          origin: "user" as const,
          persistence: "durable" as const,
        }
      : role === "agent"
        ? {
            audience: ["model", "user", "audit"],
            origin: "runtime" as const,
            persistence: "durable" as const,
          }
        : {
            audience: ["user", "audit"],
            origin: "platform" as const,
            persistence: "durable" as const,
          };
  return { id: newId(), role, content, createdAt: Date.now(), execution, meta };
}

function executionFromRun(
  run: AgentRuntimeRun,
): RuntimeConversationExecution | undefined {
  if (
    !run.events?.length &&
    !run.artifacts?.length &&
    !run.actualModel &&
    !run.model &&
    !run.usage &&
    !run.isolation
  ) {
    return undefined;
  }
  return {
    runId: run.id,
    events: run.events || [],
    startedAt: run.startedAt,
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    ...(run.artifacts?.length ? { artifacts: run.artifacts } : {}),
    ...(run.actualModel ? { actualModel: run.actualModel } : {}),
    ...(run.model ? { model: run.model } : {}),
    ...(run.usage ? { usage: run.usage } : {}),
    ...(run.isolation ? { isolation: run.isolation } : {}),
  };
}

function runtimeIsolationPresentation(
  isolation: NonNullable<RuntimeConversationExecution["isolation"]>,
  t: (key: string) => string,
): { label: string; icon: LucideIcon } {
  switch (isolation.level) {
    case "worktree":
      return { label: t("runtimeChat.isolation.worktree"), icon: GitBranch };
    case "container":
      return { label: t("runtimeChat.isolation.container"), icon: Box };
    case "remote":
      return { label: t("runtimeChat.isolation.remote"), icon: Cloud };
    case "host":
      return { label: t("runtimeChat.isolation.host"), icon: Monitor };
  }
}

/**
 * A Gateway may expose the run shell first and append its durable event
 * snapshot on a later poll. Keep the observed event history monotonic so a
 * terminal response cannot overwrite the first turn's reasoning/tool rows
 * with a thinner status snapshot.
 */
function mergeRuntimeRunObservation(
  previous: AgentRuntimeRun | null,
  current: AgentRuntimeRun,
): AgentRuntimeRun {
  const eventsById = new Map<
    string,
    NonNullable<AgentRuntimeRun["events"]>[number]
  >();
  for (const event of previous?.events || []) eventsById.set(event.id, event);
  for (const event of current.events || []) eventsById.set(event.id, event);
  const events = [...eventsById.values()];
  return {
    ...(previous || {}),
    ...current,
    // `userActionRequired` is a live control state, not an event history. Do
    // not let a previous waiting snapshot keep the login banner visible after
    // the main process has resumed the Run.
    userActionRequired: current.userActionRequired,
    ...(events.length ? { events } : {}),
  };
}

function defaultTranslate(
  key: string,
  options?: Record<string, unknown>,
): string {
  // Exported parsing/preflight helpers retain their established Chinese
  // contract when called outside a rendered chat. RuntimeChat passes its
  // active UI translator explicitly for user-visible messages.
  return sharedTranslate(key, "zh-CN", options);
}

function isGenericRuntimeFailureText(value: string): boolean {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[。.!！?？]+$/u, "");
  return [
    "failed",
    "error",
    "workspace operation failed",
    "任务执行失败",
  ].includes(normalized);
}

function hasRuntimeFinalAnswer(run: AgentRuntimeRun): boolean {
  const output = run.output?.trim();
  if (!output || isGenericRuntimeFailureText(output)) return false;
  const summary = summarizeTaskOutput(output);
  return Boolean(summary.finalText || !summary.hasStructuredEvents);
}

function responseText(
  run: AgentRuntimeRun,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (isRuntimePermissionFailure(run.error)) return run.error!;
  const output = run.output?.trim() || "";
  // A failed remote operation may still have a useful final explanation in
  // `output`; a generic Gateway error must not hide that answer.
  if (output && !isGenericRuntimeFailureText(output)) {
    const summary = summarizeTaskOutput(output);
    if (summary.finalText) return summary.finalText;
    if (summary.hasStructuredEvents) {
      return run.status === "succeeded"
        ? t("runtimeChat.feedback.noFinalAfterEvents")
        : t("runtimeChat.feedback.noFinal");
    }
    return output;
  }
  if (run.error) {
    const error = run.error.trim();
    if (["failed", "error"].includes(error.toLowerCase())) {
      return t("runtimeChat.feedback.failureWithoutDetail");
    }
    return error;
  }
  if (!output) {
    return run.status === "failed"
      ? t("runtimeChat.feedback.failureWithoutDetail")
      : run.status === "succeeded"
        ? t("runtimeChat.feedback.noFinal")
        : run.status;
  }
  return output;
}

function thinkingLevelLabel(level: string, t: (key: string) => string): string {
  const key = `runtimeChat.thinking.levels.${level}`;
  const label = t(key);
  return label === key ? level : label;
}

/** Runtime artifacts may be legacy-shaped; collaboration never keeps a root path. */
function relativeCollaborationArtifactPath(value?: string): string | undefined {
  const candidate = value?.trim().replace(/\\/g, "/");
  if (
    !candidate ||
    candidate.includes("\0") ||
    candidate.startsWith("/") ||
    /^[a-z]:\//i.test(candidate) ||
    candidate.includes(":") ||
    candidate.split("/").some((part) => part === "..")
  ) {
    return undefined;
  }
  return candidate.replace(/^\.\/+/, "") || undefined;
}

function promptWithTranscript(
  history: RuntimeConversationMessage[],
  prompt: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (history.length === 0) return prompt;

  const transcript = history
    .filter(isModelContextEntry)
    .slice(-8)
    .map((message) => {
      const role =
        message.role === "user"
          ? t("runtimeChat.transcript.user")
          : t("runtimeChat.transcript.agent");
      return t("runtimeChat.transcript.entry", {
        role,
        content: message.content.slice(0, 1_500),
      });
    })
    .join("\n\n")
    .slice(-8_000);

  return [
    t("runtimeChat.transcript.intro"),
    transcript,
    t("runtimeChat.transcript.current", { prompt }),
  ].join("\n\n");
}

function assignmentKey(
  assignment: TaskCollaborationAssignment,
  index: number,
): string {
  return assignment.id || `legacy:${index}:${assignment.role}`;
}

function roleCanModify(assignment: TaskCollaborationAssignment): boolean {
  // Role names are the authoritative intent. A testing/acceptance responsibility
  // may mention a delivery as evidence, but that must not make the role writable.
  const role = assignment.role || "";
  const preset = findCollaborationRolePreset(role);
  if (preset) return preset.key === "implementer" || preset.key === "writer";
  if (/测试|验收|复核|审核|审查|qa|review|accept/i.test(role)) return false;
  if (/项目负责人|主负责|主智能体|coordinator|orchestrat/i.test(role))
    return false;
  if (
    /实施|开发|编写|生成|修改|创建|implement|develop|write|create/i.test(role)
  )
    return true;
  return /实施|开发|编写|生成|修改|创建|implement|develop|write|create/i.test(
    assignment.responsibility || "",
  );
}

function isCoordinator(assignment: TaskCollaborationAssignment): boolean {
  return (
    findCollaborationRolePreset(assignment.role)?.key === "coordinator" ||
    /项目负责人|主负责|主智能体|coordinator|orchestrat/i.test(
      `${assignment.role} ${assignment.responsibility || ""}`,
    )
  );
}

function isFinalReview(assignment: TaskCollaborationAssignment): boolean {
  return Boolean(assignment.id?.endsWith("::final-review"));
}

function roleIsAcceptance(assignment: TaskCollaborationAssignment): boolean {
  return (
    isFinalReview(assignment) ||
    findCollaborationRolePreset(assignment.role)?.key === "reviewer" ||
    (!isCoordinator(assignment) &&
      /验收|复核|审核|审查|accept|review|qa/i.test(
        `${assignment.role} ${assignment.responsibility || ""}`,
      ))
  );
}

type EffectiveWorkspaceAccess =
  | NonNullable<TaskCollaborationAssignment["workspaceAccess"]>
  | "runtime_native";

function effectiveWorkspaceAccess(
  assignment: TaskCollaborationAssignment,
  runtime: AgentRuntimeDefinition | undefined,
  projectFolder: string | undefined,
): EffectiveWorkspaceAccess {
  if (assignment.workspaceAccess) return assignment.workspaceAccess;
  if (runtime?.location !== "remote") return "local_direct";
  if (projectFolder && runtime.capabilitySnapshot?.officeWorkspace)
    return "office_bridge";
  return projectFolder ? "evidence_bundle" : "runtime_native";
}

function workspaceAccessLabel(
  assignment: TaskCollaborationAssignment,
  runtime?: AgentRuntimeDefinition,
  projectFolder?: string,
  translate: (
    key: string,
    options?: Record<string, unknown>,
  ) => string = defaultTranslate,
): string {
  switch (effectiveWorkspaceAccess(assignment, runtime, projectFolder)) {
    case "remote_mapping":
      return assignment.workspaceRef
        ? translate("collaboration.protocol.remoteMapping", {
            workspace: assignment.workspaceRef,
          })
        : translate("collaboration.protocol.remoteMappingUnconfigured");
    case "evidence_bundle":
      return translate("collaboration.dialog.evidenceBundle");
    case "office_bridge":
      return translate("collaboration.protocol.officeBridge");
    case "runtime_native":
      return translate("collaboration.dialog.runtimeDevice");
    default:
      return translate("collaboration.dialog.localDirect");
  }
}

export function collaborationWorkspacePreflight(
  assignments: TaskCollaborationAssignment[],
  runtimes: Record<string, AgentRuntimeDefinition>,
  projectFolder: string | undefined,
  translate: (
    key: string,
    options?: Record<string, unknown>,
  ) => string = defaultTranslate,
): Array<{ assignment: TaskCollaborationAssignment; reason: string }> {
  return assignments.flatMap((assignment) => {
    const assigned = assignment.runtimeId
      ? runtimes[assignment.runtimeId]
      : undefined;
    if (!assigned) return [];
    const workspaceAccess = effectiveWorkspaceAccess(
      assignment,
      assigned,
      projectFolder,
    );
    if (
      assigned.location === "remote" &&
      workspaceAccess === "office_bridge" &&
      !projectFolder
    ) {
      return [
        {
          assignment,
          reason: translate("collaboration.protocol.officeBridgeNeedsProject", {
            role: assignment.role,
          }),
        },
      ];
    }
    if (
      assigned.location === "remote" &&
      workspaceAccess === "office_bridge" &&
      !assigned.capabilitySnapshot?.officeWorkspace
    ) {
      return [
        {
          assignment,
          reason: translate("collaboration.protocol.officeBridgeUnsupported", {
            role: assignment.role,
          }),
        },
      ];
    }
    if (
      assigned.location === "remote" &&
      workspaceAccess === "evidence_bundle" &&
      !projectFolder
    ) {
      return [
        {
          assignment,
          reason: translate(
            "collaboration.protocol.evidenceBundleNeedsProject",
            {
              role: assignment.role,
            },
          ),
        },
      ];
    }
    if (assigned.location !== "remote") {
      return workspaceAccess === "local_direct"
        ? []
        : [
            {
              assignment,
              reason: translate("collaboration.protocol.localNeedsDirect", {
                role: assignment.role,
              }),
            },
          ];
    }
    if (
      workspaceAccess === "remote_mapping" &&
      !assignment.workspaceRef?.trim()
    ) {
      return [
        {
          assignment,
          reason: translate("collaboration.protocol.remoteMappingRequired", {
            role: assignment.role,
          }),
        },
      ];
    }
    if (workspaceAccess === "local_direct") {
      return [
        {
          assignment,
          reason: translate("collaboration.protocol.remoteCannotUseLocal", {
            role: assignment.role,
          }),
        },
      ];
    }
    if (workspaceAccess === "runtime_native") return [];
    if (workspaceAccess === "evidence_bundle" && roleCanModify(assignment)) {
      return [
        {
          assignment,
          reason: translate("collaboration.protocol.evidenceBundleReadOnly", {
            role: assignment.role,
          }),
        },
      ];
    }
    return [];
  });
}

function roleAccessMode(
  assignmentId: string,
  defaultAccessMode: "analysis" | "safe_write" | "full_access",
  interventions: TaskCollaborationIntervention[],
): "analysis" | "safe_write" | "full_access" {
  const override = [...interventions]
    .reverse()
    .find(
      (item) => item.assignmentId === assignmentId && item.accessMode,
    )?.accessMode;
  return override || defaultAccessMode;
}

export function collaborationPermissionPreflight(
  assignments: TaskCollaborationAssignment[],
  defaultAccessMode: "analysis" | "safe_write" | "full_access",
  interventions: TaskCollaborationIntervention[] = [],
  translate: (
    key: string,
    options?: Record<string, unknown>,
  ) => string = defaultTranslate,
): Array<{ assignment: TaskCollaborationAssignment; reason: string }> {
  return assignments.flatMap((assignment, index) => {
    if (
      !roleCanModify(assignment) ||
      roleAccessMode(
        assignmentKey(assignment, index),
        defaultAccessMode,
        interventions,
      ) !== "analysis"
    ) {
      return [];
    }
    return [
      {
        assignment,
        reason: translate("collaboration.protocol.implementationReadOnly", {
          role: assignment.role,
        }),
      },
    ];
  });
}

function hasConcreteDelivery(
  artifacts: TaskCollaborationArtifact[],
  assignmentId: string,
): boolean {
  return artifacts.some(
    (artifact) =>
      artifact.assignmentId === assignmentId &&
      ((artifact.kind === "code_diff" && Boolean(artifact.summary)) ||
        (artifact.kind === "file" &&
          Boolean(artifact.path && artifact.sha256) &&
          !/isolated worktree|项目工作目录|隔离工作目录/i.test(
            artifact.label,
          ))),
  );
}

function hasDeliveryContract(
  artifacts: TaskCollaborationArtifact[],
  assignmentId: string,
): boolean {
  return artifacts.some(
    (artifact) =>
      artifact.assignmentId === assignmentId &&
      ((artifact.kind === "file" &&
        Boolean(
          artifact.path &&
          artifact.sha256 &&
          artifact.sourceMachine &&
          artifact.changeSummary,
        )) ||
        (artifact.kind === "code_diff" &&
          Boolean(
            artifact.summary &&
            artifact.sourceMachine &&
            artifact.changeSummary,
          ))),
  );
}

function collectRuntimeArtifacts(
  assignment: TaskCollaborationAssignment,
  assignmentId: string,
  run: AgentRuntimeRun,
  runtime: AgentRuntimeDefinition,
): TaskCollaborationArtifact[] {
  const createdAt = run.completedAt || Date.now();
  const artifacts: TaskCollaborationArtifact[] = [];
  for (const [index, artifact] of (run.artifacts || []).entries()) {
    // A workspace root and a final model response are not deliveries. Only a
    // Runtime-verified file or an adapter-produced diff can cross this gate.
    if (artifact.kind !== "diff" && artifact.kind !== "file") continue;
    artifacts.push({
      id: `${assignmentId}:${run.id}:artifact:${index}`,
      assignmentId,
      role: assignment.role,
      ...(assignment.runtimeId ? { runtimeId: assignment.runtimeId } : {}),
      kind: artifact.kind === "diff" ? "code_diff" : "file",
      label:
        artifact.label ||
        (artifact.kind === "diff" ? "Git diff" : "项目工作目录"),
      ...(relativeCollaborationArtifactPath(
        artifact.relativePath || artifact.path,
      )
        ? {
            path: relativeCollaborationArtifactPath(
              artifact.relativePath || artifact.path,
            ),
          }
        : {}),
      ...(typeof artifact.size === "number" ? { size: artifact.size } : {}),
      ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}),
      ...(artifact.sourceMachine
        ? { sourceMachine: artifact.sourceMachine }
        : {}),
      ...(artifact.changeSummary
        ? { changeSummary: artifact.changeSummary }
        : {}),
      ...(artifact.content
        ? { summary: artifact.content.slice(0, 8_000) }
        : {}),
      source: "runtime_artifact",
      sourceRunId: run.id,
      sourceMachine:
        artifact.sourceMachine ||
        (runtime.location === "local"
          ? "本机工作区"
          : `${runtime.name} 远程运行环境`),
      ...(artifact.kind === "diff"
        ? { changeSummary: artifact.content?.slice(0, 8_000) || artifact.label }
        : {}),
      createdAt,
    });
  }
  if (
    run.diffSummary &&
    !artifacts.some((artifact) => artifact.kind === "code_diff")
  ) {
    artifacts.push({
      id: `${assignmentId}:${run.id}:diff-summary`,
      assignmentId,
      role: assignment.role,
      ...(assignment.runtimeId ? { runtimeId: assignment.runtimeId } : {}),
      kind: "code_diff",
      label: "Git diff 摘要",
      summary: run.diffSummary.slice(0, 8_000),
      source: "runtime_artifact",
      sourceRunId: run.id,
      sourceMachine:
        runtime.location === "local"
          ? "本机工作区"
          : `${runtime.name} 远程运行环境`,
      changeSummary: run.diffSummary.slice(0, 8_000),
      createdAt,
    });
  }
  const testEvents = (run.events || []).filter(
    (event) =>
      (event.type === "tool_result" || event.type === "completed") &&
      /(?:test|测试|vitest|jest|pytest|mocha|playwright|验收)/i.test(
        event.summary,
      ),
  );
  for (const [index, event] of testEvents.entries()) {
    artifacts.push({
      id: `${assignmentId}:${run.id}:test:${event.id || index}`,
      assignmentId,
      role: assignment.role,
      ...(assignment.runtimeId ? { runtimeId: assignment.runtimeId } : {}),
      kind: "test_result",
      label: "运行测试结果",
      summary: event.summary.slice(0, 4_000),
      source: "runtime_event",
      sourceRunId: run.id,
      sourceMachine:
        runtime.location === "local"
          ? "本机工作区"
          : `${runtime.name} 远程运行环境`,
      createdAt: event.createdAt || createdAt,
    });
  }
  return artifacts;
}

function appendArtifacts(
  existing: TaskCollaborationArtifact[],
  incoming: TaskCollaborationArtifact[],
): TaskCollaborationArtifact[] {
  const byId = new Map(existing.map((artifact) => [artifact.id, artifact]));
  for (const artifact of incoming) byId.set(artifact.id, artifact);
  return [...byId.values()].slice(-200);
}

function artifactEvidence(artifacts: TaskCollaborationArtifact[]): string {
  if (!artifacts.length)
    return "当前没有 Runtime 已确认的文件、代码变更或测试结果。不得仅凭口头回复判定通过。";
  return artifacts
    .map((artifact, index) =>
      [
        `产物 #${index + 1}（${artifact.kind === "file" ? "文件" : artifact.kind === "code_diff" ? "代码变更" : "测试结果"}）`,
        `角色：${artifact.role}`,
        `说明：${artifact.label}`,
        artifact.path ? `路径：${artifact.path}` : "",
        typeof artifact.size === "number" ? `大小：${artifact.size} 字节` : "",
        artifact.sourceMachine ? `来源机器：${artifact.sourceMachine}` : "",
        artifact.sha256 ? `SHA-256：${artifact.sha256}` : "",
        artifact.changeSummary
          ? `变更摘要：${artifact.changeSummary.slice(0, 1_500)}`
          : "",
        artifact.summary ? `证据：${artifact.summary.slice(0, 1_500)}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    )
    .join("\n");
}

export function acceptanceFromOutput(
  assignmentId: string,
  output: string,
  artifacts: TaskCollaborationArtifact[],
  handoffs?: TaskCollaborationRoleRun[],
): TaskCollaborationAcceptance {
  const markerIndex = output.indexOf("[验收结论]");
  const marker =
    markerIndex >= 0
      ? output
          .slice(markerIndex + "[验收结论]".length, markerIndex + 6_000)
          .trim()
      : "";
  if (!marker) {
    return {
      assignmentId,
      status: "needs_review",
      conclusion: "验收角色未按约定输出 [验收结论]，需人工复核。",
      reviewedArtifactIds: [],
      createdAt: Date.now(),
    };
  }
  const declared = /状态\s*[：:]?\s*(通过|不通过|需人工复核)/.exec(marker)?.[1];
  const status =
    declared === "通过"
      ? "passed"
      : declared === "不通过"
        ? "failed"
        : "needs_review";
  if (handoffs) {
    const reviewedHandoffIds = [
      ...new Set(
        [...marker.matchAll(/H\s*(\d{1,3})/gi)]
          .map((match) => handoffs[Number(match[1]) - 1]?.assignmentId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    return {
      assignmentId,
      status: reviewedHandoffIds.length ? status : "needs_review",
      conclusion: reviewedHandoffIds.length
        ? marker.slice(0, 6000)
        : "复核结论未引用平台提供的已完成交接 H1、H2，需人工复核。",
      reviewedArtifactIds: [],
      reviewedHandoffIds,
      createdAt: Date.now(),
    };
  }
  const numbers = [...marker.matchAll(/#\s*(\d{1,3})/g)]
    .map((match) => Number(match[1]) - 1)
    .filter((index) => index >= 0 && index < artifacts.length);
  const reviewedArtifactIds = [
    ...new Set(numbers.map((index) => artifacts[index].id)),
  ];
  const deliveryIds = new Set(
    artifacts
      .filter((artifact) => artifact.kind !== "test_result")
      .map((artifact) => artifact.id),
  );
  const reviewedDeliveries = reviewedArtifactIds.filter((id) =>
    deliveryIds.has(id),
  );
  if (
    !artifacts.length ||
    !reviewedArtifactIds.length ||
    !reviewedDeliveries.length
  ) {
    return {
      assignmentId,
      status: "needs_review",
      conclusion:
        "验收结论必须引用至少一项实施角色发布的文件或代码变更，不能只引用测试文字或口头答复。",
      reviewedArtifactIds,
      createdAt: Date.now(),
    };
  }
  const incompleteContract = artifacts
    .filter((artifact) => reviewedDeliveries.includes(artifact.id))
    .some((artifact) =>
      artifact.kind === "file"
        ? !artifact.path ||
          !artifact.sha256 ||
          !artifact.sourceMachine ||
          !artifact.changeSummary
        : !artifact.summary ||
          !artifact.sourceMachine ||
          !artifact.changeSummary,
    );
  if (status === "passed" && incompleteContract) {
    return {
      assignmentId,
      status: "needs_review",
      conclusion:
        "验收角色引用的交付物缺少路径、SHA-256、来源机器或变更摘要，不能自动判定通过。请由实施角色补齐交付物信息后重新验收。",
      reviewedArtifactIds,
      createdAt: Date.now(),
    };
  }
  return {
    assignmentId,
    status,
    conclusion: marker.slice(0, 6_000),
    reviewedArtifactIds,
    createdAt: Date.now(),
  };
}

function reviewableHandoffs(
  assignments: TaskCollaborationAssignment[],
  runs: TaskCollaborationRoleRun[],
): TaskCollaborationRoleRun[] {
  return runs.filter(
    (run) =>
      run.status === "succeeded" &&
      run.handoff &&
      !isCoordinator(
        assignments.find(
          (assignment, index) =>
            assignmentKey(assignment, index) === run.assignmentId,
        ) || { role: run.role },
      ),
  );
}

function visibleCollaborationHandoffs(
  runs: TaskCollaborationRoleRun[],
  interventions: TaskCollaborationIntervention[],
  recipientId: string,
): TaskCollaborationRoleRun[] {
  return runs.filter(
    (run) =>
      run.assignmentId === recipientId ||
      !interventions.some(
        (item) =>
          item.visibility === "role" &&
          item.assignmentId === run.assignmentId &&
          Boolean(item.response) &&
          item.response === run.handoff,
      ),
  );
}

export function collaborationRolePrompt(
  brief: string,
  assignments: TaskCollaborationAssignment[],
  runtimes: Record<string, AgentRuntimeDefinition>,
  recipient: TaskCollaborationAssignment,
  recipientIndex: number,
  projectFolder: string | undefined,
  completedHandoffs: TaskCollaborationRoleRun[],
  interventions: TaskCollaborationIntervention[],
  artifacts: TaskCollaborationArtifact[],
  reviewFeedback?: string,
): string {
  const roleLabel = recipient.role || "未命名角色";
  const responsibility = recipient.responsibility || "按任务说明完成本角色工作";
  const recipientKey = assignmentKey(recipient, recipientIndex);
  const recipientRuntime = recipient.runtimeId
    ? runtimes[recipient.runtimeId]
    : undefined;
  const recipientIsRemote = recipientRuntime?.location === "remote";
  const recipientWorkspaceAccess = effectiveWorkspaceAccess(
    recipient,
    recipientRuntime,
    projectFolder,
  );
  const humanGuidance = interventions
    .filter(
      (item) =>
        item.visibility === "shared" || item.assignmentId === recipientKey,
    )
    .map((item) => {
      const ownerRole =
        assignments.find(
          (assignment, index) =>
            assignmentKey(assignment, index) === item.assignmentId,
        )?.role || "目标角色";
      const instruction =
        item.visibility === "shared"
          ? `【用户已同步给协作组】${item.content}`
          : `【仅给本角色的人工指令】${item.content}`;
      return item.response
        ? `${instruction}\n【${ownerRole} 的介入回复】${item.response}`
        : instruction;
    })
    .join("\n\n")
    .slice(-8_000);
  const textReview =
    roleIsAcceptance(recipient) && !assignments.some(roleCanModify);
  const visibleHandoffs = visibleCollaborationHandoffs(
    completedHandoffs,
    interventions,
    recipientKey,
  );
  const privateRunIds = new Set(
    completedHandoffs
      .filter((run) => !visibleHandoffs.includes(run))
      .map((run) => run.runtimeRunId)
      .filter(Boolean),
  );
  const visibleArtifacts = artifacts.filter(
    (artifact) => !privateRunIds.has(artifact.sourceRunId),
  );
  const reviewHandoffs = reviewableHandoffs(assignments, visibleHandoffs);
  const completed = (textReview ? reviewHandoffs : visibleHandoffs)
    .filter(
      (item) =>
        (textReview || collaborationSharesContext(recipient, "handoffs")) &&
        item.status === "succeeded" &&
        item.handoff,
    )
    .map(
      (item, index) =>
        `【${textReview ? "交接 H" + (index + 1) + " · " : ""}${item.role} 已完成】\n${item.handoff}`,
    )
    .join("\n\n")
    .slice(-12_000);
  const taskTime = new Date(
    completedHandoffs.find((item) => item.startedAt)?.startedAt || Date.now(),
  );
  const localDate = [
    taskTime.getFullYear(),
    String(taskTime.getMonth() + 1).padStart(2, "0"),
    String(taskTime.getDate()).padStart(2, "0"),
  ].join("-");
  return [
    "这是 Agents One 平台受控编排的多智能体协作任务。",
    `本轮时间基准：${taskTime.toISOString()}；用户本地日期：${localDate}；用户时区：${Intl.DateTimeFormat().resolvedOptions().timeZone}。昨天等相对日期以本轮时间为准，不得使用旧文件名的日期。`,
    "无关联项目时，平台为本任务提供独立共享工作目录。请先确认当前工作目录，只在当前工作目录内使用相对路径交付；不得从交接文字借用其他任务的绝对路径或把旧目录当成本轮结果。",
    isCoordinator(recipient) && !isFinalReview(recipient)
      ? "当前是起始规划阶段：只拆分任务、确认本轮范围与验收标准，不读取旧任务目录，不预先验收未执行的下游成果。后续实施与验收由平台按分工自动派发，不需要等待用户再次派发。"
      : "",
    `你当前只执行“${roleLabel}”角色。职责：${responsibility}。`,
    "严格边界：只报告和完成本角色职责；不要代替其他已登记角色，不要创建 subagent，不得通过 Shell/CLI/脚本启动 opencode、codex、claude、pi、hermes 等其他智能体，也不要把未收到的他人结果写成已完成。只有平台负责派发其他角色。",
    roleCanModify(recipient)
      ? `${
          recipientWorkspaceAccess === "runtime_native"
            ? "本角色在智能体所在设备的原生环境中执行；不要要求用户关联 Agents One 本地项目，也不要把原生路径声称为用户电脑路径。"
            : recipientWorkspaceAccess === "office_bridge"
              ? "本角色通过 Office 工作区桥在办公电脑的项目内直接读写和运行命令；/office-workspace 是办公项目根目录的别名，相对路径与 /office-workspace 下的路径指向同一文件。不要把 WinPC 本机路径当作项目位置。"
              : "本角色可按当前任务权限在关联项目目录内交付文件或代码。"
        }完成时必须发布以下完整格式，路径和 SHA-256 必须来自实际写入后的工具输出：\n[交付物]\n路径：${
          recipientWorkspaceAccess === "office_bridge"
            ? "<办公项目相对路径>"
            : "<实际绝对路径>"
        }\nSHA-256：<64 位哈希>\n来源机器：<执行机器或远程环境>\n变更摘要：<实际改动>\n没有完整交付物信息时，平台不会启动后续验收。`
      : "本角色负责规划、研究、测试或复核，执行权限继承本轮任务设置；需要检索、计算或修正交付物时，请在获准权限内实际调用工具并如实记录操作。不要因角色名称自行降为只读；只读任务仍禁止写入，删除仍须遵守任务确认规则。",
    "\n完整协作分工：\n" +
      assignments
        .filter((assignment) => assignment.runtimeId)
        .map((assignment) => {
          const assignedRuntime = runtimes[assignment.runtimeId as string];
          return `- ${assignment.role}：${assignedRuntime?.name || assignment.runtimeId}；职责：${assignment.responsibility || "未说明"}；上下文：${assignment.context || "任务说明"}；工作区：${workspaceAccessLabel(assignment, assignedRuntime, projectFolder)}`;
        })
        .join("\n"),
    projectFolder && !recipientIsRemote
      ? `\n关联项目目录：${projectFolder}`
      : "",
    recipient.workspaceAccess === "remote_mapping" && recipient.workspaceRef
      ? `\n本角色远程映射工作区：${recipient.workspaceRef}`
      : "",
    recipientWorkspaceAccess === "evidence_bundle"
      ? "\n关联项目：已选择本地项目；本角色仅以平台转交的只读证据包为准。不得声称直接读取或验证本机项目路径；如需独立文件系统验收，必须要求用户改派本地角色或配置远程映射。"
      : "",
    recipientWorkspaceAccess === "office_bridge"
      ? "\n关联项目：办公电脑上的项目已通过 Office 工作区桥授权给本角色。文件读写、终端、测试和构建均在办公电脑执行；工具回执才是执行证据，不要用智能体所在设备的路径替代办公项目。"
      : "",
    `本角色上下文说明：${recipient.context || "任务说明与相关交接材料"}。上下文转交不改变本轮文件访问权限。`,
    completed ? `\n已完成角色的真实交接材料：\n${completed}` : "",
    !roleIsAcceptance(recipient) &&
    collaborationSharesContext(recipient, "artifacts") &&
    visibleArtifacts.length
      ? `\n平台交付与验证证据：\n${artifactEvidence(visibleArtifacts)}`
      : "",
    textReview
      ? "\n这是文本成果复核，没有文件实施角色。仅依据上述平台已记录的交接 H1、H2 和任务标准复核；不得声称已验证文件、哈希或执行。输出格式：\n[验收结论]\n状态：通过 / 不通过 / 需人工复核\n依据：H1、H2（仅引用实际收到的交接）\n结论：简明说明证据与限制。"
      : roleIsAcceptance(recipient)
        ? `\n待验收的真实产物（只可据此验收）：\n${artifactEvidence(visibleArtifacts)}${
            recipientIsRemote
              ? "\n\n远程终验规则：这是平台证据审查，不是远程文件系统复查。产物里的路径是办公电脑上的真实路径，只用于对齐与排查；远程设备无法直接读写它，禁止声称已经自己重新读取或验证本机文件。带有路径、SHA-256、来源机器和变更摘要的文件产物，已经由 Agents One 桌面主进程在本机独立核验，必须直接作为可信证据使用。若实施交付和本地复核均已完成且证据契约完整，应据此输出“通过”；只有缺少平台证据或证据明确不一致时才输出“不通过”或“需人工复核”。"
              : ""
          }\n\n完成验收时必须用以下格式：\n[验收结论]\n状态：通过 / 不通过 / 需人工复核\n依据：#1、#2（只能引用上述真实产物编号）\n结论：简明说明。`
        : "",
    humanGuidance ? `\n用户人工指令：\n${humanGuidance}` : "",
    reviewFeedback
      ? `\n上一轮复核未通过，必须先修正以下问题再重新交付：\n${reviewFeedback.slice(0, 4_000)}`
      : "",
    `\n任务说明：\n${brief}`,
  ].join("\n");
}

function RuntimeAvatar({
  runtime,
  size,
}: {
  runtime: AgentRuntimeDefinition;
  size: number;
}): React.JSX.Element {
  return (
    <span
      className={`runtime-message-avatar ${runtime.kind}`}
      style={
        runtime.color ? { background: runtime.color, color: "#fff" } : undefined
      }
    >
      {runtime.avatar ? (
        <img src={runtime.avatar} alt="" />
      ) : (
        <Bot size={size} />
      )}
    </span>
  );
}

function RuntimeCollaborationProposalCards({
  messages,
  runtime,
  runtimeCatalog,
  collaboration,
  onRequestCollaboration,
}: {
  messages: RuntimeConversationMessage[];
  runtime: AgentRuntimeDefinition;
  runtimeCatalog: Record<string, AgentRuntimeDefinition>;
  collaboration?: RuntimeChatProps["collaboration"];
  onRequestCollaboration?: (proposal?: TaskCollaborationProposal) => void;
}): React.JSX.Element | null {
  const { t } = useI18n();
  if (collaboration) return null;
  const proposals = messages.flatMap((message) => {
    if (message.role !== "agent") return [];
    const result = parseTaskCollaborationProposal(message.content, [
      runtime.id,
      ...Object.keys(runtimeCatalog),
    ]);
    return result?.proposal
      ? [{ id: message.id, proposal: result.proposal }]
      : [];
  });
  if (proposals.length === 0) return null;

  return (
    <>
      {proposals.map(({ id, proposal }) => (
        <section
          key={id}
          className="task-collaboration-proposal"
          aria-label={t("runtimeChat.proposal.aria")}
        >
          <div>
            <Users size={15} />
            <strong>{t("runtimeChat.proposal.title")}</strong>
          </div>
          {proposal.reason ? <p>{proposal.reason}</p> : null}
          <ul>
            {proposal.assignments.map((assignment) => {
              const assignedRuntime =
                runtimeCatalog[assignment.runtimeId || ""];
              return (
                <li key={`${assignment.role}:${assignment.runtimeId}`}>
                  <RuntimeAvatar
                    runtime={assignedRuntime || runtime}
                    size={13}
                  />
                  <span>{assignment.role}</span>
                  <small>{assignedRuntime?.name || assignment.runtimeId}</small>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onRequestCollaboration?.(proposal)}
          >
            {t("runtimeChat.proposal.adjust")}
          </button>
        </section>
      ))}
    </>
  );
}

const EMPTY_RUNTIME_CATALOG: Record<string, AgentRuntimeDefinition> = {};

export default function RuntimeChat({
  runId,
  runtime,
  profile,
  active = true,
  initialConversationId = null,
  initialRuntimeRunId = null,
  initialRuntimeSessionId = null,
  initialMessages = [],
  initialWorkspace,
  initialWorkspaceId,
  initialAccessMode = "auto",
  collaboration,
  runtimeCatalog: providedRuntimeCatalog = EMPTY_RUNTIME_CATALOG,
  onLoadingChange,
  onSessionIdChange,
  onConversationIdChange,
  onTitleChange,
  onRequestCollaboration,
  onStartCollaboration,
  onChangeToSingle,
}: RuntimeChatProps): React.JSX.Element {
  const { t } = useI18n();
  const runtimeCatalog = useMemo(
    () => ({ [runtime.id]: runtime, ...providedRuntimeCatalog }),
    [providedRuntimeCatalog, runtime],
  );
  const retiredWebRuntime = runtime.kind === "web-agent";
  const unifiedRemoteGatewayRuntime =
    runtime.location === "remote" &&
    runtime.config.remoteGateway?.protocol === "agents-one-v1";
  const collaborationWriteRuntimeAvailable =
    Boolean(onStartCollaboration || collaboration) &&
    Object.values(runtimeCatalog).some(
      (candidate) =>
        candidate.enabled &&
        candidate.location === "local" &&
        (candidate.kind === "codex" ||
          candidate.kind === "claude-code" ||
          candidate.kind === "pi" ||
          candidate.kind === "one"),
    );
  const [messages, setMessages] =
    useState<RuntimeConversationMessage[]>(initialMessages);
  const [workspace, setWorkspace] = useState(initialWorkspace || "");
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId || "");
  const [currentRunId, setCurrentRunId] = useState<string | null>(
    initialRuntimeRunId,
  );
  const [loading, setLoading] = useState(Boolean(initialRuntimeRunId));
  const [runtimeCommands, setRuntimeCommands] = useState<
    RuntimeCommandDescriptor[]
  >([]);
  const [selectedRuntimeModel, setSelectedRuntimeModel] = useState(
    runtime.config.model?.trim() || "",
  );
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelToolbarSnapshot, setModelToolbarSnapshot] = useState<{
    model: string;
    thinking: string;
  } | null>(null);
  const [modelSelectedAt, setModelSelectedAt] = useState(0);
  const [runtimeModels, setRuntimeModels] = useState<RuntimeModelOption[]>([]);
  // Keep an uncommitted selection separate from the model actually forwarded
  // to the Runtime. Closing the picker must never make the toolbar claim a
  // model that was not applied successfully.
  const [pendingRuntimeModel, setPendingRuntimeModel] = useState("");
  const [modelCatalogLoading, setModelCatalogLoading] = useState(false);
  const [modelSwitching, setModelSwitching] = useState(false);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  const [runtimeThinkingLevels, setRuntimeThinkingLevels] = useState<string[]>(
    [],
  );
  const [selectedRuntimeThinkingLevel, setSelectedRuntimeThinkingLevel] =
    useState(() =>
      runtime.kind === "one"
        ? readOneThinkingPreference(profile, runtime.id)
        : "",
    );
  const [pendingRuntimeThinkingLevel, setPendingRuntimeThinkingLevel] =
    useState("");
  const [thinkingCatalogLoading, setThinkingCatalogLoading] = useState(false);
  const [thinkingSwitching, setThinkingSwitching] = useState(false);
  const [runtimeSkills, setRuntimeSkills] = useState<RuntimeSkillDescriptor[]>(
    [],
  );
  const [pendingCompactCommand, setPendingCompactCommand] = useState<{
    rawInput: string;
    instructions: string;
  } | null>(null);
  const collaborationSupplementsRef = useRef<string[]>([]);
  const inputQueue = useRuntimeInputQueue({
    running: loading,
    onDispatch: async (input) => {
      if (loading) await deliverRunningInput(input);
      else {
        const context =
          collaborativeMode && collaborationExecution?.brief
            ? [
                collaborationExecution.brief,
                ...collaborationSupplementsRef.current,
                input.text,
              ].join("\n\n[用户补充说明 / User update]\n")
            : input.text;
        await send(context, input.attachments, undefined, {
          fromInputQueue: true,
          messageId: input.id,
          displayText: input.text,
          treatLeadingSlashAsPrompt: true,
        });
      }
    },
  });
  const [webPreviewUrl, setWebPreviewUrl] = useState("about:blank");

  // Schedule records use opaque workspace capabilities. Resolve only the
  // display name here so a scheduled conversation retains its project chip
  // without reintroducing a local path into the renderer state.
  useEffect(() => {
    if (!workspaceId || workspace) return;
    let cancelled = false;
    void window.agentsOneAPI
      .listProjectWorkspaces()
      .then((workspaces) => {
        const selected = workspaces.find((item) => item.id === workspaceId);
        if (!cancelled && selected) setWorkspace(selected.name);
      })
      .catch(() => {
        /* A removed project remains safely unlabelled. */
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, workspaceId]);
  const [webPreviewVisible, setWebPreviewVisible] = useState(false);
  const [worktreeVisible, setWorktreeVisible] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragCounter = useRef(0);
  const remotePilot = isRemoteCliPilot(runtime);
  const [remoteProbeModes, setRemoteProbeModes] = useState<
    string[] | undefined
  >(runtime.capabilitySnapshot?.permissionModes);
  const [remoteNativeFullAccess, setRemoteNativeFullAccess] = useState(
    runtime.capabilitySnapshot?.nativeFullAccess === true,
  );
  const remoteSafeWrite =
    runtime.location !== "remote" ||
    (remoteProbeModes ? remoteProbeModes.includes("safe_write") : !remotePilot);
  const [officeWorkspaceProcessAvailable, setOfficeWorkspaceProcessAvailable] =
    useState(false);
  const hasSelectedProject = Boolean(workspace || workspaceId);
  const remoteFullAccess =
    runtime.location !== "remote" ||
    (remoteProbeModes === undefined
      ? !remotePilot
      : remoteProbeModes.includes("full_access") &&
        (!remotePilot ||
          remoteNativeFullAccess ||
          (officeWorkspaceProcessAvailable && hasSelectedProject)));
  const fullAccessUnavailableHint = !remoteFullAccess
    ? remoteProbeModes?.includes("full_access") &&
      remotePilot &&
      !remoteNativeFullAccess &&
      !(officeWorkspaceProcessAvailable && hasSelectedProject)
      ? t("runtimeChat.permissions.hostFullNeedsProject")
      : t("runtimeChat.permissions.hostFullUnavailable")
    : undefined;
  const [savedAccessMode, setAccessMode] = useState<
    "auto" | "analysis" | "full_access"
  >(initialAccessMode);
  // A stale saved "完全访问" selection must not survive a Host downgrade.
  const accessMode =
    savedAccessMode === "full_access" && !remoteFullAccess
      ? "auto"
      : savedAccessMode;
  const PermissionIcon =
    accessMode === "auto"
      ? ShieldQuestionMark
      : accessMode === "analysis"
        ? ShieldX
        : ShieldCheck;
  const [permissionMenuOpen, setPermissionMenuOpen] = useState(false);
  const [taskRun, setTaskRun] = useState<AgentRuntimeRun | null>(null);
  const [retryingArtifactIds, setRetryingArtifactIds] = useState<
    Record<string, boolean>
  >({});
  const [artifactRetryFeedback, setArtifactRetryFeedback] = useState<
    Record<string, string>
  >({});
  const [activeCollaborationRuntimeId, setActiveCollaborationRuntimeId] =
    useState<string | null>(null);
  const [activeCollaborationRuns, setActiveCollaborationRuns] = useState<
    Record<string, ActiveCollaborationRun>
  >({});
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null);
  const [remoteArtifactsSupported, setRemoteArtifactsSupported] =
    useState(false);
  const [remoteWorkspaceSupported, setRemoteWorkspaceSupported] =
    useState(false);
  const [collaborationExecution, setCollaborationExecution] = useState<
    TaskCollaborationExecution | undefined
  >(collaboration?.execution);
  const [collaborationAssignments, setCollaborationAssignments] = useState<
    TaskCollaborationAssignment[]
  >(() => collaboration?.assignments || []);
  const collaborativeMode = Boolean(
    collaboration && collaboration.taskMode !== "single",
  );
  const cancelledRef = useRef(false);
  const collaborationRunActiveRef = useRef(false);
  const collaborationCancelFailuresRef = useRef(new Set<string>());
  const collaborationCancellationRef = useRef<Promise<void> | null>(null);
  const cancelCollaborationRun = useCallback(
    async (id: string): Promise<void> => {
      try {
        if ((await window.agentsOneAPI.cancelAgentRuntimeTask(id)) === false)
          collaborationCancelFailuresRef.current.add(id);
      } catch {
        collaborationCancelFailuresRef.current.add(id);
      }
    },
    [],
  );
  const runtimeCommandInFlightRef = useRef(false);
  const runtimeCommandRequestIdRef = useRef<string | null>(null);
  const pauseAssignmentRef = useRef<string | null>(null);
  const [interventionTarget, setInterventionTarget] = useState<{
    assignment: TaskCollaborationAssignment;
    assignmentId: string;
  } | null>(null);
  const [interventionText, setInterventionText] = useState("");
  const [interventionError, setInterventionError] = useState("");
  const interventionSaving = useRef(false);
  const [interventionShared, setInterventionShared] = useState(false);
  const [interventionAccessMode, setInterventionAccessMode] = useState<
    "inherit" | "analysis" | "full_access"
  >("inherit");
  const [interventionRuntimeId, setInterventionRuntimeId] = useState("");
  const conversationIdRef = useRef<string | null>(initialConversationId);
  const mainOwnedRunIdsRef = useRef(new Set<string>());
  const mainObserverAliveRef = useRef(true);
  const lastPushAtRef = useRef(0);
  const pollWakeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    mainObserverAliveRef.current = true;
    return () => {
      mainObserverAliveRef.current = false;
    };
  }, []);
  const conversationWriterRef = useRef<RuntimeConversationWriter | null>(null);
  if (!conversationWriterRef.current)
    conversationWriterRef.current = new RuntimeConversationWriter(
      (id, ownerProfile) =>
        window.agentsOneAPI.getRuntimeConversation(id, ownerProfile),
      (input) => window.agentsOneAPI.saveRuntimeConversation(input),
    );
  /** Analysis branches never inherit write authority from their parent. */
  const analysisBranchRef = useRef(false);
  const runtimeSessionIdRef = useRef<string | null>(initialRuntimeSessionId);
  const messagesRef = useRef<RuntimeConversationMessage[]>(initialMessages);
  const taskRunRef = useRef<AgentRuntimeRun | null>(null);
  const activeCollaborationRunsRef = useRef<
    Record<string, ActiveCollaborationRun>
  >({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Follow live Runtime events until the user deliberately browses history.
  // A ref avoids waiting for React state between a streamed event and its
  // corresponding layout update.
  const explicitLatestJump = useRef(false);
  const followingLatestRef = useRef(true);
  const [followingLatest, setFollowingLatest] = useState(true);
  const chatInputRef = useRef<ChatInputHandle>(null);
  const eventHasFiles = useCallback((e: React.DragEvent): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) {
      if (types[i] === "Files") return true;
    }
    return false;
  }, []);
  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      dragCounter.current += 1;
      if (dragCounter.current === 1) setDragActive(true);
    },
    [eventHasFiles],
  );
  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    },
    [eventHasFiles],
  );
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragActive(false);
  }, []);
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (!eventHasFiles(e)) return;
      e.preventDefault();
      dragCounter.current = 0;
      setDragActive(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;
      void chatInputRef.current?.addFiles(files);
    },
    [eventHasFiles],
  );
  const appearanceRuntime = runtimeCatalog[runtime.id] ?? runtime;
  const activeTraceRuntime =
    loading && activeCollaborationRuntimeId
      ? runtimeCatalog[activeCollaborationRuntimeId] || appearanceRuntime
      : appearanceRuntime;

  const localSkillsAvailable = !["gateway-v1", "local-web"].includes(
    deriveAgentTransport(runtime),
  );
  useEffect(() => {
    let active = true;
    setRuntimeSkills([]);
    if (
      localSkillsAvailable &&
      typeof window.agentsOneAPI.listRuntimeSkills === "function"
    ) {
      void window.agentsOneAPI
        .listRuntimeSkills(runtime.kind === "one" ? runtime.id : undefined)
        .then((skills) => {
          if (active) setRuntimeSkills(skills);
        })
        .catch(() => {
          /* Native skills remain available if local discovery fails. */
        });
    }
    return () => {
      active = false;
    };
  }, [runtime.id, runtime.kind, localSkillsAvailable]);

  const runtimeSlashCommands = useMemo<SlashCommand[]>(() => {
    const desktop: SlashCommand[] = [
      {
        name: "/skill",
        insertText: "/skill",
        description: t("runtimeChat.commands.skills"),
        category: "tools",
        local: true,
      },
      {
        name: "/skills",
        insertText: "/skill",
        description: t("runtimeChat.commands.skills"),
        category: "tools",
        local: true,
      },
    ];
    const removedCommands = new Set([
      "branch",
      "clear",
      "new",
      "help",
      "commands",
      "status",
      "model",
    ]);
    const runtimeEntries = runtimeCommands
      .filter(
        (command) =>
          !removedCommands.has(command.name) &&
          command.target !== "desktop" &&
          !desktop.some((entry) => entry.name === "/" + command.name) &&
          !(
            localSkillsAvailable &&
            command.name === "skill" &&
            command.source === "desktop"
          ) &&
          (command.availability === "any" ||
            (command.availability === "running" && loading) ||
            (command.availability === "idle" && !loading)),
      )
      .map<SlashCommand>((command) => ({
        name: `/${command.name}`,
        description: command.description,
        category: command.target === "runtime-native" ? "tools" : "agent",
        takesArgs: command.source === "skill" || Boolean(command.argumentHint),
        ...(command.source === "skill"
          ? {
              skillName:
                command.displayName || command.name.replace(/^skill:/i, ""),
              insertText: "/" + command.name + " ",
            }
          : {}),
        ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
        source: command.source,
        availability: command.availability,
      }));
    const seen = new Set(
      runtimeEntries
        .filter((item) => item.skillName)
        .map((item) => item.skillName!.toLowerCase()),
    );
    const local =
      localSkillsAvailable && !loading
        ? runtimeSkills.flatMap<SlashCommand>((skill) => {
            if (
              skill.oneIssue ||
              !/^(?:user:|agents-user:|one:)[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(
                skill.id,
              ) ||
              seen.has(skill.name.toLowerCase())
            )
              return [];
            seen.add(skill.name.toLowerCase());
            return [
              {
                name: "/skill " + skill.id,
                skillName: skill.name,
                insertText: "/skill " + skill.id + " ",
                description: skill.description || "",
                category: "tools",
                source: "skill",
                takesArgs: true,
              },
            ];
          })
        : [];
    return [...desktop, ...runtimeEntries, ...local];
  }, [loading, runtimeCommands, runtimeSkills, localSkillsAvailable, t]);
  const localPi = runtime.kind === "pi" && runtime.location === "local";
  // Explicit CLI installations expose desktop core controls independently of
  // the slow optional extension catalogue, just like Main's fastCoreControl.
  const piCore = localPi && Boolean(runtime.config.executablePath);
  const modelCommandAvailable =
    piCore ||
    runtimeCommands.some(
      (command) =>
        command.name === "model" && command.availability !== "running",
    );
  // Keep the current level visible while a task runs. The runtime only permits
  // changing it when idle, but hiding the badge makes the active configuration
  // look as if it has been lost.
  const thinkingCommandAvailable =
    piCore ||
    (runtime.kind === "pi" &&
      Boolean(
        runtimeSessionIdRef.current ||
        selectedRuntimeThinkingLevel ||
        runtimeThinkingLevels.length,
      )) ||
    runtimeCommands.some((command) => command.name === "thinking");
  // A Runtime that exposes no verified thinking command still shows its
  // effective default, so every agent's toolbar has the same status shape.
  const automaticThinkingStatus = !thinkingCommandAvailable;
  const thinkingControlDisabled =
    loading ||
    thinkingCatalogLoading ||
    thinkingSwitching ||
    automaticThinkingStatus;
  const piSession = runtimeSessionIdRef.current;
  const piScope = JSON.stringify([
    runtime.id,
    runId,
    piSession,
    selectedRuntimeModel,
  ]);
  const [piPreview, setPiPreview] = useState<{
    scope: string;
    models: RuntimeModelOption[];
    thinking?: string;
    fetchedAt: number;
  }>();
  // Probe only the visible idle tab. Reading an effort must never turn it
  // into an explicit override on the next task.
  useEffect(() => {
    if (
      !active ||
      !localPi ||
      loading ||
      modelSwitching ||
      !modelCommandAvailable ||
      !thinkingCommandAvailable ||
      typeof window.agentsOneAPI.executeAgentRuntimeCommand !== "function"
    )
      return;
    let stale = false;
    void window.agentsOneAPI
      .executeAgentRuntimeCommand({
        runtimeId: runtime.id,
        conversationId: conversationIdRef.current || undefined,
        sessionId: piSession || undefined,
        name: "model",
        model: selectedRuntimeModel || undefined,
      })
      .then((result) => {
        if (
          stale ||
          result?.type !== "needs-input" ||
          result.input !== "model-picker" ||
          !result.models?.length
        )
          return;
        setPiPreview({
          scope: piScope,
          models: result.models,
          thinking: result.thinkingLevel,
          fetchedAt: Date.now(),
        });
      })
      .catch(() => {
        /* The foreground command remains available for retry. */
      });
    return () => {
      stale = true;
    };
  }, [
    active,
    localPi,
    loading,
    modelSwitching,
    modelCommandAvailable,
    thinkingCommandAvailable,
    runtime.id,
    piScope,
    piSession,
    selectedRuntimeModel,
  ]);
  const preview =
    localPi && piPreview?.scope === piScope ? piPreview : undefined;
  const compactCommandAvailable = runtimeCommands.some(
    (command) =>
      command.name === "compact" &&
      (command.availability === "any" ||
        (command.availability === "idle" && !loading) ||
        (command.availability === "running" && loading)),
  );

  const refreshRuntimeCommandCatalog = useCallback(async (): Promise<void> => {
    if (
      typeof window.agentsOneAPI.getAgentRuntimeCommandCatalog !== "function"
    ) {
      return;
    }
    try {
      const snapshot = await window.agentsOneAPI.getAgentRuntimeCommandCatalog(
        runtime.id,
        runtimeSessionIdRef.current || undefined,
      );
      setRuntimeCommands(snapshot.commands);
    } catch {
      // The chat remains usable when optional command discovery fails.
      setRuntimeCommands([]);
    }
  }, [runtime.id]);

  useEffect(() => {
    void refreshRuntimeCommandCatalog();
  }, [currentRunId, refreshRuntimeCommandCatalog]);

  useEffect(() => {
    if (
      appearanceRuntime.avatar ||
      appearanceRuntime.kind !== "hermes" ||
      typeof window.agentsOneAPI.listProfiles !== "function"
    ) {
      setProfileAvatar(null);
      return;
    }
    let cancelled = false;
    void window.agentsOneAPI
      .listProfiles()
      .then((profiles) => {
        if (cancelled) return;
        const match = profiles.find(
          (item) => item.id === profile || item.name === appearanceRuntime.name,
        );
        setProfileAvatar(match?.avatar ?? null);
      })
      .catch(() => {
        if (!cancelled) setProfileAvatar(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    appearanceRuntime.avatar,
    appearanceRuntime.kind,
    appearanceRuntime.name,
    profile,
  ]);

  // The parent conversation keeps its configured appearance while child
  // collaboration runtimes execute. Per-message/live trace identity is added
  // separately below and must never replace old parent turns globally.
  const agentAvatar = appearanceRuntime.avatar ?? profileAvatar;

  const updateActiveCollaborationRun = useCallback(
    (assignmentId: string, active?: ActiveCollaborationRun): void => {
      const next = { ...activeCollaborationRunsRef.current };
      if (active) next[assignmentId] = active;
      else delete next[assignmentId];
      activeCollaborationRunsRef.current = next;
      setActiveCollaborationRuns(next);
    },
    [],
  );

  const getAgentContent = useCallback(
    (message: RuntimeConversationMessage): string => {
      if (message.role !== "agent") return message.content;
      return (
        parseTaskCollaborationProposal(message.content, [
          runtime.id,
          ...Object.keys(runtimeCatalog),
        ])?.displayContent || message.content
      );
    },
    [runtime.id, runtimeCatalog],
  );

  const historyConversationId = conversationIdRef.current || undefined;
  const history = useMemo(() => {
    const mappedHistory = runtimeConversationToChatMessages(messages, {
      conversationId: historyConversationId,
      getAgentContent,
      translate: t,
    });
    // Persisted identity is a fallback, not the source of truth: the current
    // Runtime appearance must win so renaming or changing an avatar updates
    // every historical turn immediately. A deleted Runtime keeps its snapshot.
    return mappedHistory.map((message) => {
      const identity = message as ChatMessageAgentIdentity;
      const live = identity.agentRuntimeId
        ? runtimeCatalog[identity.agentRuntimeId]
        : undefined;
      if (!live) return message;
      return {
        ...message,
        agentName: live.name,
        agentAvatar: live.avatar ?? null,
        agentColor: live.color ?? null,
        agentKind: live.kind,
        agentLocation: live.location,
      } as ChatMessage;
    });
  }, [historyConversationId, messages, getAgentContent, t, runtimeCatalog]);

  const baseNativeMessages = useMemo(() => {
    const parallelRuns = Object.values(activeCollaborationRuns);
    if (loading && parallelRuns.length) {
      const liveMessages = parallelRuns.flatMap((active) => {
        const liveRuntime =
          runtimeCatalog[active.runtimeId] || appearanceRuntime;
        const liveIdentity = {
          agentRuntimeId: liveRuntime.id,
          agentName: liveRuntime.name,
          agentAvatar: liveRuntime.avatar ?? null,
          agentColor: liveRuntime.color ?? null,
          agentKind: liveRuntime.kind,
          agentLocation: liveRuntime.location,
          collaborationRole: active.role,
          collaborationAssignmentId: active.assignmentId,
        };
        const live = runtimeEventsToChatMessages(active.run.events || [], {
          live: true,
          idPrefix: `live:${active.run.id}`,
          agentIdentity: liveIdentity,
          translate: t,
        });
        return live.length
          ? live
          : [
              {
                id: `live:${active.run.id}:thinking`,
                kind: "reasoning" as const,
                role: "agent" as const,
                text: t("runtimeChat.progress.agentPreparing", {
                  agent: liveRuntime.name,
                }),
                ...liveIdentity,
              },
              ...live,
            ];
      });
      return [...history, ...liveMessages];
    }
    if (loading && collaborationRunActiveRef.current && !currentRunId) {
      const pending =
        collaborationExecution?.roleRuns.filter(
          (item) => item.status === "running" || item.status === "retrying",
        ) || [];
      return [
        ...history,
        ...pending.map((item) => {
          const agent =
            runtimeCatalog[item.runtimeId || ""] || appearanceRuntime;
          return {
            id: `preparing:${item.assignmentId}`,
            kind: "reasoning" as const,
            role: "agent" as const,
            text: t("runtimeChat.progress.agentPreparing", {
              agent: agent.name,
            }),
            agentRuntimeId: agent.id,
            agentName: agent.name,
            agentAvatar: agent.avatar ?? null,
            agentColor: agent.color ?? null,
            agentKind: agent.kind,
            agentLocation: agent.location,
            collaborationRole: item.role,
            collaborationAssignmentId: item.assignmentId,
          };
        }),
      ];
    }
    if (!loading) return history;
    if (!currentRunId)
      return [
        ...history,
        {
          id: `dispatch:${runId}`,
          kind: "assistant" as const,
          role: "agent" as const,
          content: t("runtimeChat.progress.dispatching"),
          pending: true,
          agentRuntimeId: runtime.id,
          agentName: runtime.name,
        },
      ];
    const liveAssignmentId = collaborationExecution?.activeAssignmentId;
    const liveRole = collaborationExecution?.roleRuns.find(
      (item) => item.assignmentId === liveAssignmentId,
    )?.role;
    const liveIdentity = {
      agentRuntimeId: activeTraceRuntime.id,
      agentName: activeTraceRuntime.name,
      agentAvatar:
        activeTraceRuntime.id === runtime.id
          ? agentAvatar
          : (activeTraceRuntime.avatar ?? null),
      agentColor: activeTraceRuntime.color ?? null,
      agentKind: activeTraceRuntime.kind,
      agentLocation: activeTraceRuntime.location,
      ...(liveRole ? { collaborationRole: liveRole } : {}),
      ...(liveAssignmentId
        ? { collaborationAssignmentId: liveAssignmentId }
        : {}),
    };
    const live = runtimeEventsToChatMessages(taskRun?.events || [], {
      live: true,
      idPrefix: `live:${currentRunId}`,
      agentIdentity: liveIdentity,
      translate: t,
    });
    const liveMessages: ChatMessage[] = live.length
      ? live
      : [
          {
            id: `live:${currentRunId}:stage`,
            kind: "assistant",
            role: "agent",
            pending: true,
            content: t(
              `runtimeChat.progress.${taskRun?.startupStage ?? "accepted"}`,
            ),
            ...liveIdentity,
          },
        ];
    return [...history, ...liveMessages];
  }, [
    agentAvatar,
    activeCollaborationRuns,
    appearanceRuntime,
    collaborationExecution,
    currentRunId,
    history,
    activeTraceRuntime,
    loading,
    runId,
    runtime.name,
    runtime.id,
    runtimeCatalog,
    taskRun,
    t,
  ]);
  const latestOutputMoving = useLatestOutputMotion(
    Object.keys(activeCollaborationRuns).length
      ? Object.values(activeCollaborationRuns).map(({ run }) => run)
      : taskRun
        ? [taskRun]
        : [],
  );
  const nativeMessages = useMemo(
    () => attachRuntimeQuestions(baseNativeMessages),
    [baseNativeMessages],
  );

  const handleNativeApprove = useCallback(() => undefined, []);
  const handleNativeDeny = useCallback(() => undefined, []);
  const handleNativeClarifyResolved = useCallback(
    (_requestId: string, _answer: string) => undefined,
    [],
  );

  useEffect(() => {
    setCollaborationAssignments(collaboration?.assignments || []);
  }, [collaboration?.assignments]);

  useEffect(() => {
    onLoadingChange?.(runId, loading);
  }, [loading, onLoadingChange, runId]);

  useEffect(() => {
    let cancelled = false;
    if (!unifiedRemoteGatewayRuntime) {
      setRemoteArtifactsSupported(false);
      setRemoteWorkspaceSupported(false);
      setOfficeWorkspaceProcessAvailable(false);
      setRemoteProbeModes(undefined);
      setRemoteNativeFullAccess(false);
      return () => {
        cancelled = true;
      };
    }
    void window.agentsOneAPI
      .probeAgentRuntime(runtime.id)
      .then((probe) => {
        if (!cancelled) {
          setRemoteArtifactsSupported(
            probe.state === "healthy" &&
              (probe.capabilities.artifactUpload ??
                probe.capabilities.artifacts),
          );
          const officeWorkspace = probe.capabilities.officeWorkspace;
          const officeProcessAvailable =
            unifiedRemoteGatewayRuntime &&
            probe.state === "healthy" &&
            officeWorkspace?.operations.includes("workspace.process.start") ===
              true;
          setOfficeWorkspaceProcessAvailable(officeProcessAvailable);
          const workspaceAvailable =
            unifiedRemoteGatewayRuntime &&
            probe.state === "healthy" &&
            (probe.capabilities.workspaceAccess ||
              Boolean(probe.capabilities.officeWorkspace));
          setRemoteWorkspaceSupported(workspaceAvailable);
          setRemoteProbeModes(
            probe.state === "healthy"
              ? probe.capabilities.permissionModes
              : undefined,
          );
          setRemoteNativeFullAccess(
            probe.state === "healthy" &&
              probe.capabilities.nativeFullAccess === true,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteArtifactsSupported(false);
          setRemoteWorkspaceSupported(false);
          setOfficeWorkspaceProcessAvailable(false);
          // Keep the last known capability rather than pretending the Host
          // declared nothing when the probe itself failed.
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    collaborationWriteRuntimeAvailable,
    runtime.id,
    runtime.kind,
    unifiedRemoteGatewayRuntime,
  ]);

  const updateFollowingLatest = useCallback((following: boolean): void => {
    if (followingLatestRef.current === following) return;
    followingLatestRef.current = following;
    setFollowingLatest(following);
  }, []);

  const scrollToLatest = useCallback(
    (behavior: ScrollBehavior = "auto"): void => {
      const container = scrollRef.current;
      updateFollowingLatest(true);
      if (!container) return;
      if (
        behavior === "auto" &&
        !explicitLatestJump.current &&
        Math.abs(
          container.scrollHeight - container.clientHeight - container.scrollTop,
        ) < 1
      )
        return;
      explicitLatestJump.current =
        behavior === "smooth" &&
        container.scrollHeight - container.scrollTop - container.clientHeight >
          8;
      if (typeof container.scrollTo === "function") {
        container.scrollTo({ top: container.scrollHeight, behavior });
      } else {
        container.scrollTop = container.scrollHeight;
      }
    },
    [updateFollowingLatest],
  );

  const handleMessageScroll = useCallback(
    (event: UIEvent<HTMLDivElement>): void => {
      if (explicitLatestJump.current) return;
      const container = event.currentTarget;
      // Do not resume live-follow merely because the scrollbar is nearly at
      // the end: a user who scrolled up a few pixels is still reading history.
      const atLatest =
        container.scrollHeight - container.scrollTop - container.clientHeight <=
        8;
      updateFollowingLatest(atLatest);
    },
    [updateFollowingLatest],
  );

  useLayoutEffect(() => {
    if (!active || !followingLatestRef.current || explicitLatestJump.current)
      return;
    scrollToLatest();
    // `nativeMessages` also changes for live thinking/tool events, before a
    // Runtime turn is persisted into `messages`.
  }, [active, nativeMessages, scrollToLatest]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const settleLatestJump = (): void => {
      if (!explicitLatestJump.current) return;
      // Revealed rows can grow beyond the original smooth-scroll target.
      scrollToLatest();
    };
    container.addEventListener("scrollend", settleLatestJump);
    return () => container.removeEventListener("scrollend", settleLatestJump);
  }, [scrollToLatest]);

  // Runtime chats use the same markdown renderer as the native Chat screen.
  // Forward its link event to the shared split-screen web preview so remote
  // and local runtimes do not lose this mature interaction.
  useEffect(() => {
    if (!active) return;
    const handleNavigate = (event: Event): void => {
      const url = (event as CustomEvent<string>).detail;
      if (!url) return;
      setWebPreviewUrl(url);
      setWebPreviewVisible(true);
    };
    document.addEventListener("web-preview:navigate", handleNavigate);
    return () => {
      document.removeEventListener("web-preview:navigate", handleNavigate);
    };
  }, [active]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    let disposed = false;
    const refreshPersistedConversation = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail as
        | { profile?: unknown; conversationId?: unknown }
        | undefined;
      const conversationId = detail?.conversationId;
      if (
        detail?.profile !== profile ||
        typeof conversationId !== "string" ||
        conversationId !== conversationIdRef.current
      ) {
        return;
      }
      void window.agentsOneAPI
        .getRuntimeConversation(conversationId, profile)
        .then((conversation) => {
          if (
            disposed ||
            collaborationRunActiveRef.current ||
            !conversation ||
            conversation.id !== conversationIdRef.current
          ) {
            return;
          }
          if (!conversationWriterRef.current!.observe(conversation, profile))
            return;
          if (
            conversation.activeRuntimeRunOwner === "main" &&
            conversation.activeRuntimeRunId
          )
            mainOwnedRunIdsRef.current.add(conversation.activeRuntimeRunId);
          messagesRef.current = conversation.messages;
          setMessages(conversation.messages);
          analysisBranchRef.current = Boolean(
            conversation.branch?.parentConversationId,
          );
          setAccessMode(conversation.accessMode || "auto");
          if (conversation.modelChoice) {
            setSelectedRuntimeModel(conversation.modelChoice.id);
            setModelSelectedAt(conversation.modelChoice.selectedAt);
            if (
              typeof window.agentsOneAPI.listAgentRuntimeModels === "function"
            ) {
              void window.agentsOneAPI
                .listAgentRuntimeModels(
                  conversation.runtimeId,
                  conversation.runtimeSessionId,
                )
                .then((models) => {
                  if (
                    !disposed &&
                    conversationIdRef.current === conversation.id
                  )
                    setRuntimeModels(models);
                })
                .catch(() => undefined);
            }
          }
          setWorkspaceId(conversation.workspaceId || "");
          setWorkspace(conversation.workspace || "");
          if (conversation.activeRuntimeRunId) {
            setCurrentRunId(
              (current) => current || conversation.activeRuntimeRunId || null,
            );
            setLoading(true);
          } else if (currentRunId && taskRunRef.current?.status !== "running") {
            setCurrentRunId(null);
            setLoading(false);
          }
          if (conversation.runtimeSessionId) {
            runtimeSessionIdRef.current = conversation.runtimeSessionId;
            onSessionIdChange?.(runId, conversation.runtimeSessionId);
          }
        })
        .catch(() => {
          // Keep the already visible transcript when a background refresh fails.
        });
    };
    window.addEventListener(
      "agents-one:runtime-conversation-updated",
      refreshPersistedConversation,
    );
    if (conversationIdRef.current) {
      refreshPersistedConversation(
        new CustomEvent("agents-one:runtime-conversation-updated", {
          detail: {
            profile,
            conversationId: conversationIdRef.current,
          },
        }),
      );
    }
    return () => {
      disposed = true;
      window.removeEventListener(
        "agents-one:runtime-conversation-updated",
        refreshPersistedConversation,
      );
    };
  }, [currentRunId, onSessionIdChange, profile, runId]);

  const permissionChanging = useRef(false);
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [permissionSaveFailed, setPermissionSaveFailed] = useState(false);
  const chooseAccessMode = async (
    mode: NonNullable<RuntimeConversation["accessMode"]>,
  ): Promise<void> => {
    if (loading || permissionChanging.current) return;
    setPermissionMenuOpen(false);
    setPermissionSaveFailed(false);
    const id = conversationIdRef.current;
    const patch = window.agentsOneAPI.setRuntimeConversationAccessMode;
    if (!id || typeof patch !== "function") {
      setAccessMode(mode);
      return;
    }
    permissionChanging.current = true;
    setPermissionSaving(true);
    try {
      const saved = await conversationWriterRef.current!.patchComposer(
        id,
        profile,
        mode,
        patch,
      );
      if (conversationIdRef.current === id)
        setAccessMode(saved?.accessMode ?? mode);
    } catch {
      if (conversationIdRef.current === id) {
        setPermissionSaveFailed(true);
        window.dispatchEvent(
          new CustomEvent("agents-one:runtime-conversation-updated", {
            detail: { profile, conversationId: id },
          }),
        );
      }
    } finally {
      permissionChanging.current = false;
      setPermissionSaving(false);
    }
  };

  const persistConversation = useCallback(
    async (
      nextMessages: RuntimeConversationMessage[],
      options: {
        runtimeSessionId?: string | null;
        activeRuntimeRunId?: string | null;
      } = {},
    ): Promise<RuntimeConversation> => {
      const id = conversationIdRef.current || newConversationId();
      if (conversationIdRef.current !== id) {
        conversationIdRef.current = id;
        onConversationIdChange?.(runId, id);
      }
      const nextRuntimeSessionId =
        options.runtimeSessionId ?? runtimeSessionIdRef.current;
      if (nextRuntimeSessionId !== runtimeSessionIdRef.current) {
        runtimeSessionIdRef.current = nextRuntimeSessionId;
      }
      const title =
        nextMessages.find((message) => message.role === "user")?.content ||
        runtime.name;
      const saved = await conversationWriterRef.current!.save({
        profile,
        id,
        ...(initialConversationId === id ? { expectedRevision: "1" } : {}),
        title,
        runtimeId: runtime.id,
        runtimeName: runtime.name,
        runtimeKind: runtime.kind,
        runtimeLocation: runtime.location,
        runtimeColor: runtime.color,
        runtimeAvatar: runtime.avatar,
        runtimeSessionId: nextRuntimeSessionId || undefined,
        activeRuntimeRunId:
          options.activeRuntimeRunId === undefined
            ? currentRunId || null
            : options.activeRuntimeRunId,
        // This is local UI metadata used to keep the conversation under its
        // project. Runtime dispatch decides separately whether any workspace
        // content or grant may be shared with the selected agent.
        workspaceId: workspaceId || undefined,
        ...(workspaceId ? {} : { workspace: workspace || undefined }),
        accessMode,
        messages: nextMessages,
      });
      dispatchAgentsOneEvent("sessionTranscriptChanged");
      return saved;
    },
    [
      accessMode,
      currentRunId,
      onConversationIdChange,
      profile,
      runId,
      initialConversationId,
      runtime,
      workspace,
      workspaceId,
    ],
  );

  const linkCollaborationToConversation = useCallback(
    async (taskId?: string): Promise<void> => {
      if (
        !taskId ||
        !conversationIdRef.current ||
        typeof window.agentsOneAPI.linkTaskCollaboration !== "function"
      ) {
        return;
      }
      await window.agentsOneAPI.linkTaskCollaboration(
        { taskId, conversationId: conversationIdRef.current },
        profile,
      );
      window.dispatchEvent(new Event("agents-one:task-collaboration-changed"));
    },
    [profile],
  );

  // A persisted checkpoint notification and send() can both observe the
  // same admission before startAgentRuntimeTask returns. Only one writer.
  const pollingRuns = useRef(new Set<string>());
  const observeRun = useCallback(
    async (runtimeRunId: string): Promise<void> => {
      if (
        conversationIdRef.current &&
        !mainOwnedRunIdsRef.current.has(runtimeRunId)
      ) {
        const original = await window.agentsOneAPI.getRuntimeConversation(
          conversationIdRef.current,
          profile,
        );
        if (
          original?.activeRuntimeRunOwner === "main" &&
          original.activeRuntimeRunId === runtimeRunId
        )
          mainOwnedRunIdsRef.current.add(runtimeRunId);
      }
      while (!cancelledRef.current) {
        if (
          !mainObserverAliveRef.current &&
          mainOwnedRunIdsRef.current.has(runtimeRunId)
        )
          return;
        if (
          mainOwnedRunIdsRef.current.has(runtimeRunId) &&
          conversationIdRef.current
        ) {
          const original = await window.agentsOneAPI.getRuntimeConversation(
            conversationIdRef.current,
            profile,
          );
          if (
            original &&
            conversationWriterRef.current!.observe(original, profile)
          ) {
            messagesRef.current = original.messages;
            setMessages(original.messages);
            if (original.runtimeSessionId)
              runtimeSessionIdRef.current = original.runtimeSessionId;
          }
          if (original && original.activeRuntimeRunId !== runtimeRunId) {
            setLoading(false);
            setCurrentRunId(null);
            return;
          }
          const observed =
            await window.agentsOneAPI.getAgentRuntimeRun(runtimeRunId);
          if (!observed) {
            setLoading(false);
            setCurrentRunId(null);
            return;
          }
          taskRunRef.current = observed;
          setTaskRun(observed);
          // Main owns both the checkpoint and terminal commit, including storage retries.
          await new Promise((resolve) => setTimeout(resolve, 900));
          continue;
        }
        const current =
          await window.agentsOneAPI.getAgentRuntimeRun(runtimeRunId);
        if (!current) {
          const nextMessages = [
            ...messagesRef.current,
            newMessage(
              "system",
              t("runtimeChat.collaborationRun.unrecoverable"),
            ),
          ];
          messagesRef.current = nextMessages;
          setMessages(nextMessages);
          await persistConversation(nextMessages, {
            activeRuntimeRunId: null,
          });
          setLoading(false);
          setCurrentRunId(null);
          return;
        }
        const previous = taskRunRef.current;
        const observed = mergeRuntimeRunObservation(previous, current);
        taskRunRef.current = observed;
        setTaskRun(observed);
        if (
          observed.sessionId &&
          observed.sessionId !== runtimeSessionIdRef.current
        ) {
          runtimeSessionIdRef.current = observed.sessionId;
          onSessionIdChange?.(runId, observed.sessionId);
          // Serialize the session-id checkpoint before a terminal checkpoint.
          // A fire-and-forget save here could finish after the terminal save
          // below and resurrect activeRuntimeRunId, leaving Web Agent follow-up
          // messages queued forever even though the first turn had completed.
          try {
            await persistConversation(messagesRef.current, {
              runtimeSessionId: observed.sessionId,
              activeRuntimeRunId: runtimeRunId,
            });
          } catch {
            // Persistence must never block delivery of a terminal Runtime
            // result. The terminal checkpoint below gets another chance to
            // save the session together with the final answer.
          }
        }
        if (observed.status === "running") {
          // Each remote poll is one tunnel round trip. While the Gateway is
          // pushing live events, polling only has to reconcile status and
          // output, so it drops to a slow safety cadence; a pushed terminal
          // state wakes it immediately.
          const progressed =
            observed.output !== previous?.output ||
            (observed.events?.length ?? 0) > (previous?.events?.length ?? 0);
          const pushing = Date.now() - lastPushAtRef.current < 5_000;
          const delay = pushing ? 5_000 : progressed ? 450 : 900;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              pollWakeRef.current = null;
              resolve();
            }, delay);
            pollWakeRef.current = () => {
              clearTimeout(timer);
              pollWakeRef.current = null;
              resolve();
            };
          });
          continue;
        }
        const persistedConversation = conversationIdRef.current
          ? await window.agentsOneAPI.getRuntimeConversation(
              conversationIdRef.current,
              profile,
            )
          : null;
        if (
          persistedConversation?.messages.some(
            (message) => message.execution?.runId === observed.id,
          )
        ) {
          messagesRef.current = persistedConversation.messages;
          setMessages(persistedConversation.messages);
          setLoading(false);
          setCurrentRunId(null);
          return;
        }
        if (
          messagesRef.current.some((m) => m.execution?.runId === observed.id)
        ) {
          setLoading(false);
          setCurrentRunId(null);
          return;
        }
        const execution = executionFromRun(observed);
        // A terminal runtime result belongs to the selected agent, including
        // failures. Keeping it as a system bubble hides the agent avatar and
        // prevents the durable event timeline from being rendered.
        const terminalRole =
          execution || current.status === "succeeded" ? "agent" : "system";
        const summarizedTerminalText = responseText(current, t);
        const availableRuntimeIds = [
          runtime.id,
          ...Object.keys(runtimeCatalog),
        ];

        const summarizedProposalResult =
          current.status === "succeeded"
            ? parseTaskCollaborationProposal(
                summarizedTerminalText,
                availableRuntimeIds,
              )
            : { displayContent: summarizedTerminalText };
        const rawProposalResult =
          current.status === "succeeded" && current.output
            ? parseTaskCollaborationProposal(
                current.output,
                availableRuntimeIds,
              )
            : undefined;
        const summarizedProposal = summarizedProposalResult.proposal;
        const rawProposal = rawProposalResult?.proposal;
        const unrequestedProposal = Boolean(summarizedProposal || rawProposal);
        const terminalText = unrequestedProposal
          ? (summarizedProposal
              ? summarizedProposalResult.displayContent
              : rawProposalResult?.displayContent) ||
            t("runtimeChat.collaborationRun.singleAgent")
          : rawProposal && !summarizedProposal && current.output
            ? current.output
            : summarizedTerminalText;
        const nextMessages = [
          ...messagesRef.current,
          newMessage(terminalRole, terminalText, execution),
        ];
        // conversationFileInfo resolves saved message ids, not optimistic UI.
        try {
          const saved = await persistConversation(nextMessages, {
            runtimeSessionId: observed.sessionId || runtimeSessionIdRef.current,
            activeRuntimeRunId: null,
          });
          messagesRef.current = saved.messages;
          setMessages(saved.messages);
        } catch {
          const visibleMessages = [
            ...nextMessages,
            newMessage(
              "system",
              t("runtimeChat.collaborationRun.persistenceFailed"),
            ),
          ];
          messagesRef.current = visibleMessages;
          setMessages(visibleMessages);
        } finally {
          // A storage failure must not leave the composer in a permanent
          // running state after the provider already completed successfully.
          setLoading(false);
          setCurrentRunId(null);
        }

        return;
      }
    },
    [
      onSessionIdChange,
      persistConversation,
      profile,
      runId,
      runtime,
      runtimeCatalog,
      t,
    ],
  );

  const pollRun = useCallback(
    async (id: string) => {
      if (pollingRuns.current.has(id)) return;
      pollingRuns.current.add(id);
      try {
        await observeRun(id);
      } finally {
        pollingRuns.current.delete(id);
      }
    },
    [observeRun],
  );

  // Live Gateway events arrive through Main instead of a poll round trip.
  useEffect(() => {
    const subscribe = window.agentsOneAPI.onAgentRuntimeRunUpdated;
    if (!subscribe) return;
    return subscribe((run) => {
      if (cancelledRef.current) return;
      if (taskRunRef.current?.id !== run.id) return;
      lastPushAtRef.current = Date.now();
      if (run.status !== "running") {
        // The terminal commit stays in the poll path; wake it immediately.
        pollWakeRef.current?.();
        return;
      }
      const merged = mergeRuntimeRunObservation(taskRunRef.current, run);
      taskRunRef.current = merged;
      setTaskRun(merged);
    });
  }, []);

  useEffect(() => {
    if (
      !currentRunId ||
      taskRunRef.current?.id === currentRunId ||
      activeCollaborationRuntimeId ||
      Object.keys(activeCollaborationRuns).length
    )
      return;
    cancelledRef.current = false;
    setLoading(true);
    void pollRun(currentRunId);
  }, [
    currentRunId,
    pollRun,
    activeCollaborationRuntimeId,
    activeCollaborationRuns,
  ]);

  const appendCollaborationMessage = useCallback(
    async (
      assignedRuntime: AgentRuntimeDefinition,
      assignment: TaskCollaborationAssignment,
      role: "agent" | "system",
      content: string,
      execution?: {
        runId: string;
        events: NonNullable<AgentRuntimeRun["events"]>;
      },
    ): Promise<void> => {
      const reply = newMessage(role, content, execution);
      reply.agentRuntimeId = assignedRuntime.id;
      reply.agentName = assignedRuntime.name;
      reply.agentAvatar = assignedRuntime.avatar;
      reply.agentColor = assignedRuntime.color;
      reply.collaborationRole = assignment.role;
      // Assignment ids are persisted with new collaboration rows.  The
      // legacy fallback keeps old records navigable without reading a stale
      // collaboration prop from this callback closure.
      reply.collaborationAssignmentId =
        assignment.id || assignmentKey(assignment, 0);
      const nextMessages = [...messagesRef.current, reply];
      messagesRef.current = nextMessages;
      setMessages(nextMessages);
      await persistConversation(nextMessages);
    },
    [persistConversation],
  );

  const executeCollaboration = useCallback(
    async (
      brief: string,
      launch: CollaborationLaunch,
      selectedWorkspace?: string,
      resume?: CollaborationResume,
    ): Promise<void> => {
      // New conversations keep the selected project as an opaque capability.
      // A raw path remains only as a read-only fallback for legacy records.
      const selectedWorkspaceId = workspaceId || undefined;
      const dispatchableAssignments = launch.assignments.filter(
        (assignment) => assignment.runtimeId,
      );
      const explicitDag = hasExplicitTaskCollaborationDependencies(
        dispatchableAssignments,
      );
      const configuredBase = explicitDag
        ? dispatchableAssignments
        : orderTaskCollaborationAssignments(dispatchableAssignments);
      const baseGraph = buildTaskCollaborationGraph(configuredBase);
      const coordinator = configuredBase.find(isCoordinator);
      const coordinatorOwnsAcceptance = configuredBase.some(
        (assignment) =>
          roleIsAcceptance(assignment) &&
          assignment.runtimeId === coordinator?.runtimeId,
      );
      // The lead plans first, then returns only after every assigned role has
      // handed off. This final pass is the sole automatic acceptance decision.
      const finalReview: TaskCollaborationAssignment | undefined =
        coordinator?.runtimeId && !coordinatorOwnsAcceptance
          ? {
              ...coordinator,
              id: `${assignmentKey(coordinator, configuredBase.indexOf(coordinator))}::final-review`,
              role: t("runtimeChat.collaborationRun.finalReviewRole", {
                role: coordinator.role,
              }),
              responsibility: t(
                "runtimeChat.collaborationRun.finalReviewResponsibility",
              ),
              context: t("runtimeChat.collaborationRun.finalReviewContext"),
              ...(explicitDag ? { dependsOn: baseGraph.sinkIds } : {}),
            }
          : undefined;
      const configured = finalReview
        ? [...configuredBase, finalReview]
        : configuredBase;
      const collaborationGraph = buildTaskCollaborationGraph(configured);
      const previousRuns = new Map(
        (resume?.execution.roleRuns ?? []).map((item) => [
          item.assignmentId,
          item,
        ]),
      );
      const roleRuns: TaskCollaborationRoleRun[] = configured.map(
        (assignment, index) => {
          const assignmentId = assignmentKey(assignment, index);
          const previous = previousRuns.get(assignmentId);
          return previous
            ? {
                ...previous,
                role: assignment.role,
                runtimeId: assignment.runtimeId,
              }
            : {
                assignmentId,
                role: assignment.role,
                ...(assignment.runtimeId
                  ? { runtimeId: assignment.runtimeId }
                  : {}),
                status: "pending",
                attempt: 0,
                ...(isFinalReview(assignment)
                  ? { phase: "final_review" as const }
                  : {}),
              };
        },
      );
      const plannedCoordinatorIndex =
        !resume && launch.initialCoordinatorHandoff
          ? configured.findIndex(isCoordinator)
          : -1;
      if (plannedCoordinatorIndex === 0) {
        roleRuns[0] = {
          ...roleRuns[0],
          status: "succeeded",
          attempt: Math.max(1, roleRuns[0].attempt || 0),
          startedAt: Date.now(),
          completedAt: Date.now(),
          handoff: launch.initialCoordinatorHandoff!.slice(0, 6_000),
        };
      }
      const resumeIndex = resume
        ? roleRuns.findIndex(
            (item) => item.assignmentId === resume.assignmentId,
          )
        : plannedCoordinatorIndex === 0
          ? 1
          : 0;
      if (resume && resumeIndex < 0) {
        throw new Error(t("runtimeChat.collaborationRun.missingResumeRole"));
      }
      const directedId = resume?.holdAfterAssignmentId;
      if (directedId && directedId !== resume?.assignmentId)
        throw new Error(t("runtimeChat.collaborationRun.missingResumeRole"));
      if (
        directedId &&
        (collaborationGraph.dependenciesById.get(directedId) || []).some(
          (dependency) => previousRuns.get(dependency)?.status !== "succeeded",
        )
      )
        throw new Error(t("runtimeChat.collaborationRun.dependencyIncomplete"));
      const startIndex = resume?.startAfter ? resumeIndex + 1 : resumeIndex;
      const interventions = [...(resume?.execution.interventions ?? [])];
      const historicalVisible = visibleCollaborationHandoffs(
        roleRuns,
        interventions,
        "",
      );
      const historicalPrivateRuns = new Set(
        roleRuns
          .filter((run) => !historicalVisible.includes(run))
          .map((run) => run.runtimeRunId)
          .filter(Boolean),
      );
      let artifacts = (resume?.execution.artifacts ?? []).filter(
        (artifact) => !historicalPrivateRuns.has(artifact.sourceRunId),
      );
      let acceptance = resume?.execution.acceptance;
      const timeline = [...(resume?.execution.timeline ?? [])];
      const retryFeedback = new Map<string, string>();
      const recordTimeline = (
        type: TaskCollaborationTimelineEvent["type"],
        label: string,
        options: Omit<
          TaskCollaborationTimelineEvent,
          "id" | "type" | "label" | "createdAt"
        > = {},
      ): void => {
        timeline.push({
          id: newId(),
          type,
          label,
          createdAt: Date.now(),
          ...options,
        });
        if (timeline.length > 250) timeline.splice(0, timeline.length - 250);
      };
      if (
        !collaborationGraph.explicit &&
        startIndex > 0 &&
        roleRuns
          .slice(0, startIndex)
          .some((item) => item.status !== "succeeded")
      ) {
        throw new Error(t("runtimeChat.collaborationRun.dependencyIncomplete"));
      }
      const dagInvalidatedAssignments =
        resume && collaborationGraph.explicit
          ? new Set([
              ...(resume.startAfter ? [] : [resume.assignmentId]),
              ...taskCollaborationDescendants(
                collaborationGraph,
                resume.assignmentId,
              ),
            ])
          : undefined;
      if (
        resume &&
        (dagInvalidatedAssignments || startIndex < roleRuns.length)
      ) {
        const invalidatedAssignments =
          dagInvalidatedAssignments ||
          new Set(roleRuns.slice(startIndex).map((item) => item.assignmentId));
        artifacts = artifacts.filter(
          (artifact) => !invalidatedAssignments.has(artifact.assignmentId),
        );
        if (
          acceptance?.assignmentId &&
          invalidatedAssignments.has(acceptance.assignmentId)
        ) {
          acceptance = undefined;
        }
      }
      if (resume) {
        for (let index = 0; index < roleRuns.length; index += 1) {
          if (
            dagInvalidatedAssignments
              ? !dagInvalidatedAssignments.has(roleRuns[index].assignmentId)
              : index < startIndex
          )
            continue;
          roleRuns[index] = {
            ...roleRuns[index],
            status: "pending",
            error: undefined,
            completedAt: undefined,
            handoff: undefined,
          };
        }
      }
      const persistExecution = async (
        status: TaskCollaborationExecution["status"],
        options: {
          completed?: boolean;
          activeAssignmentId?: string;
          activeAssignmentIds?: string[];
        } = {},
      ): Promise<void> => {
        const cancellationFailed =
          status === "cancelled" &&
          collaborationCancelFailuresRef.current.size > 0;
        const nextExecution: TaskCollaborationExecution = {
          status: cancellationFailed ? "waiting_for_user" : status,
          roleRuns: roleRuns.map((item) =>
            status === "cancelled" &&
            item.runtimeRunId &&
            collaborationCancelFailuresRef.current.has(item.runtimeRunId)
              ? {
                  ...item,
                  status: "waiting_for_user",
                  error: t("runtimeChat.collaborationRun.cancelFailed"),
                }
              : status === "cancelled" && item.status !== "succeeded"
                ? { ...item, status: "cancelled", completedAt: Date.now() }
                : { ...item },
          ),
          brief: brief.slice(0, 12_000),
          ...(interventions.length ? { interventions } : {}),
          ...(artifacts.length ? { artifacts } : {}),
          ...(acceptance ? { acceptance } : {}),
          ...(timeline.length ? { timeline: [...timeline] } : {}),
          ...(options.activeAssignmentId
            ? { activeAssignmentId: options.activeAssignmentId }
            : {}),
          ...(options.activeAssignmentIds?.length
            ? { activeAssignmentIds: options.activeAssignmentIds }
            : {}),
          updatedAt: Date.now(),
          ...(options.completed && !cancellationFailed
            ? { completedAt: Date.now() }
            : {}),
        };
        setCollaborationExecution(nextExecution);
        if (
          !launch.taskId ||
          typeof window.agentsOneAPI.updateTaskCollaborationExecution !==
            "function"
        ) {
          return;
        }
        await window.agentsOneAPI.updateTaskCollaborationExecution(
          {
            taskId: launch.taskId,
            execution: nextExecution,
          },
          profile,
        );
        window.dispatchEvent(
          new Event("agents-one:task-collaboration-changed"),
        );
      };
      const blockRemaining = (from: number, reason: string): void => {
        for (let index = from; index < roleRuns.length; index += 1) {
          if (roleRuns[index].status === "pending") {
            roleRuns[index] = {
              ...roleRuns[index],
              status: "blocked",
              error: reason,
            };
          }
        }
      };

      if (configured.length === 0) {
        throw new Error(t("runtimeChat.collaborationRun.agentRequired"));
      }
      const collaborationAccessMode =
        accessMode === "auto"
          ? automaticRuntimeTaskMode(
              runtime,
              Boolean(selectedWorkspace),
              remoteProbeModes,
            )
          : accessMode;
      const affectedAssignments = directedId
        ? configured.filter(
            (_, index) => roleRuns[index].assignmentId === directedId,
          )
        : configuredBase;
      const permissionPreflightIssues = collaborationPermissionPreflight(
        affectedAssignments,
        collaborationAccessMode,
        interventions,
        t,
      );
      if (permissionPreflightIssues.length) {
        const reason = permissionPreflightIssues
          .map((item) => item.reason)
          .join("\n");
        for (const issue of permissionPreflightIssues) {
          const index = configured.findIndex(
            (assignment) => assignment.id === issue.assignment.id,
          );
          if (index >= 0) {
            roleRuns[index] = {
              ...roleRuns[index],
              status: "waiting_for_user",
              error: issue.reason,
            };
          }
          recordTimeline(
            "preflight",
            t("runtimeChat.collaborationRun.permissionPreflightFailed", {
              role: issue.assignment.role,
            }),
            { assignmentId: issue.assignment.id, detail: issue.reason },
          );
        }
        blockRemaining(
          0,
          t("runtimeChat.collaborationRun.implementationPermissionBlocked"),
        );
        await persistExecution("waiting_for_user", {
          activeAssignmentId: permissionPreflightIssues[0].assignment.id,
        });
        await appendCollaborationMessage(
          runtime,
          permissionPreflightIssues[0].assignment,
          "system",
          t("runtimeChat.collaborationRun.notStarted", { reason }),
        );
        return;
      }
      const projectWorkspaceId =
        launch.projectWorkspaceId || selectedWorkspaceId;
      // This is a display label for new records; only legacy records carry a
      // path, and only the main process may resolve an opaque id to a path.
      const projectFolder =
        launch.projectName || launch.projectFolder || selectedWorkspace;
      if (launch.taskId && (projectWorkspaceId || launch.projectFolder)) {
        // Layout creates the collaboration task before RuntimeChat knows which
        // project was selected in this composer. Persist the resolved binding
        // before dispatch so a resumed task keeps the same Office project.
        await window.agentsOneAPI.saveTaskCollaboration(
          {
            taskId: launch.taskId,
            title:
              brief.slice(0, 80) || t("runtimeChat.collaborationRun.taskTitle"),
            ...(projectWorkspaceId
              ? {
                  projectWorkspaceId,
                  projectName:
                    launch.projectName ||
                    projectFolder ||
                    t("runtimeChat.collaborationRun.linkedProject"),
                }
              : { projectFolder: launch.projectFolder }),
            sourceRuntimeId: runtime.id,
            assignments: configuredBase,
            status: "active",
          },
          profile,
        );
      }
      const preflightIssues = collaborationWorkspacePreflight(
        affectedAssignments,
        runtimeCatalog,
        projectWorkspaceId
          ? projectFolder || t("runtimeChat.collaborationRun.linkedProject")
          : projectFolder,
        t,
      );
      if (preflightIssues.length) {
        const reason = preflightIssues.map((item) => item.reason).join("\n");
        for (const issue of preflightIssues) {
          const index = configured.findIndex(
            (assignment) => assignment.id === issue.assignment.id,
          );
          if (index >= 0)
            roleRuns[index] = {
              ...roleRuns[index],
              status: "waiting_for_user",
              error: issue.reason,
            };
          recordTimeline(
            "preflight",
            t("runtimeChat.collaborationRun.workspacePreflightFailed", {
              role: issue.assignment.role,
            }),
            { assignmentId: issue.assignment.id, detail: issue.reason },
          );
        }
        blockRemaining(0, t("runtimeChat.collaborationRun.workspaceBlocked"));
        await persistExecution("waiting_for_user", {
          activeAssignmentId: preflightIssues[0].assignment.id,
        });
        await appendCollaborationMessage(
          runtime,
          preflightIssues[0].assignment,
          "system",
          t("runtimeChat.collaborationRun.notStarted", { reason }),
        );
        return;
      }
      const evidenceRecipients = affectedAssignments.filter((assignment) => {
        const assignedRuntime = assignment.runtimeId
          ? runtimeCatalog[assignment.runtimeId]
          : undefined;
        return (
          assignedRuntime?.location === "remote" &&
          effectiveWorkspaceAccess(
            assignment,
            assignedRuntime,
            projectFolder,
          ) === "evidence_bundle" &&
          collaborationSharesContext(assignment, "project")
        );
      });
      let evidenceBundle: Attachment | undefined;
      if (evidenceRecipients.length > 0) {
        try {
          const preparedEvidence = projectWorkspaceId
            ? await window.agentsOneAPI.prepareProjectWorkspaceContext(
                projectWorkspaceId,
              )
            : await window.agentsOneAPI.prepareProjectContext(projectFolder!);
          if (!preparedEvidence)
            throw new Error(
              t("runtimeChat.collaborationRun.evidenceGenerationFailed"),
            );
          evidenceBundle = preparedEvidence;
          recordTimeline(
            "preflight",
            t("runtimeChat.collaborationRun.evidenceGenerated"),
            {
              detail: t("runtimeChat.collaborationRun.evidenceRecipients", {
                name: evidenceBundle.name,
                roles: evidenceRecipients.map((item) => item.role).join(", "),
              }),
            },
          );
        } catch (error) {
          const reason =
            error instanceof Error
              ? error.message
              : t("runtimeChat.collaborationRun.evidencePrepareFailed");
          for (const recipient of evidenceRecipients) {
            const roleIndex = configured.findIndex(
              (item) => item.id === recipient.id,
            );
            if (roleIndex >= 0) {
              roleRuns[roleIndex] = {
                ...roleRuns[roleIndex],
                status: "waiting_for_user",
                error: reason,
              };
            }
            recordTimeline(
              "preflight",
              t("runtimeChat.collaborationRun.roleEvidenceFailed", {
                role: recipient.role,
              }),
              {
                assignmentId: recipient.id,
                detail: reason,
              },
            );
          }
          blockRemaining(0, t("runtimeChat.collaborationRun.evidenceBlocked"));
          await persistExecution("waiting_for_user", {
            activeAssignmentId: evidenceRecipients[0]?.id,
          });
          await appendCollaborationMessage(
            runtime,
            evidenceRecipients[0],
            "system",
            t("runtimeChat.collaborationRun.evidenceUnsafe", { reason }),
          );
          return;
        }
      }
      recordTimeline(
        "preflight",
        t("runtimeChat.collaborationRun.workspacePassed"),
        {
          detail: configuredBase
            .map(
              (item) =>
                `${item.role}: ${workspaceAccessLabel(
                  item,
                  item.runtimeId ? runtimeCatalog[item.runtimeId] : undefined,
                  projectFolder,
                  t,
                )}`,
            )
            .join("; "),
        },
      );
      await persistExecution("running");

      // Explicit dependency records use topological waves. Every role in a
      // wave starts together; a join is eligible only after all dependencies
      // have succeeded. Legacy records continue through the serial loop below.
      if (collaborationGraph.explicit) {
        let firstProblemId: string | undefined;
        let holdAfterGuidedTurn = false;
        for (const layer of collaborationGraph.layers) {
          if (cancelledRef.current) break;
          const runnableIndexes: number[] = [];
          for (const assignmentId of layer) {
            if (directedId && assignmentId !== directedId) continue;
            const roleIndex = roleRuns.findIndex(
              (item) => item.assignmentId === assignmentId,
            );
            if (roleIndex < 0 || roleRuns[roleIndex].status === "succeeded")
              continue;
            const dependencies =
              collaborationGraph.dependenciesById.get(assignmentId) || [];
            const blockedBy = dependencies.find((dependencyId) => {
              const dependency = roleRuns.find(
                (item) => item.assignmentId === dependencyId,
              );
              return dependency?.status !== "succeeded";
            });
            if (blockedBy) {
              roleRuns[roleIndex] = {
                ...roleRuns[roleIndex],
                status: "blocked",
                error: t("runtimeChat.collaborationRun.joinBlocked"),
              };
            } else {
              runnableIndexes.push(roleIndex);
            }
          }
          if (runnableIndexes.length === 0) continue;

          pauseAssignmentRef.current = null;
          for (const roleIndex of runnableIndexes) {
            const assignment = configured[roleIndex];
            const roleRun = roleRuns[roleIndex];
            const assignedRuntime =
              runtimeCatalog[assignment.runtimeId as string];
            if (!assignedRuntime?.enabled) {
              roleRuns[roleIndex] = {
                ...roleRun,
                status: "waiting_for_user",
                completedAt: Date.now(),
                error: t("runtimeChat.collaborationRun.roleNoAgent", {
                  role: assignment.role,
                }),
              };
              firstProblemId ??= roleRun.assignmentId;
              continue;
            }
            roleRuns[roleIndex] = {
              ...roleRun,
              status: (roleRun.attempt || 0) > 0 ? "retrying" : "running",
              attempt: (roleRun.attempt || 0) + 1,
              startedAt: Date.now(),
              completedAt: undefined,
              error: undefined,
            };
            recordTimeline(
              "started",
              t("runtimeChat.collaborationRun.roleParallelStarted", {
                role: assignment.role,
              }),
              {
                assignmentId: roleRun.assignmentId,
                detail: `${assignedRuntime.name} · ${workspaceAccessLabel(
                  assignment,
                  assignedRuntime,
                  projectFolder,
                  t,
                )}`,
              },
            );
          }
          const activeIds = runnableIndexes
            .map((roleIndex) => roleRuns[roleIndex])
            .filter(
              (item) => item.status === "running" || item.status === "retrying",
            )
            .map((item) => item.assignmentId);
          await persistExecution("running", {
            activeAssignmentIds: activeIds,
          });

          await Promise.all(
            runnableIndexes.map(async (roleIndex) => {
              const assignment = configured[roleIndex];
              const roleRun = roleRuns[roleIndex];
              const assignedRuntime =
                runtimeCatalog[assignment.runtimeId as string];
              if (
                !assignedRuntime?.enabled ||
                roleRun.status === "waiting_for_user"
              )
                return;
              const roleMode = roleAccessMode(
                roleRun.assignmentId,
                collaborationAccessMode,
                interventions,
              );
              const roleWorkspaceAccess = effectiveWorkspaceAccess(
                assignment,
                assignedRuntime,
                projectFolder,
              );
              try {
                const started = await window.agentsOneAPI.startAgentRuntimeTask(
                  assignedRuntime.id,
                  {
                    prompt: collaborationRolePrompt(
                      [
                        brief,
                        ...collaborationSupplementsRef.current.map(
                          (text) => "[用户补充说明 / User update]\n" + text,
                        ),
                      ].join("\n\n"),
                      configured,
                      runtimeCatalog,
                      assignment,
                      roleIndex,
                      projectFolder,
                      roleRuns.filter((item) =>
                        (
                          collaborationGraph.dependenciesById.get(
                            roleRun.assignmentId,
                          ) || []
                        ).includes(item.assignmentId),
                      ),
                      interventions,
                      artifacts,
                    ),
                    ...(launch.taskId
                      ? {
                          profile,
                          collaborationContext: {
                            taskId: launch.taskId,
                            assignmentId: roleRun.assignmentId,
                            ...(resume?.assignmentId === roleRun.assignmentId &&
                            resume.interventionId
                              ? { interventionId: resume.interventionId }
                              : {}),
                          },
                        }
                      : {}),
                    mode: roleMode,
                    fullAccessConfirmed: roleMode === "full_access",
                    model:
                      assignedRuntime.id === runtime.id
                        ? selectedRuntimeModel || undefined
                        : undefined,
                    workspace:
                      assignedRuntime.location === "local"
                        ? selectedWorkspaceId
                          ? undefined
                          : selectedWorkspace || launch.projectFolder
                        : roleWorkspaceAccess === "office_bridge"
                          ? selectedWorkspaceId
                            ? undefined
                            : selectedWorkspace || launch.projectFolder
                          : assignment.workspaceAccess === "remote_mapping"
                            ? assignment.workspaceRef
                            : undefined,
                    workspaceId:
                      assignedRuntime.location === "local"
                        ? selectedWorkspaceId
                        : roleWorkspaceAccess === "office_bridge"
                          ? selectedWorkspaceId
                          : undefined,
                    workspaceRef:
                      assignedRuntime.location === "remote" &&
                      assignment.workspaceAccess === "remote_mapping"
                        ? assignment.workspaceRef
                        : undefined,
                    attachments:
                      !isFinalReview(assignment) &&
                      assignedRuntime.location === "remote" &&
                      effectiveWorkspaceAccess(
                        assignment,
                        assignedRuntime,
                        projectFolder,
                      ) === "evidence_bundle" &&
                      collaborationSharesContext(assignment, "project") &&
                      evidenceBundle
                        ? [evidenceBundle]
                        : undefined,
                    ...(roleRun.runtimeSessionId
                      ? { sessionId: roleRun.runtimeSessionId }
                      : {}),
                  },
                );
                roleRuns[roleIndex] = {
                  ...roleRuns[roleIndex],
                  runtimeRunId: started.id,
                };
                if (cancelledRef.current) {
                  await cancelCollaborationRun(started.id);
                  roleRuns[roleIndex] = {
                    ...roleRuns[roleIndex],
                    status: "cancelled",
                    completedAt: Date.now(),
                  };
                  return;
                }
                setCurrentRunId(started.id);
                setActiveCollaborationRuntimeId(assignedRuntime.id);
                updateActiveCollaborationRun(roleRun.assignmentId, {
                  assignmentId: roleRun.assignmentId,
                  role: assignment.role,
                  runtimeId: assignedRuntime.id,
                  run: started,
                });
                let observed: AgentRuntimeRun | null = started;
                while (!cancelledRef.current) {
                  const current = await window.agentsOneAPI.getAgentRuntimeRun(
                    started.id,
                  );
                  if (current) {
                    observed = mergeRuntimeRunObservation(observed, current);
                    updateActiveCollaborationRun(roleRun.assignmentId, {
                      assignmentId: roleRun.assignmentId,
                      role: assignment.role,
                      runtimeId: assignedRuntime.id,
                      run: observed,
                    });
                    if (current.sessionId) {
                      roleRuns[roleIndex] = {
                        ...roleRuns[roleIndex],
                        runtimeSessionId: current.sessionId,
                      };
                    }
                  }
                  if (observed.status !== "running") break;
                  await new Promise((resolve) => setTimeout(resolve, 900));
                }
                if (cancelledRef.current) {
                  await collaborationCancellationRef.current;
                  roleRuns[roleIndex] = {
                    ...roleRuns[roleIndex],
                    status: "cancelled",
                    completedAt: Date.now(),
                  };
                  if (observed)
                    await appendCollaborationMessage(
                      assignedRuntime,
                      assignment,
                      "agent",
                      t(
                        collaborationCancelFailuresRef.current.has(observed.id)
                          ? "runtimeChat.collaborationRun.cancelFailed"
                          : "runtimeChat.collaborationRun.cancelled",
                      ),
                      executionFromRun({ ...observed, status: "cancelled" }),
                    );
                  return;
                }
                if (pauseAssignmentRef.current === roleRun.assignmentId) {
                  roleRuns[roleIndex] = {
                    ...roleRuns[roleIndex],
                    status: "paused",
                    completedAt: Date.now(),
                    error: t("runtimeChat.collaborationRun.pausedByUser"),
                  };
                  firstProblemId ??= roleRun.assignmentId;
                  return;
                }
                if (
                  !observed ||
                  observed.status !== "succeeded" ||
                  (roleIsAcceptance(assignment) &&
                    !hasRuntimeFinalAnswer(observed))
                ) {
                  const reason = observed
                    ? responseText(observed, t)
                    : t("runtimeChat.collaborationRun.cancelled");
                  const guidedTurn = resume?.interventionId
                    ? interventions.find(
                        (item) => item.id === resume.interventionId,
                      )
                    : undefined;
                  if (guidedTurn) {
                    guidedTurn.response = reason.slice(0, 6_000);
                    guidedTurn.respondedAt = Date.now();
                  }
                  roleRuns[roleIndex] = {
                    ...roleRuns[roleIndex],
                    status: "waiting_for_user",
                    completedAt: Date.now(),
                    error: (
                      reason ||
                      t("runtimeChat.collaborationRun.roleIncomplete", {
                        role: assignment.role,
                      })
                    ).slice(0, 1_000),
                  };
                  firstProblemId ??= roleRun.assignmentId;
                  if (observed)
                    await appendCollaborationMessage(
                      assignedRuntime,
                      assignment,
                      "system",
                      t("runtimeChat.collaborationRun.roleWaitingReason", {
                        role: assignment.role,
                        reason,
                      }),
                      executionFromRun(observed),
                    );
                  return;
                }
                const output = responseText(observed, t);
                const guidedTurn = resume?.interventionId
                  ? interventions.find(
                      (item) => item.id === resume.interventionId,
                    )
                  : undefined;
                const producedArtifacts = collectRuntimeArtifacts(
                  assignment,
                  roleRun.assignmentId,
                  observed,
                  assignedRuntime,
                );
                const sharedArtifacts =
                  guidedTurn?.visibility === "role" ? [] : producedArtifacts;
                artifacts = appendArtifacts(artifacts, sharedArtifacts);
                for (const artifact of sharedArtifacts) {
                  recordTimeline(
                    "artifact",
                    t("runtimeChat.collaborationRun.deliveryPublished", {
                      role: assignment.role,
                    }),
                    {
                      assignmentId: roleRun.assignmentId,
                      artifactId: artifact.id,
                      detail: artifact.label,
                    },
                  );
                }
                if (
                  roleCanModify(assignment) &&
                  !hasConcreteDelivery(producedArtifacts, roleRun.assignmentId)
                ) {
                  const reason = t(
                    "runtimeChat.collaborationRun.noVerifiableDelivery",
                    { role: assignment.role },
                  );
                  if (guidedTurn?.visibility === "role") {
                    guidedTurn.response = output.slice(0, 6_000);
                    guidedTurn.respondedAt = Date.now();
                  }
                  roleRuns[roleIndex] = {
                    ...roleRuns[roleIndex],
                    status: "waiting_for_user",
                    completedAt: Date.now(),
                    error: reason,
                    handoff:
                      guidedTurn?.visibility === "role"
                        ? undefined
                        : output.slice(0, 6000),
                  };
                  firstProblemId ??= roleRun.assignmentId;
                  await appendCollaborationMessage(
                    assignedRuntime,
                    assignment,
                    "agent",
                    `${output}

${reason}`,
                    executionFromRun(observed),
                  );
                  return;
                }
                roleRuns[roleIndex] = {
                  ...roleRuns[roleIndex],
                  status: "succeeded",
                  completedAt: Date.now(),
                  handoff:
                    guidedTurn?.visibility === "role"
                      ? undefined
                      : output.slice(0, 6_000),
                };
                if (guidedTurn) {
                  guidedTurn.response = output.slice(0, 6_000);
                  guidedTurn.respondedAt = Date.now();
                }
                if (resume?.holdAfterAssignmentId === roleRun.assignmentId) {
                  holdAfterGuidedTurn = true;
                  recordTimeline(
                    "recovery",
                    t("runtimeChat.collaborationRun.interventionAnswered", {
                      role: assignment.role,
                    }),
                    {
                      assignmentId: roleRun.assignmentId,
                      detail: output.slice(0, 500),
                    },
                  );
                }
                if (roleIsAcceptance(assignment)) {
                  acceptance = acceptanceFromOutput(
                    roleRun.assignmentId,
                    output,
                    artifacts,
                    configured.some(roleCanModify)
                      ? undefined
                      : reviewableHandoffs(
                          configured,
                          visibleCollaborationHandoffs(
                            roleRuns.filter((run) =>
                              (
                                collaborationGraph.dependenciesById.get(
                                  roleRun.assignmentId,
                                ) || []
                              ).includes(run.assignmentId),
                            ),
                            interventions,
                            roleRun.assignmentId,
                          ),
                        ),
                  );
                  recordTimeline(
                    "acceptance",
                    acceptance.status === "passed"
                      ? t("runtimeChat.collaborationRun.acceptancePassed")
                      : t("runtimeChat.collaborationRun.acceptanceFailed"),
                    {
                      assignmentId: roleRun.assignmentId,
                      detail: acceptance.conclusion.slice(0, 500),
                    },
                  );
                }
                await appendCollaborationMessage(
                  assignedRuntime,
                  assignment,
                  "agent",
                  output,
                  executionFromRun(observed),
                );
                recordTimeline(
                  "handoff",
                  t("runtimeChat.collaborationRun.handedOff", {
                    role: assignment.role,
                  }),
                  {
                    assignmentId: roleRun.assignmentId,
                    detail: output.slice(0, 500),
                  },
                );
              } catch (error) {
                const reason =
                  error instanceof Error
                    ? error.message
                    : t("runtimeChat.collaborationRun.requestFailed");
                roleRuns[roleIndex] = {
                  ...roleRuns[roleIndex],
                  status: "waiting_for_user",
                  completedAt: Date.now(),
                  error: reason.slice(0, 1_000),
                };
                firstProblemId ??= roleRun.assignmentId;
                await appendCollaborationMessage(
                  assignedRuntime,
                  assignment,
                  "system",
                  t("runtimeChat.collaborationRun.roleStartFailed", {
                    role: assignment.role,
                    reason,
                  }),
                );
              } finally {
                updateActiveCollaborationRun(roleRun.assignmentId);
              }
            }),
          );

          for (const roleIndex of runnableIndexes) {
            const failed = roleRuns[roleIndex];
            if (failed.status === "succeeded") continue;
            for (const descendantId of taskCollaborationDescendants(
              collaborationGraph,
              failed.assignmentId,
            )) {
              const descendantIndex = roleRuns.findIndex(
                (item) => item.assignmentId === descendantId,
              );
              if (
                descendantIndex >= 0 &&
                roleRuns[descendantIndex].status === "pending"
              ) {
                roleRuns[descendantIndex] = {
                  ...roleRuns[descendantIndex],
                  status: "blocked",
                  error: t(
                    "runtimeChat.collaborationRun.dependencyBranchBlocked",
                    { role: failed.role },
                  ),
                };
              }
            }
          }
          await persistExecution(
            firstProblemId ? "waiting_for_user" : "running",
            {
              ...(firstProblemId ? { activeAssignmentId: firstProblemId } : {}),
            },
          );
          if (holdAfterGuidedTurn) {
            await persistExecution("paused", {
              activeAssignmentId: resume?.holdAfterAssignmentId,
            });
            return;
          }
        }

        setCurrentRunId(null);
        setActiveCollaborationRuntimeId(null);
        activeCollaborationRunsRef.current = {};
        setActiveCollaborationRuns({});
        if (cancelledRef.current) {
          await collaborationCancellationRef.current;
          await persistExecution("cancelled", { completed: true });
          return;
        }
        if (firstProblemId) {
          await persistExecution("waiting_for_user", {
            activeAssignmentId: firstProblemId,
          });
          return;
        }
        if (!acceptance) {
          acceptance = {
            status: "needs_review",
            conclusion: t("runtimeChat.collaborationRun.noAcceptanceRole"),
            reviewedArtifactIds: [],
            createdAt: Date.now(),
          };
        }
        await persistExecution(
          acceptance.status === "passed"
            ? "succeeded"
            : acceptance.status === "failed"
              ? "failed"
              : "needs_review",
          { completed: true },
        );
        return;
      }

      let index = startIndex;
      while (index < configured.length) {
        if (cancelledRef.current) {
          roleRuns[index] = {
            ...roleRuns[index],
            status: "cancelled",
            completedAt: Date.now(),
            error: t("runtimeChat.collaborationRun.cancelled"),
          };
          blockRemaining(
            index + 1,
            t("runtimeChat.collaborationRun.cancelled"),
          );
          await persistExecution("cancelled", { completed: true });
          return;
        }
        const assignment = configured[index];
        const assignedRuntime = runtimeCatalog[assignment.runtimeId as string];
        const roleRun = roleRuns[index];
        if (!assignedRuntime || !assignedRuntime.enabled) {
          const reason = t(
            "runtimeChat.collaborationRun.roleNoAgentDownstream",
            { role: assignment.role },
          );
          roleRuns[index] = {
            ...roleRun,
            status: "waiting_for_user",
            completedAt: Date.now(),
            error: reason,
          };
          blockRemaining(index + 1, reason);
          await persistExecution("waiting_for_user", {
            activeAssignmentId: roleRun.assignmentId,
          });
          const fallbackRuntime = assignedRuntime || runtime;
          await appendCollaborationMessage(
            fallbackRuntime,
            assignment,
            "system",
            reason,
          );
          return;
        }

        pauseAssignmentRef.current = null;
        setCurrentRunId(null);
        taskRunRef.current = null;
        setTaskRun(null);
        setActiveCollaborationRuntimeId(assignedRuntime.id);
        const attempt = (roleRun.attempt || 0) + 1;
        roleRuns[index] = {
          ...roleRun,
          status:
            attempt > 1 || (resume && index === startIndex)
              ? "retrying"
              : "running",
          attempt,
          startedAt: Date.now(),
          completedAt: undefined,
          error: undefined,
        };
        recordTimeline(
          "started",
          t("runtimeChat.collaborationRun.roleStarted", {
            role: assignment.role,
          }),
          {
            assignmentId: roleRun.assignmentId,
            detail: `${assignedRuntime.name} · ${workspaceAccessLabel(
              assignment,
              assignedRuntime,
              projectFolder,
              t,
            )}`,
          },
        );
        await persistExecution("running", {
          activeAssignmentId: roleRun.assignmentId,
        });
        const roleMode = roleAccessMode(
          roleRun.assignmentId,
          collaborationAccessMode,
          interventions,
        );
        const roleWorkspaceAccess = effectiveWorkspaceAccess(
          assignment,
          assignedRuntime,
          projectFolder,
        );
        try {
          const started = await window.agentsOneAPI.startAgentRuntimeTask(
            assignedRuntime.id,
            {
              prompt: collaborationRolePrompt(
                [
                  brief,
                  ...collaborationSupplementsRef.current.map(
                    (text) => "[用户补充说明 / User update]\n" + text,
                  ),
                ].join("\n\n"),
                configured,
                runtimeCatalog,
                assignment,
                index,
                projectFolder,
                roleRuns.slice(0, index),
                interventions,
                artifacts,
                retryFeedback.get(roleRun.assignmentId),
              ),
              ...(launch.taskId
                ? {
                    profile,
                    collaborationContext: {
                      taskId: launch.taskId,
                      assignmentId: roleRun.assignmentId,
                      ...(resume?.assignmentId === roleRun.assignmentId &&
                      resume.interventionId
                        ? { interventionId: resume.interventionId }
                        : {}),
                    },
                  }
                : {}),
              mode: roleMode,
              fullAccessConfirmed: roleMode === "full_access",
              model:
                assignedRuntime.id === runtime.id
                  ? selectedRuntimeModel || undefined
                  : undefined,
              workspace:
                assignedRuntime.location === "local"
                  ? selectedWorkspaceId
                    ? undefined
                    : selectedWorkspace || launch.projectFolder
                  : roleWorkspaceAccess === "office_bridge"
                    ? selectedWorkspaceId
                      ? undefined
                      : selectedWorkspace || launch.projectFolder
                    : assignment.workspaceAccess === "remote_mapping"
                      ? assignment.workspaceRef
                      : undefined,
              workspaceId:
                assignedRuntime.location === "local"
                  ? selectedWorkspaceId
                  : roleWorkspaceAccess === "office_bridge"
                    ? selectedWorkspaceId
                    : undefined,
              workspaceRef:
                assignedRuntime.location === "remote" &&
                assignment.workspaceAccess === "remote_mapping"
                  ? assignment.workspaceRef
                  : undefined,
              attachments:
                !isFinalReview(assignment) &&
                assignedRuntime.location === "remote" &&
                effectiveWorkspaceAccess(
                  assignment,
                  assignedRuntime,
                  projectFolder,
                ) === "evidence_bundle" &&
                collaborationSharesContext(assignment, "project") &&
                evidenceBundle
                  ? [evidenceBundle]
                  : undefined,
              ...(roleRun.runtimeSessionId
                ? { sessionId: roleRun.runtimeSessionId }
                : {}),
            },
          );
          roleRuns[index] = { ...roleRuns[index], runtimeRunId: started.id };
          if (cancelledRef.current) await cancelCollaborationRun(started.id);
          setCurrentRunId(started.id);
          taskRunRef.current = started;
          setTaskRun(started);

          let completed: AgentRuntimeRun | null = null;
          while (!cancelledRef.current) {
            const current = await window.agentsOneAPI.getAgentRuntimeRun(
              started.id,
            );
            if (current) {
              completed = mergeRuntimeRunObservation(
                taskRunRef.current?.id === started.id
                  ? taskRunRef.current
                  : null,
                current,
              );
              taskRunRef.current = completed;
              setTaskRun(completed);
              if (
                current.sessionId &&
                roleRuns[index].runtimeSessionId !== current.sessionId
              ) {
                roleRuns[index] = {
                  ...roleRuns[index],
                  runtimeSessionId: current.sessionId,
                };
              }
            }
            if (completed?.status && completed.status !== "running") break;
            await new Promise((resolve) => setTimeout(resolve, 900));
          }
          if (pauseAssignmentRef.current === roleRun.assignmentId) {
            roleRuns[index] = {
              ...roleRuns[index],
              status: "paused",
              completedAt: Date.now(),
              error: t("runtimeChat.collaborationRun.pausedByUser"),
            };
            await persistExecution("paused", {
              activeAssignmentId: roleRun.assignmentId,
            });
            return;
          }
          if (!completed || cancelledRef.current) {
            await collaborationCancellationRef.current;
            const reason = t(
              "runtimeChat.collaborationRun.cancelledBeforeCompletion",
            );
            roleRuns[index] = {
              ...roleRuns[index],
              status: "cancelled",
              completedAt: Date.now(),
              error: reason,
            };
            await appendCollaborationMessage(
              assignedRuntime,
              assignment,
              "agent",
              t(
                collaborationCancelFailuresRef.current.has(started.id)
                  ? "runtimeChat.collaborationRun.cancelFailed"
                  : "runtimeChat.collaborationRun.cancelled",
              ),
              executionFromRun({
                ...(completed || started),
                status: collaborationCancelFailuresRef.current.has(started.id)
                  ? "running"
                  : "cancelled",
              }),
            );
            blockRemaining(index + 1, reason);
            await persistExecution("cancelled", { completed: true });
            return;
          }
          const output = responseText(completed, t);
          const runExecution = executionFromRun(completed);
          if (
            completed.status !== "succeeded" ||
            (roleIsAcceptance(assignment) && !hasRuntimeFinalAnswer(completed))
          ) {
            const reason =
              output ||
              t("runtimeChat.collaborationRun.agentRoleIncomplete", {
                agent: assignedRuntime.name,
                role: assignment.role,
              });
            const guidedTurn = resume?.interventionId
              ? interventions.find((item) => item.id === resume.interventionId)
              : undefined;
            if (guidedTurn) {
              guidedTurn.response = reason.slice(0, 6_000);
              guidedTurn.respondedAt = Date.now();
            }
            roleRuns[index] = {
              ...roleRuns[index],
              status: "waiting_for_user",
              completedAt: Date.now(),
              error: reason.slice(0, 1_000),
            };
            blockRemaining(
              index + 1,
              t("runtimeChat.collaborationRun.roleFailed", {
                role: assignment.role,
              }),
            );
            await appendCollaborationMessage(
              assignedRuntime,
              assignment,
              "system",
              t("runtimeChat.collaborationRun.roleWaitingReason", {
                role: assignment.role,
                reason,
              }),
              runExecution,
            );
            await persistExecution("waiting_for_user", {
              activeAssignmentId: roleRun.assignmentId,
            });
            return;
          }

          const guidedTurn = resume?.interventionId
            ? interventions.find((item) => item.id === resume.interventionId)
            : undefined;
          const producedArtifacts = collectRuntimeArtifacts(
            assignment,
            roleRun.assignmentId,
            completed,
            assignedRuntime,
          );
          const sharedArtifacts =
            guidedTurn?.visibility === "role" ? [] : producedArtifacts;
          artifacts = appendArtifacts(artifacts, sharedArtifacts);
          for (const artifact of sharedArtifacts) {
            recordTimeline(
              "artifact",
              artifact.kind === "test_result"
                ? t("runtimeChat.collaborationRun.verificationPublished", {
                    role: assignment.role,
                  })
                : t("runtimeChat.collaborationRun.deliveryPublished", {
                    role: assignment.role,
                  }),
              {
                assignmentId: roleRun.assignmentId,
                artifactId: artifact.id,
                detail: artifact.label,
              },
            );
          }
          if (
            roleCanModify(assignment) &&
            !hasConcreteDelivery(producedArtifacts, roleRun.assignmentId)
          ) {
            const reason = t(
              "runtimeChat.collaborationRun.noDeliveryDownstream",
              { role: assignment.role },
            );
            if (guidedTurn?.visibility === "role") {
              guidedTurn.response = output.slice(0, 6_000);
              guidedTurn.respondedAt = Date.now();
            }
            roleRuns[index] = {
              ...roleRuns[index],
              status: "waiting_for_user",
              completedAt: Date.now(),
              error: reason,
              handoff:
                guidedTurn?.visibility === "role"
                  ? undefined
                  : output.slice(0, 6000),
            };
            blockRemaining(
              index + 1,
              t("runtimeChat.collaborationRun.noRealDelivery", {
                role: assignment.role,
              }),
            );
            await appendCollaborationMessage(
              assignedRuntime,
              assignment,
              "agent",
              `${output}

${reason}`,
              runExecution,
            );
            recordTimeline(
              "blocked",
              t("runtimeChat.collaborationRun.incompleteDelivery", {
                role: assignment.role,
              }),
              {
                assignmentId: roleRun.assignmentId,
                detail: reason,
              },
            );
            await persistExecution("waiting_for_user", {
              activeAssignmentId: roleRun.assignmentId,
            });
            return;
          }
          if (
            roleCanModify(assignment) &&
            !hasDeliveryContract(producedArtifacts, roleRun.assignmentId)
          ) {
            recordTimeline(
              "artifact",
              t("runtimeChat.collaborationRun.deliveryDetailsPending", {
                role: assignment.role,
              }),
              {
                assignmentId: roleRun.assignmentId,
                detail: t(
                  "runtimeChat.collaborationRun.deliveryDetailsMissing",
                ),
              },
            );
          }

          roleRuns[index] = {
            ...roleRuns[index],
            status: "succeeded",
            completedAt: Date.now(),
            handoff:
              guidedTurn?.visibility === "role"
                ? undefined
                : output.slice(0, 6_000),
          };
          if (guidedTurn) {
            guidedTurn.response = output.slice(0, 6_000);
            guidedTurn.respondedAt = Date.now();
          }
          if (roleIsAcceptance(assignment)) {
            acceptance = acceptanceFromOutput(
              roleRun.assignmentId,
              output,
              artifacts,
              configured.some(roleCanModify)
                ? undefined
                : reviewableHandoffs(
                    configured,
                    visibleCollaborationHandoffs(
                      roleRuns.slice(0, index),
                      interventions,
                      roleRun.assignmentId,
                    ),
                  ),
            );
            recordTimeline(
              "acceptance",
              acceptance.status === "passed"
                ? t("runtimeChat.collaborationRun.acceptancePassed")
                : acceptance.status === "failed"
                  ? t("runtimeChat.collaborationRun.acceptanceRejected")
                  : t("runtimeChat.collaborationRun.acceptanceReview"),
              {
                assignmentId: roleRun.assignmentId,
                detail: acceptance.conclusion.slice(0, 500),
              },
            );
          }
          await appendCollaborationMessage(
            assignedRuntime,
            assignment,
            "agent",
            output,
            runExecution,
          );
          recordTimeline(
            "handoff",
            t("runtimeChat.collaborationRun.handedOff", {
              role: assignment.role,
            }),
            {
              assignmentId: roleRun.assignmentId,
              detail: output.slice(0, 500),
            },
          );
          if (resume?.holdAfterAssignmentId === roleRun.assignmentId) {
            blockRemaining(
              index + 1,
              t("runtimeChat.collaborationRun.guidedReplyComplete", {
                role: assignment.role,
              }),
            );
            recordTimeline(
              "recovery",
              t("runtimeChat.collaborationRun.interventionAnswered", {
                role: assignment.role,
              }),
              {
                assignmentId: roleRun.assignmentId,
                detail: output.slice(0, 500),
              },
            );
            await persistExecution("paused", {
              activeAssignmentId: roleRun.assignmentId,
            });
            return;
          }
          if (acceptance?.status === "failed") {
            let implementationIndex = index - 1;
            while (
              implementationIndex >= 0 &&
              !roleCanModify(configured[implementationIndex])
            ) {
              implementationIndex -= 1;
            }
            const implementationRun = roleRuns[implementationIndex];
            if (
              implementationIndex >= 0 &&
              (implementationRun.attempt || 0) < 3
            ) {
              const implementationId = implementationRun.assignmentId;
              retryFeedback.set(implementationId, acceptance.conclusion);
              artifacts = artifacts.filter((artifact) => {
                const ownerIndex = roleRuns.findIndex(
                  (item) => item.assignmentId === artifact.assignmentId,
                );
                return ownerIndex < implementationIndex || ownerIndex > index;
              });
              for (
                let retryIndex = implementationIndex;
                retryIndex <= index;
                retryIndex += 1
              ) {
                roleRuns[retryIndex] = {
                  ...roleRuns[retryIndex],
                  status:
                    retryIndex === implementationIndex ? "retrying" : "pending",
                  completedAt: undefined,
                  error: undefined,
                  handoff: undefined,
                };
              }
              recordTimeline(
                "recovery",
                t("runtimeChat.collaborationRun.autoReassigned", {
                  role: assignment.role,
                  implementationRole: configured[implementationIndex].role,
                }),
                {
                  assignmentId: implementationId,
                  detail: acceptance.conclusion.slice(0, 500),
                },
              );
              acceptance = undefined;
              await persistExecution("running", {
                activeAssignmentId: implementationId,
              });
              index = implementationIndex;
              continue;
            }
            roleRuns[index] = {
              ...roleRuns[index],
              status: "waiting_for_user",
              error: t("runtimeChat.collaborationRun.autoCorrectionLimit"),
            };
            await persistExecution("waiting_for_user", {
              activeAssignmentId: implementationRun?.assignmentId,
            });
            return;
          }
          await persistExecution("running");
          index += 1;
        } catch (error) {
          const reason =
            error instanceof Error
              ? error.message
              : t("runtimeChat.collaborationRun.requestFailed");
          roleRuns[index] = {
            ...roleRuns[index],
            status: "waiting_for_user",
            completedAt: Date.now(),
            error: reason.slice(0, 1_000),
          };
          blockRemaining(
            index + 1,
            t("runtimeChat.collaborationRun.roleStartWaiting", {
              role: assignment.role,
            }),
          );
          await appendCollaborationMessage(
            assignedRuntime,
            assignment,
            "system",
            t("runtimeChat.collaborationRun.roleStartFailed", {
              role: assignment.role,
              reason,
            }),
          );
          await persistExecution("waiting_for_user", {
            activeAssignmentId: roleRun.assignmentId,
          });
          return;
        }
      }
      setCurrentRunId(null);
      setActiveCollaborationRuntimeId(null);
      if (!acceptance) {
        acceptance = {
          status: "needs_review",
          conclusion: t("runtimeChat.collaborationRun.noAcceptanceRole"),
          reviewedArtifactIds: [],
          createdAt: Date.now(),
        };
      }
      await persistExecution(
        acceptance.status === "passed"
          ? "succeeded"
          : acceptance.status === "failed"
            ? "failed"
            : "needs_review",
        { completed: true },
      );
    },
    [
      accessMode,
      cancelCollaborationRun,
      appendCollaborationMessage,
      profile,
      remoteProbeModes,
      runtime,
      runtimeCatalog,
      selectedRuntimeModel,
      t,
      updateActiveCollaborationRun,
      workspaceId,
    ],
  );

  const runCollaboration = useCallback(
    async (...args: Parameters<typeof executeCollaboration>): Promise<void> => {
      if (collaborationRunActiveRef.current) return;
      collaborationRunActiveRef.current = true;
      collaborationSupplementsRef.current = [];
      collaborationCancelFailuresRef.current.clear();
      collaborationCancellationRef.current = null;
      setLoading(true);
      try {
        await executeCollaboration(...args);
      } finally {
        collaborationRunActiveRef.current = false;
        activeCollaborationRunsRef.current = {};
        setActiveCollaborationRuns({});
        setActiveCollaborationRuntimeId(null);
        setCurrentRunId(null);
        taskRunRef.current = null;
        setTaskRun(null);
        setLoading(false);
      }
    },
    [executeCollaboration],
  );

  const persistIntervention = useCallback(
    async (runTarget: boolean, holdAfterReply = false): Promise<void> => {
      if (
        !interventionTarget ||
        !collaboration?.taskId ||
        interventionSaving.current ||
        collaborationRunActiveRef.current
      )
        return;
      const content = interventionText.trim();
      if (!content) return;
      const existing = collaborationExecution;
      const brief =
        existing?.brief ||
        messagesRef.current.find((item) => item.role === "user")?.content;
      if (!brief) return;
      setInterventionError("");
      if (
        runTarget &&
        interventionBlocker(
          collaborationAssignments,
          existing,
          interventionTarget.assignmentId,
        )
      )
        return;
      interventionSaving.current = true;
      try {
        const now = Date.now();
        const intervention: TaskCollaborationIntervention = {
          id: newId(),
          assignmentId: interventionTarget.assignmentId,
          content,
          visibility: interventionShared ? "shared" : "role",
          ...(interventionAccessMode === "inherit"
            ? {}
            : { accessMode: interventionAccessMode }),
          createdAt: now,
        };
        const configured = collaborationAssignments.filter(
          (assignment) => assignment.runtimeId,
        );
        const roleRuns =
          existing?.roleRuns ??
          configured.map((assignment, index) => ({
            assignmentId: assignmentKey(assignment, index),
            role: assignment.role,
            runtimeId: assignment.runtimeId,
            status: "pending" as const,
          }));
        const nextExecution: TaskCollaborationExecution = {
          ...(existing || {}),
          status: existing?.status || "waiting_for_user",
          roleRuns,
          brief: brief.slice(0, 12_000),
          interventions: [
            ...(existing?.interventions || []),
            intervention,
          ].slice(-100),
          updatedAt: now,
        };
        await window.agentsOneAPI.updateTaskCollaborationExecution(
          { taskId: collaboration.taskId, execution: nextExecution },
          profile,
        );
        setCollaborationExecution(nextExecution);
        const targetRuntime = interventionTarget.assignment.runtimeId
          ? runtimeCatalog[interventionTarget.assignment.runtimeId]
          : undefined;
        const directedMessage = newMessage(
          "user",
          `@${targetRuntime?.name || interventionTarget.assignment.role}${
            interventionShared
              ? t("runtimeChat.collaborationRun.visibilityShared")
              : t("runtimeChat.collaborationRun.visibilityPrivate")
          }\n${content}`,
        );
        directedMessage.collaborationRole = interventionTarget.assignment.role;
        directedMessage.collaborationAssignmentId =
          interventionTarget.assignmentId;
        const nextMessages = [...messagesRef.current, directedMessage];
        messagesRef.current = nextMessages;
        setMessages(nextMessages);
        await persistConversation(nextMessages);
        setInterventionText("");
        setInterventionAccessMode("inherit");
        if (!runTarget) return;
        setLoading(true);
        cancelledRef.current = false;
        try {
          await runCollaboration(
            brief,
            {
              taskId: collaboration.taskId,
              assignments: collaborationAssignments,
              projectWorkspaceId: collaboration.projectWorkspaceId,
              projectName: collaboration.projectName,
              projectFolder: collaboration.projectFolder,
            },
            workspace || undefined,
            {
              assignmentId: interventionTarget.assignmentId,
              execution: nextExecution,
              ...(holdAfterReply
                ? { holdAfterAssignmentId: interventionTarget.assignmentId }
                : {}),
              interventionId: intervention.id,
            },
          );
        } finally {
          setLoading(false);
          setCurrentRunId(null);
          if (!holdAfterReply) setInterventionTarget(null);
        }
      } catch {
        setInterventionError(t("runtimeChat.collaboration.interventionFailed"));
      } finally {
        interventionSaving.current = false;
      }
    },
    [
      collaboration,
      collaborationAssignments,
      collaborationExecution,
      interventionShared,
      interventionAccessMode,
      interventionTarget,
      interventionText,
      persistConversation,
      profile,
      runCollaboration,
      runtimeCatalog,
      t,
      workspace,
    ],
  );

  const pauseCollaborationRole = useCallback(
    async (assignmentId: string): Promise<void> => {
      const roleRun = collaborationExecution?.roleRuns.find(
        (item) => item.assignmentId === assignmentId,
      );
      if (
        !roleRun ||
        !["running", "retrying"].includes(roleRun.status) ||
        !roleRun.runtimeRunId
      )
        return;
      pauseAssignmentRef.current = assignmentId;
      await window.agentsOneAPI.cancelAgentRuntimeTask(roleRun.runtimeRunId);
    },
    [collaborationExecution],
  );

  const openRoleDialogue = useCallback(
    (assignment: TaskCollaborationAssignment, assignmentId: string): void => {
      setInterventionTarget({ assignment, assignmentId });
      setInterventionText("");
      setInterventionError("");
      setInterventionShared(true);
      setInterventionAccessMode("inherit");
      setInterventionRuntimeId(assignment.runtimeId || "");
      const roleRun = collaborationExecution?.roleRuns.find(
        (item) =>
          item.assignmentId === assignmentId &&
          ["running", "retrying"].includes(item.status),
      );
      if (roleRun) {
        void pauseCollaborationRole(roleRun.assignmentId);
      }
    },
    [collaborationExecution, pauseCollaborationRole],
  );

  const handleMessageAvatarClick = useCallback(
    (identity: ChatMessageAgentIdentity): void => {
      const identityId = identity.collaborationAssignmentId;
      const baseIdentityId = identityId?.replace(/::final-review$/, "");
      const index = collaborationAssignments.findIndex(
        (assignment, assignmentIndex) => {
          const key = assignmentKey(assignment, assignmentIndex);
          return (
            key === identityId ||
            key === baseIdentityId ||
            (assignment.runtimeId === identity.agentRuntimeId &&
              assignment.role === identity.collaborationRole)
          );
        },
      );
      if (index >= 0) {
        const assignment = collaborationAssignments[index];
        openRoleDialogue(assignment, assignmentKey(assignment, index));
      }
    },
    [collaborationAssignments, openRoleDialogue],
  );

  const continueAfterIntervention = useCallback(async (): Promise<void> => {
    if (
      !interventionTarget ||
      !collaboration?.taskId ||
      !collaborationExecution?.brief
    ) {
      return;
    }
    const targetRun = collaborationExecution.roleRuns.find(
      (item) => item.assignmentId === interventionTarget.assignmentId,
    );
    if (targetRun?.status !== "succeeded") return;
    setLoading(true);
    cancelledRef.current = false;
    try {
      await runCollaboration(
        collaborationExecution.brief,
        {
          taskId: collaboration.taskId,
          assignments: collaborationAssignments,
          projectWorkspaceId: collaboration.projectWorkspaceId,
          projectName: collaboration.projectName,
          projectFolder: collaboration.projectFolder,
        },
        workspace || undefined,
        {
          assignmentId: interventionTarget.assignmentId,
          execution: collaborationExecution,
          startAfter: true,
        },
      );
    } finally {
      setLoading(false);
      setCurrentRunId(null);
      setInterventionTarget(null);
    }
  }, [
    collaboration,
    collaborationAssignments,
    collaborationExecution,
    interventionTarget,
    runCollaboration,
    workspace,
  ]);

  const reassignInterventionRole = useCallback(async (): Promise<void> => {
    if (
      !interventionTarget ||
      !interventionRuntimeId ||
      !collaboration?.taskId ||
      !collaborationExecution ||
      interventionRuntimeId === interventionTarget.assignment.runtimeId
    ) {
      return;
    }
    const assignmentIndex = collaborationAssignments.findIndex(
      (assignment, index) =>
        assignmentKey(assignment, index) === interventionTarget.assignmentId,
    );
    if (assignmentIndex < 0) return;
    const now = Date.now();
    const nextAssignment = {
      ...collaborationAssignments[assignmentIndex],
      runtimeId: interventionRuntimeId,
    };
    const nextAssignments = collaborationAssignments.map((assignment, index) =>
      index === assignmentIndex ? nextAssignment : assignment,
    );
    const roleIndex = collaborationExecution.roleRuns.findIndex(
      (item) => item.assignmentId === interventionTarget.assignmentId,
    );
    if (roleIndex < 0) return;
    const invalidatedIds = new Set(
      collaborationExecution.roleRuns
        .slice(roleIndex)
        .map((item) => item.assignmentId),
    );
    const nextRoleRuns = collaborationExecution.roleRuns.map((item, index) => {
      if (index < roleIndex) return item;
      if (index === roleIndex) {
        return {
          ...item,
          runtimeId: interventionRuntimeId,
          status: "waiting_for_user" as const,
          runtimeRunId: undefined,
          runtimeSessionId: undefined,
          completedAt: undefined,
          handoff: undefined,
          error: undefined,
        };
      }
      return {
        ...item,
        status: "blocked" as const,
        completedAt: undefined,
        handoff: undefined,
        error: t("runtimeChat.collaborationRun.reassignedWaiting", {
          role: nextAssignment.role,
        }),
      };
    });
    const nextExecution: TaskCollaborationExecution = {
      ...collaborationExecution,
      status: "waiting_for_user",
      roleRuns: nextRoleRuns,
      artifacts: (collaborationExecution.artifacts || []).filter(
        (artifact) => !invalidatedIds.has(artifact.assignmentId),
      ),
      acceptance: undefined,
      activeAssignmentId: interventionTarget.assignmentId,
      timeline: [
        ...(collaborationExecution.timeline || []),
        {
          id: newId(),
          type: "recovery" as const,
          label: t("runtimeChat.collaborationRun.reassigned", {
            role: nextAssignment.role,
          }),
          assignmentId: interventionTarget.assignmentId,
          detail: t("runtimeChat.collaborationRun.reassignedDetail", {
            agent:
              runtimeCatalog[interventionRuntimeId]?.name ||
              interventionRuntimeId,
          }),
          createdAt: now,
        },
      ].slice(-250),
      updatedAt: now,
    };
    await window.agentsOneAPI.saveTaskCollaboration(
      {
        taskId: collaboration.taskId,
        title:
          messagesRef.current
            .find((item) => item.role === "user")
            ?.content.slice(0, 80) ||
          t("runtimeChat.collaborationRun.taskTitle"),
        projectFolder: collaboration.projectFolder,
        projectWorkspaceId: collaboration.projectWorkspaceId,
        projectName: collaboration.projectName,
        sourceRuntimeId: runtime.id,
        assignments: nextAssignments,
        status: "active",
      },
      profile,
    );
    await window.agentsOneAPI.updateTaskCollaborationExecution(
      { taskId: collaboration.taskId, execution: nextExecution },
      profile,
    );
    setCollaborationAssignments(nextAssignments);
    setCollaborationExecution(nextExecution);
    setInterventionTarget({
      assignment: nextAssignment,
      assignmentId: interventionTarget.assignmentId,
    });
    setInterventionAccessMode("inherit");
    window.dispatchEvent(new Event("agents-one:task-collaboration-changed"));
  }, [
    collaboration,
    collaborationAssignments,
    collaborationExecution,
    interventionRuntimeId,
    interventionTarget,
    profile,
    runtime.id,
    runtimeCatalog,
    t,
  ]);

  const reassignAcceptance = useCallback(
    async (runtimeId: string): Promise<void> => {
      if (!collaboration?.taskId || !collaborationExecution?.brief) return;
      const acceptanceIndex =
        collaborationAssignments.findIndex(roleIsAcceptance);
      if (acceptanceIndex < 0) {
        // Legacy collaborations without a distinct acceptance row still need
        // an explicit user choice instead of silently repurposing the lead.
        onRequestCollaboration?.();
        return;
      }
      const target = collaborationAssignments[acceptanceIndex];
      const targetId = assignmentKey(target, acceptanceIndex);
      const nextAssignments = collaborationAssignments.map(
        (assignment, index) =>
          index === acceptanceIndex ? { ...assignment, runtimeId } : assignment,
      );
      const timeline: TaskCollaborationTimelineEvent[] = [
        ...(collaborationExecution.timeline || []),
        {
          id: newId(),
          type: "recovery" as const,
          label: t("runtimeChat.collaborationRun.reassigned", {
            role: target.role,
          }),
          assignmentId: targetId,
          detail: t("runtimeChat.collaborationRun.acceptanceReassignedDetail", {
            agent: runtimeCatalog[runtimeId]?.name || runtimeId,
          }),
          createdAt: Date.now(),
        },
      ].slice(-250);
      const nextExecution: TaskCollaborationExecution = {
        ...collaborationExecution,
        status: "running",
        acceptance: undefined,
        timeline,
        activeAssignmentId: targetId,
        updatedAt: Date.now(),
      };
      try {
        await window.agentsOneAPI.saveTaskCollaboration(
          {
            taskId: collaboration.taskId,
            title:
              messagesRef.current
                .find((item) => item.role === "user")
                ?.content.slice(0, 80) ||
              t("runtimeChat.collaborationRun.taskTitle"),
            projectFolder: collaboration.projectFolder,
            projectWorkspaceId: collaboration.projectWorkspaceId,
            projectName: collaboration.projectName,
            sourceRuntimeId: runtime.id,
            assignments: nextAssignments,
            status: "active",
          },
          profile,
        );
        setCollaborationAssignments(nextAssignments);
        setCollaborationExecution(nextExecution);
        window.dispatchEvent(
          new Event("agents-one:task-collaboration-changed"),
        );
        setLoading(true);
        cancelledRef.current = false;
        await runCollaboration(
          collaborationExecution.brief,
          {
            taskId: collaboration.taskId,
            assignments: nextAssignments,
            projectFolder: collaboration.projectFolder,
            projectWorkspaceId: collaboration.projectWorkspaceId,
            projectName: collaboration.projectName,
          },
          workspace || undefined,
          { assignmentId: targetId, execution: nextExecution },
        );
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message
            : t("runtimeChat.collaborationRun.acceptanceReassignFailed");
        await appendCollaborationMessage(
          runtimeCatalog[runtimeId] || runtime,
          target,
          "system",
          t("runtimeChat.collaborationRun.acceptanceRecordPreserved", {
            reason,
          }),
        );
      } finally {
        setLoading(false);
        setCurrentRunId(null);
      }
    },
    [
      appendCollaborationMessage,
      collaboration,
      collaborationAssignments,
      collaborationExecution,
      onRequestCollaboration,
      profile,
      runCollaboration,
      runtime,
      runtimeCatalog,
      t,
      workspace,
    ],
  );

  useEffect(() => {
    if (
      !collaboration?.taskId ||
      typeof window.agentsOneAPI.getTaskCollaboration !== "function"
    )
      return;
    let disposed = false;
    let initialLoad = true;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    const loadExecution = (): void => {
      const recover = initialLoad;
      initialLoad = false;
      void window.agentsOneAPI
        .getTaskCollaboration(collaboration.taskId as string, profile)
        .then(async (record) => {
          if (
            disposed ||
            collaborationRunActiveRef.current ||
            !record?.execution
          )
            return;
          const execution =
            recover &&
            !taskRunRef.current &&
            typeof window.agentsOneAPI.getAgentRuntimeRun === "function"
              ? await recoverInterruptedCollaboration(record.execution, (id) =>
                  window.agentsOneAPI.getAgentRuntimeRun(id),
                )
              : record.execution;
          if (
            disposed ||
            collaborationRunActiveRef.current ||
            (recover && taskRunRef.current)
          )
            return;
          if (recover && execution.status === "running") {
            recoveryTimer = setTimeout(() => {
              initialLoad = true;
              loadExecution();
            }, 2000);
          }
          if (execution !== record.execution) {
            await window.agentsOneAPI.updateTaskCollaborationExecution(
              { taskId: collaboration.taskId as string, execution },
              profile,
            );
          }
          if (!disposed && !collaborationRunActiveRef.current)
            setCollaborationExecution((previous) =>
              previous && previous.updatedAt > execution.updatedAt
                ? previous
                : execution,
            );
        })
        .catch(() => {
          // The current transcript remains usable if optional collaboration
          // metadata cannot be read. Do not replace it with an empty record.
        });
    };
    loadExecution();
    window.addEventListener(
      "agents-one:task-collaboration-changed",
      loadExecution,
    );
    return () => {
      disposed = true;
      clearTimeout(recoveryTimer);
      window.removeEventListener(
        "agents-one:task-collaboration-changed",
        loadExecution,
      );
    };
  }, [collaboration?.taskId, profile]);

  const appendRuntimeControlMessage = useCallback(
    (
      content: string,
      audit?: NonNullable<RuntimeConversationMessage["controlAudit"]>,
    ): void => {
      const message = newMessage("system", content);
      if (audit) message.controlAudit = audit;
      const nextMessages = [...messagesRef.current, message];
      messagesRef.current = nextMessages;
      setMessages(nextMessages);
      void persistConversation(nextMessages).catch(() => undefined);
    },
    [persistConversation],
  );

  useEffect(() => {
    if (
      typeof window.agentsOneAPI.onAgentRuntimeCommandProgress !== "function"
    ) {
      return;
    }
    return window.agentsOneAPI.onAgentRuntimeCommandProgress((progress) => {
      if (
        !progress ||
        progress.requestId !== runtimeCommandRequestIdRef.current ||
        progress.runtimeId !== runtime.id ||
        (progress.phase !== "started" && progress.phase !== "progress") ||
        typeof progress.message !== "string" ||
        !progress.message.trim()
      ) {
        return;
      }
      appendRuntimeControlMessage(progress.message.trim().slice(0, 1_000));
    });
  }, [appendRuntimeControlMessage, runtime.id]);

  const branchFromMessage = useCallback(
    async (messageId: string): Promise<void> => {
      const parentId = conversationIdRef.current;
      if (
        !parentId ||
        typeof window.agentsOneAPI.forkRuntimeConversation !== "function"
      ) {
        appendRuntimeControlMessage(
          t("runtimeChat.feedback.branchRequiresMessage"),
        );
        return;
      }
      try {
        // Persist a snapshot of the parent before creating the child.  Do not
        // switch this RuntimeChat instance to the child: this instance owns the
        // parent task tab and must remain an intact, independently persisted
        // conversation.
        await persistConversation(messagesRef.current);
        const id = newConversationId();
        const branch = await window.agentsOneAPI.forkRuntimeConversation(
          parentId,
          {
            id,
            forkedFromMessageId: messageId,
            branchSummary: t("runtimeChat.feedback.branchFromReply"),
          },
          profile,
        );
        // Layout owns task tabs. Reusing its open-conversation event creates a
        // new task tab for the branch while leaving the current parent tab and
        // its post-branch history untouched.
        window.dispatchEvent(
          new CustomEvent("agents-one:open-runtime-conversation", {
            detail: branch.id,
          }),
        );
      } catch (error) {
        appendRuntimeControlMessage(
          error instanceof Error
            ? error.message
            : t("runtimeChat.feedback.branchFailed"),
        );
      }
    },
    [appendRuntimeControlMessage, persistConversation, profile, t],
  );

  async function executeRuntimeSlashCommand(
    rawInput: string,
    attachments: Attachment[] = [],
    options?: {
      compactConfirmed?: boolean;
      toolbar?: boolean;
      model?: string;
      optimisticModel?: { previous: string };
      optimisticThinking?: { previous: string };
    },
  ): Promise<true | void> {
    const match = /^\s*\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(rawInput);
    const name = match?.[1]?.trim().toLowerCase() || "";
    const args = match?.[2]?.trim() || "";
    if (runtimeCommandInFlightRef.current) {
      // The toolbar trigger is intentionally a /model shortcut. A second
      // click while its native catalogue is loading is harmless and should
      // not leave an alarming control-plane message in the transcript.
      if (
        (name === "model" && (modelCatalogLoading || modelSwitching)) ||
        (name === "thinking" && (thinkingCatalogLoading || thinkingSwitching))
      ) {
        return;
      }
      appendRuntimeControlMessage(t("runtimeChat.feedback.commandBusy"));
      return;
    }
    const restoreRejectedInput = (): void => {
      if (
        options?.toolbar ||
        options?.optimisticModel ||
        options?.optimisticThinking
      )
        return;
      chatInputRef.current?.restore(rawInput, attachments);
    };
    const settleOptimisticModel = (accepted: boolean): void => {
      if (!options?.optimisticModel) return;
      if (!accepted) setSelectedRuntimeModel(options.optimisticModel.previous);
      setModelSwitching(false);
    };
    const settleOptimisticThinking = (accepted: boolean): void => {
      if (!options?.optimisticThinking) return;
      if (!accepted)
        setSelectedRuntimeThinkingLevel(options.optimisticThinking.previous);
      setThinkingSwitching(false);
    };
    if (!name) {
      appendRuntimeControlMessage(t("runtimeChat.feedback.commandRequired"));
      restoreRejectedInput();
      return;
    }
    if ((name === "skill" || name === "skills") && !args) {
      chatInputRef.current?.restore("/skill", attachments);
      chatInputRef.current?.openCommands("/skill");
      return;
    }
    if (
      [
        "branch",
        "clear",
        "new",
        "help",
        "commands",
        "status",
        "model",
      ].includes(name) &&
      !options?.toolbar &&
      !options?.optimisticModel
    ) {
      appendRuntimeControlMessage(t("runtimeChat.feedback.useToolbar"));
      restoreRejectedInput();
      return;
    }
    const descriptor = runtimeCommands.find(
      (command) => command.name === name || command.aliases?.includes(name),
    );
    const commandTarget =
      descriptor?.target ||
      (name === "model" ||
      name === "thinking" ||
      name === "compact" ||
      name === "status" ||
      name === "abort" ||
      name === "stop"
        ? "runtime-control"
        : undefined);
    const compactIsKnown =
      name === "compact" &&
      (Boolean(descriptor) ||
        runtime.kind === "pi" ||
        runtime.kind === "codex" ||
        runtime.kind === "one" ||
        runtime.kind === "claude-code");
    if (compactIsKnown && !options?.compactConfirmed) {
      if (pendingCompactCommand) {
        appendRuntimeControlMessage(t("runtimeChat.feedback.compactPending"));
        return;
      }
      setPendingCompactCommand({ rawInput, instructions: args });
      return;
    }
    if (
      attachments.length &&
      descriptor &&
      descriptor.supportsAttachments !== true
    ) {
      appendRuntimeControlMessage(
        t("runtimeChat.feedback.attachmentsRejected", { command: name }),
      );
      restoreRejectedInput();
      return;
    }
    if (typeof window.agentsOneAPI.executeAgentRuntimeCommand !== "function") {
      appendRuntimeControlMessage(
        t("runtimeChat.feedback.commandApiUnavailable"),
      );
      restoreRejectedInput();
      settleOptimisticModel(false);
      settleOptimisticThinking(false);
      return;
    }
    const requestId = `runtime-command-${crypto.randomUUID()}`;
    const startedAt = Date.now();
    const controlAudit = (
      outcome: NonNullable<
        RuntimeConversationMessage["controlAudit"]
      >["outcome"],
      compaction?: NonNullable<
        RuntimeConversationMessage["controlAudit"]
      >["compaction"],
    ): NonNullable<RuntimeConversationMessage["controlAudit"]> => ({
      requestId,
      command: name,
      runtimeId: runtime.id,
      ...(commandTarget ? { target: commandTarget } : {}),
      outcome,
      ...(compaction ? { compaction } : {}),
      startedAt,
      completedAt: Date.now(),
      createdAt: Date.now(),
    });
    runtimeCommandInFlightRef.current = true;
    runtimeCommandRequestIdRef.current = requestId;
    const loadingModelCatalog = name === "model" && !args;
    const loadingThinkingCatalog = name === "thinking" && !args;
    if (loadingModelCatalog) setModelCatalogLoading(true);
    if (loadingThinkingCatalog) setThinkingCatalogLoading(true);
    const finishRuntimeCommand = (): void => {
      runtimeCommandInFlightRef.current = false;
      runtimeCommandRequestIdRef.current = null;
      if (loadingModelCatalog) setModelCatalogLoading(false);
      if (loadingThinkingCatalog) setThinkingCatalogLoading(false);
    };
    let result: RuntimeCommandResult;
    try {
      result =
        options?.toolbar &&
        name === "model" &&
        !args &&
        !options.model &&
        preview &&
        Date.now() - preview.fetchedAt < 60_000
          ? {
              type: "needs-input",
              input: "model-picker",
              models: preview.models,
              thinkingLevel: selectedRuntimeThinkingLevel || preview.thinking,
            }
          : await window.agentsOneAPI.executeAgentRuntimeCommand({
              requestId,
              runtimeId: runtime.id,
              conversationId: conversationIdRef.current || undefined,
              sessionId: runtimeSessionIdRef.current || undefined,
              runId:
                taskRunRef.current?.status === "running"
                  ? taskRunRef.current.id
                  : undefined,
              name,
              ...(args ? { args } : {}),
              model:
                options?.model ||
                selectedRuntimeModel ||
                pendingRuntimeModel ||
                undefined,
              thinkingLevel: selectedRuntimeThinkingLevel || undefined,
            });
    } catch (error) {
      appendRuntimeControlMessage(
        error instanceof Error
          ? error.message
          : t("runtimeChat.feedback.commandFailed"),
        controlAudit("error"),
      );
      restoreRejectedInput();
      settleOptimisticModel(false);
      settleOptimisticThinking(false);
      finishRuntimeCommand();
      return;
    }
    if (result.type === "send-prompt") {
      const expandedPrompt = result.prompt.trim();
      if (!expandedPrompt) {
        appendRuntimeControlMessage(t("runtimeChat.feedback.emptyPrompt"), {
          ...controlAudit("error"),
        });
        restoreRejectedInput();
      } else {
        // A Runtime explicitly requested this expansion to become a normal
        // turn. It may itself begin with `/`; do not parse it a second time.
        await send(expandedPrompt, attachments, undefined, {
          treatLeadingSlashAsPrompt: true,
          displayText:
            name === "skill" ||
            name === "skills" ||
            descriptor?.source === "skill"
              ? rawInput
              : undefined,
        });
      }
      finishRuntimeCommand();
      return;
    }
    if (result.type === "needs-input") {
      if (result.input === "model-picker") {
        const availableModels = applyRuntimeModelPreferences(
          result.models || [],
          runtime,
          selectedRuntimeModel.trim() ||
            runtime.config.model?.trim() ||
            result.models?.find((model) => model.isDefault)?.id,
        );
        setRuntimeModels(availableModels);
        if (
          localPi &&
          result.models?.length &&
          result.models !== preview?.models
        ) {
          setPiPreview({
            scope: piScope,
            models: result.models,
            thinking: result.thinkingLevel,
            fetchedAt: Date.now(),
          });
        } else if (!localPi && result.thinkingLevel)
          setSelectedRuntimeThinkingLevel(result.thinkingLevel);
        setPendingRuntimeModel(
          selectedRuntimeModel.trim() ||
            runtime.config.model?.trim() ||
            availableModels.find((model) => model.isDefault)?.id ||
            availableModels[0]?.id ||
            "",
        );
        setModelToolbarSnapshot(
          (snapshot) =>
            snapshot ?? {
              model: runtimeModelLabel,
              thinking: selectedRuntimeThinkingLevel || preview?.thinking || "",
            },
        );
        setModelPickerOpen(true);
        // The picker itself is the continuation UI. Do not write a durable,
        // generic "waiting" message into the transcript: after a reload it
        // would outlive the transient picker and look like a failed command.
        finishRuntimeCommand();
        return;
      }
      if (result.input === "thinking-picker") {
        const levels = result.thinkingLevels || [];
        const current = result.thinkingLevel || "";
        setRuntimeThinkingLevels(levels);
        setSelectedRuntimeThinkingLevel(current);
        setPendingRuntimeThinkingLevel(
          current || levels.find((level) => level !== "off") || levels[0] || "",
        );
        setThinkingPickerOpen(true);
        finishRuntimeCommand();
        return;
      }
      appendRuntimeControlMessage(t("runtimeChat.feedback.commandNeedsInput"), {
        ...controlAudit("needs-input"),
      });
      settleOptimisticModel(false);
      settleOptimisticThinking(false);
      finishRuntimeCommand();
      return;
    }
    if (result.type === "handled") {
      if (result.statePatch?.model !== undefined) {
        const id = conversationIdRef.current;
        const patch = window.agentsOneAPI.setRuntimeConversationModelChoice;
        let selectedAt = Date.now();
        if (
          id &&
          runtime.kind === "one" &&
          runtime.location === "local" &&
          typeof patch === "function"
        ) {
          try {
            const saved = await conversationWriterRef.current!.patchComposer(
              id,
              profile,
              result.statePatch.model,
              patch,
            );
            selectedAt = saved?.modelChoice?.selectedAt ?? selectedAt;
          } catch {
            settleOptimisticModel(false);
            appendRuntimeControlMessage(
              t("runtimeChat.feedback.commandFailed"),
            );
            window.dispatchEvent(
              new CustomEvent("agents-one:runtime-conversation-updated", {
                detail: { profile, conversationId: id },
              }),
            );
            finishRuntimeCommand();
            return;
          }
        }
        setSelectedRuntimeModel(result.statePatch.model);
        setModelSelectedAt(selectedAt);
      }
      if (result.statePatch?.thinkingLevel !== undefined) {
        setSelectedRuntimeThinkingLevel(result.statePatch.thinkingLevel);
        if (runtime.kind === "one")
          saveOneThinkingPreference(
            profile,
            runtime.id,
            result.statePatch.thinkingLevel,
          );
      }
      settleOptimisticModel(true);
      settleOptimisticThinking(true);
      if (result.message) {
        appendRuntimeControlMessage(result.message, {
          ...controlAudit("handled", result.statePatch?.compaction),
        });
      } else {
        appendRuntimeControlMessage(t("runtimeChat.feedback.commandComplete"), {
          ...controlAudit("handled", result.statePatch?.compaction),
        });
      }
      if (name !== "model" && name !== "thinking")
        void refreshRuntimeCommandCatalog();
      finishRuntimeCommand();
      return true;
    }
    appendRuntimeControlMessage(
      result.type === "unsupported" ? result.reason : result.message,
      controlAudit(result.type),
    );
    restoreRejectedInput();
    settleOptimisticModel(false);
    settleOptimisticThinking(false);
    finishRuntimeCommand();
  }

  async function deliverRunningInput(
    input: PendingRuntimeInput,
  ): Promise<void> {
    const targets = [
      ...new Set([
        ...Object.values(activeCollaborationRunsRef.current).map(
          (active) => active.run.id,
        ),
        ...(currentRunId && taskRunRef.current?.status === "running"
          ? [currentRunId]
          : []),
      ]),
    ];
    if (
      input.attachments.length ||
      !window.agentsOneAPI.sendAgentRuntimeInput ||
      !targets.length
    )
      throw new Error(t("runtimeChat.feedback.nativeInputUnavailable"));
    const pendingTargets = targets.filter((id) => !input.deliveredTo.has(id));
    if (!pendingTargets.length) return;
    const results = await Promise.allSettled(
      pendingTargets.map(async (id) => {
        const outcome = await window.agentsOneAPI.sendAgentRuntimeInput(
          id,
          input.text,
        );
        if (outcome !== "accepted")
          throw new Error(t("runtimeChat.feedback.nativeInputUnavailable"));
        input.deliveredTo.add(id);
      }),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") {
      throw new Error(
        t("runtimeChat.feedback.supplementFailed") +
          " " +
          (failure.reason instanceof Error
            ? failure.reason.message
            : String(failure.reason)),
      );
    }
    if (collaborationRunActiveRef.current)
      collaborationSupplementsRef.current.push(input.text);
  }

  async function send(
    text: string,
    attachments: Attachment[] = [],
    collaborationLaunch?: CollaborationLaunch,
    options?: {
      treatLeadingSlashAsPrompt?: boolean;
      displayText?: string;
      fromInputQueue?: boolean;
      messageId?: string;
    },
  ): Promise<void> {
    const prompt = text.trim();
    const displayText = options?.displayText || prompt;
    if (!prompt || retiredWebRuntime) return;
    if (prompt.startsWith("/") && !options?.treatLeadingSlashAsPrompt) {
      await executeRuntimeSlashCommand(prompt, attachments);
      return;
    }
    if (loading) {
      inputQueue.enqueue(displayText, attachments);
      return;
    }
    if (collaborativeMode && collaborationExecution?.status === "running") {
      chatInputRef.current?.restore(displayText, attachments);
      appendRuntimeControlMessage(t("runtimeChat.taskMode.busy"));
      return;
    }
    const selectedWorkspace = workspace || undefined;
    const hasSelectedWorkspace = Boolean(selectedWorkspace || workspaceId);
    const resolvedAccessMode =
      accessMode === "auto"
        ? automaticRuntimeTaskMode(
            runtime,
            hasSelectedWorkspace,
            remoteProbeModes,
          )
        : accessMode;
    if (analysisBranchRef.current && resolvedAccessMode !== "analysis") {
      chatInputRef.current?.restore(displayText, attachments);
      appendRuntimeControlMessage(t("runtimeChat.feedback.readOnlyBranch"));
      return;
    }
    cancelledRef.current = false;
    const displayAttachments = attachments.map(
      ({ id, kind, name, mime, size, originalSize }) => ({
        id,
        kind,
        name,
        mime,
        size,
        ...(originalSize !== undefined ? { originalSize } : {}),
      }),
    );
    const nextMessages = [
      ...messagesRef.current.filter(
        (message) => message.id !== options?.messageId,
      ),
      {
        ...newMessage("user", displayText),
        ...(options?.messageId ? { id: options.messageId } : {}),
        ...(displayAttachments.length
          ? { attachments: displayAttachments }
          : {}),
      },
    ];
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    setTaskRun(null);
    setActiveCollaborationRuntimeId(null);
    taskRunRef.current = null;
    onTitleChange?.(runId, displayText.slice(0, 48));
    setLoading(true);
    try {
      const checkpoint = await persistConversation(nextMessages);
      if (collaborationLaunch) {
        await runCollaboration(prompt, collaborationLaunch, selectedWorkspace);
        setLoading(false);
        return;
      }
      if (collaborativeMode) {
        const configured = collaborationAssignments.filter(
          (item) => item.runtimeId && runtimeCatalog[item.runtimeId]?.enabled,
        );
        if (
          !collaboration?.taskId ||
          configured.length !== collaborationAssignments.length ||
          new Set(configured.map((item) => item.runtimeId)).size < 2 ||
          configured.some((item) => !item.responsibility?.trim())
        )
          throw new Error(t("runtimeChat.taskMode.incomplete"));
        await linkCollaborationToConversation(collaboration.taskId);
        await runCollaboration(
          prompt,
          {
            ...collaboration,
            assignments: configured,
            taskId: collaboration.taskId,
          },
          selectedWorkspace,
        );
        setLoading(false);
        setCurrentRunId(null);
        return;
      }
      const resumableSessionId = runtimeSessionIdRef.current || undefined;
      const basePrompt = resumableSessionId
        ? prompt
        : promptWithTranscript(messages, prompt, t);
      // Runtime identity, execution location and the cross-runtime task
      // boundary are owned by Main, so the Renderer must not layer a second
      // (and possibly contradictory) environment description on top.
      const runtimePrompt =
        runtime.kind === "one"
          ? basePrompt
          : t("runtimeChat.feedback.currentUserRequest", {
              prompt: basePrompt,
            });
      const run = await window.agentsOneAPI.startAgentRuntimeTask(runtime.id, {
        prompt: runtimePrompt,
        profile,
        conversationContext: {
          id: checkpoint.id,
          expectedRevision: checkpoint.revision ?? "1",
        },
        ...(selectedRuntimeModel ? { model: selectedRuntimeModel } : {}),
        ...(selectedRuntimeThinkingLevel
          ? { thinkingLevel: selectedRuntimeThinkingLevel }
          : {}),
        mode: resolvedAccessMode,
        fullAccessConfirmed: resolvedAccessMode === "full_access",
        // Keep the first turn in conversation mode even before the Gateway
        // returns a resumable session id.
        conversation: true,
        // The remote Gateway may create a subagent session ID which it cannot
        // safely resume. Send a bounded transcript instead, so a follow-up
        // keeps its context without leaving the run stuck in running.
        sessionId: resumableSessionId,
        ...(workspaceId ? { workspaceId } : { workspace: selectedWorkspace }),
        attachments,
      });
      taskRunRef.current = run;
      if (run.conversationRevision)
        conversationWriterRef.current!.observe(
          {
            ...checkpoint,
            revision: run.conversationRevision,
            activeRuntimeRunId: run.id,
          },
          profile,
        );
      setTaskRun(run);
      setCurrentRunId(run.id);
      void pollRun(run.id);
    } catch (err) {
      const failedMessages = [
        ...nextMessages,
        newMessage(
          "system",
          (err as Error).message || t("runtimeChat.feedback.taskFailed"),
        ),
      ];
      setMessages(failedMessages);
      void persistConversation(failedMessages).catch(() => undefined);
      setLoading(false);
      setCurrentRunId(null);
      if (options?.fromInputQueue) throw err;
    }
  }

  async function stop(): Promise<void> {
    inputQueue.pause(t("runtimeChat.pendingInput.stopped"));
    // Keep the single-task observer alive: it owns terminal UI convergence
    // and waits for the Main/Renderer conversation checkpoint to unlock.
    if (
      currentRunId &&
      !Object.keys(activeCollaborationRunsRef.current).length &&
      !collaborationRunActiveRef.current
    ) {
      try {
        await window.agentsOneAPI.cancelAgentRuntimeTask(currentRunId);
      } catch {
        appendRuntimeControlMessage(t("runtimeChat.feedback.taskFailed"));
      }
      return;
    }
    cancelledRef.current = true;
    const activeRunIds = [
      ...new Set([
        ...Object.values(activeCollaborationRunsRef.current).map(
          (active) => active.run.id,
        ),
        ...(currentRunId &&
        (!collaborationRunActiveRef.current ||
          taskRunRef.current?.status === "running")
          ? [currentRunId]
          : []),
      ]),
    ];
    collaborationCancellationRef.current = Promise.allSettled(
      activeRunIds.map((runId) => cancelCollaborationRun(runId)),
    ).then(() => undefined);
    await collaborationCancellationRef.current;
    if (currentRunId) {
      const cancelledRun =
        await window.agentsOneAPI.getAgentRuntimeRun(currentRunId);
      if (cancelledRun) {
        setTaskRun(cancelledRun);
      }
    }
    if (!collaborationRunActiveRef.current) {
      setLoading(false);
      setCurrentRunId(null);
      activeCollaborationRunsRef.current = {};
      setActiveCollaborationRuns({});
    }
  }

  // Keep the MessageList callback stable without freezing the workspace,
  // permission or input-queue state used by the normal send path.
  const sendQuestionRef = useRef(send);
  useLayoutEffect(() => {
    sendQuestionRef.current = send;
  });
  const handleNativeClarifySubmit = useCallback(
    async (requestId: string, answer: string): Promise<boolean> => {
      if (!requestId.startsWith("runtime-question:")) return false;
      const text = answer.trim() || t("runtimeChat.question.useBestJudgment");
      await sendQuestionRef.current(text);
      return true;
    },
    [t],
  );

  async function chooseWorkspace(): Promise<void> {
    const selected = await window.agentsOneAPI.selectFolder();
    if (!selected) return;
    const registered =
      await window.agentsOneAPI.registerProjectFolder(selected);
    if (!registered) return;
    // Older desktop/preload pairs returned only a path. Keep the capability
    // migration backward-compatible during a rolling upgrade.
    setWorkspace(registered.name || registered.path || selected);
    setWorkspaceId(registered.id || "");
  }

  function clearWorkspace(): void {
    setWorkspace("");
    setWorkspaceId("");
  }

  async function selectRecentWorkspace(path: string): Promise<void> {
    const registered = await window.agentsOneAPI.registerProjectFolder(path);
    if (!registered) return;
    setWorkspace(registered.name || registered.path || path);
    setWorkspaceId(registered.id || "");
  }

  function selectRecentWorkspaceCapability(workspace: {
    workspaceId: string;
    name: string;
  }): void {
    setWorkspace(workspace.name);
    setWorkspaceId(workspace.workspaceId);
  }

  function toggleWorktreeVisible(): void {
    setWorktreeVisible((visible) => !visible);
  }

  const localFileInputs =
    runtime.location === "local" &&
    (runtime.kind === "codex" ||
      runtime.kind === "claude-code" ||
      runtime.kind === "pi" ||
      runtime.kind === "opencode");
  const oneWorkspaceInputs =
    runtime.kind === "one" && runtime.location === "local";
  // Remote runtimes receive a short-lived outbound workspace grant instead of
  // a local path. Gateway v1 advertises that support through its probe.
  const remoteWorkspaceGatewayRuntime =
    runtime.location === "remote" && remoteWorkspaceSupported;
  const attachmentInputs =
    oneWorkspaceInputs || localFileInputs || remoteArtifactsSupported;
  const accessControlAvailable =
    oneWorkspaceInputs ||
    localFileInputs ||
    unifiedRemoteGatewayRuntime ||
    remoteWorkspaceGatewayRuntime ||
    collaborationWriteRuntimeAvailable;
  // Session-scoped /model overrides take precedence over the persisted Runtime
  // default and are the same value forwarded to the next CLI/Gateway request.
  const configuredLocalModel =
    selectedRuntimeModel.trim() ||
    (runtime.location === "local" ? runtime.config.model?.trim() : undefined);
  const lastReportedMessage = lastConversationExecution(messages);
  const lastReportedExecution = lastReportedMessage?.execution;
  const lastReportedModel =
    taskRun?.actualModel ||
    taskRun?.model ||
    lastReportedExecution?.actualModel ||
    lastReportedExecution?.model;
  const lastReportedUsage = taskRun?.usage || lastReportedExecution?.usage;
  const lastReportedIsolation =
    taskRun?.isolation || lastReportedExecution?.isolation;
  // Host/remote location is already shown by the execution-target control;
  // only genuinely different isolation modes need a second badge.
  const isolationBadge =
    lastReportedIsolation &&
    (lastReportedIsolation.level === "worktree" ||
      lastReportedIsolation.level === "container")
      ? runtimeIsolationPresentation(lastReportedIsolation, t)
      : null;
  const IsolationBadgeIcon = isolationBadge?.icon;
  const configuredModelParts = configuredLocalModel?.includes("/")
    ? configuredLocalModel.split("/")
    : [];
  const runtimeModelProvider =
    lastReportedModel?.provider?.trim() ||
    configuredModelParts[0]?.trim() ||
    "";
  const runtimeModelId =
    lastReportedModel?.id?.trim() ||
    (configuredModelParts.length > 1
      ? configuredModelParts.slice(1).join("/").trim()
      : configuredLocalModel || "") ||
    "";
  const [resolvedRuntimeContextWindow, setResolvedRuntimeContextWindow] =
    useState<number | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    if (
      runtime.location === "remote" ||
      !runtimeModelProvider ||
      !runtimeModelId
    ) {
      setResolvedRuntimeContextWindow(null);
      return () => {
        cancelled = true;
      };
    }

    setResolvedRuntimeContextWindow(undefined);
    void window.agentsOneAPI
      .getAgentRuntimeModelContextWindow(
        runtime.id,
        runtimeModelProvider,
        runtimeModelId,
        profile,
      )
      .then((contextWindow) => {
        if (!cancelled) setResolvedRuntimeContextWindow(contextWindow);
      })
      .catch(() => {
        if (!cancelled) setResolvedRuntimeContextWindow(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    profile,
    runtime.id,
    runtime.location,
    runtimeModelId,
    runtimeModelProvider,
  ]);

  const reportedProviderLabel =
    lastReportedModel?.provider === "agents-one-model" &&
    runtime.kind === "one" &&
    runtime.location === "local"
      ? oneActiveProviderLabel(runtime.config, t)
      : lastReportedModel?.provider;
  const reportedModelLabel = [reportedProviderLabel, lastReportedModel?.id]
    .filter((value): value is string => Boolean(value))
    .join(" / ");
  const configuredModelLabel =
    runtime.kind === "one" &&
    runtime.location === "local" &&
    configuredLocalModel
      ? `${oneActiveProviderLabel(runtime.config, t)} / ${configuredLocalModel}`
      : configuredLocalModel;
  // Once a Runtime reports the model it actually used, prefer that fact over
  // a requested/configured value that the provider may have rejected or
  // silently replaced with a fallback model.
  const selectedModelOption = runtimeModels.find(
    (model) => model.id === selectedRuntimeModel,
  );
  const selectedModelLabel = selectedModelOption
    ? [
        selectedModelOption.provider,
        selectedModelOption.displayName ||
          (localPi &&
          selectedModelOption.provider &&
          selectedModelOption.id.startsWith(selectedModelOption.provider + "/")
            ? selectedModelOption.id.slice(
                selectedModelOption.provider.length + 1,
              )
            : selectedModelOption.id),
      ]
        .filter(Boolean)
        .join(" / ")
    : undefined;
  const runtimeModelLabel =
    (modelSwitching ||
    (runtime.kind === "one" &&
      lastReportedModel?.id === selectedModelOption?.displayName) ||
    modelSelectedAt >
      (taskRun?.completedAt || lastReportedMessage?.createdAt || 0)
      ? selectedModelLabel
      : undefined) ||
    reportedModelLabel ||
    selectedModelLabel ||
    configuredModelLabel ||
    preview?.models.find((model) => model.isDefault)?.id ||
    t("runtimeChat.model.unavailable");
  const toolbarRuntimeModelLabel =
    modelPickerOpen && modelToolbarSnapshot
      ? modelToolbarSnapshot.model
      : runtimeModelLabel;
  const toolbarThinkingLevel =
    modelPickerOpen && modelToolbarSnapshot
      ? modelToolbarSnapshot.thinking
      : selectedRuntimeThinkingLevel || preview?.thinking || "";
  const observedThinkingLevel = loading
    ? (taskRun?.actualModel || taskRun?.model)?.effectiveThinkingLevel
    : lastReportedModel?.effectiveThinkingLevel;
  // The toolbar is a control first: a selected level must remain visible
  // even if an adapter has no effective-level telemetry or the last run used another value.
  const thinkingPreference =
    toolbarThinkingLevel === "auto" ? "" : toolbarThinkingLevel;
  const visibleThinkingLevel = thinkingPreference || observedThinkingLevel;
  const visibleThinkingLabel = visibleThinkingLevel
    ? thinkingLevelLabel(visibleThinkingLevel, t)
    : t("runtimeChat.thinking.auto");
  const thinkingEvidence = observedThinkingLevel
    ? t(
        loading
          ? "runtimeChat.thinking.currentRun"
          : "runtimeChat.thinking.lastRun",
        {
          level: thinkingLevelLabel(observedThinkingLevel, t),
        },
      )
    : t("runtimeChat.thinking.unreportedTitle");
  const thinkingPreferenceEvidence = t("runtimeChat.thinking.nextRun", {
    level: thinkingPreference
      ? thinkingLevelLabel(thinkingPreference, t)
      : t("runtimeChat.thinking.auto"),
  });
  const toolbarModelSwitching = !modelPickerOpen && modelSwitching;
  const toolbarThinkingSwitching = !modelPickerOpen && thinkingSwitching;
  const runtimeContextUsage: ContextUsage | null = conversationContextUsage({
    messages,
    model: lastReportedModel,
    usage: lastReportedUsage,
    usageReportedAt: taskRun?.usage
      ? taskRun.startedAt || 0
      : lastReportedMessage?.createdAt || 0,
    local: runtime.location === "local",
    resolvedWindow: resolvedRuntimeContextWindow ?? undefined,
    heuristicWindow:
      runtimeModelId &&
      (lastReportedUsage?.contextUsedTokens !== undefined ||
        lastReportedUsage?.inputTokens !== undefined)
        ? contextWindowForModel(runtimeModelId)
        : undefined,
  });
  const unavailableRuntimeArtifacts = (taskRun?.artifacts || []).filter(
    (artifact) => Boolean(artifact.id && artifact.unavailableReason),
  );

  const retryRuntimeArtifact = useCallback(
    async (artifactId: string): Promise<void> => {
      const activeRun = taskRunRef.current;
      if (!activeRun?.id || retryingArtifactIds[artifactId]) return;
      setRetryingArtifactIds((current) => ({ ...current, [artifactId]: true }));
      setArtifactRetryFeedback((current) => {
        const next = { ...current };
        delete next[artifactId];
        return next;
      });
      try {
        const retried = await window.agentsOneAPI.retryAgentRuntimeArtifact(
          activeRun.id,
          artifactId,
        );
        if (!retried) {
          throw new Error(t("runtimeChat.artifactRetry.runUnavailable"));
        }
        const observed = mergeRuntimeRunObservation(activeRun, retried);
        taskRunRef.current = observed;
        setTaskRun(observed);
        const execution = executionFromRun(observed);
        const nextMessages = execution
          ? messagesRef.current.map((message) =>
              message.execution?.runId === observed.id
                ? { ...message, execution }
                : message,
            )
          : messagesRef.current;
        if (nextMessages !== messagesRef.current) {
          messagesRef.current = nextMessages;
          setMessages(nextMessages);
          await persistConversation(nextMessages, { activeRuntimeRunId: null });
        }
        const currentArtifact = observed.artifacts?.find(
          (artifact) => artifact.id === artifactId,
        );
        setArtifactRetryFeedback((current) => ({
          ...current,
          [artifactId]: currentArtifact?.unavailableReason
            ? currentArtifact.unavailableReason
            : t("runtimeChat.artifactRetry.success"),
        }));
      } catch (error) {
        setArtifactRetryFeedback((current) => ({
          ...current,
          [artifactId]:
            error instanceof Error
              ? error.message
              : t("runtimeChat.artifactRetry.failed"),
        }));
      } finally {
        setRetryingArtifactIds((current) => ({
          ...current,
          [artifactId]: false,
        }));
      }
    },
    [persistConversation, retryingArtifactIds, t],
  );
  const handleSuggestion = useCallback((text: string) => {
    chatInputRef.current?.setText(text);
  }, []);

  useEffect(() => {
    const handleAddChatToTask = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (
        !detail ||
        typeof detail !== "object" ||
        !("runId" in detail) ||
        !("content" in detail)
      ) {
        return;
      }
      const payload = detail as { runId?: unknown; content?: unknown };
      if (payload.runId !== runId || typeof payload.content !== "string") {
        return;
      }
      chatInputRef.current?.appendText(payload.content);
    };
    window.addEventListener("agents-one:add-chat-to-task", handleAddChatToTask);
    return () =>
      window.removeEventListener(
        "agents-one:add-chat-to-task",
        handleAddChatToTask,
      );
  }, [runId]);

  // See Chat: collaboration launches reuse the normal runtime send path so
  // the first brief is persisted as an ordinary user message.
  useEffect(() => {
    const handleCollaborationSubmit = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!detail || typeof detail !== "object") return;
      const payload = detail as {
        runId?: unknown;
        content?: unknown;
        collaboration?: CollaborationLaunch;
        reuseExistingUserMessage?: unknown;
      };
      if (payload.runId !== runId || typeof payload.content !== "string")
        return;
      const text = payload.content.trim();
      if (!text || !payload.collaboration) return;
      if (payload.reuseExistingUserMessage === true) {
        cancelledRef.current = false;
        setLoading(true);
        void runCollaboration(
          text,
          payload.collaboration,
          workspace || undefined,
        ).finally(() => {
          setLoading(false);
          setCurrentRunId(null);
        });
        return;
      }
      void send(text, [], payload.collaboration);
    };
    window.addEventListener(
      "agents-one:submit-task-message",
      handleCollaborationSubmit,
    );
    return () =>
      window.removeEventListener(
        "agents-one:submit-task-message",
        handleCollaborationSubmit,
      );
  }, [runId, runCollaboration, send, workspace]);

  return (
    <div
      className="runtime-chat chat-container"
      aria-hidden={!active}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ConversationWorkspace
        panelOpen={webPreviewVisible}
        panel={
          <WebPreviewPanel
            initialUrl={webPreviewUrl}
            onClose={() => setWebPreviewVisible(false)}
          />
        }
        composer={
          <div className="runtime-composer-shell">
            {!followingLatest && messages.length ? (
              <button
                type="button"
                className="runtime-scroll-to-latest"
                data-streaming={
                  active && latestOutputMoving ? "true" : undefined
                }
                onClick={() =>
                  scrollToLatest(
                    window.matchMedia?.("(prefers-reduced-motion: reduce)")
                      .matches
                      ? "auto"
                      : "smooth",
                  )
                }
                aria-label={t("runtimeChat.scrollToLatest")}
                title={t("runtimeChat.scrollToLatest")}
              >
                <ArrowDown size={18} strokeWidth={1.65} aria-hidden="true" />
              </button>
            ) : null}
            <div className="chat-input-area">
              <CollaborationProgress
                enabled={collaborativeMode}
                execution={collaborationExecution}
                assignments={collaborationAssignments}
                runtimes={runtimeCatalog}
                onIntervene={openRoleDialogue}
              >
                <TaskCollaborationArtifactPanel
                  execution={collaborationExecution}
                  onIntervene={() => {
                    const target =
                      collaborationExecution?.roleRuns.find((item) =>
                        [
                          "waiting_for_user",
                          "failed",
                          "blocked",
                          "needs_review",
                        ].includes(item.status),
                      ) ||
                      collaborationExecution?.roleRuns.find(
                        (item) =>
                          item.assignmentId ===
                          collaborationExecution.acceptance?.assignmentId,
                      );
                    const assignment = target
                      ? collaborationAssignments.find(
                          (item, index) =>
                            assignmentKey(item, index) === target.assignmentId,
                        )
                      : undefined;
                    if (target && assignment) {
                      openRoleDialogue(assignment, target.assignmentId);
                    }
                  }}
                  onReassignImplementation={() => {
                    const blockedRun = collaborationExecution?.roleRuns.find(
                      (item) =>
                        ["waiting_for_user", "failed", "blocked"].includes(
                          item.status,
                        ),
                    );
                    const assignment = blockedRun
                      ? collaborationAssignments.find(
                          (item, index) =>
                            assignmentKey(item, index) ===
                            blockedRun.assignmentId,
                        )
                      : collaborationAssignments.find(roleCanModify);
                    if (assignment) {
                      const assignmentId =
                        blockedRun?.assignmentId ||
                        assignmentKey(
                          assignment,
                          collaborationAssignments.indexOf(assignment),
                        );
                      openRoleDialogue(assignment, assignmentId);
                      setInterventionText(
                        t("runtimeChat.collaboration.implementationGuidance"),
                      );
                      setInterventionShared(true);
                    }
                  }}
                  acceptanceRuntimeOptions={Object.values(runtimeCatalog)
                    .filter((candidate) => candidate.enabled)
                    .map((candidate) => ({
                      id: candidate.id,
                      name: candidate.name,
                    }))}
                  onReassignAcceptance={(runtimeId) =>
                    void reassignAcceptance(runtimeId)
                  }
                />
                {collaborationExecution?.interventions?.length ? (
                  <ol className="collaboration-intervention-history">
                    {collaborationExecution.interventions
                      .slice(-6)
                      .map((item) => (
                        <li key={item.id}>
                          <strong>
                            {t("runtimeChat.collaboration.savedInstruction")}
                          </strong>
                          <span>{item.content}</span>
                        </li>
                      ))}
                  </ol>
                ) : null}
                {!collaborationExecution?.timeline?.length &&
                !collaborationExecution?.artifacts?.length &&
                !collaborationExecution?.interventions?.length &&
                !collaborationExecution?.roleRuns.some(
                  (item) => item.startedAt || item.completedAt,
                ) ? (
                  <p className="collaboration-progress-empty">
                    {t("runtimeChat.collaborationProgress.empty")}
                  </p>
                ) : null}
                <TaskCollaborationTimeline execution={collaborationExecution} />
              </CollaborationProgress>
              {modelPickerOpen ? (
                <RuntimeModelPicker
                  anchor={modelTriggerRef.current}
                  models={runtimeModels}
                  selected={selectedRuntimeModel || pendingRuntimeModel}
                  thinking={
                    selectedRuntimeThinkingLevel || preview?.thinking || ""
                  }
                  disabled={loading || modelSwitching || thinkingSwitching}
                  onClose={() => {
                    setModelPickerOpen(false);
                    setModelToolbarSnapshot(null);
                  }}
                  onSelect={(model) => {
                    const previous = selectedRuntimeModel;
                    setSelectedRuntimeModel(model);
                    setModelSwitching(true);
                    void (async () => {
                      const accepted = await executeRuntimeSlashCommand(
                        `/model ${model}`,
                        [],
                        {
                          optimisticModel: { previous },
                        },
                      );
                      if (
                        accepted &&
                        runtime.location === "local" &&
                        runtime.kind === "opencode"
                      )
                        await executeRuntimeSlashCommand("/model", [], {
                          toolbar: true,
                          model,
                        });
                    })();
                  }}
                  onThinking={(level) => {
                    const previous = selectedRuntimeThinkingLevel;
                    setSelectedRuntimeThinkingLevel(level);
                    setThinkingSwitching(true);
                    void executeRuntimeSlashCommand(`/thinking ${level}`, [], {
                      optimisticThinking: { previous },
                    });
                  }}
                />
              ) : null}
              {thinkingPickerOpen ? (
                <div
                  className="runtime-model-picker runtime-model-picker--expanded"
                  role="dialog"
                  aria-label={t("runtimeChat.thinking.picker")}
                >
                  <div className="runtime-model-picker-heading">
                    <span>
                      <Brain size={15} /> {t("runtimeChat.thinking.title")}
                    </span>
                    <small>{t("runtimeChat.thinking.scope")}</small>
                  </div>
                  <label className="runtime-model-picker-select">
                    <select
                      value={pendingRuntimeThinkingLevel}
                      aria-label={t("runtimeChat.thinking.list")}
                      onChange={(event) =>
                        setPendingRuntimeThinkingLevel(event.target.value)
                      }
                    >
                      {runtimeThinkingLevels.map((level) => (
                        <option key={level} value={level}>
                          {t("runtimeChat.thinking.option", {
                            label: thinkingLevelLabel(level, t),
                            level,
                          })}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!runtimeThinkingLevels.length ? (
                    <p className="runtime-model-picker-empty">
                      {t("runtimeChat.thinking.empty")}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    className="runtime-model-picker-confirm"
                    disabled={!pendingRuntimeThinkingLevel.trim()}
                    onClick={() => {
                      const level = pendingRuntimeThinkingLevel.trim();
                      if (!level) return;
                      const previous = selectedRuntimeThinkingLevel;
                      setSelectedRuntimeThinkingLevel(level);
                      setThinkingSwitching(true);
                      setThinkingPickerOpen(false);
                      void executeRuntimeSlashCommand(
                        `/thinking ${level}`,
                        [],
                        {
                          optimisticThinking: { previous },
                        },
                      );
                    }}
                  >
                    {t("runtimeChat.thinking.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingRuntimeThinkingLevel("");
                      setThinkingPickerOpen(false);
                    }}
                  >
                    {t("runtimeChat.cancel")}
                  </button>
                </div>
              ) : null}
              {pendingCompactCommand ? (
                <div
                  className="runtime-compact-confirmation"
                  role="dialog"
                  aria-label={t("runtimeChat.compact.dialog")}
                >
                  <strong>{t("runtimeChat.compact.title")}</strong>
                  <p>{t("runtimeChat.compact.description")}</p>
                  {pendingCompactCommand.instructions ? (
                    <p>
                      {t("runtimeChat.compact.focus", {
                        instructions: pendingCompactCommand.instructions,
                      })}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      const pending = pendingCompactCommand;
                      setPendingCompactCommand(null);
                      void executeRuntimeSlashCommand(pending.rawInput, [], {
                        compactConfirmed: true,
                      });
                    }}
                  >
                    {t("runtimeChat.compact.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      chatInputRef.current?.restore(
                        pendingCompactCommand.rawInput,
                        [],
                      );
                      setPendingCompactCommand(null);
                    }}
                  >
                    {t("runtimeChat.cancel")}
                  </button>
                </div>
              ) : null}
              <RuntimeInputQueue {...inputQueue} />
              <ChatInput
                runningSendLabel={t("runtimeChat.feedback.sendSupplement")}
                ref={chatInputRef}
                isLoading={loading}
                sessionId={conversationIdRef.current}
                contextUsage={runtimeContextUsage}
                onContextUsageClick={
                  compactCommandAvailable
                    ? () => void executeRuntimeSlashCommand("/compact")
                    : undefined
                }
                readiness={
                  retiredWebRuntime
                    ? { ok: false, message: t("runtimeChat.retiredWebRuntime") }
                    : undefined
                }
                attachmentsEnabled={!retiredWebRuntime && attachmentInputs}
                allowAttachmentsWhileLoading={true}
                placeholder={t("chat.typeMessage")}
                onSubmit={(text, attachments) => {
                  if (!permissionChanging.current) void send(text, attachments);
                }}
                onAbort={() => void stop()}
                slashCommands={runtimeSlashCommands}
                toolbarExtras={
                  <>
                    <ContextFolderChip
                      contextFolder={workspace || null}
                      workspaceId={workspaceId}
                      branchActive={
                        active &&
                        (runtime.location === "local" || Boolean(workspaceId))
                      }
                      taskRunning={loading}
                      show={
                        oneWorkspaceInputs ||
                        localFileInputs ||
                        remoteWorkspaceGatewayRuntime
                      }
                      worktreeVisible={worktreeVisible}
                      onPickFolder={() => void chooseWorkspace()}
                      onClearFolder={clearWorkspace}
                      onToggleWorktree={toggleWorktreeVisible}
                      onSelectRecentWorkspace={selectRecentWorkspaceCapability}
                      onSelectRecentFolder={selectRecentWorkspace}
                    />
                    {accessControlAvailable ? (
                      <span className="runtime-permission-control">
                        <button
                          type="button"
                          className="runtime-permission-trigger"
                          aria-haspopup="menu"
                          aria-expanded={permissionMenuOpen}
                          aria-label={t("runtimeChat.permissions.manage")}
                          title={t("runtimeChat.permissions.manage")}
                          disabled={loading || permissionSaving}
                          onClick={() => setPermissionMenuOpen((open) => !open)}
                        >
                          <PermissionIcon size={16} aria-hidden="true" />
                          <span className="runtime-permission-label">
                            {accessMode === "auto"
                              ? t("runtimeChat.permissions.auto")
                              : accessMode === "analysis"
                                ? t("runtimeChat.permissions.readOnly")
                                : t("runtimeChat.permissions.fullAccess")}
                          </span>
                          <ChevronDown size={13} />
                        </button>
                        {permissionSaveFailed && (
                          <small role="status">
                            {t("runtimeChat.permissions.saveFailed")}
                          </small>
                        )}
                        {permissionMenuOpen ? (
                          <span className="runtime-permission-menu" role="menu">
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={accessMode === "analysis"}
                              onClick={() => {
                                void chooseAccessMode("analysis");
                              }}
                            >
                              <strong>
                                <ShieldX size={16} aria-hidden="true" />
                                {t("runtimeChat.permissions.readOnly")}
                              </strong>
                              <small>
                                {t("runtimeChat.permissions.readOnlyHint")}
                              </small>
                            </button>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={accessMode === "auto"}
                              onClick={() => {
                                void chooseAccessMode("auto");
                              }}
                            >
                              <strong>
                                <ShieldQuestionMark
                                  size={16}
                                  aria-hidden="true"
                                />
                                {t("runtimeChat.permissions.auto")}
                              </strong>
                              <small>
                                {t(
                                  !remoteSafeWrite
                                    ? "runtimeChat.permissions.hostReadOnlyHint"
                                    : "runtimeChat.permissions.autoHint",
                                )}
                              </small>
                            </button>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={accessMode === "full_access"}
                              disabled={!remoteFullAccess}
                              title={fullAccessUnavailableHint}
                              onClick={() => {
                                if (!remoteFullAccess) return;
                                void chooseAccessMode("full_access");
                              }}
                            >
                              <strong>
                                <ShieldCheck size={16} aria-hidden="true" />
                                {t("runtimeChat.permissions.fullAccess")}
                              </strong>
                              <small>
                                {!remoteFullAccess
                                  ? fullAccessUnavailableHint
                                  : t("runtimeChat.permissions.fullHint")}
                              </small>
                            </button>
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                    <button
                      className="chat-model-trigger runtime-chat-model-trigger"
                      ref={modelTriggerRef}
                      type="button"
                      disabled={
                        !modelCommandAvailable ||
                        modelCatalogLoading ||
                        toolbarModelSwitching
                      }
                      onClick={() => {
                        if (modelPickerOpen) {
                          setModelPickerOpen(false);
                          setModelToolbarSnapshot(null);
                        } else
                          void executeRuntimeSlashCommand("/model", [], {
                            toolbar: true,
                          });
                      }}
                      aria-label={
                        modelCatalogLoading
                          ? t("runtimeChat.model.loading")
                          : toolbarModelSwitching
                            ? t("runtimeChat.model.switching", {
                                model: toolbarRuntimeModelLabel,
                              })
                            : t("runtimeChat.model.label", {
                                model: toolbarRuntimeModelLabel,
                              })
                      }
                      title={
                        modelCatalogLoading
                          ? t("runtimeChat.model.loadingTitle")
                          : toolbarModelSwitching
                            ? t("runtimeChat.model.switchingTitle", {
                                model: toolbarRuntimeModelLabel,
                              })
                            : toolbarRuntimeModelLabel !==
                                t("runtimeChat.model.unavailable")
                              ? modelCommandAvailable
                                ? t("runtimeChat.model.switchTitle", {
                                    model: toolbarRuntimeModelLabel,
                                  })
                                : t("runtimeChat.model.label", {
                                    model: toolbarRuntimeModelLabel,
                                  })
                              : modelCommandAvailable
                                ? t("runtimeChat.model.choose")
                                : t("runtimeChat.model.noMetadata")
                      }
                    >
                      <Bot size={14} aria-hidden="true" />
                      <span className="runtime-toolbar-label">
                        {t("runtimeChat.model.title")}
                      </span>
                      <span
                        className="chat-model-name"
                        title={toolbarRuntimeModelLabel}
                      >
                        {toolbarRuntimeModelLabel}
                      </span>
                    </button>
                    {thinkingCommandAvailable ? (
                      <button
                        className="chat-model-trigger runtime-chat-model-trigger"
                        type="button"
                        disabled={thinkingControlDisabled && !modelPickerOpen}
                        onClick={() =>
                          localPi && modelCommandAvailable
                            ? void executeRuntimeSlashCommand("/model", [], {
                                toolbar: true,
                              })
                            : void executeRuntimeSlashCommand("/thinking")
                        }
                        aria-label={
                          loading
                            ? t("runtimeChat.thinking.busyLabel", {
                                level: visibleThinkingLabel,
                              })
                            : thinkingCatalogLoading
                              ? t("runtimeChat.thinking.loading")
                              : toolbarThinkingSwitching
                                ? t("runtimeChat.thinking.switching", {
                                    level: thinkingLevelLabel(
                                      toolbarThinkingLevel,
                                      t,
                                    ),
                                  })
                                : t("runtimeChat.thinking.level", {
                                    level: visibleThinkingLabel,
                                  })
                        }
                        title={
                          loading
                            ? t("runtimeChat.thinking.busyTitle")
                            : thinkingCatalogLoading
                              ? t("runtimeChat.thinking.loadingTitle")
                              : toolbarThinkingSwitching
                                ? t("runtimeChat.thinking.switchingTitle")
                                : `${thinkingPreferenceEvidence}
${thinkingEvidence}`
                        }
                      >
                        <Brain size={14} aria-hidden="true" />
                        <span className="runtime-toolbar-label">
                          {t("runtimeChat.thinking.title")}
                        </span>
                        <span className="chat-model-name">
                          {visibleThinkingLabel}
                        </span>
                      </button>
                    ) : automaticThinkingStatus ? (
                      <span
                        className="chat-model-trigger runtime-chat-model-trigger runtime-chat-thinking-readonly"
                        role="status"
                        aria-label={t("runtimeChat.thinking.level", {
                          level: visibleThinkingLabel,
                        })}
                        title={`${thinkingPreferenceEvidence}
${thinkingEvidence}`}
                      >
                        <Brain size={14} aria-hidden="true" />
                        <span className="runtime-toolbar-label">
                          {t("runtimeChat.thinking.title")}
                        </span>
                        <span className="chat-model-name">
                          {visibleThinkingLabel}
                        </span>
                      </span>
                    ) : null}
                    <TaskModeControl
                      collaborative={collaborativeMode}
                      count={
                        new Set(
                          collaborationAssignments
                            .map((item) => item.runtimeId)
                            .filter(Boolean),
                        ).size
                      }
                      busy={
                        loading || collaborationExecution?.status === "running"
                      }
                      runtimeId={runtime.id}
                      runtimes={Object.values(runtimeCatalog)
                        .filter((item) => item.enabled)
                        .map((item) => ({ id: item.id, name: item.name }))}
                      onConfigure={
                        onRequestCollaboration
                          ? () =>
                              onRequestCollaboration(
                                undefined,
                                { configureOnly: true },
                                {
                                  ...(workspaceId
                                    ? {
                                        workspaceId,
                                        name: workspace || undefined,
                                      }
                                    : {
                                        legacyPath: workspace || undefined,
                                      }),
                                },
                              )
                          : undefined
                      }
                      onSingle={onChangeToSingle}
                    />
                    {lastReportedIsolation &&
                    isolationBadge &&
                    IsolationBadgeIcon ? (
                      <span
                        className="runtime-isolation-badge"
                        title={lastReportedIsolation.summary}
                        aria-label={t("runtimeChat.isolation.boundary", {
                          level: lastReportedIsolation.level,
                        })}
                      >
                        <IsolationBadgeIcon size={13} aria-hidden="true" />
                        {isolationBadge.label}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className={`btn-ghost chat-tool-btn ${webPreviewVisible ? "chat-tool-btn-active" : ""}`}
                      onClick={() =>
                        setWebPreviewVisible((visible) => !visible)
                      }
                      title={
                        webPreviewVisible
                          ? t("runtimeChat.webPreview.hide")
                          : t("runtimeChat.webPreview.show")
                      }
                      aria-label={
                        webPreviewVisible
                          ? t("runtimeChat.webPreview.hide")
                          : t("runtimeChat.webPreview.show")
                      }
                    >
                      <Globe size={14} />
                    </button>
                  </>
                }
              />
            </div>
          </div>
        }
      >
        <div className="chat-body">
          <div
            className={`chat-messages${followingLatest ? " chat-messages--follow-latest" : ""}`}
            ref={scrollRef}
            onScroll={handleMessageScroll}
            onWheelCapture={() => {
              explicitLatestJump.current = false;
            }}
            onTouchStartCapture={() => {
              explicitLatestJump.current = false;
            }}
            onPointerDownCapture={() => {
              explicitLatestJump.current = false;
            }}
          >
            {interventionTarget
              ? (() => {
                  const targetRun = collaborationExecution?.roleRuns.find(
                    (item) =>
                      item.assignmentId === interventionTarget.assignmentId,
                  );
                  const roleContext =
                    targetRun?.error ||
                    collaborationExecution?.timeline
                      ?.filter(
                        (event) =>
                          event.assignmentId ===
                          interventionTarget.assignmentId,
                      )
                      .at(-1)?.detail ||
                    targetRun?.handoff ||
                    interventionTarget.assignment.responsibility;
                  const blocker = interventionBlocker(
                    collaborationAssignments,
                    collaborationExecution,
                    interventionTarget.assignmentId,
                  );
                  const blockerAssignment =
                    blocker &&
                    collaborationAssignments.find(
                      (assignment, index) =>
                        assignmentKey(assignment, index) ===
                        blocker.assignmentId,
                    );
                  const canContinue = Boolean(
                    !blocker &&
                    targetRun &&
                    [
                      "waiting_for_user",
                      "paused",
                      "failed",
                      "blocked",
                      "succeeded",
                    ].includes(targetRun.status),
                  );
                  const priorInstructions = (
                    collaborationExecution?.interventions || []
                  ).filter(
                    (item) =>
                      item.assignmentId === interventionTarget.assignmentId,
                  );
                  return (
                    <aside
                      className="collaboration-intervention-drawer"
                      aria-label={t("runtimeChat.collaboration.intervention")}
                    >
                      <header>
                        <div>
                          <strong>
                            {t("runtimeChat.collaboration.interveneRole", {
                              role: interventionTarget.assignment.role,
                            })}
                          </strong>
                          <span>
                            {runtimeCatalog[
                              interventionTarget.assignment.runtimeId || ""
                            ]?.name || interventionTarget.assignment.runtimeId}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            setInterventionTarget(null);
                            setInterventionAccessMode("inherit");
                          }}
                          aria-label={t(
                            "runtimeChat.collaboration.closeIntervention",
                          )}
                        >
                          ×
                        </button>
                      </header>
                      <p className="collaboration-intervention-status">
                        {t("runtimeChat.collaboration.currentStatus", {
                          status: ["running", "retrying"].includes(
                            targetRun?.status || "",
                          )
                            ? t("runtimeChat.collaboration.status.running")
                            : targetRun?.status === "blocked"
                              ? t(
                                  "runtimeChat.collaborationProgress.status.blocked",
                                )
                              : targetRun?.status === "paused"
                                ? t("runtimeChat.collaboration.status.paused")
                                : targetRun?.status === "waiting_for_user"
                                  ? t(
                                      "runtimeChat.collaboration.status.waiting",
                                    )
                                  : targetRun?.status === "succeeded"
                                    ? t(
                                        "runtimeChat.collaboration.status.handedOff",
                                      )
                                    : t(
                                        "runtimeChat.collaboration.status.pending",
                                      ),
                        })}
                      </p>
                      {blocker ? (
                        <div
                          className="collaboration-intervention-context"
                          role="status"
                        >
                          <p>
                            {t("runtimeChat.collaboration.blockedBy", {
                              role: blocker.role,
                              agent:
                                runtimeCatalog[blocker.runtimeId || ""]?.name ||
                                blocker.runtimeId ||
                                blocker.role,
                            })}
                          </p>
                          {blockerAssignment ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                openRoleDialogue(
                                  blockerAssignment,
                                  blocker.assignmentId,
                                )
                              }
                            >
                              {t("runtimeChat.collaboration.openBlocker")}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      {interventionError ? (
                        <p role="alert">{interventionError}</p>
                      ) : null}
                      {roleContext ? (
                        <div className="collaboration-intervention-context">
                          <strong>
                            {t("runtimeChat.collaborationProgress.context")}
                          </strong>
                          <p>{roleContext}</p>
                        </div>
                      ) : null}
                      {priorInstructions.length ? (
                        <ol className="collaboration-intervention-history">
                          {priorInstructions.slice(-6).map((item) => (
                            <li key={item.id}>
                              <strong>
                                {t("runtimeChat.collaboration.you", {
                                  visibility:
                                    item.visibility === "shared"
                                      ? t("runtimeChat.collaboration.shared")
                                      : t("runtimeChat.collaboration.private"),
                                })}
                              </strong>
                              <span>{item.content}</span>
                              {item.response ? (
                                <>
                                  <strong>
                                    {runtimeCatalog[
                                      interventionTarget.assignment.runtimeId ||
                                        ""
                                    ]?.name ||
                                      interventionTarget.assignment.role}
                                  </strong>
                                  <span>{item.response}</span>
                                </>
                              ) : null}
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      <textarea
                        value={interventionText}
                        onChange={(event) =>
                          setInterventionText(event.target.value)
                        }
                        placeholder={t(
                          "runtimeChat.collaboration.instructionPlaceholder",
                        )}
                        aria-label={t(
                          "runtimeChat.collaboration.instructionLabel",
                        )}
                        disabled={loading}
                      />
                      <label className="collaboration-intervention-share">
                        <input
                          type="checkbox"
                          checked={interventionShared}
                          onChange={(event) =>
                            setInterventionShared(event.target.checked)
                          }
                        />
                        {t("runtimeChat.collaboration.shareHint")}
                      </label>
                      {!interventionShared && (
                        <p className="collaboration-intervention-status">
                          {t("runtimeChat.collaboration.privateWorkspaceHint")}
                        </p>
                      )}
                      <details className="collaboration-intervention-options">
                        <summary>
                          {t("runtimeChat.collaboration.executionSettings")}
                        </summary>{" "}
                        {roleCanModify(interventionTarget.assignment) ? (
                          <label className="collaboration-intervention-access">
                            {t("runtimeChat.collaboration.rolePermission")}
                            <select
                              value={interventionAccessMode}
                              onChange={(event) =>
                                setInterventionAccessMode(
                                  event.target.value as
                                    | "inherit"
                                    | "analysis"
                                    | "full_access",
                                )
                              }
                              aria-label={t(
                                "runtimeChat.collaboration.rolePermission",
                              )}
                            >
                              <option value="inherit">
                                {t(
                                  "runtimeChat.collaboration.inheritPermission",
                                  {
                                    permission:
                                      accessMode === "auto"
                                        ? t("runtimeChat.permissions.auto")
                                        : accessMode === "full_access"
                                          ? t(
                                              "runtimeChat.permissions.fullAccess",
                                            )
                                          : t(
                                              "runtimeChat.permissions.readOnly",
                                            ),
                                  },
                                )}
                              </option>
                              <option value="analysis">
                                {t("runtimeChat.permissions.readOnly")}
                              </option>
                              <option value="full_access">
                                {t(
                                  "runtimeChat.collaboration.fullAccessOption",
                                )}
                              </option>
                            </select>
                          </label>
                        ) : null}
                        <div className="collaboration-intervention-reassign">
                          <label>
                            {t("runtimeChat.collaboration.currentAgent")}
                            <select
                              value={interventionRuntimeId}
                              onChange={(event) =>
                                setInterventionRuntimeId(event.target.value)
                              }
                              aria-label={t(
                                "runtimeChat.collaboration.reassignRole",
                              )}
                              disabled={loading}
                            >
                              {Object.values(runtimeCatalog)
                                .filter((candidate) => candidate.enabled)
                                .map((candidate) => (
                                  <option
                                    key={candidate.id}
                                    value={candidate.id}
                                  >
                                    {candidate.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="collaboration-intervention-button"
                            disabled={
                              loading ||
                              !interventionRuntimeId ||
                              interventionRuntimeId ===
                                interventionTarget.assignment.runtimeId
                            }
                            onClick={() => void reassignInterventionRole()}
                          >
                            {t("runtimeChat.collaboration.reassignRole")}
                          </button>
                        </div>
                      </details>
                      <small className="collaboration-intervention-save-hint">
                        {t("runtimeChat.collaboration.saveHint")}
                      </small>
                      <footer>
                        {["running", "retrying"].includes(
                          targetRun?.status || "",
                        ) ? (
                          <button
                            type="button"
                            className="collaboration-intervention-button"
                            onClick={() =>
                              void pauseCollaborationRole(
                                interventionTarget.assignmentId,
                              )
                            }
                          >
                            {t("runtimeChat.collaboration.pauseRole")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="collaboration-intervention-button"
                          disabled={!interventionText.trim() || loading}
                          onClick={() => void persistIntervention(false)}
                        >
                          {t("runtimeChat.collaboration.saveInstruction")}
                        </button>
                        <button
                          type="button"
                          className="collaboration-intervention-button collaboration-intervention-button--primary"
                          disabled={
                            !interventionText.trim() || !canContinue || loading
                          }
                          onClick={() => void persistIntervention(true, true)}
                        >
                          {loading
                            ? t("runtimeChat.collaboration.communicating")
                            : t("runtimeChat.collaboration.sendToAgent")}
                        </button>
                        {targetRun?.status === "succeeded" &&
                        collaborationExecution?.status === "paused" ? (
                          <button
                            type="button"
                            className="collaboration-intervention-button collaboration-intervention-button--primary"
                            disabled={loading}
                            onClick={() => void continueAfterIntervention()}
                          >
                            {t("runtimeChat.collaboration.continueTasks")}
                          </button>
                        ) : null}
                      </footer>
                      {!collaborationExecution?.brief ? (
                        <small>
                          {t("runtimeChat.collaboration.briefRequired")}
                        </small>
                      ) : null}
                    </aside>
                  );
                })()
              : null}
            {messages.length === 0 ? (
              <ChatEmptyState onSelectSuggestion={handleSuggestion} />
            ) : (
              <>
                <MessageList
                  messages={nativeMessages}
                  isLoading={loading}
                  executionStartedAt={
                    collaborationExecution?.status === "running"
                      ? (collaborationExecution.roleRuns.find(
                          (role) => role.startedAt,
                        )?.startedAt ?? null)
                      : taskRun?.status === "running"
                        ? taskRun.startedAt || null
                        : null
                  }
                  // Runtime events already provide the native thinking/tool
                  // rows. Do not add a second generic progress bubble.
                  toolProgress={null}
                  agentName={appearanceRuntime.name}
                  onAgentAvatarClick={
                    collaboration ? handleMessageAvatarClick : undefined
                  }
                  agentAvatar={agentAvatar}
                  agentColor={appearanceRuntime.color}
                  agentKind={appearanceRuntime.kind}
                  agentLocation={appearanceRuntime.location}
                  onApprove={handleNativeApprove}
                  onDeny={handleNativeDeny}
                  onClarifyResolved={handleNativeClarifyResolved}
                  onClarifySubmit={handleNativeClarifySubmit}
                  onBranchFromMessage={branchFromMessage}
                />
                <RuntimeCollaborationProposalCards
                  messages={messages}
                  runtime={runtime}
                  runtimeCatalog={runtimeCatalog}
                  collaboration={collaboration}
                  onRequestCollaboration={onRequestCollaboration}
                />
                {unavailableRuntimeArtifacts.length ? (
                  <aside
                    className="runtime-artifact-retry-panel"
                    aria-label={t("runtimeChat.artifactRetry.label")}
                  >
                    <strong>{t("runtimeChat.artifactRetry.title")}</strong>
                    <p>{t("runtimeChat.artifactRetry.description")}</p>
                    {unavailableRuntimeArtifacts.map((artifact, index) => {
                      const artifactId = artifact.id!;
                      const retrying = retryingArtifactIds[artifactId];
                      return (
                        <div
                          className="runtime-artifact-retry-item"
                          key={artifactId || `${artifact.label}-${index}`}
                        >
                          <span>
                            <b>
                              {artifact.label ||
                                t("runtimeChat.artifactRetry.unnamed")}
                            </b>
                            <small>
                              {artifactRetryFeedback[artifactId] ||
                                artifact.unavailableReason}
                            </small>
                          </span>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={retrying}
                            onClick={() =>
                              void retryRuntimeArtifact(artifactId)
                            }
                            aria-label={t(
                              "runtimeChat.artifactRetry.actionLabel",
                              {
                                name:
                                  artifact.label ||
                                  t("runtimeChat.artifactRetry.unnamed"),
                              },
                            )}
                          >
                            {retrying
                              ? t("runtimeChat.artifactRetry.syncing")
                              : t("runtimeChat.artifactRetry.retry")}
                          </button>
                        </div>
                      );
                    })}
                  </aside>
                ) : null}
              </>
            )}
          </div>
          {(workspace || workspaceId) &&
          worktreeVisible &&
          (oneWorkspaceInputs ||
            localFileInputs ||
            remoteWorkspaceGatewayRuntime) ? (
            <WorktreePanel
              folderPath={workspace || undefined}
              workspaceId={workspaceId || undefined}
              folderLabel={
                workspaceId ? t("runtimeChat.linkedProject") : undefined
              }
            />
          ) : null}
        </div>
      </ConversationWorkspace>
      {dragActive && (
        <div className="chat-drop-overlay" aria-hidden>
          <div className="chat-drop-overlay-inner">
            {t("chat.dropToAttach")}
          </div>
        </div>
      )}
    </div>
  );
}
