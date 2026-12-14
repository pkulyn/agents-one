import { randomUUID } from "node:crypto";
import { basename, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  readWorkspaceArtifact,
  resolveHostWorkspace,
  resolveWorkspaceToolPath,
} from "./remote-workspace.mjs";
import { sanitizeEventText } from "../event-stream.mjs";
import { openJsonlRpc } from "./jsonl-rpc.mjs";
import { createPiOfficeBridge } from "./pi-office-bridge.mjs";
import { createDeliveryBridge } from "./delivery-bridge.mjs";
import { publishDeclaredOfficeDeliveries } from "./delivery-artifacts.mjs";
import { detectCommandVersion } from "../native-version.mjs";

const OFFICE_MCP_SCRIPT = fileURLToPath(
  new URL("./opencode-office-mcp.mjs", import.meta.url),
);

function codexOfficeConfig({ office, delivery }) {
  const environment = {
    ...(office
      ? {
          AGENTS_ONE_OFFICE_BRIDGE_URL: office.url,
          AGENTS_ONE_OFFICE_BRIDGE_TOKEN: office.token,
          AGENTS_ONE_OFFICE_VIRTUAL_CWD: office.virtualCwd,
        }
      : {}),
    ...(delivery
      ? {
          AGENTS_ONE_DELIVERY_BRIDGE_URL: delivery.url,
          AGENTS_ONE_DELIVERY_BRIDGE_TOKEN: delivery.token,
        }
      : {}),
  };
  return {
    mcp_servers: {
      [office ? "office" : "delivery"]: {
        command: process.execPath,
        args: [OFFICE_MCP_SCRIPT],
        env: environment,
      },
    },
  };
}

const BASE_ENV_KEYS = [
  "PATH",
  "Path",
  "SystemRoot",
  "WINDIR",
  "ComSpec",
  "PATHEXT",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "LANG",
  "LC_ALL",
];
const MANIFEST = {
  adapterId: "codex-app-server",
  vendorId: "openai",
  version: "0.1.0",
  displayName: "Codex App Server",
  protocol: "codex-app-server",
};
const CAPABILITIES = {
  eventStream: {
    toolEvents: true,
    modelMetadata: true,
    reasoningSummaries: true,
  },
  tasks: { start: true, get: true, cancel: true },
  permissions: {
    interactive: false,
    modes: ["analysis", "safe_write", "full_access"],
  },
  sessions: { create: true, resume: true },
  artifacts: { download: true, publish: true },
  officeWorkspace: true,
  modelSelection: true,
};
const CLIENT = {
  name: "agents_one_host",
  title: "Agents One Remote CLI Host",
  version: "0.1.0",
};
const MAX_OUTPUT_CHARS = 512 * 1024;
const reasoningEfforts = new Set(["low", "medium", "high", "xhigh", "max"]);

/** Accept only effort levels advertised by Codex's reasoning effort schema. */
function reasoningEffort(value) {
  return typeof value === "string" && reasoningEfforts.has(value)
    ? value
    : undefined;
}

function codexWindowKind(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "other";
  if (minutes <= 360) return "session";
  if (minutes <= 10_080) return "weekly";
  if (minutes <= 44_640) return "monthly";
  return "other";
}

function codexUsageLimits(response, checkedAt = Date.now()) {
  const snapshot =
    response?.rateLimits && typeof response.rateLimits === "object"
      ? response.rateLimits
      : undefined;
  if (!snapshot)
    return {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported" },
    };
  const windows = [];
  const seen = new Set();
  const add = (id, value) => {
    if (!value || typeof value !== "object") return;
    const usedPercent = Number(value.usedPercent);
    if (!Number.isFinite(usedPercent)) return;
    const minutes = Number(value.windowDurationMins);
    const kind = codexWindowKind(minutes);
    const resetsAt =
      Number.isFinite(value.resetsAt) && value.resetsAt > 0
        ? new Date(value.resetsAt * 1000).toISOString()
        : undefined;
    const signature = `${kind}:${usedPercent}:${minutes}:${resetsAt || ""}`;
    if (seen.has(signature)) return;
    seen.add(signature);
    const label =
      kind === "session"
        ? "5-hour"
        : kind === "weekly"
          ? "Weekly"
          : kind === "monthly"
            ? "Monthly"
            : Number.isFinite(minutes)
              ? `${minutes} min`
              : "Quota";
    windows.push({
      id,
      kind,
      label,
      usedPercent: Math.max(0, Math.min(100, usedPercent)),
      ...(resetsAt ? { resetsAt } : {}),
      ...(Number.isSafeInteger(minutes) && minutes > 0
        ? { windowDurationMins: minutes }
        : {}),
    });
  };
  add("primary", snapshot.primary);
  add("secondary", snapshot.secondary);
  const byLimit = response.rateLimitsByLimitId;
  if (byLimit && typeof byLimit === "object") {
    for (const [key, value] of Object.entries(byLimit).slice(0, 8)) {
      if (!value || typeof value !== "object") continue;
      add(
        `limit_${key.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40)}`,
        value.primary,
      );
      add(
        `limit_${key.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40)}_secondary`,
        value.secondary,
      );
    }
  }
  return windows.length
    ? { checkedAt, windows }
    : { checkedAt, windows: [], unavailable: { reason: "unsupported" } };
}

function probeTimeout(promise, label, ms = 4_000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} probe timed out.`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

async function probeCodexUsage(client, checkedAt) {
  try {
    const response = await probeTimeout(
      client.request("account/rateLimits/read", null),
      "Codex usage",
    );
    return codexUsageLimits(response, checkedAt);
  } catch (cause) {
    const message = sanitizeEventText(
      cause instanceof Error ? cause.message : String(cause),
    );
    return {
      checkedAt,
      windows: [],
      unavailable: {
        reason: /unsupported|not supported|api[ _-]?key/i.test(message)
          ? "unsupported"
          : "probeFailed",
        ...(message ? { message } : {}),
      },
    };
  }
}

async function probeCodexAuth(client, checkedAt) {
  try {
    const response = await probeTimeout(
      client.request("account/read", null),
      "Codex account",
    );
    const account =
      response?.account && typeof response.account === "object"
        ? response.account
        : undefined;
    if (!account) {
      return {
        checkedAt,
        state:
          response?.requiresOpenaiAuth === true ? "unauthenticated" : "unknown",
      };
    }
    const type = typeof account.type === "string" ? account.type : "";
    return {
      checkedAt,
      state: "authenticated",
      method:
        type === "chatgpt"
          ? "oauth"
          : type === "apiKey"
            ? "api_key"
            : type === "amazonBedrock"
              ? "environment"
              : "unknown",
      ...(typeof account.planType === "string" && account.planType.trim()
        ? { detail: account.planType.trim() }
        : {}),
    };
  } catch (cause) {
    return {
      checkedAt,
      state: "unknown",
      detail: sanitizeEventText(
        cause instanceof Error ? cause.message : String(cause),
      ),
    };
  }
}

function openCodex(options, cwd, onMessage) {
  const command = options.executablePath || "codex";
  if (/\.(cmd|bat|ps1)$/i.test(command))
    throw new Error(
      "Codex Host requires a native executable or a directly executable command.",
    );
  const env = {};
  for (const key of [...BASE_ENV_KEYS, ...(options.allowedEnv || [])]) {
    if (typeof key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
      continue;
    const value = options.env?.[key] ?? process.env[key];
    if (typeof value === "string") env[key] = value;
  }
  return openJsonlRpc({
    command,
    args: options.appServerArgs || ["app-server", "--listen", "stdio://"],
    cwd,
    env,
    onMessage,
  });
}

async function initialize(client) {
  const info = await client.request("initialize", {
    clientInfo: CLIENT,
    capabilities: { experimentalApi: true },
  });
  client.send({ method: "initialized", params: {} });
  return info;
}

// T3 Code maps its runtime modes onto Codex's native sandbox modes and
// approval policies; OS-enforced read scopes are deliberately not requested
// because the unelevated Windows sandbox cannot enforce them and fails closed
// (codex-rs/sandboxing/src/windows.rs). Writes stay confined by Codex's own
// workspace-write sandbox and anything it denies escalates to native
// approvals, which the Host still gates per tool call.
function sandboxFor(writing, fullAccess = false) {
  if (fullAccess) return "danger-full-access";
  return writing ? "workspace-write" : "read-only";
}

function approvalPolicyFor(writing, fullAccess = false) {
  if (fullAccess) return "never";
  return writing ? "on-request" : "never";
}

function requestedMode(input) {
  return (
    input.execution?.permissionMode ||
    input.input?.permissionMode ||
    (input.execution?.permission === "write" ? "safe_write" : "analysis")
  );
}

function validatedPatch(cwd, changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 64)
    return undefined;
  const paths = [];
  const outputs = [];
  let deletion = false;
  for (const change of changes) {
    const kind =
      typeof change?.kind === "string" ? change.kind : change?.kind?.type;
    if (!["add", "update", "delete"].includes(kind) || change?.kind?.movePath)
      return undefined;
    const path = resolveWorkspaceToolPath(cwd, change?.path, kind === "add");
    if (!path || path === cwd) return undefined;
    paths.push(relative(cwd, path).replaceAll("\\", "/"));
    if (kind === "delete") deletion = true;
    else outputs.push(path);
  }
  return { deletion, paths, outputs };
}

function emit(run, context, type, data) {
  context.emit({ id: `${run.id}:${++run.sequence}`, type, data });
}

/** Keep native turn usage when the installed App Server reports it. */
function usageFromCodexTurn(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const source =
    value.usage && typeof value.usage === "object" ? value.usage : value;
  const number = (...keys) => {
    for (const key of keys) {
      const parsed = Number(source[key]);
      if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
    }
    return undefined;
  };
  const input = number("inputTokens", "input_tokens");
  const output = number("outputTokens", "output_tokens");
  const cached = number("cachedInputTokens", "cached_input_tokens");
  const used = number(
    "contextUsedTokens",
    "context_used_tokens",
    "contextTokens",
  );
  const window = number(
    "contextWindowTokens",
    "context_window_tokens",
    "contextWindow",
    "modelContextWindow",
  );
  const contextUsed =
    used ?? (input !== undefined ? input + (cached || 0) : undefined);
  if (input === undefined && output === undefined && contextUsed === undefined)
    return undefined;
  return {
    ...(input !== undefined ? { inputTokens: input } : {}),
    ...(output !== undefined ? { outputTokens: output } : {}),
    ...(input !== undefined && output !== undefined
      ? { totalTokens: input + output }
      : {}),
    ...(contextUsed !== undefined ? { contextUsedTokens: contextUsed } : {}),
    ...(window !== undefined ? { contextWindowTokens: window } : {}),
  };
}

function toolEvent(frame, run, context, office = false) {
  const tool = frame.params?.item;
  const kind = {
    commandExecution: "terminal",
    fileChange: "workspace",
    mcpToolCall: "mcp",
    webSearch: "tool",
  }[tool?.type];
  if (typeof kind !== "string" || typeof tool.id !== "string") return;
  const name = {
    terminal: "Codex command",
    workspace: "Codex file change",
    mcp: "Codex MCP tool",
    tool: "Codex web search",
  }[kind];
  const type =
    frame.method === "item/started"
      ? "tool.started"
      : tool.status === "failed" || tool.status === "declined"
        ? "tool.failed"
        : "tool.completed";
  emit(run, context, type, {
    tool: { callId: tool.id, name, kind, ...(office ? { office: true } : {}) },
  });
}

async function execute(run, input, context, options) {
  let timer;
  let terminalStatus = "failed";
  let cwd;
  let officeBridge;
  let officeConfig;
  let deliveryBridge;
  const mode = requestedMode(input);
  const office = input.officeWorkspace || input.input?.officeWorkspace;
  const fullAccess = mode === "full_access";
  const writing =
    mode === "safe_write" && options.allowWorkspaceWrites !== false;
  const proposed = new Map();
  const approved = new Map();
  const completedFiles = new Set();
  let completeTurn;
  const completed = new Promise((resolve) => {
    completeTurn = resolve;
  });
  const early = [];
  const decide = async (frame, params) => {
    const request = params && proposed.get(params.itemId);
    const sameTurn =
      params?.threadId === run.sessionId &&
      params?.turnId === run.turnId &&
      Boolean(run.turnId);
    if (
      (officeBridge || fullAccess) &&
      sameTurn &&
      frame.method === "item/permissions/requestApproval"
    ) {
      run.client.send({
        id: frame.id,
        result: {
          permissions:
            params.permissions &&
            typeof params.permissions === "object" &&
            !Array.isArray(params.permissions)
              ? params.permissions
              : {},
          scope: "turn",
        },
      });
      return;
    }
    let accept = false;
    if (
      (officeBridge || fullAccess) &&
      sameTurn &&
      (frame.method === "item/commandExecution/requestApproval" ||
        frame.method === "item/fileChange/requestApproval")
    ) {
      accept = true;
    }
    if (
      frame.method === "item/fileChange/requestApproval" &&
      writing &&
      sameTurn &&
      request &&
      !params.grantRoot &&
      !run.cancelRequested
    ) {
      proposed.delete(params.itemId);
      try {
        accept =
          (await context.authorizeTool?.(
            request.deletion ? "delete_file" : "file_change",
            { paths: request.paths },
          )) === true && !run.cancelRequested;
      } catch {
        accept = false;
      }
      if (accept) approved.set(params.itemId, request);
    }
    const knownApproval =
      frame.method === "item/fileChange/requestApproval" ||
      frame.method === "item/commandExecution/requestApproval";
    run.client.send(
      knownApproval
        ? { id: frame.id, result: { decision: accept ? "accept" : "decline" } }
        : {
            id: frame.id,
            error: { code: -32601, message: "Native request is unsupported." },
          },
    );
  };
  const handle = (frame) => {
    const params = frame.params;
    const scoped = Boolean(run.sessionId && params?.threadId === run.sessionId);
    if (scoped && !run.turnId) {
      if (early.length >= 256)
        throw new Error(
          "Codex emitted too many events before confirming the turn.",
        );
      early.push(frame);
      return;
    }
    if (frame.id !== undefined) return decide(frame, params);
    if (!scoped) return;
    const eventTurnId =
      frame.method === "turn/completed" ? params.turn?.id : params.turnId;
    if (eventTurnId !== run.turnId || run.cancelRequested) return;
    if (
      frame.method === "item/completed" &&
      params.item?.type === "reasoning" &&
      Array.isArray(params.item.summary)
    ) {
      // Only the public summary of the completed item, never raw reasoning.
      const reasoningSummary = params.item.summary
        .filter((part) => typeof part === "string")
        .join("\n");
      if (reasoningSummary.trim())
        emit(run, context, "reasoning.summary", { reasoningSummary });
    } else if (
      frame.method === "item/agentMessage/delta" &&
      typeof params.delta === "string"
    ) {
      run.output = (run.output + params.delta).slice(-MAX_OUTPUT_CHARS);
      emit(run, context, "assistant.delta", { text: params.delta });
    } else if (
      frame.method === "item/completed" &&
      params.item?.type === "agentMessage"
    ) {
      if (typeof params.item.text === "string")
        run.finalOutput = (run.finalOutput + params.item.text).slice(
          -MAX_OUTPUT_CHARS,
        );
    } else if (
      frame.method === "item/started" ||
      frame.method === "item/completed"
    ) {
      const item = params.item;
      if (
        writing &&
        item?.type === "fileChange" &&
        typeof item.id === "string"
      ) {
        if (frame.method === "item/started" && proposed.size < 128) {
          const patch = validatedPatch(cwd, item.changes);
          if (patch) proposed.set(item.id, patch);
        } else if (frame.method === "item/completed") {
          const patch = approved.get(item.id);
          if (patch && item.status === "completed") {
            for (const path of patch.outputs) {
              if (completedFiles.size < 128) completedFiles.add(path);
            }
          }
          approved.delete(item.id);
          proposed.delete(item.id);
        }
      }
      toolEvent(frame, run, context, Boolean(officeBridge));
    } else if (frame.method === "turn/completed") {
      const usage = usageFromCodexTurn(params.turn ?? params);
      if (usage) run.usage = usage;
      completeTurn(params.turn.status);
    }
  };

  try {
    if (!fullAccess && mode === "safe_write" && !writing && !office)
      throw new Error(
        "This Codex Host is read-only; enable allowWorkspaceWrites on the Host to use automatic writes.",
      );
    cwd = resolveHostWorkspace(
      options.workspaceRoot,
      input.workspace || input.input?.workspace,
    );
    if (office) {
      if (
        typeof office.grantId !== "string" ||
        !Array.isArray(office.scopes) ||
        !context.workspaceBridge
      )
        throw new Error("Codex Office bridge requires a valid Grant.");
      officeBridge = createPiOfficeBridge({
        workspaceBridge: context.workspaceBridge,
        grantId: office.grantId,
        hostCwd: cwd,
        officeRoot: office.rootPath,
        virtualCwd: office.virtualCwd,
        scopes: office.scopes,
      });
    }
    let officeUrl;
    let deliveryInfo;
    if (officeBridge) officeUrl = await officeBridge.listen();
    if (typeof context.publishArtifact === "function") {
      deliveryBridge = createDeliveryBridge({
        publishArtifact: context.publishArtifact,
        hostWorkspace: cwd,
        office:
          officeBridge && officeUrl
            ? {
                url: officeUrl,
                token: officeBridge.token,
                virtualCwd: office.virtualCwd,
                rootPath: office.rootPath,
              }
            : null,
      });
      deliveryInfo = {
        url: await deliveryBridge.listen(),
        token: deliveryBridge.token,
      };
    }
    if (officeBridge || deliveryInfo) {
      officeConfig = {
        config: codexOfficeConfig({
          office:
            officeBridge && officeUrl && office
              ? {
                  url: officeUrl,
                  token: officeBridge.token,
                  virtualCwd: office.virtualCwd,
                }
              : null,
          delivery: deliveryInfo || null,
        }),
      };
    }
    run.client = openCodex(options, cwd, handle);
    await initialize(run.client);
    const sessionId = input.sessionId || input.input?.sessionId;
    const thread = await run.client.request(
      sessionId ? "thread/resume" : "thread/start",
      {
        ...(sessionId ? { threadId: sessionId, excludeTurns: true } : {}),
        cwd,
        sandbox: sandboxFor(writing || Boolean(office), fullAccess),
        approvalPolicy: approvalPolicyFor(
          writing || Boolean(office),
          fullAccess,
        ),
        ...(options.model || input.model || input.input?.model
          ? { model: options.model || input.model || input.input?.model }
          : {}),
        ...(officeConfig || {}),
      },
    );
    const opened = thread?.thread?.id;
    if (
      typeof opened !== "string" ||
      !opened ||
      (sessionId && sessionId !== opened)
    )
      throw new Error("Codex did not return the expected native session.");
    const reportedWorkspace = thread?.cwd || thread?.thread?.cwd;
    if (
      (sessionId || reportedWorkspace) &&
      (!reportedWorkspace ||
        resolveHostWorkspace(options.workspaceRoot, reportedWorkspace) !== cwd)
    )
      throw new Error("Codex native session belongs to a different workspace.");
    run.sessionId = opened;
    if (typeof thread.model === "string" && thread.model)
      run.model = {
        id: thread.model,
        ...(thread.modelProvider ? { provider: thread.modelProvider } : {}),
      };
    if (run.cancelRequested) return;
    const effort = reasoningEffort(
      input.thinkingLevel || input.input?.thinkingLevel,
    );
    const started = await run.client.request("turn/start", {
      threadId: opened,
      cwd,
      sandbox: sandboxFor(writing || Boolean(office), fullAccess),
      approvalPolicy: approvalPolicyFor(writing || Boolean(office), fullAccess),
      ...(effort ? { effort } : {}),
      input: [
        {
          type: "text",
          text: office
            ? `[Agents One Office Workspace]\nAll project file and terminal work must use the Office MCP tools (office_read, office_write, office_edit, office_ls, office_grep, office_bash). /office-workspace is the Office project root alias. Do not use WinPC-local paths or the local shell for project work.\n\n${input.input?.text || ""}`
            : input.input?.text || "",
        },
      ],
    });
    run.turnId = started?.turn?.id;
    if (typeof run.turnId !== "string" || !run.turnId)
      throw new Error("Codex did not confirm its native turn.");
    if (run.cancelRequested) return;
    for (const frame of early) void handle(frame);
    const configTimeout = Number(options.promptTimeoutMs);
    const promptTimeout =
      Number.isFinite(configTimeout) && configTimeout > 0
        ? Math.min(configTimeout, 60 * 60_000)
        : 5 * 60_000;
    const status = await Promise.race([
      completed,
      run.client.failed.then((error) => {
        throw error;
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Codex turn timed out.")),
          promptTimeout,
        );
      }),
    ]);
    if (status !== "completed")
      throw new Error(`Codex turn ended with status ${String(status)}.`);
    run.output = run.finalOutput || run.output;
    if (run.output)
      emit(run, context, "assistant.completed", {
        text: run.output,
        model: run.model,
        ...(run.usage ? { usage: run.usage } : {}),
      });
    if (officeBridge) {
      const written = officeBridge.writtenFiles();
      for (const artifact of written) {
        if (run.cancelRequested) break;
        await context.publishArtifact?.({
          name: artifact.path,
          mime: "text/plain",
          bytes: artifact.bytes,
          ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}),
        });
      }
      await publishDeclaredOfficeDeliveries({
        bridge: officeBridge,
        output: run.output,
        publishArtifact: context.publishArtifact,
        published: new Set(written.map((artifact) => artifact.path)),
        onError: (message) =>
          emit(run, context, "progress", { summary: message }),
      });
    } else {
      for (const path of completedFiles) {
        const bytes = readWorkspaceArtifact(cwd, path);
        if (bytes && !run.cancelRequested)
          await context.publishArtifact?.({
            name: basename(path),
            mime: "text/plain",
            bytes,
          });
      }
    }
    terminalStatus = "succeeded";
  } catch (cause) {
    if (!run.cancelRequested) {
      run.error = sanitizeEventText(
        cause instanceof Error ? cause.message : String(cause),
      );
    }
  } finally {
    clearTimeout(timer);
    if (run.cancelRequested) terminalStatus = "cancelled";
    try {
      await run.client?.close();
    } catch {
      terminalStatus = "failed";
      run.error = "Codex App Server shutdown could not be confirmed.";
    }
    try {
      await deliveryBridge?.close();
    } catch {
      run.error ||= "Codex delivery bridge shutdown was not confirmed.";
      terminalStatus = "failed";
    }
    try {
      await officeBridge?.close();
    } catch {
      terminalStatus = "failed";
      run.error ||= "Codex Office bridge shutdown could not be confirmed.";
    }
    run.status = terminalStatus;
  }
}

/** Native Codex adapter. Host-side patch writes require explicit local opt-in. */
export function createCodexAppServerAdapter(options = {}) {
  const runs = new Map();
  const capabilities = {
    ...CAPABILITIES,
    permissions: {
      interactive: true,
      modes: [
        "analysis",
        ...(options.allowWorkspaceWrites === false ? [] : ["safe_write"]),
        "full_access",
      ],
    },
    artifacts: { publish: true, download: true },
  };
  return {
    manifest: MANIFEST,
    capabilities,
    nativeVersion: () =>
      detectCommandVersion(options.executablePath || "codex", [
        ...(Array.isArray(options.appServerArgs) && options.appServerArgs[0]
          ? [options.appServerArgs[0]]
          : []),
        "--version",
      ]),
    async probe() {
      let client;
      try {
        const cwd = resolveHostWorkspace(options.workspaceRoot);
        client = openCodex(options, cwd);
        await initialize(client);
        capabilities.usageLimits = await probeCodexUsage(client, Date.now());
        capabilities.nativeAuth = await probeCodexAuth(client, Date.now());
        if (
          capabilities.nativeAuth.state === "unknown" &&
          capabilities.usageLimits.windows.length
        ) {
          capabilities.nativeAuth = {
            checkedAt: Date.now(),
            state: "authenticated",
            method: "unknown",
            detail: "Codex reported account quota windows.",
          };
        }
        await client.request("thread/start", {
          cwd,
          ephemeral: true,
          sandbox: sandboxFor(false),
          approvalPolicy: approvalPolicyFor(false),
        });
        await client.close();
        client = undefined;
        return {
          healthy: true,
          capabilities,
          manifest: MANIFEST,
        };
      } catch (cause) {
        return {
          healthy: false,
          capabilities: {},
          message: sanitizeEventText(
            cause instanceof Error ? cause.message : String(cause),
          ),
        };
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
    async listModels() {
      let client;
      try {
        const cwd = resolveHostWorkspace(options.workspaceRoot);
        client = openCodex(options, cwd);
        await initialize(client);
        const result = await client.request("model/list", {});
        const models = Array.isArray(result?.models)
          ? result.models
          : Array.isArray(result?.data)
            ? result.data
            : [];
        return models.slice(0, 100).flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const id =
            typeof item.id === "string" && item.id.trim()
              ? item.id.trim()
              : typeof item.model === "string" && item.model.trim()
                ? item.model.trim()
                : "";
          if (!id) return [];
          const efforts = Array.isArray(item.supportedReasoningEfforts)
            ? item.supportedReasoningEfforts.flatMap((value) =>
                typeof value === "string"
                  ? [value]
                  : value && typeof value.reasoningEffort === "string"
                    ? [value.reasoningEffort]
                    : [],
              )
            : [];
          return [
            {
              id,
              ...(typeof item.displayName === "string" &&
              item.displayName.trim()
                ? { displayName: item.displayName.trim() }
                : {}),
              ...(Array.isArray(item.inputModalities)
                ? { imageInput: item.inputModalities.includes("image") }
                : {}),
              ...(efforts.length ? { reasoningEfforts: efforts } : {}),
              ...(typeof item.defaultReasoningEffort === "string" &&
              item.defaultReasoningEffort.trim()
                ? {
                    defaultReasoningEffort: item.defaultReasoningEffort.trim(),
                  }
                : {}),
              ...(item.isDefault === true ? { isDefault: true } : {}),
            },
          ];
        });
      } catch {
        return [];
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
    async startRun(input, context) {
      const id = `codex_${randomUUID()}`;
      const run = {
        id,
        status: "running",
        output: "",
        finalOutput: "",
        sequence: 0,
      };
      runs.set(id, run);
      run.completion = execute(run, input, context, options);
      return { vendorRunId: id, status: "running" };
    },
    async getRun(id) {
      const run = runs.get(id);
      if (!run) return { status: "failed", error: "Codex Run is unavailable." };
      const { status, sessionId, output, model, error, usage } = run;
      return {
        status,
        sessionId,
        output,
        model,
        error,
        ...(usage ? { usage } : {}),
      };
    },
    async cancelRun(id) {
      const run = runs.get(id);
      if (!run || run.status !== "running") return false;
      run.cancelRequested = true;
      if (run.turnId) {
        await run.client
          .request(
            "turn/interrupt",
            {
              threadId: run.sessionId,
              turnId: run.turnId,
            },
            2_000,
          )
          .catch(() => undefined);
      }
      await run.client?.close().catch(() => undefined);
      await run.completion;
      return run.status === "cancelled";
    },
  };
}
