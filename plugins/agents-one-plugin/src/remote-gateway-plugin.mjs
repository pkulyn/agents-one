import { toolPermissionDecision } from "./tool-permission-policy.mjs";
import { createWorkspaceBridge } from "./workspace-bridge.mjs";
import { sanitizeEventText } from "./event-stream.mjs";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { hostname, tmpdir } from "node:os";
import {
  EVENT_STREAM_PROTOCOL,
  EventJournal,
  eventStreamCapability,
} from "./event-stream.mjs";

export const AGENTS_ONE_PLUGIN_ID = "agents-one-plugin-sdk";
export const AGENTS_ONE_PLUGIN_VERSION = "0.1.18";
const MAX_ARTIFACT_UPLOAD_REQUEST_BYTES = 16 * 1024 * 1024;
/** Bounded live event streams; each one holds a refresh timer. */
const MAX_EVENT_STREAMS = 16;
/** How long an idle Office pull is held before answering 202. */
const PULL_LONG_POLL_MS = 15_000;
const EVENT_STREAM_REFRESH_MS = 250;
const TERMINAL_STATUSES = ["succeeded", "failed", "cancelled", "timed_out"];
/** Per-Run budget so a long turn cannot grow Host memory without bound. */
const MAX_PUBLISHED_ARTIFACTS_PER_RUN = 32;
const MAX_PUBLISHED_BYTES_PER_RUN = 128 * 1024 * 1024;
const MAX_UPLOADED_INPUTS = 64;
const MAX_INPUT_ARTIFACTS_PER_RUN = 16;
const UPLOADED_INPUT_TTL_MS = 60 * 60 * 1000;

/** Filesystem-safe display name for a Host materialized input. */
function safeInputName(value, fallback = "attachment") {
  const name = basename(typeof value === "string" ? value : "")
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 160);
  return name || fallback;
}

function json(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

function error(response, status, code, message) {
  json(response, status, {
    error: { code, message, retryable: status >= 500 },
    requestId: `req_${randomUUID()}`,
  });
}

function eventCursor(request, url, journal) {
  const raw =
    request.headers["last-event-id"] ?? url.searchParams.get("afterSequence");
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const numeric = Number(raw);
  if (Number.isSafeInteger(numeric) && numeric >= 0) return numeric;
  return (
    journal.snapshot().find((event) => event.id === raw.trim())?.sequence || 0
  );
}

export async function readJsonBody(request, maxBytes = 512 * 1024) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    const buffer = Buffer.isBuffer(part)
      ? part
      : part instanceof Uint8Array
        ? Buffer.from(part)
        : Buffer.from(String(part), "utf8");
    size += buffer.length;
    if (size > maxBytes) {
      const cause = new Error("Request body is too large.");
      cause.status = 413;
      cause.code = "request_body_too_large";
      throw cause;
    }
    parts.push(buffer);
  }
  const text = Buffer.concat(parts).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function bearer(request) {
  const value = request.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

function requestRuntimeId(request, url) {
  const header = request.headers["x-agents-one-runtime-id"];
  const value = Array.isArray(header) ? header[0] : header;
  const runtimeId =
    typeof value === "string" && value.trim()
      ? value.trim()
      : url.searchParams.get("runtimeId")?.trim();
  return runtimeId || undefined;
}

function validRunInput(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    value.input &&
    typeof value.input.text === "string",
  );
}

function requestIdempotencyKey(request, input) {
  const header = request.headers["idempotency-key"];
  const value =
    (Array.isArray(header) ? header[0] : header) || input?.idempotencyKey;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const normalized = value.trim();
  return normalized.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(normalized)
    ? normalized
    : undefined;
}

function requestFingerprint(input) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        runtimeId: input?.runtimeId || input?.input?.runtimeId || null,
        mode: input?.mode || null,
        permissionMode:
          input?.execution?.permissionMode ||
          input?.input?.permissionMode ||
          null,
        permission: input?.execution?.permission || null,
        conversationId: input?.conversationId || null,
        text: input?.input?.text || "",
        model: input?.model || input?.input?.model || null,
      }),
    )
    .digest("hex");
}

function runPayload(record, afterSequence) {
  const incremental = Number.isSafeInteger(afterSequence) && afterSequence >= 0;
  return {
    id: record.id,
    status: record.status,
    conversationId: record.conversationId,
    ...(record.sessionId ? { sessionId: record.sessionId } : {}),
    ...(record.runtimeId ? { runtimeId: record.runtimeId } : {}),
    ...(record.output ? { output: record.output } : {}),
    ...(record.error ? { error: { message: record.error } } : {}),
    ...(record.artifacts.length ? { artifacts: record.artifacts } : {}),
    ...(record.model ? { model: record.model } : {}),
    ...(record.requestedModel ? { requestedModel: record.requestedModel } : {}),
    ...(record.model ? { actualModel: record.model } : {}),
    ...(record.usage ? { usage: record.usage } : {}),
    ...(record.permissionRequests?.size
      ? {
          permissionRequests: [...record.permissionRequests.values()].map(
            ({ id, name, input }) => ({ id, name, input }),
          ),
        }
      : {}),
    events: incremental
      ? record.journal.after(afterSequence)
      : record.journal.snapshot(),
    lastSequence: record.journal.lastSequence(),
  };
}

function recordStatus(record, status) {
  if (!status || record.status === status) return;
  record.status = status;
  if (!["queued", "running"].includes(status)) {
    for (const request of record.permissionRequests?.values() || [])
      request.resolve(false);
    record.permissionRequests?.clear();
    // Uploaded inputs are scoped to the Run; remove the execution-host copy
    // as soon as the native turn is terminal.
    record.cleanupInputs?.();
  }
  if (status === "succeeded" && !record.terminalEvent) {
    record.terminalEvent = true;
    record.journal.append({
      type: "run.completed",
      data: { summary: "远程任务已完成。" },
    });
  }
  if (
    ["failed", "cancelled", "timed_out"].includes(status) &&
    !record.terminalEvent
  ) {
    record.terminalEvent = true;
    record.journal.append({
      type: "run.failed",
      data: { summary: `远程任务结束：${status}。` },
    });
  }
  record.persist?.();
}

function artifactBytes(input) {
  if (!input || typeof input !== "object") return Buffer.alloc(0);
  if (Buffer.isBuffer(input.bytes)) return input.bytes;
  if (input.bytes instanceof Uint8Array) return Buffer.from(input.bytes);
  if (typeof input.contentBase64 === "string") {
    return Buffer.from(input.contentBase64, "base64");
  }
  if (typeof input.content_base64 === "string") {
    return Buffer.from(input.content_base64, "base64");
  }
  return Buffer.alloc(0);
}

function upsertArtifact(record, artifact) {
  const index = record.artifacts.findIndex(
    (item) => item?.id && artifact?.id && item.id === artifact.id,
  );
  if (index >= 0)
    record.artifacts[index] = { ...record.artifacts[index], ...artifact };
  else record.artifacts.push(artifact);
}

/**
 * Hosts a vendor adapter behind Agents One Remote Gateway v1.
 * `adapter.startRun` must return quickly and continue work asynchronously.
 */
export function createRemoteGatewayPlugin({
  agent,
  token,
  adapter,
  limits = {},
  runtimes = [],
  requireOwnedProviderSession = false,
  statePath,
}) {
  if (!agent?.id || !agent?.kind || !adapter?.startRun) {
    throw new Error("agent metadata and adapter.startRun are required.");
  }
  const runs = new Map();
  const idempotency = new Map();
  const authorize =
    typeof token === "function"
      ? token
      : (candidate) => Boolean(token) && candidate === token;
  const maxEvents = limits.maxEvents || 200;
  const maxArtifactBytes = limits.maxArtifactBytes || 10 * 1024 * 1024;
  const maxConcurrentRuns = Math.max(
    1,
    Math.min(Number(limits.maxConcurrentRuns) || 2, 100),
  );
  const publishedArtifacts = new Map();
  const workspaceBridge = createWorkspaceBridge({
    onChange: () => persistState(),
  });
  const multiRuntime = runtimes.length > 1;
  const artifactDirectory =
    typeof statePath === "string" && statePath.trim()
      ? `${statePath.trim()}.artifacts`
      : undefined;
  // Uploaded input bytes live in memory until a Run claims them, then are
  // materialized under a per-Run directory on the execution host. They never
  // become output artifacts and are deleted when the Run reaches a terminal
  // state.
  const uploadedInputs = new Map();
  const inputRoot = join(
    typeof statePath === "string" && statePath.trim()
      ? dirname(statePath.trim())
      : tmpdir(),
    `agents-one-inputs-${process.pid}`,
  );

  function cleanupUploadedInputs() {
    const cutoff = Date.now() - UPLOADED_INPUT_TTL_MS;
    for (const [id, input] of uploadedInputs) {
      if (input.createdAt < cutoff) uploadedInputs.delete(id);
    }
    while (uploadedInputs.size > MAX_UPLOADED_INPUTS) {
      const oldest = uploadedInputs.keys().next().value;
      if (!oldest) break;
      uploadedInputs.delete(oldest);
    }
  }

  function materializeInputArtifacts(record, artifactIds) {
    if (!Array.isArray(artifactIds) || !artifactIds.length) return undefined;
    const ids = [
      ...new Set(artifactIds.filter((id) => typeof id === "string")),
    ].slice(0, MAX_INPUT_ARTIFACTS_PER_RUN);
    if (!ids.length) return undefined;
    const directory = join(inputRoot, safeInputName(record.id, "run"));
    const files = [];
    const usedNames = new Set();
    for (const id of ids) {
      const uploaded = uploadedInputs.get(id);
      if (!uploaded) continue;
      const requested = safeInputName(uploaded.name);
      const extension = requested.includes(".")
        ? requested.slice(requested.lastIndexOf("."))
        : "";
      const stem = extension
        ? requested.slice(0, -extension.length)
        : requested;
      let name = requested;
      let index = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${stem}-${index}${extension}`;
        index += 1;
      }
      usedNames.add(name.toLowerCase());
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const path = join(directory, name);
      writeFileSync(path, uploaded.bytes, { mode: 0o600 });
      files.push({
        id,
        name,
        path,
        mime: uploaded.mime,
        size: uploaded.bytes.length,
        ...(uploaded.sha256 ? { sha256: uploaded.sha256 } : {}),
      });
    }
    if (!files.length) return undefined;
    return {
      directory,
      files,
      cleanup: () => {
        try {
          rmSync(directory, { recursive: true, force: true });
        } catch {
          // Best effort; a later Host restart or operator cleanup removes it.
        }
      },
    };
  }
  const declaredCapabilities =
    adapter.capabilities && typeof adapter.capabilities === "object"
      ? adapter.capabilities
      : {};

  function persistState() {
    if (typeof statePath !== "string" || !statePath.trim()) return;
    const state = {
      schemaVersion: 1,
      idempotency: [...idempotency.entries()],
      workspace: workspaceBridge.snapshot(),
      artifacts: [...publishedArtifacts.values()].map((artifact) => {
        const metadata = { ...artifact };
        delete metadata.bytes;
        delete metadata.bytesPath;
        return metadata;
      }),
      runs: [...runs.values()].map((record) => ({
        id: record.id,
        status: record.status,
        conversationId: record.conversationId,
        sessionId: record.sessionId,
        runtimeId: record.runtimeId,
        requestedModel: record.requestedModel,
        actualModel: record.model,
        usage: record.usage,
        output: record.output,
        error: record.error,
        artifacts: record.artifacts,
        vendorRunId: record.vendorRunId,
        terminalEvent: record.terminalEvent,
        reconciliationRequired: record.reconciliationRequired,
        events: record.journal.snapshot(),
      })),
    };
    const target = statePath.trim();
    const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temporary, target);
    if (process.platform !== "win32") chmodSync(target, 0o600);
  }

  function restoreState() {
    if (typeof statePath !== "string" || !statePath.trim()) return;
    const target = statePath.trim();
    if (!existsSync(target)) return;
    try {
      const state = JSON.parse(readFileSync(target, "utf8"));
      if (!state || state.schemaVersion !== 1)
        throw new Error("unsupported state");
      workspaceBridge.restore(state.workspace);
      for (const item of Array.isArray(state.idempotency)
        ? state.idempotency
        : []) {
        if (Array.isArray(item) && typeof item[0] === "string")
          idempotency.set(item[0], item[1]);
      }
      for (const item of Array.isArray(state.artifacts)
        ? state.artifacts
        : []) {
        if (!item || typeof item.id !== "string") continue;
        publishedArtifacts.set(item.id, {
          ...item,
          ...(artifactDirectory ? { bytesPath: artifactPath(item.id) } : {}),
        });
      }
      for (const item of Array.isArray(state.runs) ? state.runs : []) {
        if (!item || typeof item.id !== "string") continue;
        const journal = new EventJournal({ runId: item.id, maxEvents });
        for (const event of Array.isArray(item.events) ? item.events : [])
          journal.append(event);
        const active = ["queued", "running", "cancelling"].includes(
          item.status,
        );
        const record = {
          id: item.id,
          status: active ? "running" : item.status,
          conversationId: item.conversationId,
          sessionId: item.sessionId,
          runtimeId: item.runtimeId,
          requestedModel: item.requestedModel,
          model: item.actualModel,
          usage: item.usage,
          output: item.output,
          error: item.error,
          artifacts: Array.isArray(item.artifacts) ? item.artifacts : [],
          vendorRunId: item.vendorRunId,
          terminalEvent: item.terminalEvent,
          reconciliationRequired: active,
          journal,
        };
        runs.set(record.id, record);
      }
    } catch {
      // Do not overwrite a corrupt state file; the operator can repair it.
    }
  }

  restoreState();

  function artifactPath(id) {
    if (!artifactDirectory) return undefined;
    const key = createHash("sha256").update(id).digest("hex");
    return join(artifactDirectory, `${key}.bin`);
  }

  function persistArtifactBytes(id, bytes) {
    const target = artifactPath(id);
    if (!target) return undefined;
    mkdirSync(dirname(target), { recursive: true });
    const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(temporary, bytes, { mode: 0o600 });
    renameSync(temporary, target);
    if (process.platform !== "win32") chmodSync(target, 0o600);
    return target;
  }

  function localArtifactBytes(artifact) {
    if (Buffer.isBuffer(artifact?.bytes)) return artifact.bytes;
    if (typeof artifact?.bytesPath !== "string") return undefined;
    try {
      return readFileSync(artifact.bytesPath);
    } catch {
      return undefined;
    }
  }

  function artifactBelongsToRuntime(artifact, runtimeId) {
    if (!multiRuntime) return true;
    if (!runtimeId) return false;
    if (artifact.runtimeId) return artifact.runtimeId === runtimeId;
    // Older snapshots recorded ownership in the Run, alongside its artifacts.
    const owners = new Set(
      [...runs.values()]
        .filter((run) => run.artifacts.some((item) => item?.id === artifact.id))
        .map((run) => run.runtimeId),
    );
    return owners.size === 1 && owners.has(runtimeId);
  }

  function artifactPublisher(record) {
    return async (input) => {
      if (!input || typeof input !== "object") {
        throw new Error("Artifact input is required.");
      }
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const mime = typeof input.mime === "string" ? input.mime.trim() : "";
      const bytes = artifactBytes(input);
      if (!name || !mime || !bytes.length) {
        throw new Error("Artifact name, mime and bytes are required.");
      }
      if (bytes.length > maxArtifactBytes) {
        throw new Error("Artifact exceeds the publish limit.");
      }
      const id =
        typeof input.id === "string" && input.id.trim()
          ? input.id.trim()
          : `artifact_${randomUUID()}`;
      const existing = publishedArtifacts.get(id);
      // A Run must not be able to grow Host memory without bound. Re-publishing
      // the same id is an idempotent retry and does not consume budget.
      if (!existing) {
        record.publishedCount = (record.publishedCount || 0) + 1;
        record.publishedBytes = (record.publishedBytes || 0) + bytes.length;
        if (record.publishedCount > MAX_PUBLISHED_ARTIFACTS_PER_RUN)
          throw new Error(
            `Run exceeded the ${MAX_PUBLISHED_ARTIFACTS_PER_RUN} artifact limit.`,
          );
        if (record.publishedBytes > MAX_PUBLISHED_BYTES_PER_RUN)
          throw new Error(
            `Run exceeded the ${MAX_PUBLISHED_BYTES_PER_RUN} published byte limit.`,
          );
      }
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (
        typeof input.sha256 === "string" &&
        input.sha256.trim() &&
        input.sha256.trim().toLowerCase() !== sha256
      ) {
        throw new Error("Artifact SHA-256 does not match its bytes.");
      }
      if (existing && !artifactBelongsToRuntime(existing, record.runtimeId)) {
        throw new Error("Artifact id is already bound to another Runtime.");
      }
      if (existing && existing.sha256 !== sha256) {
        throw new Error("Artifact id is already bound to different bytes.");
      }
      const sourcePath =
        typeof input.sourcePath === "string" && input.sourcePath.length <= 2_048
          ? sanitizeEventText(input.sourcePath)
          : undefined;
      const artifact = {
        id,
        name,
        label: name,
        ...(sourcePath ? { sourcePath, sourceMachine: hostname() } : {}),
        mime,
        size: bytes.length,
        sha256,
        ...(typeof input.expiresAt === "string" && input.expiresAt.trim()
          ? { expiresAt: input.expiresAt.trim() }
          : {}),
      };
      const bytesPath = persistArtifactBytes(id, bytes);
      publishedArtifacts.set(id, {
        ...artifact,
        runtimeId: record.runtimeId,
        bytes,
        ...(bytesPath ? { bytesPath } : {}),
      });
      upsertArtifact(record, artifact);
      record.journal.append({
        id: `artifact:${id}`,
        type: "artifact.created",
        data: {
          artifact: {
            id,
            label: name,
            mime,
            size: bytes.length,
            sha256,
          },
        },
      });
      persistState();
      return artifact;
    };
  }

  async function refresh(record) {
    if (
      ["succeeded", "failed", "cancelled", "timed_out"].includes(record.status)
    )
      return;
    const publishArtifact = artifactPublisher(record);
    const applyUpdate = (update) => {
      if (!update || typeof update !== "object") return false;
      // Omitted output leaves a snapshot unchanged; an explicit empty string
      // clears provisional text after a provider commits a tool turn.
      if (typeof update.output === "string") record.output = update.output;
      if (update.sessionId) record.sessionId = String(update.sessionId);
      if (update.error) record.error = String(update.error);
      if (Array.isArray(update.artifacts)) {
        for (const artifact of update.artifacts)
          upsertArtifact(record, artifact);
      }
      if (update.model) record.model = update.model;
      if (update.requestedModel) record.requestedModel = update.requestedModel;
      if (update.actualModel) record.model = update.actualModel;
      if (update.usage) record.usage = update.usage;
      for (const event of update.events || []) record.journal.append(event);
      // Provider evidence must be durable before the SDK synthesizes the
      // terminal run event. Otherwise a successful refresh can persist
      // run.completed ahead of assistant.completed/tool/workspace evidence.
      recordStatus(record, update.status);
      return true;
    };

    if (record.reconciliationRequired) {
      record.reconciliationRequired = false;
      if (typeof adapter.reconcileRun === "function") {
        try {
          const reconciled = await adapter.reconcileRun(
            record.vendorRunId,
            record,
            { publishArtifact },
          );
          if (applyUpdate(reconciled)) {
            persistState();
            return;
          }
        } catch (cause) {
          record.error = `host_restart_reconciliation_required: ${
            cause instanceof Error ? cause.message : String(cause)
          }`.slice(0, 2_000);
        }
      }
      if (!record.error) {
        record.error =
          "host_restart_reconciliation_required: Host 重启后未能恢复该 Provider 进程。";
      }
      record.terminalEvent = true;
      record.status = "failed";
      record.journal.append({
        id: `${record.id}:host-restart`,
        type: "run.failed",
        data: {
          summary: "Remote CLI Host 重启，运行未能恢复，已完成终态对账。",
          code: "host_restart_reconciliation_required",
          detail: record.error,
        },
      });
      persistState();
      return;
    }

    if (!adapter.getRun) return;
    const update = await adapter.getRun(record.vendorRunId, record, {
      publishArtifact,
    });
    // The dispatch fallback for adapters without getRun() must not settle a
    // live record; only real adapter statuses may free a Runtime slot.
    if (
      update &&
      typeof update === "object" &&
      typeof update.error === "string" &&
      update.error.startsWith("adapter_unavailable")
    )
      return;
    applyUpdate(update);
    persistState();
  }

  const activeStreams = new Set();

  function closeStream(stream) {
    if (!activeStreams.delete(stream)) return;
    clearInterval(stream.timer);
    stream.unsubscribe?.();
    if (!stream.response.writableEnded && !stream.response.destroyed)
      stream.response.end();
  }

  const server = createServer(async (request, response) => {
    try {
      if (!authorize(bearer(request)))
        return error(
          response,
          401,
          "unauthorized",
          "Gateway token is invalid.",
        );
      const url = new URL(request.url || "/", "http://localhost");
      const scopedRuntimeId = requestRuntimeId(request, url);
      if (request.method === "GET" && url.pathname === "/capabilities") {
        const selected =
          runtimes.find((runtime) => runtime.runtimeId === scopedRuntimeId) ||
          (runtimes.length === 1 ? runtimes[0] : undefined);
        const reported =
          selected?.adapter?.capabilities || declaredCapabilities;
        const runtimeAdapter = selected?.adapter || adapter;
        const permission = reported.permissions || {};
        const interactive = permission.interactive !== false;
        const nativeVersion =
          typeof runtimeAdapter?.nativeVersion === "function"
            ? await Promise.resolve(runtimeAdapter.nativeVersion()).catch(
                () => undefined,
              )
            : undefined;
        return json(response, 200, {
          protocolVersion: "1.0",
          plugin: {
            id: AGENTS_ONE_PLUGIN_ID,
            version: AGENTS_ONE_PLUGIN_VERSION,
            kind: "remote-gateway",
          },
          agent: {
            id: agent.id,
            kind: agent.kind,
            displayName: agent.displayName || agent.id,
            ...(typeof (nativeVersion || agent.version) === "string" &&
            (nativeVersion || agent.version).trim()
              ? {
                  version: (nativeVersion || agent.version).trim().slice(0, 64),
                  ...(nativeVersion
                    ? { nativeVersion: nativeVersion.trim().slice(0, 64) }
                    : {}),
                }
              : {}),
          },
          ...(Array.isArray(runtimes) && runtimes.length
            ? {
                runtimes: runtimes.map((runtime) => ({
                  runtimeId: runtime.runtimeId,
                  displayName: runtime.displayName || runtime.runtimeId,
                  ...(runtime.kind ? { kind: runtime.kind } : {}),
                  ...(runtime.adapterId
                    ? { adapterId: runtime.adapterId }
                    : {}),
                  ...(runtime.adapterVersion
                    ? { adapterVersion: runtime.adapterVersion }
                    : {}),
                  ...(runtime.enabled === false ? { enabled: false } : {}),
                })),
              }
            : {}),
          capabilities: {
            ...reported,
            permissions: {
              interactive,
              deletionConfirmation:
                interactive && permission.deletionConfirmation !== false,
              policyVersion: 1,
              // This Host can run full access natively on its own device; an
              // Office Grant is optional. Older Hosts omit the flag.
              nativeFullAccess:
                permission.nativeFullAccess !== false &&
                permission.modes?.includes("full_access") !== false,
              modes: permission.modes || [
                "analysis",
                "safe_write",
                "full_access",
              ],
            },
            conversation: {
              stream: "sse",
              continuation: reported.sessions?.resume !== false,
            },
            tasks: {
              start: true,
              get: true,
              cancel: Boolean(runtimeAdapter.cancelRun),
            },
            artifacts: {
              ...(reported.artifacts && typeof reported.artifacts === "object"
                ? reported.artifacts
                : {}),
              // The Host materializes uploaded inputs for the next Run even
              // when the vendor adapter has no upload helper of its own.
              upload: true,
              download: reported.artifacts?.download !== false,
              // Every Host-managed CLI adapter now exposes a deliver_file tool
              // unless it explicitly opts out.
              deliver: reported.artifacts?.deliver !== false,
            },
            eventStream: {
              ...eventStreamCapability("poll", reported.eventStream || {}),
              // This Host streams /runs/{id}/events instead of ending it after
              // the backlog, so a desktop may subscribe instead of polling.
              push: true,
            },
            ...(reported.officeWorkspace === true
              ? {
                  officeWorkspaceBridge: {
                    enabled: true,
                    protocolVersion: 1,
                    operations: [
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
                    ],
                    maxOperationBytes: 256 * 1024,
                    maxConcurrentExecutions: 1,
                  },
                }
              : {}),
          },
          limits: {
            maxConcurrentRuns: 2,
            defaultTimeoutSeconds: 120,
            maxTimeoutSeconds: 600,
            ...limits,
          },
        });
      }
      if (request.method === "GET" && url.pathname === "/probe") {
        const selected =
          runtimes.find((runtime) => runtime.runtimeId === scopedRuntimeId) ||
          (runtimes.length === 1 ? runtimes[0] : undefined);
        const runtimeAdapter = selected?.adapter || adapter;
        if (!selected || typeof runtimeAdapter.probe !== "function")
          return error(
            response,
            404,
            "probe_unsupported",
            "This Runtime does not expose a live probe.",
          );
        try {
          const result = await runtimeAdapter.probe();
          return json(response, 200, {
            protocolVersion: "1.0",
            runtimeId: selected.runtimeId,
            healthy: result?.healthy === true,
            capabilities:
              result?.capabilities && typeof result.capabilities === "object"
                ? result.capabilities
                : {},
            checkedAt: Date.now(),
            ...(typeof result?.message === "string" && result.message.trim()
              ? { message: result.message.trim().slice(0, 500) }
              : {}),
            ...(typeof result?.runtimeVersion === "string" &&
            result.runtimeVersion.trim()
              ? { runtimeVersion: result.runtimeVersion.trim().slice(0, 64) }
              : {}),
          });
        } catch (cause) {
          return error(
            response,
            502,
            "probe_failed",
            sanitizeEventText(
              cause instanceof Error ? cause.message : String(cause),
            ),
          );
        }
      }
      if (request.method === "GET" && url.pathname === "/models") {
        const selected =
          runtimes.find((runtime) => runtime.runtimeId === scopedRuntimeId) ||
          (runtimes.length === 1 ? runtimes[0] : undefined);
        const runtimeAdapter = selected?.adapter || adapter;
        if (typeof runtimeAdapter.listModels !== "function")
          return error(
            response,
            404,
            "models_unsupported",
            "This Runtime does not expose a model catalogue.",
          );
        try {
          const models = await runtimeAdapter.listModels();
          return json(response, 200, {
            models: (Array.isArray(models) ? models : [])
              .slice(0, 100)
              .flatMap((item) => {
                if (!item || typeof item !== "object") return [];
                const id =
                  typeof item.id === "string"
                    ? item.id.trim().slice(0, 256)
                    : "";
                if (!id) return [];
                return [
                  {
                    id,
                    ...(typeof item.provider === "string" &&
                    item.provider.trim()
                      ? { provider: item.provider.trim().slice(0, 64) }
                      : {}),
                    ...(typeof item.displayName === "string" &&
                    item.displayName.trim()
                      ? { displayName: item.displayName.trim().slice(0, 160) }
                      : {}),
                    ...(Array.isArray(item.reasoningEfforts)
                      ? {
                          reasoningEfforts: item.reasoningEfforts
                            .filter((effort) => typeof effort === "string")
                            .slice(0, 12),
                        }
                      : {}),
                    ...(typeof item.imageInput === "boolean"
                      ? { imageInput: item.imageInput }
                      : {}),
                    ...(item.isDefault === true ? { isDefault: true } : {}),
                  },
                ];
              }),
          });
        } catch (cause) {
          return error(
            response,
            502,
            "models_unavailable",
            cause instanceof Error
              ? cause.message
              : "The Runtime model catalogue is unavailable.",
          );
        }
      }
      if (request.method === "POST" && url.pathname === "/artifacts") {
        const input = await readJsonBody(
          request,
          MAX_ARTIFACT_UPLOAD_REQUEST_BYTES,
        );
        const contentBase64 =
          typeof input.contentBase64 === "string"
            ? input.contentBase64
            : typeof input.content_base64 === "string"
              ? input.content_base64
              : "";
        if (
          typeof input.name !== "string" ||
          !input.name.trim() ||
          typeof input.mime !== "string" ||
          !input.mime.trim() ||
          !contentBase64
        ) {
          return error(
            response,
            422,
            "invalid_artifact",
            "name, mime and contentBase64 are required.",
          );
        }
        const bytes = Buffer.from(contentBase64, "base64");
        if (!bytes.length || bytes.length > maxArtifactBytes) {
          return error(
            response,
            413,
            "artifact_too_large",
            "Artifact exceeds the upload limit.",
          );
        }
        cleanupUploadedInputs();
        const localId = `artifact_${randomUUID()}`;
        const name = safeInputName(input.name);
        const mime = input.mime.trim();
        const sha256 =
          typeof input.sha256 === "string"
            ? input.sha256.trim().toLowerCase()
            : undefined;
        const stored = {
          id: localId,
          name,
          mime,
          sha256,
          bytes,
          createdAt: Date.now(),
        };
        // The Host can always materialize an uploaded input for the next Run.
        // An adapter may additionally keep its own upload artifact, but the
        // native CLIs in this SDK do not need to implement it.
        uploadedInputs.set(localId, stored);
        if (typeof adapter.uploadArtifact === "function") {
          try {
            const uploaded = await adapter.uploadArtifact(
              {
                name,
                mime,
                size: bytes.length,
                sha256,
                contentBase64,
                bytes,
              },
              {
                request,
                runtimeId: scopedRuntimeId,
                record: scopedRuntimeId
                  ? { runtimeId: scopedRuntimeId }
                  : undefined,
              },
            );
            if (uploaded && typeof uploaded.id === "string") {
              uploadedInputs.set(uploaded.id, { ...stored, id: uploaded.id });
              return json(response, 201, uploaded);
            }
          } catch {
            // Fall back to the Host-owned copy so attachment dispatch still
            // works when an adapter's upload helper is unavailable.
          }
        }
        return json(response, 201, {
          id: localId,
          name,
          mime,
          size: bytes.length,
          ...(sha256 ? { sha256 } : {}),
        });
      }
      const artifactMatch = url.pathname.match(/^\/artifacts\/([^/]+)$/);
      if (request.method === "GET" && artifactMatch) {
        const artifactId = decodeURIComponent(artifactMatch[1]);
        const runtimeId = scopedRuntimeId;
        const local = publishedArtifacts.get(artifactId);
        if (local && !artifactBelongsToRuntime(local, runtimeId))
          return error(
            response,
            404,
            "artifact_not_found",
            "Artifact was not found.",
          );
        const localBytes = localArtifactBytes(local);
        let localDownload;
        if (local && localBytes) {
          localDownload = { ...local, bytes: localBytes };
          delete localDownload.runtimeId;
          delete localDownload.bytesPath;
        }
        const downloaded =
          localDownload ||
          (typeof adapter.getArtifact === "function"
            ? await adapter.getArtifact(artifactId, {
                request,
                runtimeId,
                record: runtimeId ? { runtimeId } : undefined,
              })
            : undefined);
        if (!downloaded && typeof adapter.getArtifact !== "function") {
          return error(
            response,
            404,
            "artifact_not_found",
            "Artifact was not found.",
          );
        }
        if (
          !downloaded ||
          typeof downloaded !== "object" ||
          typeof downloaded.id !== "string"
        ) {
          return error(
            response,
            502,
            "invalid_artifact_response",
            "The adapter did not return a valid artifact.",
          );
        }
        const payload = { ...downloaded };
        if (Buffer.isBuffer(payload.bytes)) {
          payload.contentBase64 = payload.bytes.toString("base64");
          delete payload.bytes;
        }
        if (
          typeof payload.content_base64 === "string" &&
          typeof payload.contentBase64 !== "string"
        ) {
          payload.contentBase64 = payload.content_base64;
        }
        return json(response, 200, payload);
      }
      if (request.method === "POST" && url.pathname === "/workspace-grants") {
        const input = await readJsonBody(request);
        const requestedRuntimeId =
          (multiRuntime ? scopedRuntimeId : undefined) ||
          (typeof input.runtimeId === "string" ? input.runtimeId.trim() : "") ||
          (runtimes.length === 1 ? runtimes[0].runtimeId : agent.id);
        if (
          multiRuntime &&
          scopedRuntimeId &&
          input.runtimeId !== undefined &&
          input.runtimeId !== scopedRuntimeId
        ) {
          return error(
            response,
            403,
            "runtime_route_mismatch",
            "Workspace Grant does not match the Runtime route.",
          );
        }
        const registered = workspaceBridge.registerGrant({
          ...input,
          runtimeId: requestedRuntimeId,
        });
        return json(response, 201, registered);
      }
      const workspaceResultItemRoute = url.pathname.match(
        /^\/workspace-grants\/([^/]+)\/results\/([^/]+)$/,
      );
      if (workspaceResultItemRoute && request.method === "GET") {
        const grantId = decodeURIComponent(workspaceResultItemRoute[1]);
        try {
          const state = workspaceBridge.getState(grantId);
          if (
            multiRuntime &&
            (!scopedRuntimeId || state.runtimeId !== scopedRuntimeId)
          )
            return error(response, 404, "grant_not_found", "Grant not found.");
          const value = workspaceBridge.getResult(
            grantId,
            decodeURIComponent(workspaceResultItemRoute[2]),
          );
          return value
            ? json(response, 200, value)
            : error(response, 404, "result_not_found", "Result not found.");
        } catch (cause) {
          return error(
            response,
            404,
            "grant_not_found",
            cause instanceof Error ? cause.message : "Grant not found.",
          );
        }
      }
      const workspaceGrantRoute = url.pathname.match(
        /^\/workspace-grants\/([^/]+)\/(pull|results|revoke)$/,
      );
      if (workspaceGrantRoute) {
        const grantId = decodeURIComponent(workspaceGrantRoute[1]);
        const action = workspaceGrantRoute[2];
        let grantState;
        try {
          grantState = workspaceBridge.getState(grantId);
          if (
            multiRuntime &&
            (!scopedRuntimeId || grantState.runtimeId !== scopedRuntimeId)
          )
            return error(response, 404, "grant_not_found", "Grant not found.");
        } catch (cause) {
          return error(
            response,
            404,
            "grant_not_found",
            cause instanceof Error ? cause.message : "Grant not found.",
          );
        }
        if (action === "pull" && request.method === "POST") {
          // Long poll: an idle Office scheduler should not spend a fixed
          // interval sleeping while a remote tool call is waiting for it.
          const controller = new AbortController();
          const abort = () => controller.abort();
          response.once("close", abort);
          if (response.destroyed) abort();
          try {
            const pulled =
              typeof workspaceBridge.pullLong === "function"
                ? await workspaceBridge.pullLong(
                    grantId,
                    PULL_LONG_POLL_MS,
                    controller.signal,
                  )
                : workspaceBridge.pull(grantId);
            if (!controller.signal.aborted)
              return json(response, pulled.request ? 200 : 202, {
                ...pulled,
                grantId,
                runtimeId: grantState.runtimeId,
              });
          } catch (cause) {
            if (controller.signal.aborted) return;
            try {
              workspaceBridge.getState(grantId);
            } catch {
              return error(
                response,
                404,
                "grant_not_found",
                "Grant not found.",
              );
            }
            throw cause;
          } finally {
            response.off("close", abort);
          }
          return;
        }
        if (action === "results" && request.method === "POST") {
          const input = await readJsonBody(request);
          const completed = workspaceBridge.complete(
            grantId,
            input.result && typeof input.result === "object"
              ? input.result
              : input,
          );
          return json(response, 200, completed);
        }
        if (action === "revoke" && request.method === "POST") {
          const revoked = workspaceBridge.revokeGrant(grantId);
          return json(response, 200, { ...revoked, grantId });
        }
        return error(
          response,
          405,
          "method_not_allowed",
          "Workspace route method is not allowed.",
        );
      }
      if (request.method === "POST" && url.pathname === "/runs") {
        const input = await readJsonBody(request);
        if (!validRunInput(input))
          return error(response, 422, "invalid_run", "input.text is required.");
        const requestedRuntimeId =
          (multiRuntime ? scopedRuntimeId : undefined) ||
          (typeof input.runtimeId === "string"
            ? input.runtimeId
            : typeof input.input.runtimeId === "string"
              ? input.input.runtimeId
              : undefined);
        if (
          multiRuntime &&
          [input.runtimeId, input.input.runtimeId].some(
            (value) => value !== undefined && value !== requestedRuntimeId,
          )
        ) {
          return error(
            response,
            403,
            "runtime_route_mismatch",
            "Run does not match the Runtime route.",
          );
        }
        if (multiRuntime && scopedRuntimeId && input.runtimeId === undefined) {
          input.runtimeId = scopedRuntimeId;
        }
        const idempotencyKey = requestIdempotencyKey(request, input);
        if (idempotencyKey) {
          const fingerprint = requestFingerprint(input);
          const previous = idempotency.get(idempotencyKey);
          if (previous) {
            if (previous.fingerprint !== fingerprint) {
              return error(
                response,
                409,
                "idempotency_conflict",
                "Idempotency-Key 已绑定到不同的运行请求。",
              );
            }
            const existing = runs.get(previous.runId);
            if (existing) return json(response, 202, runPayload(existing));
          }
        }
        const isActive = (candidate) =>
          ["queued", "running", "cancelling"].includes(candidate.status);
        let activeRuns = [...runs.values()].filter(isActive);
        let activeRuntimeRuns = activeRuns.filter(
          (candidate) => candidate.runtimeId === requestedRuntimeId,
        );
        const maxRuntimeConcurrentRuns = Math.max(
          1,
          Math.min(
            Number(
              limits.runtimeLimits?.[requestedRuntimeId]?.maxConcurrentRuns,
            ) ||
              Number(limits.maxConcurrentRunsPerRuntime) ||
              maxConcurrentRuns,
            100,
          ),
        );
        if (
          activeRuns.length >= maxConcurrentRuns ||
          (requestedRuntimeId &&
            activeRuntimeRuns.length >= maxRuntimeConcurrentRuns)
        ) {
          // A run that finished while nobody was polling it keeps its stale
          // record status until an explicit query; reconcile the blocking
          // records from the adapter before refusing admission so finished
          // slots are freed instead of leaking the Runtime concurrency slot.
          for (const candidate of activeRuntimeRuns) await refresh(candidate);
          activeRuns = activeRuns.filter(isActive);
          activeRuntimeRuns = activeRuns.filter(
            (candidate) => candidate.runtimeId === requestedRuntimeId,
          );
        }
        if (
          activeRuns.length >= maxConcurrentRuns ||
          (requestedRuntimeId &&
            activeRuntimeRuns.length >= maxRuntimeConcurrentRuns)
        ) {
          return error(
            response,
            429,
            "run_limit_reached",
            "远程智能体当前运行数已达到上限，请稍后重试。",
          );
        }
        const defaultRuntimeId =
          requireOwnedProviderSession && runtimes.length === 1
            ? runtimes[0].runtimeId
            : undefined;
        const runtimeRuns = [...runs.values()]
          .reverse()
          .filter(
            (candidate) =>
              (candidate.runtimeId ?? defaultRuntimeId) ===
              (requestedRuntimeId ?? defaultRuntimeId),
          );
        // Older clients may send a provider session ID as the conversation ID.
        // Prefer an exact conversation match over the legacy alias.
        const exactConversation = runtimeRuns.some(
          (candidate) => candidate.conversationId === input.conversationId,
        );
        const legacyConversation =
          input.conversationId &&
          !exactConversation &&
          runtimeRuns.find(
            (candidate) => candidate.sessionId === input.conversationId,
          );
        const conversationId =
          legacyConversation?.conversationId ||
          input.conversationId ||
          `conversation_${randomUUID()}`;
        const previous = runtimeRuns.find(
          (candidate) =>
            candidate.conversationId === conversationId &&
            typeof candidate.sessionId === "string" &&
            candidate.sessionId,
        );
        if (
          requireOwnedProviderSession &&
          [input.sessionId, input.input.sessionId].some(
            (value) => value !== undefined && value !== previous?.sessionId,
          )
        ) {
          return error(
            response,
            403,
            "provider_session_mismatch",
            "Provider session does not belong to this Runtime conversation.",
          );
        }
        const id = `run_${randomUUID()}`;
        const record = {
          id,
          status: "queued",
          conversationId,
          runtimeId: requestedRuntimeId,
          input,
          requestedModel:
            typeof input.model === "string"
              ? input.model.trim()
              : typeof input.input?.model === "string"
                ? input.input.model.trim()
                : undefined,
          artifacts: [],
          journal: new EventJournal({ runId: id, maxEvents }),
          vendorRunId: undefined,
        };
        record.persist = persistState;
        const emit = (event) => {
          const appended = record.journal.append(event);
          // Transient deltas are forwarded to subscribers but never persisted.
          if (appended) persistState();
          return appended;
        };
        emit({
          type: "run.started",
          data: { summary: "任务已派发到远程智能体。" },
        });
        runs.set(id, record);
        if (idempotencyKey) {
          idempotency.set(idempotencyKey, {
            runId: id,
            fingerprint: requestFingerprint(input),
          });
        }
        persistState();
        const runtimeId = record.runtimeId;
        // Keep routing metadata explicit for adapters that do not inspect the
        // full request body. The top-level field remains backward compatible.
        let started;
        try {
          // Bind the adapter's first turn to the exact identity returned by
          // the Gateway. Keep provider session IDs separate from this ID,
          // including after the durable Gateway journal is reopened.
          const adapterInput = {
            ...input,
            conversationId: record.conversationId,
            ...(previous?.sessionId &&
            !input.sessionId &&
            !input.input?.sessionId
              ? { sessionId: previous.sessionId }
              : {}),
          };
          const materialized = materializeInputArtifacts(
            record,
            input.input?.artifactIds,
          );
          if (materialized) {
            record.cleanupInputs = materialized.cleanup;
            const listing = materialized.files
              .map(
                (file) => `- ${file.path} (${file.mime}, ${file.size} bytes)`,
              )
              .join("\n");
            adapterInput.input = {
              ...(adapterInput.input || {}),
              text: `${adapterInput.input?.text || ""}\n\n[Agents One 附件]\n用户为本轮上传了以下文件，已保存在执行主机：\n${listing}\n请按需读取这些文件，并如实说明你实际读取的内容。`,
              inputArtifacts: materialized.files.map(
                ({ id: artifactId, name, mime, size, sha256 }) => ({
                  id: artifactId,
                  name,
                  mime,
                  size,
                  ...(sha256 ? { sha256 } : {}),
                }),
              ),
            };
          }
          started = await adapter.startRun(adapterInput, {
            runId: id,
            emit,
            runtimeId,
            publishArtifact: artifactPublisher(record),
            authorizeTool: async (name, toolInput = {}) => {
              if (
                record.permissionRevoked ||
                !["queued", "running"].includes(record.status)
              )
                return false;
              const mode =
                input.execution?.permissionMode ||
                input.input?.permissionMode ||
                ([
                  "analysis",
                  "safe_write",
                  "full_access",
                  "implementation",
                ].includes(input.mode)
                  ? input.mode
                  : input.execution?.permission === "write"
                    ? "full_access"
                    : "analysis");
              const decision = toolPermissionDecision(mode, name, toolInput);
              if (decision !== "confirm") return decision === "allow";
              if (!["queued", "running"].includes(record.status)) return false;
              record.permissionRequests ||= new Map();
              if (
                record.permissionRequests.size >= 16 ||
                JSON.stringify(toolInput).length > 256 * 1024
              )
                return false;
              const requestId = "permission_" + randomUUID();
              return new Promise((resolve) => {
                record.permissionRequests.set(requestId, {
                  id: requestId,
                  name,
                  input: toolInput,
                  resolve: (allowed) => {
                    record.permissionRequests.delete(requestId);
                    resolve(allowed);
                  },
                });
              });
            },
          });
        } catch (cause) {
          runs.delete(id);
          if (idempotencyKey) idempotency.delete(idempotencyKey);
          throw cause;
        }
        if (started?.vendorRunId) record.vendorRunId = started.vendorRunId;
        if (started?.sessionId) record.sessionId = String(started.sessionId);
        recordStatus(record, started?.status);
        return json(response, 202, runPayload(record));
      }
      const approvalRoute = url.pathname.match(
        /^\/runs\/([^/]+)\/permissions\/([^/]+)$/,
      );
      if (request.method === "POST" && approvalRoute) {
        const owner = runs.get(decodeURIComponent(approvalRoute[1]));
        if (
          multiRuntime &&
          (!scopedRuntimeId || owner?.runtimeId !== scopedRuntimeId)
        )
          return error(response, 404, "run_not_found", "Run not found.");
        const requestId = decodeURIComponent(approvalRoute[2]);
        const approval = owner?.permissionRequests?.get(requestId);
        if (!approval || !["queued", "running"].includes(owner.status))
          return error(
            response,
            409,
            "permission_unavailable",
            "Permission request is no longer active.",
          );
        const body = await readJsonBody(request);
        if (typeof body.allowed !== "boolean")
          return error(
            response,
            422,
            "invalid_permission",
            "allowed must be boolean.",
          );
        if (owner.permissionRequests?.get(requestId) !== approval)
          return error(
            response,
            409,
            "permission_unavailable",
            "Permission request is no longer active.",
          );
        approval.resolve(body.allowed);
        return json(response, 200, { accepted: true });
      }
      const match = url.pathname.match(
        /^\/runs\/([^/]+)(?:\/(cancel|events))?$/,
      );
      if (!match)
        return error(response, 404, "not_found", "Resource not found.");
      const record = runs.get(decodeURIComponent(match[1]));
      if (
        !record ||
        (multiRuntime &&
          (!scopedRuntimeId || record.runtimeId !== scopedRuntimeId))
      )
        return error(response, 404, "run_not_found", "Run not found.");
      if (request.method === "POST" && match[2] === "cancel") {
        if (!adapter.cancelRun)
          return error(
            response,
            409,
            "cancel_unsupported",
            "Cancellation is unsupported.",
          );
        if (
          ["succeeded", "failed", "cancelled", "timed_out"].includes(
            record.status,
          )
        ) {
          return error(
            response,
            409,
            "run_state_conflict",
            "运行已经进入终态，无法取消；请查询原 Run。",
          );
        }
        if (record.status === "cancelling")
          return json(response, 202, runPayload(record));
        record.permissionRevoked = true;
        for (const permission of record.permissionRequests?.values() || [])
          permission.resolve(false);
        record.permissionRequests?.clear();
        const accepted = await adapter.cancelRun(record.vendorRunId, record);
        if (accepted === false) {
          await refresh(record);
          if (
            ["succeeded", "failed", "cancelled", "timed_out"].includes(
              record.status,
            )
          ) {
            return error(
              response,
              409,
              "run_state_conflict",
              "运行已完成，无法取消；请查询原 Run。",
            );
          }
        }
        recordStatus(record, "cancelling");
        record.journal.append({
          type: "run.status",
          data: { summary: "正在取消远程任务。" },
        });
        persistState();
        return json(response, 202, runPayload(record));
      }
      await refresh(record);
      if (request.method === "GET" && match[2] === "events") {
        const after = eventCursor(request, url, record.journal);
        const live = url.searchParams.get("live") === "1";
        if (live && activeStreams.size >= MAX_EVENT_STREAMS) {
          return error(
            response,
            503,
            "event_stream_busy",
            "Too many live event streams.",
          );
        }
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
        });
        const write = (event) => {
          if (response.writableEnded || response.destroyed) return;
          response.write(
            `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          );
          if (live && response.writableLength > 1024 * 1024) response.destroy();
        };
        for (const event of record.journal.after(after)) write(event);
        // Snapshot reads retain their original finite-response contract.
        if (
          !live ||
          TERMINAL_STATUSES.includes(record.status) ||
          response.destroyed
        ) {
          if (!response.destroyed) response.end();
          return;
        }
        const stream = {
          record,
          response,
          timer: undefined,
          unsubscribe: undefined,
        };
        stream.unsubscribe = record.journal.subscribe((event) => {
          write(event);
          if (TERMINAL_STATUSES.includes(record.status)) closeStream(stream);
        });
        // Adapter emits only update the journal; status, output, artifacts and
        // model metadata still advance through refresh, so a live stream needs
        // its own bounded refresh loop.
        stream.timer = setInterval(() => {
          void refresh(record)
            .then(() => {
              if (TERMINAL_STATUSES.includes(record.status))
                closeStream(stream);
            })
            .catch(() => undefined);
        }, EVENT_STREAM_REFRESH_MS);
        stream.timer.unref?.();
        activeStreams.add(stream);
        response.once("close", () => closeStream(stream));
        return;
      }
      if (request.method === "GET") {
        const raw = url.searchParams.get("afterSequence");
        const parsed = raw === null ? undefined : Number(raw);
        return json(
          response,
          200,
          runPayload(
            record,
            Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined,
          ),
        );
      }
      return error(response, 405, "method_not_allowed", "Method not allowed.");
    } catch (cause) {
      const status =
        Number.isInteger(cause?.status) && cause.status >= 400
          ? cause.status
          : 500;
      const code =
        typeof cause?.code === "string" ? cause.code : "gateway_error";
      const message =
        typeof cause?.message === "string"
          ? cause.message
          : "The adapter could not process this request.";
      return error(response, status, code, message);
    }
  });

  return {
    protocol: EVENT_STREAM_PROTOCOL,
    server,
    workspaceBridge,
    listen: (port, host = "127.0.0.1") =>
      new Promise((resolve) => server.listen(port, host, resolve)),
    close: () => {
      for (const stream of [...activeStreams]) closeStream(stream);
      for (const run of runs.values()) {
        run.permissionRevoked = true;
        for (const permission of run.permissionRequests?.values() || [])
          permission.resolve(false);
        run.permissionRequests?.clear();
      }
      return new Promise((resolve, reject) =>
        server.close((cause) => (cause ? reject(cause) : resolve())),
      );
    },
  };
}
