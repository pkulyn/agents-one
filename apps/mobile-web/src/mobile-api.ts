import {
  assertMobileSchema,
  mobileProtocolCompatible,
  validateMobileBody,
  type MOBILE_ENUMS,
} from "../../../src/shared/mobile-control";

const BASE = "/mobile-web/api/v1";
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
type Enum<K extends keyof typeof MOBILE_ENUMS> =
  (typeof MOBILE_ENUMS)[K][number];

export interface Owner {
  ownerId: string;
  spaceId: string;
  label: string;
  platform?: "windows" | "mac" | "linux";
}

const sessionStates = [
  "unpaired",
  "pending",
  "approved",
  "active",
  "rejected",
  "expired",
] as const;
export interface Session {
  state: (typeof sessionStates)[number];
  csrfToken?: string;
  receiptScope?: string;
  verificationPhrase?: string;
  expiresAt?: string;
  owner?: Owner;
  scopes?: string[];
}
export type ActiveSession = Session & {
  state: "active";
  owner: Owner;
  csrfToken: string;
};
export interface Bootstrap {
  protocolVersion: string;
  dataEpoch: string;
  ownerSpace: Owner & {
    online: boolean;
    executionAvailable: boolean;
    dataEpoch: string;
  };
  capabilities: Enum<"Scope">[];
  protocolFeatures?: string[];
  limits: {
    maxPageSize: number;
    maxTextCharacters: number;
    maxRequestBytes: number;
  };
}
export interface Runtime {
  id: string;
  name: string;
  healthy: boolean;
  kind?: string;
  preferred?: boolean;
  category?: "local" | "web" | "remote";
  avatar?: string | null;
  color?: string;
  model?: string | null;
  allowedActions: ("read" | "create" | "advance" | "cancel")[];
}
interface RuntimeAvatar {
  id: string;
  runtimeId: string;
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  sizeBytes: number;
  base64: string;
}
export interface Project {
  id: string;
  name: string;
  allowedExecutionPolicyIds: string[];
}
export interface Policy {
  id: string;
  runtimeId: string;
  projectId?: string | null;
  mode:
    | "inspect"
    | "project_write"
    | "desktop_analysis"
    | "desktop_execute"
    | "desktop_auto"
    | "desktop_full_access";
  enforced: boolean;
  allowedActions: ("create" | "advance" | "trigger")[];
}
export interface Conversation {
  id: string;
  title: string;
  sourceKind: Enum<"ConversationSource">;
  projectId?: string | null;
  runtimeId: string;
  revision: string;
  activeRunIds: string[];
  model?: string | null;
  accessMode?: "auto" | "analysis" | "full_access" | null;
  accessModePolicyIds?: string[];
  canChooseModel?: boolean;
  contextUsage?: { used: number; window: number; estimated: boolean };
  activity: Enum<"ConversationActivity">;
  lastMessagePreview?: string | null;
  restrictionReason?: Enum<"RestrictionReason"> | null;
  lastRunStatus?: Enum<"RunStatus"> | null;
  recentMessages?: MessagePage;
  liveRun?: Run;
  documentPreview?: {
    messageId: string;
    sha256: string;
    text: string;
    truncated: boolean;
  };
  updatedAt: string;
  allowedActions: ("read" | "advance" | "manage" | "cancel")[];
}
export interface DeliveryCard {
  name: string;
  size: number;
  sha256: string;
  source?: string;
  path?: string;
  summary?: string;
}
export interface Message {
  runId?: string;
  deliveries?: DeliveryCard[];
  id: string;
  conversationId: string;
  messageSeq: string;
  kind: Enum<"MessageKind">;
  content: string;
  visibleToUser: boolean;
  runtimeId?: string;
}
export interface Run {
  runId: string;
  conversationId: string;
  runtimeId: string;
  status: Enum<"RunStatus">;
  startedAt?: string | null;
  activity?: {
    eventId: string;
    type: Enum<"RunActivityType">;
    summary: string;
    createdAt: string;
    toolName?: string | null;
  }[];
  allowedActions: ("read" | "cancel")[];
}
export interface Receipt {
  operationId: string;
  clientMutationId: string;
  action: string;
  status: Enum<"OperationStatus">;
  resourceRef?: { type: Enum<"ResourceType">; id: string };
  resultRef?: {
    conversationId?: string;
    runId?: string;
    conversationRevision?: string;
  };
  error?: { code: string };
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
interface MessagePage {
  items: Message[];
  hasMoreBefore: boolean;
}
export interface ConversationModelOption {
  id: string;
  label: string;
  provider?: string;
  imageInput?: boolean;
  isDefault?: boolean;
}
export interface ConversationModelOptions {
  items: ConversationModelOption[];
  selectedId: string | null;
}
interface ReadShapes {
  ConversationModelOptions: ConversationModelOptions;
  Bootstrap: Bootstrap;
  Conversation: Conversation;
  ConversationPage: Page<Conversation>;
  MessagePage: MessagePage;
  Run: Run;
  RuntimePage: Page<Runtime>;
  RuntimeAvatar: RuntimeAvatar;
  ProjectPage: Page<Project>;
  ExecutionPolicyPage: Page<Policy>;
  OperationReceiptPage: Page<Receipt>;
}

export type Mutation =
  | {
      action: "createConversation";
      title: string;
      runtimeId: string;
      projectId: string | null;
      executionPolicyId: string;
    }
  | {
      action: "createTurn";
      conversationId: string;
      revision: string;
      text: string;
      projectId: string | null;
      executionPolicyId: string;
    }
  | {
      action: "setConversationAccessMode";
      conversationId: string;
      revision: string;
      executionPolicyId: string;
    }
  | {
      action: "setConversationModel";
      conversationId: string;
      revision: string;
      modelId: string;
    }
  | { action: "cancelRun"; runId: string };

export class MobileWebError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly retryAfterMs?: number,
  ) {
    super(code);
  }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

export function codeOf(error: unknown): string {
  return error instanceof MobileWebError
    ? error.code
    : "connection_unavailable";
}

async function request(
  path: string,
  options: {
    body?: Record<string, unknown>;
    csrf?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
): Promise<unknown> {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 12_000);
  try {
    const response = await fetch(`${BASE}${path}`, {
      method: options.body ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.body && {
          "Content-Type": "application/json",
          "X-Mobile-Web-CSRF": options.csrf!,
        }),
        ...options.headers,
      },
      ...(options.body && { body: JSON.stringify(options.body) }),
    });
    const value: unknown =
      response.status === 204
        ? undefined
        : await response.json().catch(() => undefined);
    if (!response.ok) {
      const code = object(object(value).error).code;
      const after =
        response.status === 429 ? response.headers.get("Retry-After") : null;
      const seconds = after && /^\d{1,2}$/.test(after) ? Number(after) : 0;
      throw new MobileWebError(
        typeof code === "string" && /^[a-z0-9_]{1,80}$/.test(code)
          ? code
          : "connection_unavailable",
        response.status,
        seconds >= 1 && seconds <= 60 ? seconds * 1000 : undefined,
      );
    }
    return value;
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}

function parseSession(value: unknown): Session {
  const {
    state,
    csrfToken,
    receiptScope,
    verificationPhrase,
    expiresAt,
    owner,
    scopes,
  } = object(value);
  if (
    typeof state !== "string" ||
    !sessionStates.includes(state as Session["state"])
  )
    throw new MobileWebError("protocol_incompatible");
  const { ownerId, spaceId, label, platform } = object(owner);
  const binding =
    typeof ownerId === "string" &&
    ID.test(ownerId) &&
    typeof spaceId === "string" &&
    ID.test(spaceId) &&
    typeof label === "string"
      ? ({
          ownerId,
          spaceId,
          label,
          platform:
            platform === "windows" || platform === "mac" || platform === "linux"
              ? platform
              : undefined,
        } as Owner)
      : undefined;
  const token =
    typeof csrfToken === "string" && csrfToken ? csrfToken : undefined;
  if (
    (state === "active" && !binding) ||
    (["active", "pending", "approved"].includes(state) && !token)
  )
    throw new MobileWebError("protocol_incompatible");
  return {
    state: state as Session["state"],
    csrfToken: token,
    receiptScope:
      typeof receiptScope === "string" && /^[a-f\d-]{36}$/.test(receiptScope)
        ? receiptScope
        : undefined,
    owner: binding,
    verificationPhrase:
      typeof verificationPhrase === "string" ? verificationPhrase : undefined,
    expiresAt: typeof expiresAt === "string" ? expiresAt : undefined,
    scopes:
      Array.isArray(scopes) &&
      scopes.every((scope) => typeof scope === "string")
        ? scopes
        : undefined,
  };
}

export function isActive(
  session: Session | undefined,
): session is ActiveSession {
  return session?.state === "active" && !!session.owner && !!session.csrfToken;
}

export const browserSession = {
  async read(signal?: AbortSignal) {
    return parseSession(await request("/session", { signal }));
  },
  async pair(invitation: string) {
    return parseSession(
      await request("/pairing", {
        csrf: "bootstrap",
        body: { invitation, deviceLabel: "Mobile web browser" },
      }),
    );
  },
  async complete(csrf: string) {
    return parseSession(await request("/pairing/complete", { csrf, body: {} }));
  },
  async logout(csrf: string) {
    await request("/logout", { csrf, body: {} });
  },
};

export const part = encodeURIComponent;
function query(values: Record<string, string> = {}): string {
  return Object.keys(values).length ? `?${new URLSearchParams(values)}` : "";
}

function decode<T>(schema: string, value: unknown): T {
  try {
    assertMobileSchema(schema, value);
  } catch {
    throw new MobileWebError("protocol_incompatible");
  }
  return value as T;
}

export class OwnerApi {
  private readonly path: string;
  private hasComposerQuery = true;
  private hasRecentMessagesQuery = true;
  private hasDeliveriesQuery = true;
  private hasLightBootstrap = true;
  private hasRuntimeDisplay = true;
  private hasActivityOnly = true;
  private hasLive = true;
  constructor(
    readonly owner: Owner,
    private readonly csrf: string,
    private readonly unauthorized: () => void,
  ) {
    this.path = `/owners/${part(owner.ownerId)}/spaces/${part(owner.spaceId)}`;
  }
  private async request(
    suffix: string,
    options: Parameters<typeof request>[1],
  ): Promise<unknown> {
    try {
      return await request(`${this.path}/${suffix}`, options);
    } catch (error) {
      if (error instanceof MobileWebError && error.status === 401)
        this.unauthorized();
      throw error;
    }
  }
  async read<K extends keyof ReadShapes>(
    schema: K,
    suffix: string,
    signal?: AbortSignal,
    params?: Record<string, string>,
  ): Promise<ReadShapes[K]> {
    if (
      this.hasDeliveriesQuery &&
      (schema === "MessagePage" ||
        (schema === "Conversation" && params?.recentMessages === "true"))
    ) {
      try {
        return decode(
          schema,
          await this.request(
            suffix + query({ ...params, deliveries: "true" }),
            { signal },
          ),
        );
      } catch (error) {
        if (
          signal?.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasDeliveriesQuery = false;
      }
    }
    return decode(
      schema,
      await this.request(suffix + query(params), { signal }),
    );
  }
  async conversation(
    id: string,
    signal: AbortSignal,
    includeRecent = false,
  ): Promise<Conversation> {
    const suffix = `conversations/${part(id)}`;
    if (this.hasLive) {
      try {
        return decode(
          "Conversation",
          await this.request(
            suffix +
              query({
                composer: "true",
                live: "true",
                ...(includeRecent
                  ? { recentMessages: "true", deliveries: "true" }
                  : {}),
              }),
            { signal },
          ),
        );
      } catch (e) {
        if (
          signal.aborted ||
          !(e instanceof MobileWebError) ||
          e.code !== "invalid_input"
        )
          throw e;
        this.hasLive = false;
      }
    }
    if (includeRecent && this.hasRecentMessagesQuery) {
      try {
        return await this.read("Conversation", suffix, signal, {
          composer: "true",
          recentMessages: "true",
        });
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasRecentMessagesQuery = false;
      }
    }
    if (this.hasComposerQuery) {
      try {
        return await this.read("Conversation", suffix, signal, {
          composer: "true",
        });
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasComposerQuery = false;
      }
    }
    return this.read("Conversation", suffix, signal);
  }
  async runtimes(
    signal: AbortSignal,
    query: Record<string, string>,
  ): Promise<Page<Runtime>> {
    if (this.hasRuntimeDisplay) {
      try {
        return await this.read("RuntimePage", "runtimes", signal, {
          ...query,
          display: "true",
        });
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasRuntimeDisplay = false;
      }
    }
    return this.read("RuntimePage", "runtimes", signal, query);
  }
  async runActivity(runId: string, signal: AbortSignal): Promise<Run> {
    const path = `runs/${part(runId)}`;
    if (this.hasActivityOnly) {
      try {
        return await this.read("Run", path, signal, { activityOnly: "true" });
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasActivityOnly = false;
      }
    }
    return this.read("Run", path, signal);
  }
  async runtimeAvatar(
    runtimeId: string,
    avatarId: string,
    signal: AbortSignal,
  ): Promise<string> {
    if (!ID.test(runtimeId) || !ID.test(avatarId))
      throw new MobileWebError("protocol_incompatible");
    const avatar = await this.read(
      "RuntimeAvatar",
      `runtimes/${part(runtimeId)}/avatars/${part(avatarId)}`,
      signal,
    );
    if (avatar.id !== avatarId || avatar.runtimeId !== runtimeId)
      throw new MobileWebError("protocol_incompatible");
    const bytes = atob(avatar.base64);
    const matchesMime =
      avatar.mime === "image/png"
        ? bytes.length >= 33 && bytes.startsWith("\x89PNG\r\n\x1a\n")
        : avatar.mime === "image/jpeg"
          ? bytes.length >= 4 && bytes.startsWith("\xff\xd8\xff")
          : avatar.mime === "image/webp"
            ? bytes.length >= 12 &&
              bytes.startsWith("RIFF") &&
              bytes.slice(8, 12) === "WEBP"
            : bytes.length >= 13 &&
              (bytes.startsWith("GIF87a") || bytes.startsWith("GIF89a"));
    if (
      !matchesMime ||
      bytes.length !== avatar.sizeBytes ||
      btoa(bytes) !== avatar.base64
    )
      throw new MobileWebError("protocol_incompatible");
    return `data:${avatar.mime};base64,${avatar.base64}`;
  }
  private async bindingRead(signal?: AbortSignal): Promise<Bootstrap> {
    if (this.hasLightBootstrap) {
      try {
        return await this.read("Bootstrap", "bootstrap", signal, {
          web: "true",
        });
      } catch (error) {
        if (
          signal?.aborted ||
          !(error instanceof MobileWebError) ||
          error.code !== "invalid_input"
        )
          throw error;
        this.hasLightBootstrap = false;
      }
    }
    return this.read("Bootstrap", "bootstrap", signal);
  }
  async bootstrap(signal?: AbortSignal): Promise<Bootstrap> {
    const bootstrap = await this.bindingRead(signal);
    const { ownerSpace, dataEpoch, protocolVersion } = bootstrap;
    if (
      !mobileProtocolCompatible(protocolVersion) ||
      ownerSpace.ownerId !== this.owner.ownerId ||
      ownerSpace.spaceId !== this.owner.spaceId ||
      ownerSpace.dataEpoch !== dataEpoch
    )
      throw new MobileWebError("binding_changed");
    return bootstrap;
  }
  async mutate(
    mutation: Mutation,
    key: string,
    maxRequestBytes: number,
    features?: string[],
  ): Promise<Receipt> {
    let body: Record<string, unknown>;
    let path: string;
    let schema: string;
    const headers: Record<string, string> = {
      "Idempotency-Key": key,
      "X-Client-Mutation-Id": key,
    };
    switch (mutation.action) {
      case "createConversation": {
        const { title, runtimeId, projectId, executionPolicyId } = mutation;
        path = features?.includes("web-created-revision")
          ? "conversations?initialRevision=true"
          : "conversations";
        schema = "CreateConversationInput";
        body = {
          title,
          runtimeId,
          projectId,
          executionPolicyId,
          clientMutationId: key,
        };
        break;
      }
      case "createTurn": {
        const { conversationId, revision, text, projectId, executionPolicyId } =
          mutation;
        path = `conversations/${part(conversationId)}/turns`;
        schema = "CreateTurnInput";
        body = {
          text,
          projectId,
          executionPolicyId,
          clientMutationId: key,
          clientMessageId: key,
        };
        headers["If-Match"] = `"${revision}"`;
        break;
      }
      case "setConversationModel": {
        const { conversationId, revision, modelId } = mutation;
        path = `conversations/${part(conversationId)}/model`;
        schema = "SetConversationModelInput";
        body = { modelId, clientMutationId: key };
        headers["If-Match"] = `"${revision}"`;
        break;
      }
      case "setConversationAccessMode": {
        const { conversationId, revision, executionPolicyId } = mutation;
        path = `conversations/${part(conversationId)}/access-mode`;
        schema = "SetConversationAccessModeInput";
        body = { executionPolicyId, clientMutationId: key };
        headers["If-Match"] = `"${revision}"`;
        break;
      }
      case "cancelRun":
        path = `runs/${part(mutation.runId)}/cancel`;
        schema = "ActionInput";
        body = { clientMutationId: key };
    }
    try {
      validateMobileBody(schema, body);
    } catch {
      throw new MobileWebError("invalid_local_input");
    }
    if (
      new TextEncoder().encode(JSON.stringify(body)).byteLength >
      maxRequestBytes
    )
      throw new MobileWebError("invalid_local_input");
    return decode<Receipt>(
      "OperationReceipt",
      await this.request(path, { body, headers, csrf: this.csrf }),
    );
  }
  async receipt(
    key: string,
    signal?: AbortSignal,
  ): Promise<Receipt | undefined> {
    const { items, nextCursor } = await this.read(
      "OperationReceiptPage",
      "operations",
      signal,
      { clientMutationId: key, limit: "2" },
    );
    if (items.length > 1 || nextCursor !== null)
      throw new MobileWebError("protocol_incompatible");
    return items[0];
  }
}
