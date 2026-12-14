/**
 * Versioned contract for the Office Workspace pull/results bridge.
 *
 * Office owns the project bytes and final authorization. A remote Runtime may
 * queue bounded operations under a Grant, but Connect only routes them; it
 * cannot expand a scope or resolve a project path on the caller's behalf.
 */

export const OFFICE_WORKSPACE_PROTOCOL_VERSION = 1 as const;
export const OFFICE_WORKSPACE_CAPABILITY = "office-workspace-v1" as const;

export type OfficeWorkspaceScope =
  | "workspace.read"
  | "workspace.write"
  | "workspace.delete"
  | "git.read"
  | "git.write"
  | "process.execute";

export type OfficeWorkspacePermissionMode =
  | "analysis"
  | "safe_write"
  | "full_access";

export const OFFICE_WORKSPACE_SCOPES: readonly OfficeWorkspaceScope[] = [
  "workspace.read",
  "workspace.write",
  "workspace.delete",
  "git.read",
  "git.write",
  "process.execute",
];

/** Scope presets only narrow the Office Grant; they never grant from a label. */
export function officeWorkspaceScopesForPermission(
  mode: OfficeWorkspacePermissionMode,
): OfficeWorkspaceScope[] {
  switch (mode) {
    case "analysis":
      return ["workspace.read", "git.read"];
    case "safe_write":
      return ["workspace.read", "workspace.write", "git.read", "git.write"];
    case "full_access":
      return [...OFFICE_WORKSPACE_SCOPES];
  }
}

export interface OfficeWorkspaceGrant {
  schema: 1;
  grantId: string;
  providerDeviceId: string;
  consumerDeviceId: string;
  runtimeId: string;
  taskId: string;
  runId: string;
  workspaceId: string;
  permissionMode: OfficeWorkspacePermissionMode;
  scopes: OfficeWorkspaceScope[];
  createdAt: number;
  /** null is allowed only for an explicitly revoked-at-Run-end Grant. */
  expiresAt: number | null;
  maxOperationBytes: number;
  maxConcurrentExecutions: number;
  approvalPolicy: "once" | "run" | "task" | "command";
}

export function isOfficeWorkspaceGrantActive(
  grant: OfficeWorkspaceGrant,
  now = Date.now(),
): boolean {
  return grant.expiresAt === null || grant.expiresAt > now;
}

export function hasOfficeWorkspaceScope(
  grant: OfficeWorkspaceGrant,
  scope: OfficeWorkspaceScope,
): boolean {
  return grant.scopes.includes(scope);
}

export function assertOfficeWorkspaceGrantIdentity(
  grant: OfficeWorkspaceGrant,
  expected: {
    providerDeviceId: string;
    consumerDeviceId: string;
    runtimeId: string;
    taskId?: string;
    runId?: string;
    workspaceId?: string;
  },
): void {
  if (grant.providerDeviceId !== expected.providerDeviceId)
    throw new Error("Workspace Grant provider device does not match.");
  if (grant.consumerDeviceId !== expected.consumerDeviceId)
    throw new Error("Workspace Grant consumer device does not match.");
  if (grant.runtimeId !== expected.runtimeId)
    throw new Error("Workspace Grant Runtime does not match.");
  if (expected.taskId !== undefined && grant.taskId !== expected.taskId)
    throw new Error("Workspace Grant task does not match.");
  if (expected.runId !== undefined && grant.runId !== expected.runId)
    throw new Error("Workspace Grant Run does not match.");
  if (
    expected.workspaceId !== undefined &&
    grant.workspaceId !== expected.workspaceId
  )
    throw new Error("Workspace Grant project does not match.");
}

export type OfficeWorkspaceFileOperation =
  | "workspace.list"
  | "workspace.read"
  | "workspace.search"
  | "workspace.write"
  | "workspace.move"
  | "workspace.delete"
  | "workspace.deliver";

export type OfficeWorkspaceGitOperation =
  | "workspace.git.read"
  | "workspace.git.write";

export type OfficeWorkspaceProcessOperation =
  | "workspace.process.start"
  | "workspace.process.output"
  | "workspace.process.cancel"
  | "workspace.process.release";

export type OfficeWorkspaceOperation =
  | OfficeWorkspaceFileOperation
  | OfficeWorkspaceGitOperation
  | OfficeWorkspaceProcessOperation;

export interface OfficeWorkspaceEnvelope {
  protocolVersion: typeof OFFICE_WORKSPACE_PROTOCOL_VERSION;
  sessionId: string;
  grantId: string;
  requestId: string;
  idempotencyKey: string;
  sequence: number;
  operation: OfficeWorkspaceOperation;
}

export interface OfficeWorkspaceFileRequest extends OfficeWorkspaceEnvelope {
  path: string;
  destinationPath?: string;
  content?: string;
  contentChunkRef?: string;
  expectedSha256?: string;
  encoding?: "utf8" | "base64";
  query?: string;
  /** Display name the Runtime asked the desktop to show for a delivery. */
  label?: string;
  /** One-line note the Runtime attached to a delivery. */
  summary?: string;
  /** Restrict search to files whose project-relative path matches this glob. */
  glob?: string;
  /** Treat query as a JavaScript regular expression instead of a literal. */
  regex?: boolean;
  ignoreCase?: boolean;
  /** Ask for matching lines instead of only matching file entries. */
  contentMatches?: boolean;
  limit?: number;
  confirmed?: boolean;
}

export interface OfficeWorkspaceGitRequest extends OfficeWorkspaceEnvelope {
  operation: "workspace.git.read" | "workspace.git.write";
  path: string;
  args?: string[];
}

export interface OfficeWorkspaceProcessStartRequest extends OfficeWorkspaceEnvelope {
  operation: "workspace.process.start";
  cwd: string;
  command: string;
  shell?: "cmd" | "powershell" | "bash";
  executionKind: "terminal" | "test" | "build" | "git";
  timeoutMs: number;
  envAllowlist?: Record<string, string>;
}

export interface OfficeWorkspaceProcessOutputRequest extends OfficeWorkspaceEnvelope {
  operation: "workspace.process.output";
  executionId: string;
  cursor: number;
  maxBytes?: number;
}

export interface OfficeWorkspaceProcessControlRequest extends OfficeWorkspaceEnvelope {
  operation: "workspace.process.cancel" | "workspace.process.release";
  executionId: string;
}

export type OfficeWorkspaceRequest =
  | OfficeWorkspaceFileRequest
  | OfficeWorkspaceGitRequest
  | OfficeWorkspaceProcessStartRequest
  | OfficeWorkspaceProcessOutputRequest
  | OfficeWorkspaceProcessControlRequest;

export type OfficeWorkspaceResultStatus =
  | "succeeded"
  | "denied"
  | "failed"
  | "confirmation_required"
  | "cancelled";

export interface OfficeWorkspaceResult {
  protocolVersion: typeof OFFICE_WORKSPACE_PROTOCOL_VERSION;
  requestId: string;
  status: OfficeWorkspaceResultStatus;
  summary: string;
  data?: {
    path?: string;
    /** Real Office path, so the desktop can show and reopen the document. */
    absolutePath?: string;
    destinationPath?: string;
    content?: string;
    /** Set when `content` is base64 rather than UTF-8 text. */
    encoding?: "utf8" | "base64";
    name?: string;
    sha256?: string;
    bytes?: number;
    entries?: Array<{
      path: string;
      type: "file" | "directory";
      size?: number;
    }>;
    matches?: Array<{
      path: string;
      line: number;
      text: string;
    }>;
    executionId?: string;
    nextCursor?: number;
    chunks?: string;
    truncated?: boolean;
  };
  receipt?: OfficeWorkspaceExecutionReceipt;
}

export interface OfficeWorkspaceExecutionReceipt {
  executionId: string;
  grantId: string;
  runId: string;
  operationId: string;
  executedByDeviceId: string;
  workspaceId: string;
  cwdAlias: string;
  commandDigest: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number;
  signal?: string;
  stdoutSha256?: string;
  stderrSha256?: string;
  status: "running" | "passed" | "failed" | "cancelled" | "unknown";
}

/**
 * Local Office-side record of one file mutation. It stores the previous bytes in
 * a private snapshot directory so a user can inspect and roll back the change.
 */
export interface OfficeWorkspaceFileSnapshot {
  id: string;
  path: string;
  operation: "write" | "delete" | "rollback";
  bytes: number;
  createdAt: number;
  beforeSha256?: string;
  afterSha256?: string;
  grantId?: string;
  taskId?: string;
}

export interface OfficeWorkspaceRollbackResult {
  snapshotId: string;
  path: string;
  sha256?: string;
  bytes: number;
  rolledBackAt: number;
}

export interface OfficeWorkspaceCapabilities {
  protocolVersion: typeof OFFICE_WORKSPACE_PROTOCOL_VERSION;
  capability: typeof OFFICE_WORKSPACE_CAPABILITY;
  operations: OfficeWorkspaceOperation[];
  scopes: OfficeWorkspaceScope[];
  maxOperationBytes: number;
  maxConcurrentExecutions: number;
  atomicWrites: boolean;
  processExecution: boolean;
}

export const OFFICE_WORKSPACE_OPERATIONS: readonly OfficeWorkspaceOperation[] =
  [
    "workspace.list",
    "workspace.read",
    "workspace.search",
    "workspace.write",
    "workspace.move",
    "workspace.delete",
    "workspace.deliver",
    "workspace.git.read",
    "workspace.git.write",
    "workspace.process.start",
    "workspace.process.output",
    "workspace.process.cancel",
    "workspace.process.release",
  ];
