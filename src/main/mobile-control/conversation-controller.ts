import { redactSensitiveText } from "../../shared/redaction";
import { createHash, randomUUID } from "node:crypto";
import {
  assertMobileSchema,
  MOBILE_CONTROL_VERSION,
  MOBILE_LIMITS,
  resolveMobileRoute,
  validateMobileBody,
  validateMobileMutationHeaders,
  validateMobileQuery,
} from "../../shared/mobile-control";
import { conversationAccessModeForPolicy } from "../../shared/conversation-access-mode";
import type {
  OwnerControlHandler,
  OwnerControlRequest,
  OwnerControlResponse,
} from "./owner-tunnel";
import type { MobileOwnerLedgerPort } from "./owner-ledger-port";
import type { MobileExecutionCoordinator } from "./execution-coordinator";
import type { MobileDesktopCatalog } from "./desktop-catalog";
import type { MobileScheduleReadRepository } from "./schedule-read";
import type { MobileScheduleControl } from "./schedule-control";
import { issueMobileSchedulePreview } from "./schedule-preview";
import { MobileOwnerEventStream } from "./event-stream";
import { MobileSourceEventPublisher } from "./source-events";
import type { MobileArtifactRepository } from "./artifact-repository";
import type { MobileRunReadRepository } from "./run-read";
import type { OriginalMobileRunControl } from "./original-run-control";
import type {
  MobileConversationCreation,
  NewMobileConversation,
} from "./conversation-creation";
import {
  publicConversationPreview,
  type ConversationRepository,
  type Json,
  type SourceConversation,
} from "./conversation-projection";

interface Snapshot {
  bytes: number;
  id: string;
  deviceId: string;
  grantRevision: string;
  kind: string;
  filter: string;
  expiresAt: number;
  revision: string;
  eventCursor: string;
  items: Json[];
}
function fail(code: string, status = 409): never {
  throw Object.assign(Error(code), { code, status });
}
function data(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
}
const iso = (value: number): string => new Date(value).toISOString();
const queryHash = (value: Json): string =>
  createHash("sha256")
    .update(
      JSON.stringify(
        Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
      ),
    )
    .digest("hex");
const LIMITS = {
  maxPageSize: 100,
  maxTextCharacters: 50000,
  maxRequestBytes: 262144,
  maxTimeoutMs: 86400000,
  eventRetentionDays: 7,
  eventRetentionCount: 100000,
  snapshotTtlMs: 300000,
};

/** Real conversation routes. Runtime execution and scheduler routes are composed in a separate handler. */
export class MobileConversationController implements OwnerControlHandler {
  private snapshots = new Map<string, Snapshot>();
  private continuationPolicies = new WeakMap<OwnerControlRequest, Json[]>();
  private policiesForRequest(request: OwnerControlRequest): Json[] {
    let policies = this.continuationPolicies.get(request);
    if (!policies) {
      policies =
        (this.catalog?.readSnapshot?.() ?? this.catalog?.snapshot())
          ?.policies ?? [];
      this.continuationPolicies.set(request, policies);
    }
    return policies;
  }
  private sourcePublisher?: MobileSourceEventPublisher;
  constructor(
    private readonly repository: ConversationRepository,
    private readonly ledger: MobileOwnerLedgerPort,
    private readonly label: string,
    private readonly now: () => number = Date.now,
    private readonly execution?: MobileExecutionCoordinator,
    private readonly creation?: MobileConversationCreation,
    private readonly catalog?: MobileDesktopCatalog,
    private readonly schedules?: MobileScheduleReadRepository,
    private readonly scheduleControl?: MobileScheduleControl,
    sourceGuard?: () => void,
    private readonly executionAvailable: () => boolean = () => true,
    private readonly schedulerOnline: () => boolean = () => false,
    private readonly artifacts?: MobileArtifactRepository,
    private readonly originalRuns?: MobileRunReadRepository,
    private readonly originalControl?: OriginalMobileRunControl,
    private readonly readDelivery?: (
      conversationId: string,
      messageId: string,
      artifact: import("../../shared/agent-runtimes").AgentRuntimeArtifact,
      signal: AbortSignal,
    ) => Promise<{ text: string; truncated: boolean }>,
  ) {
    if (sourceGuard)
      this.sourcePublisher = new MobileSourceEventPublisher(
        ledger,
        repository,
        (row) => this.messages(row),
        (row, messages) => this.conversation(row, undefined, messages),
        sourceGuard,
        schedules,
        originalRuns ? () => originalRuns.list() : undefined,
      );
  }
  status(): Json {
    const available = this.executionAvailable();
    const executable = Boolean(this.execution) && available;
    const platform =
      process.platform === "win32"
        ? "windows"
        : process.platform === "darwin"
          ? "mac"
          : process.platform === "linux"
            ? "linux"
            : undefined;
    return {
      ownerId: this.ledger.ownerId,
      spaceId: this.ledger.spaceId,
      label: this.label,
      ownerType: "desktop",
      ...(platform ? { platform } : {}),
      online: true,
      executionAvailable: executable,
      schedulerOnline: this.schedulerOnline() === true,
      schedulerTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      capabilities: [
        "conversation:read",
        "conversation:manage",
        ...(this.artifacts ? ["artifact:read"] : []),
        ...(this.creation && available ? ["conversation:create"] : []),
        ...(executable || this.originalControl ? ["conversation:advance"] : []),
        ...(this.schedules ? ["schedule:read"] : []),
        ...(this.scheduleControl ? ["schedule:manage"] : []),
        ...(this.scheduleControl?.cancelRun ? ["schedule:cancel"] : []),
        ...(this.scheduleControl?.triggerAvailable?.()
          ? ["schedule:trigger"]
          : []),
      ],
      limits: LIMITS,
      dataEpoch: this.ledger.dataEpoch,
    };
  }
  // Attach display metadata after indexing/pagination. A device's scopes must
  // neither change message revisions nor become part of a frozen cursor.
  private deliveryPage(
    items: Json[],
    value: SourceConversation,
    request: OwnerControlRequest,
  ): Json[] {
    if (
      request.query.deliveries !== "true" ||
      !request.device.scopes.includes("artifact:read")
    )
      return items;
    const source = new Map(
      value.messages.map((message) => [message.id, message]),
    );
    const text = (input: unknown, max: number): string =>
      typeof input === "string"
        ? redactSensitiveText(input).trim().slice(0, max)
        : "";
    let remaining = 192 * 1024;
    return items.map((item) => {
      const message = source.get(String(item.id));
      if (
        !message?.deliveryArtifacts ||
        !message.runId ||
        message.runId !== item.runId ||
        message.content !== item.content ||
        item.kind !== "assistant"
      )
        return item;
      const files = message.deliveryArtifacts
        .filter(
          (file) =>
            (file.kind === "file" || file.kind === "final") &&
            file.id &&
            !file.unavailableReason &&
            Number.isSafeInteger(file.size) &&
            file.size! >= 0 &&
            /^[a-f0-9]{64}$/i.test(file.sha256 ?? ""),
        )
        .slice(0, 100);
      const deliveries = files
        .filter(
          (file) =>
            file.sourcePath ||
            file.relativePath ||
            file.sourceMachine ||
            !files.some(
              (other) =>
                other.sourcePath &&
                other.label === file.label &&
                other.size === file.size &&
                other.sha256 === file.sha256,
            ),
        )
        .slice(0, 20)
        .map((file) => {
          const path = text(file.sourcePath || file.relativePath, 2048),
            source = text(file.sourceMachine, 160),
            summary = text(file.changeSummary, 512);
          return {
            name: text(file.label, 256),
            size: file.size,
            sha256: file.sha256!.toLowerCase(),
            ...(path && { path }),
            ...(source && { source }),
            ...(summary && { summary }),
          };
        })
        .filter((file) => file.name);
      const bytes = Buffer.byteLength(JSON.stringify(deliveries));
      if (!deliveries.length || bytes > remaining) return item;
      remaining -= bytes;
      return { ...item, deliveries };
    });
  }
  private messages(value: SourceConversation): Promise<Json[]> {
    return Promise.resolve(
      this.ledger.indexMessages(
        value.id,
        value.messages.map((message) => ({
          id: message.id,
          conversationId: value.id,
          kind: message.kind,
          content: message.content,
          visibleToUser: true,
          createdAt: iso(message.createdAt),
          ...(message.runtimeId ? { runtimeId: message.runtimeId } : {}),
          ...(message.runId ? { runId: message.runId } : {}),
        })),
      ),
    );
  }
  private async conversation(
    value: SourceConversation,
    request?: OwnerControlRequest,
    messages?: Json[],
  ): Promise<Json> {
    const indexedMessages = messages ?? (await this.messages(value));
    const last = indexedMessages.reduce(
      (max, item) =>
        BigInt(String(item.messageSeq)) > BigInt(max)
          ? String(item.messageSeq)
          : max,
      "0",
    );
    const actions = [
      "read",
      ...(value.sourceKind === "runtime_conversation" &&
      this.execution &&
      (!request || request.device.scopes.includes("conversation:advance")) &&
      (!request ||
        this.policiesForRequest(request).some(
          (policy) =>
            policy.enforced === true &&
            policy.runtimeId === value.runtimeId &&
            (policy.projectId ?? undefined) === value.projectId &&
            (policy.allowedActions as string[]).includes("advance"),
        ))
        ? ["advance"]
        : []),
      ...(value.manageable &&
      (!request || request.device.scopes.includes("conversation:manage"))
        ? ["manage"]
        : []),
    ];
    return {
      id: value.id,
      sourceKind: value.sourceKind,
      title: value.title,
      runtimeId: value.runtimeId,
      projectId: value.projectId ?? null,
      revision:
        value.revision ??
        (await this.ledger.observeReadonlySource(
          JSON.stringify([value.sourceKind, value.id]),
          { ...value, messages: indexedMessages },
        )),
      pinned: value.pinned,
      archived: value.archived,
      lastMessageSeq: last,
      lastMessagePreview: publicConversationPreview(value.messages),
      lastReadMessageSeq: request
        ? await this.ledger.readPosition(request.device.deviceId, value.id)
        : "0",
      activity: value.activeRunIds.length
        ? "active"
        : value.restrictionReason
          ? "needs_attention"
          : "idle",
      activeRunIds: value.activeRunIds,
      createdAt: iso(value.createdAt),
      updatedAt: iso(value.updatedAt),
      allowedActions: actions,
      restrictionReason: actions.includes("advance")
        ? null
        : (value.restrictionReason ?? "requires_owner_action"),
    };
  }
  private accessModePolicies(
    value: SourceConversation,
    policies: Json[],
  ): Json[] {
    return policies.filter(
      (policy) =>
        policy.enforced === true &&
        policy.runtimeId === value.runtimeId &&
        (policy.projectId ?? undefined) === value.projectId &&
        Array.isArray(policy.allowedActions) &&
        policy.allowedActions.includes("advance") &&
        conversationAccessModeForPolicy(policy.mode) !== undefined,
    );
  }
  private requireRead(request: OwnerControlRequest): void {
    if (!request.device.scopes.includes("conversation:read"))
      fail("scope_denied", 403);
  }
  private schedule(row: Json, request: OwnerControlRequest): Json {
    return {
      ...row,
      allowedActions: [
        "read",
        ...(this.scheduleControl
          ? this.scheduleControl
              .actions(row)
              .filter((action) =>
                request.device.scopes.includes(
                  action === "trigger"
                    ? "schedule:trigger"
                    : action === "cancel"
                      ? "schedule:cancel"
                      : "schedule:manage",
                ),
              )
          : []),
      ],
    };
  }
  private async run(
    row: Json,
    request: OwnerControlRequest,
    verifiedActive = false,
  ): Promise<Json> {
    const scope = (await this.ledger.execution(String(row.runId)))
      ? "conversation:advance"
      : this.originalControl?.scope(String(row.runId), verifiedActive);
    return {
      ...row,
      allowedActions: (row.allowedActions as string[]).filter(
        (action) =>
          action === "read" ||
          (action === "cancel" &&
            scope !== undefined &&
            request.device.scopes.includes(scope)),
      ),
      artifacts: request.device.scopes.includes("artifact:read")
        ? row.artifacts
        : [],
    };
  }
  private source(id: string, includeComposer = false): SourceConversation {
    const value = this.repository
      .list(includeComposer ? id : undefined)
      .find((item) => item.id === id);
    if (!value) fail("resource_not_found", 404);
    return value;
  }
  private async frozen(
    request: OwnerControlRequest,
    kind: string,
    filters: Json,
    cursor: unknown,
    create: () => Json[] | Promise<Json[]>,
    retain: (items: Json[]) => boolean = () => true,
  ): Promise<{ snapshot: Snapshot; position: number }> {
    for (const [key, value] of this.snapshots)
      if (value.expiresAt <= this.now()) this.snapshots.delete(key);
    const filter = queryHash(filters);
    if (cursor !== undefined) {
      const parsed = await this.ledger.parseCursor(
        String(cursor),
        request.device.deviceId,
        request.device.grantRevision,
      );
      const snapshot = this.snapshots.get(String(parsed.snapshotId));
      if (
        !snapshot ||
        snapshot.kind !== kind ||
        snapshot.filter !== filter ||
        snapshot.deviceId !== request.device.deviceId ||
        snapshot.grantRevision !== request.device.grantRevision ||
        !Number.isSafeInteger(parsed.position) ||
        Number(parsed.position) < 0 ||
        Number(parsed.position) > snapshot.items.length
      )
        fail("cursor_expired", 410);
      return { snapshot, position: Number(parsed.position) };
    }
    const items = await create();
    const keep = retain(items);
    const bytes = keep ? Buffer.byteLength(JSON.stringify(items)) : 0;
    const snapshot: Snapshot = {
      bytes,
      id: randomUUID(),
      deviceId: request.device.deviceId,
      grantRevision: request.device.grantRevision,
      kind,
      filter,
      items,
      expiresAt: this.now() + MOBILE_LIMITS.previewTtlMs,
      revision: this.ledger.changeSeq,
      eventCursor: await this.ledger.cursor(
        request.device.deviceId,
        request.device.grantRevision,
      ),
    };
    if (keep) {
      // No cursor is issued on one-page lists. Do not allocate a retained
      // slot to polls that the client can never use to resume pagination.
      const live = [...this.snapshots.values()];
      if (
        live.length >= 128 ||
        live.filter((value) => value.deviceId === request.device.deviceId)
          .length >= 32 ||
        bytes + live.reduce((total, item) => total + item.bytes, 0) >
          64 * 1024 * 1024
      )
        fail("rate_limited", 429);
      snapshot.items = structuredClone(items);
      this.snapshots.set(snapshot.id, snapshot);
    }
    return {
      snapshot,
      position: kind === "messages" ? snapshot.items.length : 0,
    };
  }
  private cursor(snapshot: Snapshot, position: number): Promise<string> {
    return Promise.resolve(
      this.ledger.cursor(snapshot.deviceId, snapshot.grantRevision, {
        snapshotId: snapshot.id,
        position,
      }),
    );
  }
  private async page(
    request: OwnerControlRequest,
    kind: string,
    filters: Json,
    cursor: unknown,
    limit: number,
    create: () => Json[] | Promise<Json[]>,
  ): Promise<Json> {
    const { snapshot, position } = await this.frozen(
      request,
      kind,
      filters,
      cursor,
      create,
      (items) => items.length > limit,
    );
    const end = Math.min(position + limit, snapshot.items.length);
    return {
      items: snapshot.items.slice(position, end),
      nextCursor:
        end < snapshot.items.length ? await this.cursor(snapshot, end) : null,
      snapshotRevision: snapshot.revision,
    };
  }
  async handle(request: OwnerControlRequest): Promise<OwnerControlResponse> {
    this.continuationPolicies.delete(request);
    if (request.signal.aborted) fail("owner_unavailable", 503);
    if (
      request.device.revoked ||
      !Number.isFinite(Date.parse(request.device.expiresAt)) ||
      Date.parse(request.device.expiresAt) <= this.now()
    )
      fail("revoked", 403);
    if (
      request.device.ownerId !== this.ledger.ownerId ||
      request.device.spaceId !== this.ledger.spaceId
    )
      fail("scope_denied", 403);
    const resolved = resolveMobileRoute(request.method, request.path);
    if (
      !resolved ||
      resolved.params.ownerId !== this.ledger.ownerId ||
      resolved.params.spaceId !== this.ledger.spaceId ||
      resolved.route.operationId !== request.operationId ||
      JSON.stringify(resolved.params) !== JSON.stringify(request.params)
    )
      fail("scope_denied", 403);
    const route = resolved.route;
    if (route.body) validateMobileBody(route.body, request.body);
    validateMobileQuery(route, request.query);
    validateMobileMutationHeaders(route, request.headers, request.body);
    if (route.scope && !request.device.scopes.includes(route.scope))
      fail("scope_denied", 403);
    const input = data(request.body);
    let body: unknown;
    switch (request.operationId) {
      case "streamEvents": {
        if (request.device.scopes.includes("artifact:read"))
          await this.artifacts?.sync();
        await this.originalRuns?.sync();
        return {
          status: 200,
          events: await new MobileOwnerEventStream(
            this.ledger,
            async () => await this.sourcePublisher?.sync(),
            async () => {
              if (request.device.scopes.includes("artifact:read"))
                await this.artifacts?.sync();
              await this.originalRuns?.sync();
            },
            (run) => this.run(run, request),
          ).open(request),
        };
      }
      case "getSnapshot": {
        if (request.device.scopes.includes("artifact:read"))
          await this.artifacts?.sync();
        await this.originalRuns?.sync();
        await this.sourcePublisher?.sync();
        const { cursor, limit, ...filters } = request.query;
        const { snapshot, position } = await this.frozen(
          request,
          "space-snapshot",
          filters,
          cursor,
          async () => {
            const conversationItems = request.device.scopes.includes(
              "conversation:read",
            )
              ? await Promise.all(
                  this.repository
                    .list()
                    .filter(
                      (row) =>
                        !filters.conversationId ||
                        row.id === filters.conversationId,
                    )
                    .map(async (row) => ({
                      kind: "conversation",
                      value: await this.conversation(row, request),
                    })),
                )
              : [];
            const scheduleItems =
              request.device.scopes.includes("schedule:read") &&
              this.schedules &&
              !filters.conversationId
                ? this.schedules.list().map((row) => ({
                    kind: "schedule",
                    value: this.schedule(
                      this.schedules!.get(String(row.id)),
                      request,
                    ),
                  }))
                : [];
            const originalRunItems = request.device.scopes.includes(
              "conversation:read",
            )
              ? await Promise.all(
                  (this.originalRuns?.list() ?? [])
                    .filter(
                      (run) =>
                        !filters.conversationId ||
                        run.conversationId === filters.conversationId,
                    )
                    .map(async (run) => ({
                      kind: "run",
                      value: await this.run(run, request),
                    })),
                )
              : [];
            const executionEntries =
              request.device.scopes.includes("conversation:read") &&
              this.execution
                ? await this.ledger.executionEntries()
                : [];
            const executionItems = await Promise.all(
              executionEntries
                .filter(
                  (entry) =>
                    !filters.conversationId ||
                    entry.run.conversationId === filters.conversationId,
                )
                .map(async (entry) => ({
                  kind: "run",
                  value: {
                    ...entry.run,
                    artifacts: request.device.scopes.includes("artifact:read")
                      ? ((await this.artifacts?.list(
                          String(entry.run.runId),
                        )) ?? entry.run.artifacts)
                      : [],
                    allowedActions: request.device.scopes.includes(
                      "conversation:advance",
                    )
                      ? entry.run.allowedActions
                      : ["read"],
                  },
                })),
            );
            return [
              ...conversationItems,
              ...scheduleItems,
              ...originalRunItems,
              ...executionItems,
            ];
          },
        );
        const count = Number(limit ?? 100);
        const rows = snapshot.items.slice(position, position + count);
        const next = position + rows.length;
        body = {
          conversations: rows
            .filter((row) => row.kind === "conversation")
            .map((row) => row.value),
          schedules: rows
            .filter((row) => row.kind === "schedule")
            .map((row) => row.value),
          runs: rows
            .filter((row) => row.kind === "run")
            .map((row) => row.value),
          snapshotRevision: snapshot.revision,
          dataEpoch: this.ledger.dataEpoch,
          snapshotCursor: snapshot.eventCursor,
          nextCursor:
            next < snapshot.items.length
              ? await this.cursor(snapshot, next)
              : null,
        };
        break;
      }
      case "getBootstrap": {
        // Web polls this binding check and does not consume the event cursor.
        // Native snapshot/SSE clients keep the original refresh semantics.
        if (request.query.web !== "true") {
          await this.originalRuns?.sync();
          await this.sourcePublisher?.sync();
        }
        const owner = this.status();
        const capabilities = (owner.capabilities as string[]).filter((scope) =>
          request.device.scopes.includes(scope),
        );
        body = {
          protocolVersion: MOBILE_CONTROL_VERSION,
          ownerSpace: { ...owner, capabilities },
          grantRevision: request.device.grantRevision,
          serverTime: iso(this.now()),
          dataEpoch: this.ledger.dataEpoch,
          capabilities,
          limits: LIMITS,
          ...(request.query.web === "true" && this.creation
            ? { protocolFeatures: ["web-created-revision"] }
            : {}),
          snapshotCursor: await this.ledger.cursor(
            request.device.deviceId,
            request.device.grantRevision,
          ),
        };
        break;
      }
      case "getRuntimeAvatar": {
        if (!this.catalog?.avatar) fail("requires_owner_action", 503);
        body = this.catalog.avatar(request.params.id, request.params.avatarId);
        break;
      }
      case "listRuntimes":
      case "listProjects":
      case "listExecutionPolicies": {
        if (!this.catalog) fail("requires_owner_action", 503);
        const kind =
          request.operationId === "listRuntimes"
            ? "runtimes"
            : request.operationId === "listProjects"
              ? "projects"
              : "policies";
        const { cursor, limit, ...filters } = request.query;
        body = await this.page(
          request,
          kind,
          filters,
          cursor,
          Number(limit ?? 50),
          () => {
            const display = kind === "runtimes" && filters.display === "true";
            const rows = (this.catalog!.readSnapshot?.(display) ??
              this.catalog!.snapshot(display))[kind];
            return rows.map((row) => {
              if (kind === "projects") return row;
              const actions = (row.allowedActions as string[]).filter(
                (action) => {
                  if (action === "read")
                    return request.device.scopes.includes("conversation:read");
                  if (action === "create")
                    return (
                      Boolean(this.creation) &&
                      request.device.scopes.includes("conversation:create")
                    );
                  if (action === "advance")
                    return (
                      Boolean(this.execution) &&
                      request.device.scopes.includes("conversation:advance")
                    );
                  if (action === "trigger")
                    return (
                      kind === "policies" &&
                      row.enforced === true &&
                      row.unattendedApproved === true &&
                      Boolean(this.scheduleControl) &&
                      (request.device.scopes.includes("schedule:manage") ||
                        request.device.scopes.includes("schedule:trigger"))
                    );
                  return false;
                },
              );
              return { ...row, allowedActions: actions };
            });
          },
        );
        break;
      }
      case "previewSchedule": {
        if (!this.schedules) fail("requires_owner_action", 503);
        body = await issueMobileSchedulePreview(
          input,
          request,
          this.ledger,
          this.schedules,
          this.now(),
        );
        break;
      }
      case "listSchedules":
      case "searchSchedules": {
        if (!this.schedules) fail("requires_owner_action", 503);
        const query =
          request.operationId === "listSchedules" ? request.query : input;
        const { cursor, limit, ...filters } = query;
        body = await this.page(
          request,
          "schedules",
          filters,
          cursor,
          Number(limit ?? 50),
          () =>
            this.schedules!.list()
              .map((row) => this.schedule(row, request))
              .filter(
                (row) =>
                  (!filters.projectId || row.projectId === filters.projectId) &&
                  (!filters.state ||
                    filters.state === "all" ||
                    row.effectiveState === filters.state) &&
                  (!filters.query ||
                    String(row.name)
                      .toLocaleLowerCase()
                      .includes(String(filters.query).toLocaleLowerCase())),
              )
              .sort(
                (a, b) =>
                  (typeof a.nextRunAt === "string"
                    ? a.nextRunAt
                    : "~"
                  ).localeCompare(
                    typeof b.nextRunAt === "string" ? b.nextRunAt : "~",
                  ) ||
                  String(a.name).localeCompare(String(b.name)) ||
                  String(a.id).localeCompare(String(b.id)),
              ),
        );
        break;
      }
      case "getSchedule": {
        if (!this.schedules) fail("requires_owner_action", 503);
        body = this.schedule(this.schedules.get(request.params.id), request);
        break;
      }
      case "listExecutions": {
        if (!this.schedules) fail("requires_owner_action", 503);
        const { cursor, limit, ...filters } = request.query;
        body = await this.page(
          request,
          "schedule-executions",
          { ...filters, id: request.params.id },
          cursor,
          Number(limit ?? 50),
          () => this.schedules!.executions(request.params.id),
        );
        break;
      }
      case "listConversations":
      case "searchConversations": {
        this.requireRead(request);
        const query =
          request.operationId === "listConversations" ? request.query : input;
        const {
          cursor,
          limit: pageLimit,
          clientMutationId: unused,
          ...filters
        } = query;
        void unused;
        const limit = Number(pageLimit ?? 50);
        body = await this.page(
          request,
          "conversations",
          filters,
          cursor,
          limit,
          async () => {
            const mapped = await Promise.all(
              this.repository
                .list()
                .filter(
                  (value) =>
                    !filters.query ||
                    [
                      value.title,
                      ...value.messages.map((message) => message.content),
                    ].some((text) =>
                      text
                        .toLocaleLowerCase()
                        .includes(String(filters.query).toLocaleLowerCase()),
                    ),
                )
                .map((value) => this.conversation(value, request)),
            );
            return mapped
              .filter(
                (value) =>
                  (filters.archived === undefined
                    ? value.archived === false
                    : value.archived ===
                      (filters.archived === true ||
                        filters.archived === "true")) &&
                  (!filters.projectId ||
                    value.projectId === filters.projectId) &&
                  (!filters.state ||
                    filters.state === "all" ||
                    value.activity ===
                      (filters.state === "attention"
                        ? "needs_attention"
                        : filters.state)),
              )
              .sort(
                (a, b) =>
                  Number(b.pinned) - Number(a.pinned) ||
                  String(b.updatedAt).localeCompare(String(a.updatedAt)) ||
                  String(a.id).localeCompare(String(b.id)),
              );
          },
        );
        break;
      }
      case "getConversation": {
        this.requireRead(request);
        const includeComposer = request.query.composer === "true";
        const value = this.source(request.params.id, includeComposer);
        const indexed =
          request.query.recentMessages === "true"
            ? await this.messages(value)
            : undefined;
        body = await this.conversation(value, request, indexed);
        if (request.query.live === "true" && value.activeRunIds.length === 1) {
          const live = await this.originalRuns?.live?.(value);
          if (
            live &&
            live.conversationId === value.id &&
            live.runtimeId === value.runtimeId &&
            live.runId === value.activeRunIds[0]
          )
            body = {
              ...data(body),
              liveRun: await this.run(live, request, true),
            };
        }
        const { previewMessage, previewHash } = request.query;
        if (previewMessage !== undefined || previewHash !== undefined) {
          if (!request.device.scopes.includes("artifact:read"))
            fail("scope_denied", 403);
          if (
            !previewMessage ||
            !previewHash ||
            value.sourceKind !== "runtime_conversation" ||
            !this.readDelivery
          )
            fail("resource_not_found", 404);
          const find = (
            row: SourceConversation,
          ): {
            file?: import("../../shared/agent-runtimes").AgentRuntimeArtifact;
            run?: string;
          } => {
            const m = row.messages.find(
              (m) =>
                m.id === previewMessage && m.kind === "assistant" && m.runId,
            );
            const file = m?.deliveryArtifacts?.find(
              (f) =>
                (f.kind === "file" || f.kind === "final") &&
                f.id &&
                !f.unavailableReason &&
                f.sha256?.toLowerCase() === previewHash,
            );
            return { file, run: m?.runId };
          };
          const { file, run } = find(value);
          if (!file) fail("resource_not_found", 404);
          const preview = await this.readDelivery(
            value.id,
            previewMessage,
            file,
            request.signal,
          ).catch(() => fail("resource_not_found", 404));
          const current = find(this.source(value.id));
          if (
            request.signal.aborted ||
            current.run !== run ||
            current.file?.id !== file.id ||
            request.device.revoked
          )
            fail("resource_not_found", 404);
          body = {
            ...data(body),
            documentPreview: {
              messageId: previewMessage,
              sha256: previewHash,
              ...preview,
            },
          };
        }
        if (indexed && !request.signal.aborted) {
          const items = this.deliveryPage(indexed.slice(-30), value, request);
          const recent = {
            items,
            hasMoreBefore: indexed.length > items.length,
          };
          if (Buffer.byteLength(JSON.stringify(recent)) <= 768 * 1024) {
            await this.ledger.delivered(
              request.device.deviceId,
              value.id,
              items.map((item) => String(item.messageSeq)),
            );
            body = { ...data(body), recentMessages: recent };
          }
        }
        if (
          includeComposer &&
          value.sourceKind === "runtime_conversation" &&
          value.composer
        ) {
          const { modelChoice, ...evidence } = value.composer;
          const models = this.catalog?.modelOptions?.(value.runtimeId) ?? [];
          const selected = models.find(({ id }) => id === modelChoice?.id);
          body = {
            ...data(body),
            ...evidence,
            ...(selected && {
              model: [selected.provider, selected.label]
                .filter(Boolean)
                .join(" / "),
            }),
            ...(models.length > 0 &&
              this.repository.setModelChoice && {
                canChooseModel: (
                  data(body).allowedActions as string[]
                ).includes("advance"),
              }),
          };
          if (
            this.repository.setAccessMode &&
            request.device.scopes.includes("conversation:advance")
          ) {
            body = {
              ...data(body),
              accessModePolicyIds: this.accessModePolicies(
                value,
                this.policiesForRequest(request),
              )
                .map(({ id }) => id)
                .slice(0, 100),
            };
          }
        }
        break;
      }
      case "listConversationModels": {
        this.requireRead(request);
        const value = this.source(request.params.id, true);
        if (
          value.sourceKind !== "runtime_conversation" ||
          !this.repository.setModelChoice
        )
          fail("resource_not_found", 404);
        const items = (
          this.catalog?.modelOptions?.(value.runtimeId) ?? []
        ).slice(0, 200);
        body = {
          items,
          selectedId:
            value.composer?.modelChoice?.id ??
            items.find(({ isDefault }) => isDefault)?.id ??
            null,
        };
        break;
      }
      case "listMessages": {
        this.requireRead(request);
        const value = this.source(request.params.id);
        const frozen = await this.frozen(
          request,
          "messages",
          { id: value.id },
          request.query.cursor,
          () => this.messages(value),
        );
        const snapshot = frozen.snapshot;
        let position = frozen.position;
        if (request.query.beforeSeq !== undefined) {
          const boundary = snapshot.items.findIndex(
            (item) => item.messageSeq === request.query.beforeSeq,
          );
          if (
            boundary < 0 ||
            (request.query.cursor !== undefined && boundary !== position)
          )
            fail("cursor_expired", 410);
          position = boundary;
        }
        const start = Math.max(0, position - Number(request.query.limit ?? 50));
        const items = this.deliveryPage(
          snapshot.items.slice(start, position),
          value,
          request,
        );
        for (const item of items) assertMobileSchema("Message", item);
        await this.ledger.delivered(
          request.device.deviceId,
          value.id,
          items.map((item) => String(item.messageSeq)),
        );
        body = {
          items,
          hasMoreBefore: start > 0,
          snapshotCursor: await this.cursor(snapshot, start),
          snapshotRevision: snapshot.revision,
        };
        break;
      }
      case "markRead": {
        this.requireRead(request);
        const value = this.source(request.params.id);
        body = {
          conversationId: value.id,
          lastReadMessageSeq: await this.ledger.markRead(
            request.device.deviceId,
            value.id,
            String(input.lastReadMessageSeq),
          ),
        };
        break;
      }
      case "patchConversation": {
        const replay = await this.ledger.operation(request);
        if (replay) {
          body = replay;
          break;
        }
        const value = this.source(request.params.id);
        if (!value.manageable) fail("requires_owner_action", 403);
        const revision = request.headers["if-match"].slice(1, -1);
        if (value.revision !== revision) fail("revision_conflict");
        const { clientMutationId: unused, ...patch } = input;
        void unused;
        await this.ledger.accept(request, {
          type: "conversation",
          id: value.id,
        });
        try {
          this.repository.patch(value.id, patch, revision);
        } catch (error) {
          await this.ledger.reject(
            request,
            error as { code?: string; status?: number },
          );
          throw error;
        }
        try {
          body = await this.ledger.complete(request, {
            conversationId: value.id,
          });
        } catch {
          fail("reconciliation_required");
        }
        break;
      }
      case "createConversation": {
        if (!this.creation) fail("requires_owner_action", 503);
        const replay = await this.ledger.operation(request);
        if (replay) {
          body = replay;
          break;
        }
        const value = input as unknown as NewMobileConversation;
        this.creation.validate(value);
        const id = `conversation-${randomUUID()}`;
        await this.ledger.accept(request, { type: "conversation", id });
        let created: ReturnType<MobileConversationCreation["create"]>;
        try {
          created = this.creation.create(id, value);
        } catch (error) {
          const failure = error as { code?: string; status?: number };
          if (
            [
              "unverified_policy",
              "profile_inactive",
              "resource_not_found",
              "requires_owner_action",
            ].includes(failure.code ?? "")
          )
            await this.ledger.reject(request, failure);
          else await this.ledger.uncertain(request);
          throw error;
        }
        try {
          body = await this.ledger.complete(request, {
            conversationId: id,
            ...(request.query.initialRevision === "true" &&
            /^(0|[1-9][0-9]{0,63})$/.test(created?.revision ?? "")
              ? { conversationRevision: created.revision! }
              : {}),
          });
        } catch {
          try {
            await this.ledger.uncertain(request);
          } catch {
            /* Durable intent remains available after storage recovery. */
          }
          fail("reconciliation_required");
        }
        break;
      }
      case "pauseSchedule":
      case "createSchedule":
      case "patchSchedule":
      case "resumeSchedule":
      case "triggerSchedule":
      case "discard_pendingSchedule":
      case "deleteSchedule": {
        if (!this.scheduleControl) fail("requires_owner_action", 503);
        body = await this.scheduleControl.handle(request);
        break;
      }
      case "setConversationModel":
      case "setConversationAccessMode": {
        const changingModel = request.operationId === "setConversationModel";
        this.requireRead(request);
        const replay = await this.ledger.operation(request);
        if (replay) {
          body = replay;
          break;
        }
        const value = this.source(request.params.id);
        if (
          value.sourceKind !== "runtime_conversation" ||
          !(changingModel
            ? this.repository.setModelChoice
            : this.repository.setAccessMode)
        )
          fail("requires_owner_action", 403);
        const revision = request.headers["if-match"].slice(1, -1);
        if (revision !== value.revision) fail("revision_conflict");
        if (value.activeRunIds.length) fail("run_active");
        const selected = (): ReturnType<
          typeof conversationAccessModeForPolicy
        > =>
          conversationAccessModeForPolicy(
            this.accessModePolicies(
              value,
              this.catalog?.snapshot().policies ?? [],
            ).find(({ id }) => id === input.executionPolicyId)?.mode,
          );
        const requireModel = (): void => {
          if (
            !this.execution ||
            !this.catalog
              ?.snapshot()
              .policies.some(
                (policy) =>
                  policy.enforced === true &&
                  policy.runtimeId === value.runtimeId &&
                  (policy.projectId ?? undefined) === value.projectId &&
                  Array.isArray(policy.allowedActions) &&
                  policy.allowedActions.includes("advance"),
              )
          )
            fail("unverified_policy", 403);
          if (
            !this.catalog
              .modelOptions?.(value.runtimeId)
              .some(({ id }) => id === input.modelId)
          )
            fail("invalid_input", 422);
        };
        if (changingModel) requireModel();
        else if (!selected()) fail("unverified_policy", 403);
        await this.ledger.accept(request, {
          type: "conversation",
          id: value.id,
        });
        try {
          if (request.signal.aborted) fail("scope_denied", 403);
          if (changingModel) {
            requireModel();
            this.repository.setModelChoice!(
              value.id,
              String(input.modelId),
              revision,
            );
          } else {
            const mode = selected();
            if (!mode) fail("unverified_policy", 403);
            this.repository.setAccessMode!(value.id, mode, revision);
          }
        } catch (error) {
          const failure = error as { code?: string; status?: number };
          if (
            [
              "scope_denied",
              "unverified_policy",
              "revision_conflict",
              "run_active",
              "resource_not_found",
              "invalid_input",
            ].includes(failure.code ?? "")
          ) {
            await this.ledger.reject(request, failure);
            throw error;
          }
          await this.ledger.uncertain(request);
          fail("reconciliation_required");
        }
        try {
          body = await this.ledger.complete(request, {
            conversationId: value.id,
          });
        } catch {
          fail("reconciliation_required");
        }
        break;
      }
      case "createTurn": {
        if (!this.execution) fail("requires_owner_action", 503);
        if (
          this.source(request.params.id).sourceKind !== "runtime_conversation"
        )
          fail("requires_owner_action", 403);
        body = await this.execution.createTurn(request);
        break;
      }
      case "getRun": {
        const includeArtifacts =
          request.query.activityOnly !== "true" &&
          request.device.scopes.includes("artifact:read");
        if (includeArtifacts) await this.artifacts?.sync();
        if (await this.ledger.execution(request.params.id)) {
          if (!this.execution) fail("requires_owner_action", 503);
          body = await this.execution.getRun(request);
        } else {
          await this.originalRuns?.sync();
          body = this.originalRuns?.get(request.params.id);
          if (!body) fail("resource_not_found", 404);
        }
        const run = data(body);
        body = await this.run(
          {
            ...run,
            artifacts: includeArtifacts
              ? ((await this.artifacts?.list(request.params.id)) ??
                run.artifacts)
              : [],
          },
          request,
        );
        break;
      }
      case "getArtifact": {
        if (!this.artifacts) fail("requires_owner_action", 503);
        await this.artifacts.sync();
        body = await this.artifacts.metadata(request.params.id);
        break;
      }
      case "downloadArtifact": {
        if (!this.artifacts) fail("requires_owner_action", 503);
        await this.artifacts.sync();
        return {
          status: 200,
          download: await this.artifacts.download(
            request.params.id,
            request.signal,
          ),
        };
      }
      case "cancelRun": {
        if (await this.ledger.execution(request.params.id)) {
          if (!this.execution) fail("requires_owner_action", 503);
          body = await this.execution.cancelRun(request);
        } else {
          await this.originalRuns?.sync();
          if (
            this.originalControl?.scope(request.params.id) ===
            "conversation:advance"
          )
            body = await this.originalControl.cancel(request);
          else if (this.scheduleControl?.cancelRun)
            body = await this.scheduleControl.cancelRun(request);
          else fail("resource_not_found", 404);
        }
        break;
      }
      case "listOperations": {
        const { cursor, limit, ...filters } = request.query;
        body = await this.page(
          request,
          "operations",
          filters,
          cursor,
          Number(limit ?? 50),
          async () =>
            (await this.ledger.operations(request.device.deviceId)).filter(
              (value) =>
                (!filters.status || value.status === filters.status) &&
                (!filters.clientMutationId ||
                  value.clientMutationId === filters.clientMutationId),
            ) as unknown as Json[],
        );
        break;
      }
      case "getOperation": {
        body = (await this.ledger.operations(request.device.deviceId)).find(
          (value) => value.operationId === request.params.id,
        );
        if (!body) fail("resource_not_found", 404);
        break;
      }
      default:
        return fail("requires_owner_action", 503);
    }
    if (route.response) assertMobileSchema(route.response, body);
    return { status: route.status, body };
  }
}
