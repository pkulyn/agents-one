import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  ConversationFileRef,
  ConversationFileAction,
  ConversationFileInfo,
} from "../shared/conversation-files";
import type {
  MobileWriteRecoveryCommand,
  MobileWriteRecoveryStatus,
} from "../shared/mobile-write-recovery";
import type {
  MobileConnectionCommand,
  MobileConnectionResult,
} from "../shared/mobile-connection";
import type { AppLocale } from "../shared/i18n/types";
import type { Attachment } from "../shared/attachments";
import type { SessionModelOverride } from "../shared/model-override";
import type { DesktopSessionContinuationItem } from "../shared/session-continuation";
import type { DesktopSessionLocalError } from "../shared/session-continuation";
import type {
  MessagingPlatformsResponse,
  MessagingPlatformTestResponse,
  MessagingPlatformUpdate,
} from "../shared/messaging-platforms";
import type { ChatToolEvent } from "../shared/chat-stream";
import type { GpuPreferenceMode, GpuStatus } from "../shared/gpu";
import type {
  AgentRuntimeDefinition,
  AgentRuntimeDiagnostics,
  AgentRuntimeDeviceList,
  AgentRuntimeDraft,
  AgentRuntimeAppearance,
  AgentRuntimeProbe,
  AgentRuntimeRun,
  AgentRuntimeTaskInput,
} from "../shared/agent-runtimes";
import type {
  OfficeWorkspaceFileSnapshot,
  OfficeWorkspaceRollbackResult,
} from "../shared/office-workspace";
import type {
  RuntimeCommandCatalogSnapshot,
  RuntimeCommandProgress,
  RuntimeCommandRequest,
  RuntimeCommandResult,
  RuntimeModelOption,
} from "../shared/runtime-commands";
import type {
  CreateTaskScheduleInput,
  TaskSchedule,
  TaskScheduleRunCompletedEvent,
  TaskScheduleRunStartedEvent,
  TaskScheduleTriggerResult,
  UpdateTaskScheduleInput,
} from "../shared/task-schedules";
import type {
  QuickChatConversation,
  RuntimeConversation,
  RuntimeConversationSummary,
  SaveRuntimeConversationInput,
} from "../shared/runtime-conversations";
import type {
  AgentsOneBackupInspection,
  AgentsOneBackupResult,
  AgentsOneRestoreResult,
} from "../shared/agents-one-backup";
import type { RuntimeSkillDescriptor } from "../shared/runtime-skills";
import type { AgentRuntimeAdapterManifest } from "../shared/runtime-adapters";
import type { ConnectPairingPreview } from "../shared/agents-one-connect";
import type { TrayMenuAction, TrayMenuData } from "../shared/tray-menu";
import type { TrayCompletionData } from "../shared/tray-completion";

/**
 * Mirror of the renderer-side `CredentialPoolEntry` ambient type
 * (src/preload/index.d.ts) — preload is type-checked under
 * tsconfig.node.json which doesn't include the .d.ts. See #367.
 */
interface CredentialPoolEntry {
  id?: string;
  label?: string;
  auth_type?: "api_key" | "oauth_device_code" | string;
  priority?: number;
  source?: string;
  access_token?: string;
  refresh_token?: string;
  api_key?: string;
  base_url?: string;
  request_count?: number;
  key?: string;
}

interface GatewayStartResult {
  success: boolean;
  running: boolean;
  alreadyRunning?: boolean;
  error?: string;
  logPath?: string;
}

interface DashboardConnection {
  baseUrl: string;
  wsUrl: string;
  token: string;
  mode: "local";
  profile?: string;
  pid?: number;
  port?: number;
  logPath?: string;
  alreadyRunning?: boolean;
}

interface DashboardStatus {
  supported: boolean;
  running: boolean;
  connection?: DashboardConnection;
  error?: string;
  logPath?: string;
}

const electronAPI = {
  process: {
    platform: process.platform,
    versions: {
      chrome: process.versions.chrome,
      electron: process.versions.electron,
      node: process.versions.node,
    },
  },
};

const agentsOneAPI = {
  setTitleBarColors: (background: string, symbols: string): Promise<void> =>
    ipcRenderer.invoke("set-main-window-title-bar-colors", background, symbols),
  observeMobileComposerDefault: (
    profile: string,
    id: string | null,
  ): Promise<void> =>
    ipcRenderer.invoke("mobile-composer-default", profile, id),
  manageMobileWriteRecovery: (
    profile: string | undefined,
    command: MobileWriteRecoveryCommand,
  ): Promise<MobileWriteRecoveryStatus> =>
    ipcRenderer.invoke("mobile-write-recovery", profile, command),
  manageMobileExecutionPolicies: (
    profile: string | undefined,
    command: MobileExecutionManagementCommand,
  ): Promise<MobileExecutionManagementResult> =>
    ipcRenderer.invoke("mobile-execution-manage", profile, command),
  manageMobileConnection: (
    profile: string | undefined,
    command: MobileConnectionCommand,
  ): Promise<MobileConnectionResult> =>
    ipcRenderer.invoke("mobile-connection-manage", profile, command),
  // Installation
  checkInstall: (): Promise<{
    installed: boolean;
    configured: boolean;
    hasApiKey: boolean;
  }> => ipcRenderer.invoke("check-install"),

  verifyInstall: (): Promise<boolean> => ipcRenderer.invoke("verify-install"),

  startInstall: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("start-install"),

  // Pre-install inspection + "use an existing installation" (issue #272)
  inspectInstallTarget: (): Promise<{
    hermesHome: string;
    repoPath: string;
    state: "fresh" | "update" | "replace";
  }> => ipcRenderer.invoke("inspect-install-target"),

  discoverHermesInstallations: (): Promise<
    Array<{
      home: string;
      repoPath: string;
      pythonPath: string;
      scriptPath: string;
      source: "active-home" | "environment" | "default-home" | "path";
      valid: boolean;
      executableAvailable: boolean;
      configState: "configured" | "missing" | "invalid";
      apiState: "unknown" | "healthy" | "unreachable" | "not-running";
      version?: string;
    }>
  > => ipcRenderer.invoke("discover-hermes-installations"),

  selectHermesHome: (): Promise<string | null> =>
    ipcRenderer.invoke("select-hermes-home"),

  validateHermesHome: (dir: string): Promise<boolean> =>
    ipcRenderer.invoke("validate-hermes-home", dir),

  adoptHermesHome: (dir: string): Promise<boolean> =>
    ipcRenderer.invoke("adopt-hermes-home", dir),

  quitApp: (): Promise<void> => ipcRenderer.invoke("quit-app"),
  closeTrayComposer: (): void => ipcRenderer.send("tray-composer-close"),
  resizeTrayComposer: (height: number): void =>
    ipcRenderer.send("tray-composer-resize", height),
  startTrayRuntimeTask: (
    runtimeId: string,
    input: Pick<
      AgentRuntimeTaskInput,
      "prompt" | "attachments" | "workspaceId"
    >,
  ): Promise<AgentRuntimeRun> =>
    ipcRenderer.invoke("tray-composer-start-runtime-task", runtimeId, input),
  onTrayRuntimeConversationChanged: (
    callback: (change: { profile: string; conversationId: string }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      change: { profile: string; conversationId: string },
    ): void => callback(change);
    ipcRenderer.on("tray-runtime-conversation-changed", handler);
    return () =>
      ipcRenderer.removeListener("tray-runtime-conversation-changed", handler);
  },
  getTrayMenuData: (): Promise<TrayMenuData> =>
    ipcRenderer.invoke("tray-menu-data"),
  onTrayMenuData: (callback: (data: TrayMenuData) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      data: TrayMenuData,
    ): void => callback(data);
    ipcRenderer.on("tray-menu-data-changed", handler);
    return () => ipcRenderer.removeListener("tray-menu-data-changed", handler);
  },
  sendTrayMenuAction: (action: TrayMenuAction): void =>
    ipcRenderer.send("tray-menu-action", action),
  resizeTrayMenu: (width: number, height: number): void =>
    ipcRenderer.send("tray-menu-resize", width, height),
  getTrayCompletionData: (): Promise<TrayCompletionData | null> =>
    ipcRenderer.invoke("tray-completion-data"),
  onTrayCompletionData: (
    callback: (data: TrayCompletionData) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      data: TrayCompletionData,
    ): void => callback(data);
    ipcRenderer.on("tray-completion-data-changed", handler);
    return () =>
      ipcRenderer.removeListener("tray-completion-data-changed", handler);
  },
  openTrayCompletion: (): void => ipcRenderer.send("tray-completion-open"),
  closeTrayCompletion: (): void => ipcRenderer.send("tray-completion-close"),

  getGpuStatus: (): Promise<GpuStatus> => ipcRenderer.invoke("get-gpu-status"),

  reenableGpu: (): Promise<boolean> => ipcRenderer.invoke("reenable-gpu"),

  setGpuPreference: (mode: GpuPreferenceMode): Promise<boolean> =>
    ipcRenderer.invoke("set-gpu-preference", mode),

  relaunchApp: (): Promise<void> => ipcRenderer.invoke("relaunch-app"),

  onInstallProgress: (
    callback: (progress: {
      step: number;
      totalSteps: number;
      title: string;
      detail: string;
      log: string;
    }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: unknown,
    ): void =>
      callback(
        progress as {
          step: number;
          totalSteps: number;
          title: string;
          detail: string;
          log: string;
        },
      );
    ipcRenderer.on("install-progress", handler);
    return () => ipcRenderer.removeListener("install-progress", handler);
  },

  // Hermes engine info
  getHermesVersion: (): Promise<string | null> =>
    ipcRenderer.invoke("get-hermes-version"),
  refreshHermesVersion: (): Promise<string | null> =>
    ipcRenderer.invoke("refresh-hermes-version"),
  runHermesDoctor: (): Promise<string> =>
    ipcRenderer.invoke("run-hermes-doctor"),
  runHermesUpdate: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("run-hermes-update"),

  // OpenClaw migration

  // OAuth provider sign-in
  getLocale: (): Promise<AppLocale> => ipcRenderer.invoke("get-locale"),
  setLocale: (locale: AppLocale): Promise<AppLocale> =>
    ipcRenderer.invoke("set-locale", locale),

  // Configuration (profile-aware)
  setEnv: (key: string, value: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("set-env", key, value, profile),

  getVoiceInputConfig: (
    profile?: string,
  ): Promise<{
    enabled: boolean;
    url: string;
    hasApiKey: boolean;
    configured: boolean;
  }> => ipcRenderer.invoke("get-voice-input-config", profile),

  saveVoiceInputConfig: (
    input: {
      enabled: boolean;
      url: string;
      apiKey?: string;
      clearApiKey?: boolean;
    },
    profile?: string,
  ): Promise<{
    enabled: boolean;
    url: string;
    hasApiKey: boolean;
    configured: boolean;
  }> => ipcRenderer.invoke("save-voice-input-config", input, profile),

  testVoiceInputService: (
    input: {
      url: string;
      apiKey?: string;
    },
    profile?: string,
  ): Promise<{
    ok: boolean;
    message: string;
    version?: string;
    streamBackend?: string;
  }> => ipcRenderer.invoke("test-voice-input-service", input, profile),

  validateChatReadiness: (
    profile?: string,
  ): Promise<{
    ok: boolean;
    code?:
      | "NO_ACTIVE_MODEL"
      | "NO_PROVIDER"
      | "NO_BASE_URL"
      | "MISSING_API_KEY"
      | "GATEWAY_DOWN";
    message?: string;
    fixLocation?: "providers" | "models" | "gateway" | "setup";
    expectedEnvKey?: string;
  }> => ipcRenderer.invoke("validate-chat-readiness", profile),

  getConfigHealth: (profile?: string): Promise<unknown> =>
    ipcRenderer.invoke("get-config-health", profile),
  rerunConfigHealth: (profile?: string): Promise<unknown> =>
    ipcRenderer.invoke("rerun-config-health", profile),
  autofixConfigIssue: (
    code: string,
    profile?: string,
    context?: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke("autofix-config-issue", code, profile, context),
  getConfigFixLog: (maxEntries?: number): Promise<unknown[]> =>
    ipcRenderer.invoke("get-config-fix-log", maxEntries),

  getConfig: (key: string, profile?: string): Promise<string | null> =>
    ipcRenderer.invoke("get-config", key, profile),

  setConfig: (key: string, value: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("set-config", key, value, profile),

  getHermesHome: (profile?: string): Promise<string> =>
    ipcRenderer.invoke("get-hermes-home", profile),

  getModelConfig: (
    profile?: string,
  ): Promise<{ provider: string; model: string; baseUrl: string }> =>
    ipcRenderer.invoke("get-model-config", profile),

  setModelConfig: (
    provider: string,
    model: string,
    baseUrl: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-model-config", provider, model, baseUrl, profile),

  // Auxiliary (side-task) model routing
  getAuxiliaryConfig: (
    profile?: string,
  ): Promise<
    { task: string; provider: string; model: string; baseUrl: string }[]
  > => ipcRenderer.invoke("get-auxiliary-config", profile),

  setAuxiliaryTask: (
    task: string,
    cfg: { provider: string; model: string; baseUrl: string },
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-auxiliary-task", task, cfg, profile),

  resetAuxiliaryConfig: (profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("reset-auxiliary-config", profile),

  // Connection mode (local-only — plan D5)
  isRemoteMode: (): Promise<boolean> => ipcRenderer.invoke("is-remote-mode"),
  isRemoteOnlyMode: (): Promise<boolean> =>
    ipcRenderer.invoke("is-remote-only-mode"),
  createAgentsOneConnectPairing: (
    runtimeId: string,
    displayName: string,
  ): Promise<{
    sessionId: string;
    pairingCode: string;
    runtimeId: string;
    displayName: string;
    expiresAt: number;
    connectEndpoint: string;
    tunnelEndpoint: string;
  }> =>
    ipcRenderer.invoke(
      "agents-one-connect-create-pairing",
      runtimeId,
      displayName,
    ),
  getAgentsOneConnectPairingStatus: (
    sessionId: string,
  ): Promise<{
    sessionId: string;
    runtimeId: string;
    displayName: string;
    state: "pending" | "paired" | "expired";
    expiresAt: number;
    deviceId?: string;
  }> => ipcRenderer.invoke("agents-one-connect-pairing-status", sessionId),
  completeAgentsOneConnectPairing: (
    sessionId: string,
    draft: AgentRuntimeDraft,
  ): Promise<AgentRuntimeDefinition> =>
    ipcRenderer.invoke("agents-one-connect-complete-pairing", sessionId, draft),
  previewAgentsOneConnectPairingCode: (
    pairingCode: string,
    runtimeId?: string,
    connectEndpoint?: string,
  ): Promise<ConnectPairingPreview> =>
    ipcRenderer.invoke(
      "agents-one-connect-preview-pairing-code",
      pairingCode,
      runtimeId,
      connectEndpoint,
    ),
  completeAgentsOneConnectPairingPreview: (
    sessionId: string,
    draft: AgentRuntimeDraft,
  ): Promise<AgentRuntimeDefinition> =>
    ipcRenderer.invoke(
      "agents-one-connect-complete-pairing-preview",
      sessionId,
      draft,
    ),
  claimAgentsOneConnectPairingCode: (
    pairingCode: string,
    draft: AgentRuntimeDraft,
  ): Promise<AgentRuntimeDefinition> =>
    ipcRenderer.invoke(
      "agents-one-connect-claim-pairing-code",
      pairingCode,
      draft,
    ),
  listConnectDevices: (): Promise<AgentRuntimeDeviceList> =>
    ipcRenderer.invoke("connect-devices-list"),
  revokeConnectDevice: (deviceId: string): Promise<void> =>
    ipcRenderer.invoke("connect-device-revoke", deviceId),
  renameConnectDevice: (deviceId: string, displayName: string): Promise<void> =>
    ipcRenderer.invoke("connect-device-rename", deviceId, displayName),
  listAgentRuntimes: (): Promise<AgentRuntimeDefinition[]> =>
    ipcRenderer.invoke("list-agent-runtimes"),
  listAgentRuntimeModels: (
    runtimeId: string,
    sessionId?: string,
  ): Promise<RuntimeModelOption[]> =>
    ipcRenderer.invoke("list-agent-runtime-models", runtimeId, sessionId),
  listAgentRuntimeAdapters: (): Promise<AgentRuntimeAdapterManifest[]> =>
    ipcRenderer.invoke("list-agent-runtime-adapters"),
  detectLocalCliPaths: (): Promise<Record<string, string | null>> =>
    ipcRenderer.invoke("detect-local-cli-paths"),
  getAgentRuntimeModelContextWindow: (
    runtimeId: string,
    provider: string,
    model: string,
    profile?: string,
  ): Promise<number | null> =>
    ipcRenderer.invoke(
      "get-agent-runtime-model-context-window",
      runtimeId,
      provider,
      model,
      profile,
    ),
  saveAgentRuntime: (
    draft: AgentRuntimeDraft,
  ): Promise<AgentRuntimeDefinition> =>
    ipcRenderer.invoke("save-agent-runtime", draft),
  saveAgentRuntimeAppearance: (
    id: string,
    appearance: AgentRuntimeAppearance,
  ): Promise<AgentRuntimeDefinition> =>
    ipcRenderer.invoke("save-agent-runtime-appearance", id, appearance),
  removeAgentRuntime: (id: string): Promise<boolean> =>
    ipcRenderer.invoke("remove-agent-runtime", id),
  getOneRuntimeMemory: (id: string): Promise<string> =>
    ipcRenderer.invoke("get-one-runtime-memory", id),
  getOneAgentAgentsMd: (id: string): Promise<string> =>
    ipcRenderer.invoke("get-one-agent-agents-md", id),
  saveOneAgentAgentsMd: (id: string, content: string): Promise<void> =>
    ipcRenderer.invoke("save-one-agent-agents-md", id, content),
  selectOnePluginDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke("select-one-plugin-directory"),
  inspectOnePluginDirectory: (
    directory: string,
  ): Promise<{
    id: string;
    name: string;
    version?: string;
    directory: string;
    skillCount: number;
  }> => ipcRenderer.invoke("inspect-one-plugin-directory", directory),
  listOneProviderModels: (
    runtimeId: string,
    endpoint: string,
    apiType: string,
    bearerToken?: string,
  ): Promise<string[]> =>
    ipcRenderer.invoke(
      "list-one-provider-models",
      runtimeId,
      endpoint,
      apiType,
      bearerToken,
    ),
  setOneMcpSecrets: (
    runtimeId: string,
    serverId: string,
    values: Record<string, string>,
  ): Promise<void> =>
    ipcRenderer.invoke("set-one-mcp-secrets", runtimeId, serverId, values),
  testOneMcpServer: (
    runtimeId: string,
    serverId: string,
  ): Promise<Array<{ name: string; description: string; readOnly: boolean }>> =>
    ipcRenderer.invoke("test-one-mcp-server", runtimeId, serverId),
  saveOneRuntimeMemory: (id: string, content: string): Promise<void> =>
    ipcRenderer.invoke("save-one-runtime-memory", id, content),
  getOneProjectMemory: (
    runtimeId: string,
    workspaceId: string,
  ): Promise<string> =>
    ipcRenderer.invoke("get-one-project-memory", runtimeId, workspaceId),
  saveOneProjectMemory: (
    runtimeId: string,
    workspaceId: string,
    content: string,
  ): Promise<void> =>
    ipcRenderer.invoke(
      "save-one-project-memory",
      runtimeId,
      workspaceId,
      content,
    ),
  getAgentRuntimeCredentialStatus: (
    id: string,
  ): Promise<{
    required: boolean;
    configured: boolean;
    storage?: {
      protection: "os-protected" | "legacy-fallback" | "unavailable";
      backend: string;
      warning?: string;
      unreadable?: boolean;
    };
  }> => ipcRenderer.invoke("get-agent-runtime-credential-status", id),
  revealAgentRuntimeCredential: (
    id: string,
    providerId?: string,
  ): Promise<string> =>
    ipcRenderer.invoke("reveal-agent-runtime-credential", id, providerId),
  revealVoiceInputCredential: (profile?: string): Promise<string> =>
    ipcRenderer.invoke("reveal-voice-input-credential", profile),
  getOneProviderCredentialStatus: (
    runtimeId: string,
    providerId: string,
  ): Promise<{
    required: boolean;
    configured: boolean;
    storage?: {
      protection: "os-protected" | "legacy-fallback" | "unavailable";
      backend: string;
      warning?: string;
      unreadable?: boolean;
    };
  }> =>
    ipcRenderer.invoke(
      "get-one-provider-credential-status",
      runtimeId,
      providerId,
    ),
  getAgentRuntimeDiagnostics: (id: string): Promise<AgentRuntimeDiagnostics> =>
    ipcRenderer.invoke("get-agent-runtime-diagnostics", id),
  setAgentRuntimeBearerToken: (
    id: string,
    bearerToken: string,
    providerId?: string,
  ): Promise<{ configured: true; storage?: { warning?: string } }> =>
    ipcRenderer.invoke(
      "set-agent-runtime-bearer-token",
      id,
      bearerToken,
      providerId,
    ),
  setAgentRuntimeWorkspaceGatewayToken: (
    id: string,
    bearerToken: string,
  ): Promise<{ configured: true; storage?: { warning?: string } }> =>
    ipcRenderer.invoke(
      "set-agent-runtime-workspace-gateway-token",
      id,
      bearerToken,
    ),
  probeAgentRuntime: (id: string): Promise<AgentRuntimeProbe> =>
    ipcRenderer.invoke("probe-agent-runtime", id),
  probeAgentRuntimeDraft: (
    draft: AgentRuntimeDraft,
    bearerToken?: string,
  ): Promise<AgentRuntimeProbe> =>
    ipcRenderer.invoke("probe-agent-runtime-draft", draft, bearerToken),
  startAgentRuntimeTask: (
    runtimeId: string,
    input: AgentRuntimeTaskInput,
  ): Promise<AgentRuntimeRun> =>
    ipcRenderer.invoke("start-agent-runtime-task", runtimeId, input),
  listOfficeWorkspaceSnapshots: (
    workspace: string,
    limit?: number,
  ): Promise<OfficeWorkspaceFileSnapshot[]> =>
    ipcRenderer.invoke("list-office-workspace-snapshots", workspace, limit),
  rollbackOfficeWorkspaceSnapshot: (
    workspace: string,
    snapshotId: string,
    expectedSha256?: string,
  ): Promise<OfficeWorkspaceRollbackResult> =>
    ipcRenderer.invoke(
      "rollback-office-workspace-snapshot",
      workspace,
      snapshotId,
      expectedSha256,
    ),
  getAgentRuntimeCommandCatalog: (
    runtimeId: string,
    sessionId?: string,
  ): Promise<RuntimeCommandCatalogSnapshot> =>
    ipcRenderer.invoke(
      "get-agent-runtime-command-catalog",
      runtimeId,
      sessionId,
    ),
  executeAgentRuntimeCommand: (
    request: RuntimeCommandRequest,
  ): Promise<RuntimeCommandResult> =>
    ipcRenderer.invoke("execute-agent-runtime-command", request),
  onAgentRuntimeCommandProgress: (
    callback: (progress: RuntimeCommandProgress) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: unknown,
    ): void => callback(progress as RuntimeCommandProgress);
    ipcRenderer.on("agent-runtime-command-progress", handler);
    return () =>
      ipcRenderer.removeListener("agent-runtime-command-progress", handler);
  },
  getAgentRuntimeRun: (runId: string): Promise<AgentRuntimeRun | null> =>
    ipcRenderer.invoke("get-agent-runtime-run", runId),
  sendAgentRuntimeInput: (
    runId: string,
    text: string,
  ): Promise<"accepted" | "unsupported" | "ended"> =>
    ipcRenderer.invoke("send-agent-runtime-input", runId, text),
  cancelAgentRuntimeTask: (runId: string): Promise<boolean> =>
    ipcRenderer.invoke("cancel-agent-runtime-task", runId),
  retryAgentRuntimeArtifact: (
    runId: string,
    artifactId: string,
  ): Promise<AgentRuntimeRun | null> =>
    ipcRenderer.invoke("retry-agent-runtime-artifact", runId, artifactId),
  openAgentRuntimeArtifact: (
    runId: string,
    artifactId: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("open-agent-runtime-artifact", runId, artifactId),
  readAgentRuntimeArtifactImage: (
    runId: string,
    artifactId: string,
  ): Promise<string | null> =>
    ipcRenderer.invoke("read-agent-runtime-artifact-image", runId, artifactId),
  saveAgentRuntimeArtifact: (
    runId: string,
    artifactId: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("save-agent-runtime-artifact", runId, artifactId),
  listTaskSchedules: (profile?: string): Promise<TaskSchedule[]> =>
    ipcRenderer.invoke("list-task-schedules", profile),
  createTaskSchedule: (
    input: CreateTaskScheduleInput,
    profile?: string,
  ): Promise<TaskSchedule> =>
    ipcRenderer.invoke("create-task-schedule", input, profile),
  updateTaskSchedule: (
    id: string,
    input: UpdateTaskScheduleInput,
    profile?: string,
  ): Promise<TaskSchedule> =>
    ipcRenderer.invoke("update-task-schedule", id, input, profile),
  setTaskScheduleEnabled: (
    id: string,
    enabled: boolean,
    profile?: string,
  ): Promise<TaskSchedule> =>
    ipcRenderer.invoke("set-task-schedule-enabled", id, enabled, profile),
  triggerTaskSchedule: (
    id: string,
    profile?: string,
  ): Promise<TaskScheduleTriggerResult> =>
    ipcRenderer.invoke("trigger-task-schedule", id, profile),
  onTaskScheduleRunCompleted: (
    callback: (event: TaskScheduleRunCompletedEvent) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: TaskScheduleRunCompletedEvent,
    ): void => callback(payload);
    ipcRenderer.on("task-schedule-run-completed", handler);
    return () =>
      ipcRenderer.removeListener("task-schedule-run-completed", handler);
  },
  onTaskScheduleRunStarted: (
    callback: (event: TaskScheduleRunStartedEvent) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: TaskScheduleRunStartedEvent,
    ): void => callback(payload);
    ipcRenderer.on("task-schedule-run-started", handler);
    return () =>
      ipcRenderer.removeListener("task-schedule-run-started", handler);
  },
  deleteTaskSchedule: (id: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("delete-task-schedule", id, profile),
  getConnectionConfig: (): Promise<{
    mode: "local";
  }> => ipcRenderer.invoke("get-connection-config"),

  setConnectionConfig: (): Promise<boolean> =>
    ipcRenderer.invoke("set-connection-config"),

  setConnectionChatTransports: (): Promise<boolean> =>
    ipcRenderer.invoke("set-connection-chat-transports"),

  onConnectionConfigChanged: (
    callback: (config: { mode: "local" }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      config: unknown,
    ): void =>
      callback(
        config as {
          mode: "local";
        },
      );
    ipcRenderer.on("connection-config-changed", handler);
    return () =>
      ipcRenderer.removeListener("connection-config-changed", handler);
  },

  testRemoteConnection: (url: string, apiKey?: string): Promise<boolean> =>
    ipcRenderer.invoke("test-remote-connection", url, apiKey),

  // Chat
  sendMessage: (
    message: string,
    profile?: string,
    resumeSessionId?: string,
    history?: Array<{ role: string; content: string }>,
    attachments?: Attachment[],
    contextFolder?: string,
    runId?: string,
    modelOverride?: SessionModelOverride,
    contextWorkspaceId?: string,
  ): Promise<{ response: string; sessionId?: string }> =>
    ipcRenderer.invoke(
      "send-message",
      message,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
      runId,
      modelOverride,
      contextWorkspaceId,
    ),

  abortChat: (runId?: string): Promise<void> =>
    ipcRenderer.invoke("abort-chat", runId),

  transcribeAudio: (
    audio: Uint8Array,
    mimeType: string,
    profile?: string,
  ): Promise<string> =>
    ipcRenderer.invoke("transcribe-audio", audio, mimeType, profile),

  startStreamingTranscription: (profile?: string): Promise<string> =>
    ipcRenderer.invoke("start-streaming-transcription", profile),

  sendStreamingAudio: (sessionId: string, audio: Uint8Array): Promise<void> =>
    ipcRenderer.invoke("send-streaming-audio", sessionId, audio),

  stopStreamingTranscription: (
    sessionId: string,
    captureAudit?: {
      capturedChunks: number;
      capturedBytes: number;
      sendFailures: number;
    },
  ): Promise<void> =>
    ipcRenderer.invoke("stop-streaming-transcription", sessionId, captureAudit),

  onStreamingTranscriptionEvent: (
    callback: (event: {
      sessionId: string;
      type: "final" | "error" | "ended";
      text?: string;
      message?: string;
    }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      streamEvent: Parameters<typeof callback>[0],
    ): void => callback(streamEvent);
    ipcRenderer.on("streaming-transcription-event", handler);
    return () =>
      ipcRenderer.removeListener("streaming-transcription-event", handler);
  },

  getApiServerKeyStatus: (
    profile?: string,
  ): Promise<{ hasKey: boolean; providerId?: string; checkedAt?: number }> =>
    ipcRenderer.invoke("get-api-server-key-status", profile),

  invalidateSecretsCache: (): Promise<void> =>
    ipcRenderer.invoke("invalidate-secrets-cache"),

  generateApiServerKey: (profile?: string): Promise<{ key: string }> =>
    ipcRenderer.invoke("generate-api-server-key", profile),

  copyToClipboard: (text: string): Promise<void> =>
    ipcRenderer.invoke("copy-to-clipboard", text),

  // Media (agent-generated images / files — issue #299)
  readMediaFile: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke("read-media-file", filePath),
  saveMediaFile: (src: string, name: string): Promise<boolean> =>
    ipcRenderer.invoke("save-media-file", src, name),
  mediaFileExists: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke("media-file-exists", filePath),
  conversationFileInfo: (
    ref: ConversationFileRef,
  ): Promise<ConversationFileInfo | null> =>
    ipcRenderer.invoke("conversation-file-info", ref),
  conversationFileAction: (
    ref: ConversationFileRef,
    action: ConversationFileAction,
    labels?: Record<string, string>,
  ): Promise<boolean | string> =>
    ipcRenderer.invoke("conversation-file-action", ref, action, labels),
  showMediaMenu: (
    src: string,
    name: string,
    labels: { open: string; saveAs: string },
  ): void => {
    ipcRenderer.send("show-media-menu", src, name, labels);
  },
  showFileMenu: (
    filePath: string,
    labels: {
      open: string;
      copyPath: string;
      copyContent: string;
      reveal: string;
    },
  ): void => {
    ipcRenderer.send("show-file-menu", filePath, labels);
  },

  // Resolve the absolute filesystem path for a File coming from drag-drop
  // or the file picker.  Returns "" for blobs that have no origin path
  // (e.g. clipboard paste) — caller should stageAttachment for those.
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },

  stageAttachment: (
    sessionId: string,
    filename: string,
    base64Bytes: string,
  ): Promise<string> =>
    ipcRenderer.invoke("stage-attachment", sessionId, filename, base64Bytes),

  clearStagedAttachments: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke("clear-staged-attachments", sessionId),

  discoverProviderModels: (
    provider: string,
    baseUrl?: string,
    apiKey?: string,
    profile?: string,
  ): Promise<{
    models: string[];
    status: "ok" | "no-key" | "error" | "unsupported" | "unknown-host";
    cached: boolean;
    /** Subset of `models` flagged as free per the provider catalog
     *  (Nous Portal today). Optional — providers without pricing
     *  metadata return undefined. Issue #367. */
    freeModels?: string[];
  }> =>
    ipcRenderer.invoke(
      "discover-provider-models",
      provider,
      baseUrl,
      apiKey,
      profile,
    ),

  getModelContextWindow: (
    provider: string,
    model: string,
    baseUrl?: string,
    profile?: string,
  ): Promise<number | null> =>
    ipcRenderer.invoke(
      "get-model-context-window",
      provider,
      model,
      baseUrl,
      profile,
    ),

  onChatChunk: (
    callback: (runId: string, chunk: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      chunk: string,
    ): void => callback(runId, chunk);
    ipcRenderer.on("chat-chunk", handler);
    return () => ipcRenderer.removeListener("chat-chunk", handler);
  },

  /** Streaming reasoning / thinking tokens — separate from `onChatChunk`
   *  so the renderer can render a "thinking" bubble that grows
   *  independently of the assistant's content (#352). */
  onChatReasoningChunk: (
    callback: (runId: string, chunk: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      chunk: string,
    ): void => callback(runId, chunk);
    ipcRenderer.on("chat-reasoning-chunk", handler);
    return () => ipcRenderer.removeListener("chat-reasoning-chunk", handler);
  },

  onChatDone: (
    callback: (runId: string, sessionId?: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      sessionId?: string,
    ): void => callback(runId, sessionId);
    ipcRenderer.on("chat-done", handler);
    return () => ipcRenderer.removeListener("chat-done", handler);
  },

  onChatSessionStarted: (
    callback: (runId: string, sessionId: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      sessionId: string,
    ): void => callback(runId, sessionId);
    ipcRenderer.on("chat-session-started", handler);
    return () => ipcRenderer.removeListener("chat-session-started", handler);
  },

  onContextMenuCopyChat: (
    callback: (format: "text" | "markdown") => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      format: "text" | "markdown",
    ): void => callback(format);
    ipcRenderer.on("context-menu-copy-chat", handler);
    return () => ipcRenderer.removeListener("context-menu-copy-chat", handler);
  },

  onContextMenuSelectBubble: (
    callback: (point: { x: number; y: number }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      point: { x: number; y: number },
    ): void => callback(point);
    ipcRenderer.on("context-menu-select-bubble", handler);
    return () =>
      ipcRenderer.removeListener("context-menu-select-bubble", handler);
  },

  onChatToolProgress: (
    callback: (runId: string, tool: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      tool: string,
    ): void => callback(runId, tool);
    ipcRenderer.on("chat-tool-progress", handler);
    return () => ipcRenderer.removeListener("chat-tool-progress", handler);
  },

  onChatToolEvent: (
    callback: (runId: string, event: ChatToolEvent) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      toolEvent: ChatToolEvent,
    ): void => callback(runId, toolEvent);
    ipcRenderer.on("chat-tool-event", handler);
    return () => ipcRenderer.removeListener("chat-tool-event", handler);
  },

  onChatUsage: (
    callback: (
      runId: string,
      usage: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        cost?: number;
        rateLimitRemaining?: number;
        rateLimitReset?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
      },
    ) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      usage: unknown,
    ): void => callback(runId, usage as Parameters<typeof callback>[1]);
    ipcRenderer.on("chat-usage", handler);
    return () => ipcRenderer.removeListener("chat-usage", handler);
  },

  onChatError: (
    callback: (runId: string, error: string) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      error: string,
    ): void => callback(runId, error);
    ipcRenderer.on("chat-error", handler);
    return () => ipcRenderer.removeListener("chat-error", handler);
  },

  /** The agent asked a clarifying question mid-turn. The renderer shows an
   *  inline card and answers via `respondClarify`. */
  onClarifyRequest: (
    callback: (
      runId: string,
      req: {
        requestId: string;
        question: string;
        choices: string[];
      },
    ) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      runId: string,
      req: { requestId: string; question: string; choices: string[] },
    ): void => callback(runId, req);
    ipcRenderer.on("chat-clarify-request", handler);
    return () => ipcRenderer.removeListener("chat-clarify-request", handler);
  },

  /** Answer an inline clarify card. An empty/skip answer lets the agent proceed
   *  autonomously (the gateway treats it as "you decide"). */
  respondClarify: (requestId: string, answer: string): Promise<boolean> =>
    ipcRenderer.invoke("clarify-respond", { requestId, answer }),

  // Gateway
  startGateway: (): Promise<GatewayStartResult> =>
    ipcRenderer.invoke("start-gateway"),
  stopGateway: (): Promise<boolean> => ipcRenderer.invoke("stop-gateway"),
  restartGateway: (profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("restart-gateway", profile),
  gatewayStatus: (): Promise<boolean> => ipcRenderer.invoke("gateway-status"),
  dashboardStatus: (profile?: string): Promise<DashboardStatus> =>
    ipcRenderer.invoke("dashboard-status", profile),
  startDashboard: (profile?: string): Promise<DashboardStatus> =>
    ipcRenderer.invoke("start-dashboard", profile),
  createDashboardWorkspaceSession: (
    workspaceId: string,
    profile?: string,
    messages?: Array<{ role: "assistant" | "user"; content: string }>,
  ) =>
    ipcRenderer.invoke(
      "create-dashboard-workspace-session",
      workspaceId,
      profile,
      messages,
    ),
  setDashboardWorkspaceCwd: (
    workspaceId: string,
    sessionId: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke(
      "set-dashboard-workspace-cwd",
      workspaceId,
      sessionId,
      profile,
    ),
  stopDashboard: (profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("stop-dashboard", profile),

  // Platform toggles
  getPlatformEnabled: (profile?: string): Promise<Record<string, boolean>> =>
    ipcRenderer.invoke("get-platform-enabled", profile),
  setPlatformEnabled: (
    platform: string,
    enabled: boolean,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-platform-enabled", platform, enabled, profile),
  getMessagingPlatforms: (
    profile?: string,
  ): Promise<MessagingPlatformsResponse> =>
    ipcRenderer.invoke("get-messaging-platforms", profile),
  updateMessagingPlatform: (
    platform: string,
    update: MessagingPlatformUpdate,
    profile?: string,
  ): Promise<{ ok: boolean; platform: string }> =>
    ipcRenderer.invoke("update-messaging-platform", platform, update, profile),
  testMessagingPlatform: (
    platform: string,
    profile?: string,
  ): Promise<MessagingPlatformTestResponse> =>
    ipcRenderer.invoke("test-messaging-platform", platform, profile),

  // Sessions
  listSessions: (
    limit?: number,
    offset?: number,
  ): Promise<
    Array<{
      id: string;
      source: string;
      startedAt: number;
      endedAt: number | null;
      messageCount: number;
      model: string;
      title: string | null;
      preview: string;
    }>
  > => ipcRenderer.invoke("list-sessions", limit, offset),

  getSessionMessages: (
    sessionId: string,
  ): Promise<
    Array<{
      id: number;
      role: "user" | "assistant";
      content: string;
      timestamp: number;
      attachments?: Attachment[];
    }>
  > => ipcRenderer.invoke("get-session-messages", sessionId),

  recordSessionContinuation: (
    sessionId: string,
    items: DesktopSessionContinuationItem[],
  ): Promise<boolean> =>
    ipcRenderer.invoke("record-session-continuation", sessionId, items),

  recordSessionLocalError: (
    sessionId: string,
    error: DesktopSessionLocalError,
  ): Promise<boolean> =>
    ipcRenderer.invoke("record-session-local-error", sessionId, error),

  getSessionContextFolder: (sessionId: string): Promise<string | null> =>
    ipcRenderer.invoke("get-session-context-folder", sessionId),
  getSessionContextWorkspace: (sessionId: string) =>
    ipcRenderer.invoke("get-session-context-workspace", sessionId),

  setSessionContextFolder: (
    sessionId: string,
    folder: string | null,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-session-context-folder", sessionId, folder),
  setSessionContextWorkspace: (
    sessionId: string,
    workspace: { workspaceId: string; name: string } | null,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-session-context-workspace", sessionId, workspace),

  listRecentSessionContextFolders: (limit?: number): Promise<string[]> =>
    ipcRenderer.invoke("list-recent-session-context-folders", limit),
  listRecentSessionContextWorkspaces: (
    limit?: number,
  ): Promise<Array<{ workspaceId: string; name: string }>> =>
    ipcRenderer.invoke("list-recent-session-context-workspaces", limit),

  getSessionModelOverride: (
    sessionId: string,
  ): Promise<SessionModelOverride | null> =>
    ipcRenderer.invoke("get-session-model-override", sessionId),

  setSessionModelOverride: (
    sessionId: string,
    override: SessionModelOverride | null,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-session-model-override", sessionId, override),

  // Profiles
  listProfiles: (): Promise<
    Array<{
      id: string;
      name: string;
      path: string;
      isDefault: boolean;
      isActive: boolean;
      model: string;
      provider: string;
      hasEnv: boolean;
      hasSoul: boolean;
      skillCount: number;
      gatewayRunning: boolean;
      color?: string;
      avatar?: string | null;
    }>
  > => ipcRenderer.invoke("list-profiles"),

  createProfile: (
    name: string,
    cloneFrom: string | null,
  ): Promise<{ success: boolean; error?: string; id?: string }> =>
    ipcRenderer.invoke("create-profile", name, cloneFrom),

  deleteProfile: (
    name: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("delete-profile", name),

  setActiveProfile: (name: string): Promise<boolean> =>
    ipcRenderer.invoke("set-active-profile", name),

  setProfileColor: (
    name: string,
    color: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("set-profile-color", name, color),

  setProfileName: (
    id: string,
    name: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("set-profile-name", id, name),

  setProfileAvatar: (
    name: string,
    dataUrl: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("set-profile-avatar", name, dataUrl),

  removeProfileAvatar: (
    name: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("remove-profile-avatar", name),

  // Memory
  readMemory: (
    profile?: string,
  ): Promise<{
    memory: { content: string; exists: boolean; lastModified: number | null };
    user: { content: string; exists: boolean; lastModified: number | null };
    stats: { totalSessions: number; totalMessages: number };
  }> => ipcRenderer.invoke("read-memory", profile),

  addMemoryEntry: (
    content: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("add-memory-entry", content, profile),
  updateMemoryEntry: (
    index: number,
    content: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("update-memory-entry", index, content, profile),
  removeMemoryEntry: (index: number, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("remove-memory-entry", index, profile),
  writeUserProfile: (
    content: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("write-user-profile", content, profile),

  // Soul
  readSoul: (profile?: string): Promise<string> =>
    ipcRenderer.invoke("read-soul", profile),
  writeSoul: (content: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("write-soul", content, profile),
  resetSoul: (profile?: string): Promise<string> =>
    ipcRenderer.invoke("reset-soul", profile),

  // Tools
  getToolsets: (
    profile?: string,
  ): Promise<
    Array<{ key: string; label: string; description: string; enabled: boolean }>
  > => ipcRenderer.invoke("get-toolsets", profile),
  setToolsetEnabled: (
    key: string,
    enabled: boolean,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-toolset-enabled", key, enabled, profile),

  // Skills
  listInstalledSkills: (
    profile?: string,
  ): Promise<
    Array<{ name: string; category: string; description: string; path: string }>
  > => ipcRenderer.invoke("list-installed-skills", profile),
  listBundledSkills: (): Promise<
    Array<{
      name: string;
      description: string;
      category: string;
      source: string;
      installed: boolean;
    }>
  > => ipcRenderer.invoke("list-bundled-skills"),
  getSkillContent: (skillPath: string): Promise<string> =>
    ipcRenderer.invoke("get-skill-content", skillPath),
  installSkill: (
    identifier: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("install-skill", identifier, profile),
  uninstallSkill: (
    name: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("uninstall-skill", name, profile),

  // Session cache (fast local cache with generated titles)
  listCachedSessions: (
    limit?: number,
    offset?: number,
  ): Promise<
    Array<{
      id: string;
      title: string;
      startedAt: number;
      source: string;
      messageCount: number;
      model: string;
      contextFolder: string | null;
    }>
  > => ipcRenderer.invoke("list-cached-sessions", limit, offset),

  syncSessionCache: (): Promise<
    Array<{
      id: string;
      title: string;
      startedAt: number;
      source: string;
      messageCount: number;
      model: string;
      contextFolder: string | null;
    }>
  > => ipcRenderer.invoke("sync-session-cache"),

  updateSessionTitle: (sessionId: string, title: string): Promise<void> =>
    ipcRenderer.invoke("update-session-title", sessionId, title),
  deleteSession: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke("delete-session", sessionId),
  deleteSessions: (
    sessionIds: string[],
  ): Promise<{ requested: number; deleted: number }> =>
    ipcRenderer.invoke("delete-sessions", sessionIds),

  saveTaskCollaboration: (
    input: import("../shared/task-collaboration").SaveTaskCollaborationInput,
    profile?: string,
  ): Promise<import("../shared/task-collaboration").TaskCollaborationRecord> =>
    ipcRenderer.invoke("save-task-collaboration", input, profile),
  getTaskCollaboration: (
    taskId: string,
    profile?: string,
  ): Promise<
    import("../shared/task-collaboration").TaskCollaborationRecord | null
  > => ipcRenderer.invoke("get-task-collaboration", taskId, profile),
  linkTaskCollaboration: (
    input: import("../shared/task-collaboration").LinkTaskCollaborationInput,
    profile?: string,
  ): Promise<import("../shared/task-collaboration").TaskCollaborationRecord> =>
    ipcRenderer.invoke("link-task-collaboration", input, profile),
  updateTaskCollaborationExecution: (
    input: import("../shared/task-collaboration").UpdateTaskCollaborationExecutionInput,
    profile?: string,
  ): Promise<import("../shared/task-collaboration").TaskCollaborationRecord> =>
    ipcRenderer.invoke("update-task-collaboration-execution", input, profile),
  listTaskCollaborations: (
    profile?: string,
  ): Promise<
    import("../shared/task-collaboration").TaskCollaborationRecord[]
  > => ipcRenderer.invoke("list-task-collaborations", profile),

  listRuntimeConversations: (
    profile?: string,
    limit?: number,
    offset?: number,
  ): Promise<RuntimeConversationSummary[]> =>
    ipcRenderer.invoke("list-runtime-conversations", profile, limit, offset),
  getRuntimeConversation: (
    id: string,
    profile?: string,
  ): Promise<RuntimeConversation | null> =>
    ipcRenderer.invoke("get-runtime-conversation", id, profile),
  setRuntimeConversationAccessMode: (
    id: string,
    mode: NonNullable<RuntimeConversation["accessMode"]>,
    revision: string,
    profile?: string,
  ): Promise<RuntimeConversation> =>
    ipcRenderer.invoke(
      "set-runtime-conversation-access-mode",
      id,
      mode,
      revision,
      profile,
    ),
  setRuntimeConversationModelChoice: (
    id: string,
    model: string,
    revision: string,
    profile?: string,
  ): Promise<RuntimeConversation> =>
    ipcRenderer.invoke(
      "set-runtime-conversation-model-choice",
      id,
      model,
      revision,
      profile,
    ),
  onAgentRuntimeRunUpdated: (
    callback: (run: import("../shared/agent-runtimes").AgentRuntimeRun) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      run: import("../shared/agent-runtimes").AgentRuntimeRun,
    ): void => callback(run);
    ipcRenderer.on("agent-runtime-run-updated", listener);
    return () => {
      ipcRenderer.removeListener("agent-runtime-run-updated", listener);
    };
  },
  onRuntimeConversationChanged: (
    callback: (
      change: import("../shared/runtime-conversations").RuntimeConversationChange,
    ) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      change: import("../shared/runtime-conversations").RuntimeConversationChange,
    ): void => callback(change);
    ipcRenderer.on("runtime-conversation-changed", listener);
    return () => {
      ipcRenderer.removeListener("runtime-conversation-changed", listener);
    };
  },
  saveRuntimeConversation: (
    input: SaveRuntimeConversationInput,
  ): Promise<RuntimeConversation> =>
    ipcRenderer.invoke("save-runtime-conversation", input),
  updateRuntimeConversationTitle: (
    id: string,
    title: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("update-runtime-conversation-title", id, title, profile),
  deleteRuntimeConversation: (id: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("delete-runtime-conversation", id, profile),
  forkRuntimeConversation: (
    parentId: string,
    input: {
      id: string;
      forkedFromMessageId?: string;
      branchLabel?: string;
      branchSummary?: string;
      implementation?: boolean;
      worktreeId?: string;
    },
    profile?: string,
  ): Promise<RuntimeConversation> =>
    ipcRenderer.invoke("fork-runtime-conversation", parentId, input, profile),
  listRuntimeSkills: (runtimeId?: string): Promise<RuntimeSkillDescriptor[]> =>
    ipcRenderer.invoke("list-runtime-skills", runtimeId),
  importOneSkill: (
    runtimeId: string,
    skillId: string,
  ): Promise<{ id: string; name: string }> =>
    ipcRenderer.invoke("import-one-skill", runtimeId, skillId),
  removeOneSkill: (runtimeId: string, name: string): Promise<void> =>
    ipcRenderer.invoke("remove-one-skill", runtimeId, name),
  listQuickChats: (profile?: string): Promise<QuickChatConversation[]> =>
    ipcRenderer.invoke("list-quick-chats", profile),
  saveQuickChats: (
    chats: QuickChatConversation[],
    profile?: string,
  ): Promise<QuickChatConversation[]> =>
    ipcRenderer.invoke("save-quick-chats", chats, profile),

  // Session search
  searchSessions: (
    query: string,
    limit?: number,
  ): Promise<
    Array<{
      sessionId: string;
      title: string | null;
      startedAt: number;
      source: string;
      messageCount: number;
      model: string;
      snippet: string;
    }>
  > => ipcRenderer.invoke("search-sessions", query, limit),

  // Credential Pool (profile-aware: reads/writes the named profile's
  // auth.json; defaults to the currently active profile when omitted)
  //
  // Pool entries follow the upstream engine schema (issue #367) —
  // `access_token` for the secret, `auth_type` to distinguish OAuth
  // from API key, plus `id`/`priority`/`source` for rotation.
  setCredentialPool: (
    provider: string,
    entries: Array<CredentialPoolEntry>,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("set-credential-pool", provider, entries, profile),
  // Add a manually-typed key as a properly-shaped pool entry. Returns
  // a completion flag without returning stored credentials.
  addCredentialPoolEntry: (
    provider: string,
    apiKey: string,
    label: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke(
      "add-credential-pool-entry",
      provider,
      apiKey,
      label,
      profile,
    ),

  // Models
  listModels: (): Promise<
    Array<{
      id: string;
      name: string;
      provider: string;
      model: string;
      baseUrl: string;
      providerLabel?: string;
      createdAt: number;
    }>
  > => ipcRenderer.invoke("list-models"),

  addModel: (
    name: string,
    provider: string,
    model: string,
    baseUrl: string,
    contextLength?: number,
    providerLabel?: string,
  ): Promise<{
    id: string;
    name: string;
    provider: string;
    model: string;
    baseUrl: string;
    contextLength?: number;
    providerLabel?: string;
    createdAt: number;
  }> =>
    ipcRenderer.invoke(
      "add-model",
      name,
      provider,
      model,
      baseUrl,
      contextLength,
      providerLabel,
    ),

  removeModel: (id: string): Promise<boolean> =>
    ipcRenderer.invoke("remove-model", id),

  updateModel: (
    id: string,
    fields: Record<string, string>,
    contextLength?: number | null,
  ): Promise<boolean> =>
    ipcRenderer.invoke("update-model", id, fields, contextLength),

  onModelLibraryChanged: (callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipcRenderer.on("model-library-changed", handler);
    return () => ipcRenderer.removeListener("model-library-changed", handler);
  },

  // Claw3D
  claw3dStatus: (): Promise<{
    cloned: boolean;
    installed: boolean;
    devServerRunning: boolean;
    adapterRunning: boolean;
    port: number;
    portInUse: boolean;
    wsUrl: string;
    running: boolean;
    error: string;
  }> => ipcRenderer.invoke("claw3d-status"),

  claw3dSetup: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("claw3d-setup"),

  onClaw3dSetupProgress: (
    callback: (progress: {
      step: number;
      totalSteps: number;
      title: string;
      detail: string;
      log: string;
    }) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: unknown,
    ): void =>
      callback(
        progress as {
          step: number;
          totalSteps: number;
          title: string;
          detail: string;
          log: string;
        },
      );
    ipcRenderer.on("claw3d-setup-progress", handler);
    return () => ipcRenderer.removeListener("claw3d-setup-progress", handler);
  },

  claw3dGetPort: (): Promise<number> => ipcRenderer.invoke("claw3d-get-port"),
  claw3dSetPort: (port: number): Promise<boolean> =>
    ipcRenderer.invoke("claw3d-set-port", port),
  claw3dGetWsUrl: (): Promise<string> =>
    ipcRenderer.invoke("claw3d-get-ws-url"),
  claw3dSetWsUrl: (url: string): Promise<boolean> =>
    ipcRenderer.invoke("claw3d-set-ws-url", url),

  claw3dStartAll: (
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("claw3d-start-all", profile),
  claw3dStopAll: (): Promise<boolean> => ipcRenderer.invoke("claw3d-stop-all"),
  claw3dGetLogs: (): Promise<string> => ipcRenderer.invoke("claw3d-get-logs"),

  claw3dStartDev: (): Promise<boolean> =>
    ipcRenderer.invoke("claw3d-start-dev"),
  claw3dStopDev: (): Promise<boolean> => ipcRenderer.invoke("claw3d-stop-dev"),
  claw3dStartAdapter: (): Promise<boolean> =>
    ipcRenderer.invoke("claw3d-start-adapter"),
  claw3dStopAdapter: (): Promise<boolean> =>
    ipcRenderer.invoke("claw3d-stop-adapter"),

  // Updates
  checkForUpdates: (): Promise<string | null> =>
    ipcRenderer.invoke("check-for-updates"),
  downloadUpdate: (): Promise<boolean> => ipcRenderer.invoke("download-update"),
  installUpdate: (): Promise<void> => ipcRenderer.invoke("install-update"),
  getAppVersion: (): Promise<string> => ipcRenderer.invoke("get-app-version"),
  getDesktopUpdatePolicy: (): Promise<{
    enabled: boolean;
    reason: "development" | "portable" | "unsigned-build" | null;
  }> => ipcRenderer.invoke("get-desktop-update-policy"),
  getAutoUpgradeEnabled: (): Promise<boolean> =>
    ipcRenderer.invoke("get-auto-upgrade-enabled"),
  setAutoUpgradeEnabled: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke("set-auto-upgrade-enabled", enabled),

  onUpdateAvailable: (
    callback: (info: { version: string; releaseNotes: string }) => void,
  ): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: unknown): void =>
      callback(info as { version: string; releaseNotes: string });
    ipcRenderer.on("update-available", handler);
    return () => ipcRenderer.removeListener("update-available", handler);
  },

  onUpdateDownloadProgress: (
    callback: (info: { percent: number }) => void,
  ): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: unknown): void =>
      callback(info as { percent: number });
    ipcRenderer.on("update-download-progress", handler);
    return () =>
      ipcRenderer.removeListener("update-download-progress", handler);
  },

  onUpdateDownloaded: (callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipcRenderer.on("update-downloaded", handler);
    return () => ipcRenderer.removeListener("update-downloaded", handler);
  },

  onUpdateError: (callback: (message: string) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      message: unknown,
    ): void => callback(String(message));
    ipcRenderer.on("update-error", handler);
    return () => ipcRenderer.removeListener("update-error", handler);
  },

  // Menu events (from native menu bar)
  onMenuNewChat: (callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipcRenderer.on("menu-new-chat", handler);
    return () => ipcRenderer.removeListener("menu-new-chat", handler);
  },

  onMenuSearchSessions: (callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipcRenderer.on("menu-search-sessions", handler);
    return () => ipcRenderer.removeListener("menu-search-sessions", handler);
  },

  onTrayOpenTask: (callback: (sessionId: string) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      sessionId: unknown,
    ): void => {
      if (typeof sessionId === "string" && sessionId) callback(sessionId);
    };
    ipcRenderer.on("tray-open-task", handler);
    return () => ipcRenderer.removeListener("tray-open-task", handler);
  },

  // Cron Jobs
  listCronJobs: (
    includeDisabled?: boolean,
    profile?: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      schedule: string;
      prompt: string;
      state: "active" | "paused" | "completed";
      enabled: boolean;
      next_run_at: string | null;
      last_run_at: string | null;
      last_status: string | null;
      last_error: string | null;
      repeat: { times: number | null; completed: number } | null;
      deliver: string[];
      skills: string[];
      script: string | null;
    }>
  > => ipcRenderer.invoke("list-cron-jobs", includeDisabled, profile),

  createCronJob: (
    schedule: string,
    prompt?: string,
    name?: string,
    deliver?: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke(
      "create-cron-job",
      schedule,
      prompt,
      name,
      deliver,
      profile,
    ),

  removeCronJob: (
    jobId: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("remove-cron-job", jobId, profile),

  pauseCronJob: (
    jobId: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("pause-cron-job", jobId, profile),

  resumeCronJob: (
    jobId: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("resume-cron-job", jobId, profile),

  triggerCronJob: (
    jobId: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("trigger-cron-job", jobId, profile),

  selectFolder: (options?: {
    title?: string;
    buttonLabel?: string;
  }): Promise<string | null> => ipcRenderer.invoke("select-folder", options),
  createProjectFolder: (): Promise<string | null> =>
    ipcRenderer.invoke("create-project-folder"),
  listProjectFolders: () => ipcRenderer.invoke("list-project-folders"),
  listProjectWorkspaces: () => ipcRenderer.invoke("list-project-workspaces"),
  registerProjectFolder: (folderPath: string) =>
    ipcRenderer.invoke("register-project-folder", folderPath),
  registerProjectWorkspace: (folderPath: string) =>
    ipcRenderer.invoke("register-project-workspace", folderPath),
  updateProjectFolder: (
    input: import("../shared/project-folders").UpdateProjectFolderInput,
  ) => ipcRenderer.invoke("update-project-folder", input),
  updateProjectWorkspace: (
    input: Pick<
      import("../shared/project-folders").UpdateProjectFolderInput,
      "id" | "name" | "pinned"
    >,
  ) => ipcRenderer.invoke("update-project-workspace", input),
  removeProjectFolder: (
    folderPath: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("remove-project-folder", folderPath, profile),
  removeProjectWorkspace: (
    workspaceId: string,
    profile?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("remove-project-workspace", workspaceId, profile),
  listArchivedItems: (profile?: string) =>
    ipcRenderer.invoke("list-archived-items", profile),
  archiveItem: (
    input: import("../shared/archives").ArchiveItemInput,
    profile?: string,
  ) => ipcRenderer.invoke("archive-item", input, profile),
  archiveProjectWorkspace: (workspaceId: string, profile?: string) =>
    ipcRenderer.invoke("archive-project-workspace", workspaceId, profile),
  restoreArchivedItem: (id: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("restore-archived-item", id, profile),
  deleteArchivedItem: (id: string, profile?: string): Promise<boolean> =>
    ipcRenderer.invoke("delete-archived-item", id, profile),
  prepareProjectContext: (folderPath: string): Promise<Attachment | null> =>
    ipcRenderer.invoke("prepare-project-context", folderPath),
  prepareProjectWorkspaceContext: (
    workspaceId: string,
  ): Promise<Attachment | null> =>
    ipcRenderer.invoke("prepare-project-workspace-context", workspaceId),
  readDirectory: (
    dirPath: string,
  ): Promise<{ name: string; isDirectory: boolean }[] | null> =>
    ipcRenderer.invoke("read-directory", dirPath),
  readProjectBranch: (
    workspaceId: string,
    folderPath: string,
  ): Promise<{ name: string; dirty: boolean; detached: boolean } | null> =>
    ipcRenderer.invoke("read-project-branch", workspaceId, folderPath),
  readWorkspaceDirectory: (
    workspaceId: string,
    relativePath = "",
  ): Promise<{ name: string; isDirectory: boolean }[] | null> =>
    ipcRenderer.invoke("read-workspace-directory", workspaceId, relativePath),
  readWorkspaceFile: (
    workspaceId: string,
    relativePath: string,
    maxBytes?: number,
  ): Promise<{ content: string; truncated: boolean } | null> =>
    ipcRenderer.invoke(
      "read-workspace-file",
      workspaceId,
      relativePath,
      maxBytes,
    ),
  readWorkspaceDocument: (
    workspaceId: string,
    relativePath: string,
  ): Promise<
    import("../shared/workspace-document-preview").WorkspaceDocumentRead
  > => ipcRenderer.invoke("read-workspace-document", workspaceId, relativePath),
  readWorkspaceImage: (
    workspaceId: string,
    relativePath: string,
  ): Promise<string | null> =>
    ipcRenderer.invoke("read-workspace-image", workspaceId, relativePath),
  openWorkspaceFile: (
    workspaceId: string,
    relativePath: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("open-workspace-file", workspaceId, relativePath),
  openProjectWorkspace: (workspaceId: string): Promise<boolean> =>
    ipcRenderer.invoke("open-project-workspace", workspaceId),
  openWorkspaceTerminal: (workspaceId: string): Promise<boolean> =>
    ipcRenderer.invoke("open-workspace-terminal", workspaceId),
  readFile: (
    filePath: string,
    maxBytes?: number,
  ): Promise<{ content: string; truncated: boolean } | null> =>
    ipcRenderer.invoke("read-file", filePath, maxBytes),
  openFileInEditor: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke("open-file-in-editor", filePath),
  openTerminal: (dirPath: string): Promise<boolean> =>
    ipcRenderer.invoke("open-terminal", dirPath),
  readImageFile: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke("read-image-file", filePath),
  // Shell
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke("open-external", url),

  // Agents One backup / restore
  exportAgentsOneBackup: (): Promise<AgentsOneBackupResult> =>
    ipcRenderer.invoke("export-agents-one-backup"),
  inspectAgentsOneBackup: (
    archivePath: string,
  ): Promise<AgentsOneBackupInspection> =>
    ipcRenderer.invoke("inspect-agents-one-backup", archivePath),
  restoreAgentsOneBackup: (
    archivePath: string,
  ): Promise<AgentsOneRestoreResult> =>
    ipcRenderer.invoke("restore-agents-one-backup", archivePath),

  // Debug dump
  runHermesDump: (): Promise<string> => ipcRenderer.invoke("run-hermes-dump"),

  // Memory providers
  discoverMemoryProviders: (
    profile?: string,
  ): Promise<
    Array<{
      name: string;
      description: string;
      installed: boolean;
      active: boolean;
      envVars: string[];
    }>
  > => ipcRenderer.invoke("discover-memory-providers", profile),

  // MCP servers
  listMcpServers: (
    profile?: string,
  ): Promise<
    Array<{
      name: string;
      type: "http" | "stdio" | "unknown";
      transport: "http" | "stdio" | "unknown";
      enabled: boolean;
      detail: string;
      url?: string;
      command?: string;
      args: string[];
      env: Record<string, string>;
      auth?: string;
      tools?: unknown;
    }>
  > => ipcRenderer.invoke("list-mcp-servers", profile),
  addMcpServer: (
    input: {
      name: string;
      type: "http" | "stdio";
      url?: string;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      auth?: string;
    },
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("add-mcp-server", input, profile),
  removeMcpServer: (
    name: string,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("remove-mcp-server", name, profile),
  setMcpServerEnabled: (
    name: string,
    enabled: boolean,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("set-mcp-server-enabled", name, enabled, profile),
  testMcpServer: (
    name: string,
    profile?: string,
  ): Promise<{
    success: boolean;
    error?: string;
    tools?: Array<{ name: string; description: string }>;
  }> => ipcRenderer.invoke("test-mcp-server", name, profile),
  listMcpCatalog: (
    profile?: string,
  ): Promise<{
    entries: Array<{
      name: string;
      description: string;
      source: string;
      transport: "http" | "stdio" | "unknown";
      authType: string;
      requiredEnv: Array<{ name: string; prompt: string; required: boolean }>;
      needsInstall: boolean;
      installed: boolean;
      enabled: boolean;
    }>;
    diagnostics: unknown[];
    error?: string;
  }> => ipcRenderer.invoke("list-mcp-catalog", profile),
  installMcpCatalogEntry: (
    name: string,
    env?: Record<string, string>,
    profile?: string,
  ): Promise<{
    success: boolean;
    error?: string;
    background?: boolean;
    action?: string;
  }> => ipcRenderer.invoke("install-mcp-catalog-entry", name, env, profile),

  // Discover marketplace (community registry)
  fetchRegistry: (force?: boolean) =>
    ipcRenderer.invoke("registry-fetch", force),
  fetchModelRegistry: (force?: boolean) =>
    ipcRenderer.invoke("registry-fetch-models", force),
  listInstalledRegistry: (profile?: string) =>
    ipcRenderer.invoke("registry-list-installed", profile),
  fetchRegistryDetail: (kind: string, item: unknown) =>
    ipcRenderer.invoke("registry-detail", kind, item),
  installRegistryItem: (
    kind: string,
    item: unknown,
    profile?: string,
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("registry-install", kind, item, profile),

  // Agents One diagnostic log viewer
  readDiagnostics: (
    logFile?: string,
    lines?: number,
  ): Promise<{ content: string; path: string }> =>
    ipcRenderer.invoke("read-agents-one-diagnostics", logFile, lines),
};

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("electron", electronAPI);
    contextBridge.exposeInMainWorld("agentsOneAPI", agentsOneAPI);
    // Compatibility alias for older automation and renderer bundles. New
    // consumers must use `agentsOneAPI`; remove this after a migration window.
    contextBridge.exposeInMainWorld("hermesAPI", agentsOneAPI);
  } catch (error) {
    console.error(error);
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI;
  // @ts-ignore (define in dts)
  window.agentsOneAPI = agentsOneAPI;
  // @ts-ignore (legacy compatibility alias; defined in dts)
  window.hermesAPI = agentsOneAPI;
}
import type {
  MobileExecutionManagementCommand,
  MobileExecutionManagementResult,
} from "../shared/mobile-execution-management";
