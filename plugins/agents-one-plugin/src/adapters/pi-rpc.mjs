import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeEventText } from "../event-stream.mjs";
import { openJsonlRpc } from "./jsonl-rpc.mjs";
import {
  PI_READ_TOOLS,
  PI_WORKSPACE_PROBE,
  PI_WRITE_TOOLS,
  resolvePiToolPath,
} from "./pi-workspace-policy.mjs";
import {
  readWorkspaceArtifact,
  resolveHostWorkspace,
  resolveWorkspaceToolPath,
} from "./remote-workspace.mjs";
import { createPiOfficeBridge } from "./pi-office-bridge.mjs";
import { createDeliveryBridge } from "./delivery-bridge.mjs";
import { createWarmPool } from "./warm-pool.mjs";
import { detectCommandVersion } from "../native-version.mjs";

const SEARCH_EXTENSION = fileURLToPath(
  new URL("./pi-web-search.mjs", import.meta.url),
);
const OFFICE_EXTENSION = fileURLToPath(
  new URL("./pi-office-workspace.mjs", import.meta.url),
);
const DELIVERY_EXTENSION = fileURLToPath(
  new URL("./pi-delivery.mjs", import.meta.url),
);

const manifest = {
  adapterId: "pi-rpc",
  vendorId: "badlogic",
  version: "0.1.0",
  displayName: "Pi Agent",
  protocol: "pi-jsonl-rpc",
};
const modes = ["analysis", "safe_write", "full_access"];
const capabilities = {
  eventStream: {
    toolEvents: true,
    modelMetadata: true,
    reasoningSummaries: true,
    usageMetadata: true,
  },
  tasks: { start: true, get: true, cancel: true },
  permissions: { interactive: false, modes },
  sessions: { create: true, resume: true },
  artifacts: { publish: true, download: true },
  officeWorkspace: true,
  modelSelection: true,
};
const extension = fileURLToPath(
  new URL("./pi-workspace-policy.mjs", import.meta.url),
);
const MAX_OUTPUT = 512 * 1024;

function officeDeliveryFiles(output) {
  if (typeof output !== "string") return [];
  const files = [];
  for (const block of output
    .split(/\[(?:交付物|交付契约)\]/)
    .slice(1)
    .slice(0, 16)) {
    const pathMatch = /(?:^|\n)\s*(?:路径|Path)\s*[：:]\s*`?([^\n`]+)`?/i.exec(
      block,
    );
    if (!pathMatch) continue;
    const path = pathMatch[1].trim();
    if (!path || path.length > 4096) continue;
    const shaMatch = /SHA-256\s*[：:]\s*`?([a-f0-9]{64})`?/i.exec(block);
    files.push({
      path,
      ...(shaMatch ? { sha256: shaMatch[1].toLowerCase() } : {}),
    });
  }
  return files;
}

function piArtifactMime(path) {
  switch (path.split(".").at(-1)?.toLowerCase()) {
    case "md":
    case "markdown":
      return "text/markdown";
    case "json":
      return "application/json";
    case "html":
    case "htm":
      return "text/html";
    case "css":
      return "text/css";
    case "js":
    case "mjs":
    case "cjs":
    case "ts":
    case "tsx":
    case "jsx":
      return "text/javascript";
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    default:
      return "text/plain";
  }
}

function summarize(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return sanitizeEventText(value, 4_000);
  try {
    return sanitizeEventText(JSON.stringify(value), 4_000);
  } catch {
    return undefined;
  }
}

function piToolOutputText(value) {
  if (typeof value === "string") return sanitizeEventText(value, 4_000);
  if (Array.isArray(value)) {
    const text = value
      .map((item) =>
        typeof item === "string"
          ? item
          : item && typeof item.text === "string"
            ? item.text
            : "",
      )
      .filter(Boolean)
      .join("\n");
    return text ? sanitizeEventText(text, 4_000) : undefined;
  }
  if (value && typeof value === "object") {
    if (typeof value.text === "string")
      return sanitizeEventText(value.text, 4_000);
    if (typeof value.output === "string")
      return sanitizeEventText(value.output, 4_000);
    if (Array.isArray(value.content)) return piToolOutputText(value.content);
  }
  return summarize(value);
}

function sessionOptions(options, cwd, sessionId) {
  if (!options.sessionDirectory || !isAbsolute(options.sessionDirectory))
    throw new Error("Pi requires an absolute Host-owned session directory.");
  const bucket = createHash("sha256").update(cwd).digest("hex");
  mkdirSync(options.sessionDirectory, { recursive: true, mode: 0o700 });
  const root = realpathSync(options.sessionDirectory);
  const configured = join(root, bucket);
  mkdirSync(configured, { recursive: true, mode: 0o700 });
  const dir = resolveHostWorkspace(root, bucket);
  if (dir !== configured)
    throw new Error("Pi session directory must not be redirected.");
  if (!sessionId) return ["--session-dir", dir];
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(sessionId))
    throw new Error("Pi native session ID is invalid.");
  const matches = readdirSync(dir, { withFileTypes: true }).filter(
    (entry) =>
      entry.isFile() &&
      (entry.name === sessionId + ".jsonl" ||
        entry.name.endsWith("_" + sessionId + ".jsonl")),
  );
  const path =
    matches.length === 1 &&
    resolveWorkspaceToolPath(dir, matches[0].name, false);
  if (!path)
    throw new Error("Pi native session is unavailable for this workspace.");
  return ["--session-dir", dir, "--session", path];
}

function piModelReference(value) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const index = value.indexOf("/");
  if (index <= 0 || index === value.length - 1) return undefined;
  return {
    provider: value.slice(0, index),
    modelId: value.slice(index + 1),
  };
}

function openPi(
  options,
  cwd,
  mode,
  sessionId,
  tools,
  onMessage,
  office = null,
  delivery = null,
  probe = false,
) {
  const command = options.executablePath || "pi";
  if (/\.(cmd|bat|ps1)$/i.test(command))
    throw new Error("Pi Host needs a directly executable command.");
  const env = {};
  const keys = [
    "PATH",
    "Path",
    "SystemRoot",
    "WINDIR",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "XDG_CONFIG_HOME",
    "LANG",
    "PI_CODING_AGENT_DIR",
  ];
  for (const key of [...keys, ...(options.allowedEnv || [])]) {
    if (typeof key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
      continue;
    const value = options.env?.[key] ?? process.env[key];
    if (typeof value === "string") env[key] = value;
  }
  env.AGENTS_ONE_PI_WORKSPACE = cwd;
  env.AGENTS_ONE_PI_MODE = mode;
  if (office) {
    env.AGENTS_ONE_OFFICE_BRIDGE_URL = office.url;
    env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN = office.token;
    env.AGENTS_ONE_OFFICE_VIRTUAL_CWD = office.virtualCwd;
    if (office.rootPath) env.AGENTS_ONE_OFFICE_REAL_ROOT = office.rootPath;
  }
  if (delivery) {
    env.AGENTS_ONE_DELIVERY_BRIDGE_URL = delivery.url;
    env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN = delivery.token;
  }
  const fullAccess = mode === "full_access";
  return openJsonlRpc({
    command,
    cwd,
    env,
    onMessage,
    pi: true,
    args: [
      ...(options.executableArgs || []),
      "--mode",
      "rpc",
      ...(fullAccess
        ? []
        : [
            "--no-extensions",
            "--no-skills",
            "--no-prompt-templates",
            "--no-themes",
          ]),
      ...(office
        ? ["--no-builtin-tools", "--extension", OFFICE_EXTENSION]
        : fullAccess
          ? []
          : ["--extension", extension]),
      "--extension",
      SEARCH_EXTENSION,
      // The Office extension already exposes deliver_file; only add the
      // standalone delivery extension when there is no Office bridge.
      ...(delivery && !office ? ["--extension", DELIVERY_EXTENSION] : []),
      ...(office || !fullAccess
        ? ["--tools", (delivery ? [...tools, "deliver_file"] : tools).join(",")]
        : []),
      ...(probe ? ["--no-session"] : sessionOptions(options, cwd, sessionId)),
    ],
  });
}

async function inspectPi(client, requireWorkspacePolicy = true) {
  if (requireWorkspacePolicy) {
    const catalog = await client.request("get_commands", {});
    if (
      !Array.isArray(catalog?.commands) ||
      !catalog.commands.some(
        (command) =>
          command.name === PI_WORKSPACE_PROBE && command.source === "extension",
      )
    )
      throw new Error("Pi did not load the Host workspace policy.");
  }
  return client.request("get_state", {});
}

function piNativeAuth(options, state) {
  const checkedAt = Date.now();
  const reference =
    state?.model && typeof state.model === "object"
      ? {
          provider:
            typeof state.model.provider === "string"
              ? state.model.provider
              : undefined,
          modelId:
            typeof state.model.id === "string" ? state.model.id : undefined,
        }
      : undefined;
  const provider = reference?.provider;
  if (!provider)
    return Promise.resolve({ checkedAt, state: "unknown", method: "unknown" });
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let child;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      child?.kill();
      finish({ checkedAt, state: "unknown", method: "unknown" });
    }, 5_000);
    try {
      child = spawn(
        options.executablePath || "pi",
        [
          ...(Array.isArray(options.executableArgs)
            ? options.executableArgs
            : []),
          "auth",
          "check",
          "--provider",
          provider,
          ...(reference.modelId ? ["--model", reference.modelId] : []),
          "--json",
          "--no-refresh",
        ],
        {
          cwd: resolveHostWorkspace(options.workspaceRoot),
          env: { ...process.env, ...(options.env || {}) },
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      child.stdout?.on("data", (chunk) => {
        if (stdout.length < 4_096) stdout += String(chunk);
      });
      child.on("error", () =>
        finish({ checkedAt, state: "unknown", method: "unknown" }),
      );
      child.on("close", (code) => {
        let parsed;
        try {
          parsed = JSON.parse(stdout.trim());
        } catch {
          parsed = undefined;
        }
        const status =
          typeof parsed?.status === "string" ? parsed.status : undefined;
        const authType =
          typeof parsed?.authType === "string" ? parsed.authType : undefined;
        const state =
          status === "ready"
            ? "authenticated"
            : status === "not_ready" || status === "invalid"
              ? "unauthenticated"
              : "unknown";
        finish({
          checkedAt,
          state,
          method:
            authType === "oauth"
              ? "oauth"
              : authType === "api_key"
                ? "api_key"
                : "unknown",
          ...(code !== 0 && state !== "authenticated"
            ? { detail: "Pi auth check reported no ready credential." }
            : {}),
        });
      });
    } catch {
      finish({ checkedAt, state: "unknown", method: "unknown" });
    }
  });
}

const OFFICE_SCOPES = new Set([
  "workspace.read",
  "workspace.write",
  "workspace.delete",
  "git.read",
  "git.write",
  "process.execute",
]);

function officeWorkspaceInput(input, context) {
  const value = input?.officeWorkspace ?? input?.input?.officeWorkspace;
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Office workspace binding is invalid.");
  const grantId = typeof value.grantId === "string" ? value.grantId.trim() : "";
  if (!grantId) throw new Error("Office workspace Grant is required.");
  if (!context.workspaceBridge)
    throw new Error("Host workspace queue is not available.");
  const scopes = Array.isArray(value.scopes) ? [...new Set(value.scopes)] : [];
  if (scopes.length === 0 || scopes.some((scope) => !OFFICE_SCOPES.has(scope)))
    throw new Error("Office workspace scopes are invalid.");
  return {
    grantId,
    scopes,
    virtualCwd:
      typeof value.virtualCwd === "string" && value.virtualCwd.trim()
        ? value.virtualCwd.trim()
        : "/office-workspace",
    ...(typeof value.rootPath === "string" && value.rootPath.trim()
      ? { rootPath: value.rootPath.trim() }
      : {}),
  };
}

function emit(run, context, type, data) {
  context.emit({ id: `${run.id}:${++run.sequence}`, type, data });
}

async function executePi(run, input, context, options, pool) {
  let status = "failed";
  let timer;
  let officeBridge;
  let deliveryBridge;
  let warmKey = "";
  let warmHandle;
  let officeUrl;
  let deliveryUrl;
  try {
    const text = input.input?.text || "";
    if (/^\s*\/[A-Za-z0-9_-]+(?:\s|$)/.test(text))
      throw new Error(
        "Native slash commands are not enabled for this Host Runtime.",
      );
    const mode =
      input.execution?.permissionMode ||
      input.input?.permissionMode ||
      (input.execution?.permission === "write" ? undefined : "analysis");
    if (!modes.includes(mode))
      throw new Error(
        "Pi Host supports only analysis, safe_write and full_access.",
      );
    const office = officeWorkspaceInput(input, context);
    const fullAccess = mode === "full_access";
    const cwd = resolveHostWorkspace(
      options.workspaceRoot,
      input.workspace || input.input?.workspace,
    );
    const workspaceTools = office
      ? [
          "read",
          "ls",
          "find",
          "grep",
          ...(office.scopes.includes("workspace.write")
            ? ["write", "edit"]
            : []),
          ...(office.scopes.includes("process.execute") ? ["bash"] : []),
        ]
      : fullAccess
        ? []
        : mode === "analysis"
          ? PI_READ_TOOLS
          : [...PI_READ_TOOLS, ...PI_WRITE_TOOLS];
    const tools = [...workspaceTools, "web_search"];
    const requested = input.sessionId || input.input?.sessionId;
    // Everything that changes how the native process was started must be part
    // of the key; a mismatch always cold-starts instead of reusing.
    // The key covers how the process was started; the native session is checked
    // separately so a new conversation can never inherit another session.
    // A process holding an Office MCP endpoint must not cross Grant turns.
    warmKey = office
      ? ""
      : JSON.stringify([mode, cwd, tools, Boolean(context.publishArtifact)]);
    warmHandle = warmKey ? pool?.acquire(warmKey) : undefined;
    if (warmHandle && (!requested || warmHandle.sessionId !== requested)) {
      void warmHandle.dispose?.();
      warmHandle = undefined;
    }
    const officeInfo = office
      ? {
          url: warmHandle?.officeUrl,
          token: warmHandle?.officeBridge?.token,
          virtualCwd: office.virtualCwd,
          rootPath: office.rootPath,
        }
      : null;
    const delivered = new Map();
    const publishDelivery = async (file) => {
      const artifact = await context.publishArtifact(file);
      if (
        file.sourcePath &&
        file.sha256 &&
        file.name === basename(file.sourcePath)
      )
        delivered.set(file.sourcePath, file.sha256);
      return artifact;
    };
    if (warmHandle) {
      officeBridge = warmHandle.officeBridge;
      deliveryBridge = warmHandle.deliveryBridge;
      officeUrl = warmHandle.officeUrl;
      if (officeBridge && office)
        officeBridge.bind({
          grantId: office.grantId,
          hostCwd: cwd,
          officeRoot: office.rootPath,
          virtualCwd: office.virtualCwd,
          scopes: office.scopes,
        });
      if (deliveryBridge)
        deliveryBridge.bind({
          publishArtifact: publishDelivery,
          hostWorkspace: cwd,
          restrictHostWorkspace: !fullAccess && !office,
          office: officeInfo
            ? {
                url: officeInfo.url,
                token: officeInfo.token,
                virtualCwd: officeInfo.virtualCwd,
                rootPath: officeInfo.rootPath,
              }
            : null,
        });
    }
    if (office && !officeBridge) {
      officeBridge = createPiOfficeBridge({
        workspaceBridge: context.workspaceBridge,
        grantId: office.grantId,
        hostCwd: cwd,
        officeRoot: office.rootPath,
        virtualCwd: office.virtualCwd,
        scopes: office.scopes,
      });
      officeUrl = await officeBridge.listen();
      officeInfo.url = officeUrl;
      officeInfo.token = officeBridge.token;
    }
    deliveryUrl = warmHandle?.deliveryUrl;
    if (typeof context.publishArtifact === "function" && !deliveryBridge) {
      deliveryBridge = createDeliveryBridge({
        publishArtifact: publishDelivery,
        hostWorkspace: cwd,
        restrictHostWorkspace: !fullAccess && !office,
        office: officeInfo
          ? {
              url: officeInfo.url,
              token: officeInfo.token,
              virtualCwd: officeInfo.virtualCwd,
              rootPath: officeInfo.rootPath,
            }
          : null,
      });
      deliveryUrl = await deliveryBridge.listen();
    }
    const deliveryInfo = deliveryBridge
      ? { url: deliveryUrl, token: deliveryBridge.token }
      : null;
    // The delivery extension is registered separately from workspace tools.
    // Observe it without adding a filesystem permission or changing CLI flags.
    const observedTools = new Set(tools);
    if (officeBridge || deliveryInfo) observedTools.add("deliver_file");
    const writes = new Map();
    const results = new Set();
    const toolUpdates = new Map();
    let complete;
    const completed = new Promise((resolve) => {
      complete = resolve;
    });
    const handle = (frame) => {
      if (!run.prompted) return;
      // A native abort still reports settlement; dropping it while cancelled
      // would stall the executor until the prompt timeout instead of letting
      // cancellation converge with the Runtime slot freed promptly.
      const settlement =
        frame.type === "agent_end" || frame.type === "agent_settled";
      if (run.cancelled && !settlement) return;
      if (
        frame.type === "message_start" &&
        frame.message?.role === "assistant"
      ) {
        run.output = "";
      }
      if (frame.type === "message_end" && frame.message?.role === "assistant") {
        const message = frame.message;
        const content = Array.isArray(message.content) ? message.content : [];
        const text = content
          .filter(
            (part) => part.type === "text" && typeof part.text === "string",
          )
          .map((part) => part.text)
          .join("")
          .trim();
        if (content.some((part) => part.type === "toolCall")) {
          if (text && !["error", "aborted"].includes(message.stopReason))
            emit(run, context, "run.status", {
              code: "assistant_progress",
              text,
            });
          run.output = "";
        } else if (text) {
          run.output = text.slice(-MAX_OUTPUT);
        }
      }
      if (
        frame.type === "message_update" &&
        frame.assistantMessageEvent?.type === "text_delta"
      ) {
        const delta = frame.assistantMessageEvent.delta;
        if (typeof delta === "string") {
          run.output = (run.output + delta).slice(-MAX_OUTPUT);
          emit(run, context, "assistant.delta", { text: delta });
        }
      }
      if (
        frame.type === "message_update" &&
        frame.assistantMessageEvent?.type === "thinking_delta" &&
        typeof frame.assistantMessageEvent.delta === "string"
      ) {
        // Pi streams reasoning the same way OpenCode does; presenting it
        // keeps the desktop trace consistent across remote runtimes.
        emit(run, context, "reasoning.summary", {
          streamedSummary: true,
          reasoningSummary: frame.assistantMessageEvent.delta,
        });
      }
      const callId = frame.toolCallId;
      if (
        frame.type === "tool_execution_start" &&
        typeof callId === "string" &&
        observedTools.has(frame.toolName)
      ) {
        const path = resolvePiToolPath(cwd, tools, frame.toolName, frame.args);
        if (
          path &&
          PI_WRITE_TOOLS.includes(frame.toolName) &&
          writes.size < 128
        )
          writes.set(callId, path);
        emit(run, context, "tool.started", {
          tool: {
            callId,
            name: frame.toolName,
            kind: frame.toolName === "web_search" ? "tool" : "workspace",
            ...(officeBridge && frame.toolName !== "web_search"
              ? { office: true }
              : {}),
            ...(summarize(frame.args)
              ? { inputSummary: summarize(frame.args) }
              : {}),
          },
        });
        if (toolUpdates.size < 128)
          toolUpdates.set(callId, { text: "", lastEmit: 0 });
      }
      if (
        frame.type === "tool_execution_update" &&
        typeof callId === "string" &&
        observedTools.has(frame.toolName)
      ) {
        const update = toolUpdates.get(callId);
        const partial = piToolOutputText(frame.partialResult);
        if (update && partial) {
          update.text = (
            update.text +
            (update.text ? "\n" : "") +
            partial
          ).slice(-4_000);
          const now = Date.now();
          if (
            frame.toolName === "bash" &&
            /\[stdout\]|\[stderr\]/.test(update.text) &&
            now - update.lastEmit >= 300
          ) {
            update.lastEmit = now;
            emit(run, context, "progress", {
              summary: update.text,
              tool: {
                callId,
                name: frame.toolName,
                kind: "workspace",
                ...(officeBridge ? { office: true } : {}),
              },
            });
          }
        }
      }
      if (
        frame.type === "tool_execution_end" &&
        typeof callId === "string" &&
        observedTools.has(frame.toolName)
      ) {
        const path = writes.get(callId);
        if (path && frame.isError === false && results.size < 128)
          results.add(path);
        writes.delete(callId);
        const update = toolUpdates.get(callId);
        toolUpdates.delete(callId);
        const resultText = piToolOutputText(frame.result) || update?.text;
        emit(run, context, frame.isError ? "tool.failed" : "tool.completed", {
          tool: {
            callId,
            name: frame.toolName,
            kind: frame.toolName === "web_search" ? "tool" : "workspace",
            ...(officeBridge && frame.toolName !== "web_search"
              ? { office: true }
              : {}),
            ...(resultText ? { outputSummary: resultText } : {}),
          },
        });
      }
      if (frame.type === "agent_end" || frame.type === "agent_settled") {
        const lastAssistant = Array.isArray(frame.messages)
          ? frame.messages.findLast((item) => item.role === "assistant")
          : undefined;
        const usageSource = lastAssistant?.usage ?? frame.usage;
        if (
          usageSource &&
          Number.isFinite(usageSource.input) &&
          Number.isFinite(usageSource.output)
        ) {
          run.usage = {
            inputTokens: Math.floor(usageSource.input),
            outputTokens: Math.floor(usageSource.output),
            ...(Number.isFinite(usageSource.totalTokens)
              ? { totalTokens: Math.floor(usageSource.totalTokens) }
              : {}),
          };
        }
        const reason = frame.stopReason || lastAssistant?.stopReason;
        complete(
          reason === "error" || reason === "aborted" ? "failed" : "succeeded",
        );
      }
    };
    let client = warmHandle?.client;
    let state;
    if (client) {
      // A warm process already passed the policy probe with this exact
      // configuration; only confirm it still reports the expected session.
      client.setMessageHandler(handle);
      run.client = client;
      state = await client.request("get_state", {}, 5_000);
    } else {
      client = openPi(
        options,
        cwd,
        mode,
        requested,
        tools,
        handle,
        officeInfo,
        deliveryInfo,
      );
      // Own the process before any handshake can throw, so a failed probe
      // still tears the child down.
      run.client = client;
      state = await inspectPi(client, !office && !fullAccess);
    }
    if (
      typeof state?.sessionId !== "string" ||
      !state.sessionId ||
      (requested && state.sessionId !== requested)
    )
      throw new Error("Pi did not return the expected native session.");
    run.sessionId = state.sessionId;
    const requestedModel = input.model || input.input?.model;
    if (requestedModel) {
      const reference = piModelReference(requestedModel);
      if (!reference)
        throw new Error("Pi model must use the provider/model form.");
      await client.request("set_model", reference);
      run.model = { id: reference.modelId, provider: reference.provider };
    }
    if (typeof state.model?.id === "string" && !run.model)
      run.model = {
        id: state.model.id,
        ...(typeof state.model.provider === "string"
          ? { provider: state.model.provider }
          : {}),
      };
    const thinkingLevel = input.thinkingLevel || input.input?.thinkingLevel;
    if (thinkingLevel)
      await client.request("set_thinking_level", { level: thinkingLevel });
    // Do not treat the requested level as effective. Observe native state after
    // any explicit setting and keep startup compatible with older RPC builds.
    let effectiveState = state;
    if (thinkingLevel || requestedModel) {
      try {
        effectiveState = await client.request("get_state", {}, 1_500);
      } catch {
        effectiveState = undefined;
      }
    }
    const level = effectiveState?.thinkingLevel;
    if (
      run.model &&
      effectiveState?.model?.id === run.model.id &&
      typeof level === "string" &&
      /^(off|minimal|low|medium|high|xhigh|max|ultra)$/.test(level)
    ) {
      run.model = { ...run.model, effectiveThinkingLevel: level };
    }
    if (run.cancelled) return;
    run.prompted = true;
    const acknowledgement = await client.request("prompt", {
      message: text,
    });
    if (acknowledgement?.disposition === "handled")
      throw new Error(
        "Pi handled this input as a CLI command instead of starting an agent turn.",
      );
    const max = Number(options.promptTimeoutMs);
    const outcome = await Promise.race([
      completed,
      client.failed.then((error) => {
        throw error;
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Pi turn timed out.")),
          Number.isFinite(max) && max > 0 ? Math.min(max, 3_600_000) : 300_000,
        );
      }),
    ]);
    if (outcome !== "succeeded") throw new Error("Pi native turn failed.");
    if (run.cancelled) return;
    // Pi's native session stats are the authoritative source for how much of
    // the model context window the next prompt will occupy. This is metadata
    // only and does not change the prompt, session or permissions.
    try {
      const stats = await client.request("get_session_stats", {}, 1_500);
      const contextUsage = stats?.contextUsage;
      if (
        contextUsage &&
        Number.isFinite(contextUsage.tokens) &&
        Number.isFinite(contextUsage.contextWindow) &&
        contextUsage.contextWindow > 0
      ) {
        run.usage = {
          ...(run.usage || {}),
          contextUsedTokens: Math.max(0, Math.floor(contextUsage.tokens)),
          contextWindowTokens: Math.floor(contextUsage.contextWindow),
        };
      }
    } catch {
      // Older Pi builds do not expose get_session_stats; keep the turn usage.
    }
    if (run.output)
      emit(run, context, "assistant.completed", {
        text: run.output,
        model: run.model,
        ...(run.usage ? { usage: run.usage } : {}),
      });
    if (officeBridge) {
      const artifacts = new Map(
        officeBridge
          .writtenFiles()
          .map((artifact) => [artifact.path, artifact]),
      );
      for (const declared of officeDeliveryFiles(run.output)) {
        if (run.cancelled || artifacts.size >= 128) break;
        try {
          const loaded = await officeBridge.readFile(declared.path);
          if (artifacts.has(loaded.path)) continue;
          const sha256 = createHash("sha256")
            .update(loaded.bytes)
            .digest("hex");
          if (declared.sha256 && declared.sha256 !== sha256) {
            emit(run, context, "progress", {
              summary: `办公端交付物 SHA-256 校验失败：${sanitizeEventText(loaded.path, 200)}`,
            });
            continue;
          }
          artifacts.set(loaded.path, {
            path: loaded.path,
            bytes: loaded.bytes,
            sha256,
          });
        } catch (error) {
          emit(run, context, "progress", {
            summary: `办公端交付物读取失败：${sanitizeEventText(
              error instanceof Error ? error.message : String(error),
              300,
            )}`,
          });
        }
      }
      for (const artifact of artifacts.values()) {
        if (run.cancelled) break;
        await context.publishArtifact?.({
          name: artifact.path,
          mime: piArtifactMime(artifact.path),
          bytes: artifact.bytes,
          ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}),
        });
      }
    } else {
      for (const path of results) {
        const bytes = readWorkspaceArtifact(cwd, path);
        if (
          bytes &&
          delivered.get(path) ===
            createHash("sha256").update(bytes).digest("hex")
        )
          continue;
        if (bytes && !run.cancelled)
          await context.publishArtifact?.({
            name: basename(path),
            mime: "text/plain",
            bytes,
          });
      }
    }
    status = "succeeded";
  } catch (cause) {
    if (!run.cancelled)
      run.error = sanitizeEventText(
        cause instanceof Error ? cause.message : String(cause),
      );
  } finally {
    clearTimeout(timer);
    // A clean, uncancelled turn keeps the process and its bridges for the next
    // Run with the same configuration; anything else tears everything down.
    const client = run.client;
    const reusable =
      Boolean(pool) &&
      warmKey &&
      status === "succeeded" &&
      !run.cancelled &&
      !run.error &&
      client &&
      !client.dead;
    if (reusable) {
      deliveryBridge?.unbind();
      const entry = {
        client,
        sessionId: run.sessionId,
        officeBridge,
        officeUrl,
        deliveryBridge,
        deliveryUrl,
        alive: () => !client.dead,
        dispose: async () => {
          await client.close().catch(() => undefined);
          await deliveryBridge?.close().catch(() => undefined);
          await officeBridge?.close().catch(() => undefined);
        },
      };
      // A pooled process must not stay reachable from a finished Run.
      run.client = undefined;
      pool.release(warmKey, entry);
    } else {
      try {
        await run.client?.close();
      } catch {
        run.error = "Pi RPC shutdown could not be confirmed.";
        status = "failed";
      }
      try {
        await deliveryBridge?.close();
      } catch {
        run.error ||= "Pi delivery bridge shutdown could not be confirmed.";
        status = "failed";
      }
      try {
        await officeBridge?.close();
      } catch {
        run.error ||=
          "Pi Office workspace bridge shutdown could not be confirmed.";
        status = "failed";
      }
    }
    run.status = run.cancelled && !run.error ? "cancelled" : status;
  }
}

export function createPiRpcAdapter(options = {}) {
  const runs = new Map();
  // Warm native processes are reused for continuation turns and recycled after
  // ten idle minutes, so a follow-up turn skips spawn and handshake.
  const pool =
    options.warm === false
      ? undefined
      : createWarmPool({
          idleMs: Number.isFinite(options.warmIdleMs)
            ? Math.max(30_000, options.warmIdleMs)
            : 10 * 60_000,
        });
  return {
    manifest,
    capabilities,
    nativeVersion: () =>
      detectCommandVersion(options.executablePath || "pi", [
        ...(Array.isArray(options.executableArgs)
          ? options.executableArgs
          : []),
        "--version",
      ]),
    async probe() {
      let client;
      try {
        const cwd = resolveHostWorkspace(options.workspaceRoot);
        client = openPi(
          options,
          cwd,
          "analysis",
          undefined,
          [...PI_READ_TOOLS, "web_search"],
          undefined,
          null,
          true,
        );
        const state = await inspectPi(client);
        capabilities.nativeAuth = await piNativeAuth(options, state);
        await client.close();
        return { healthy: true, capabilities, manifest };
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
    async startRun(input, context) {
      const id = `pi_${randomUUID()}`;
      const run = { id, status: "running", output: "", sequence: 0 };
      runs.set(id, run);
      run.completion = executePi(run, input, context, options, pool);
      return { vendorRunId: id, status: "running" };
    },
    async dispose() {
      await pool?.disposeAll();
    },
    async listModels() {
      let client;
      try {
        const cwd = resolveHostWorkspace(options.workspaceRoot);
        client = openPi(
          options,
          cwd,
          "analysis",
          undefined,
          [...PI_READ_TOOLS, "web_search"],
          undefined,
          null,
          true,
        );
        await inspectPi(client);
        const state = await client.request("get_state", {});
        const currentModel =
          state?.model &&
          typeof state.model.provider === "string" &&
          typeof state.model.id === "string"
            ? `${state.model.provider}/${state.model.id}`
            : undefined;
        const response = await client.request("get_available_models", {});
        const models = Array.isArray(response?.models) ? response.models : [];
        return models.slice(0, 100).flatMap((entry) => {
          if (
            !entry ||
            typeof entry.provider !== "string" ||
            typeof entry.id !== "string" ||
            !entry.provider.trim() ||
            !entry.id.trim()
          )
            return [];
          const thinkingLevelMap =
            entry.thinkingLevelMap &&
            typeof entry.thinkingLevelMap === "object" &&
            !Array.isArray(entry.thinkingLevelMap)
              ? Object.entries(entry.thinkingLevelMap)
                  .filter(
                    ([level, mapped]) =>
                      typeof level === "string" && mapped !== null,
                  )
                  .map(([level]) => level.trim())
                  .filter(Boolean)
              : entry.reasoning === true
                ? ["off", "minimal", "low", "medium", "high"]
                : [];
          return [
            {
              id: `${entry.provider.trim()}/${entry.id.trim()}`,
              provider: entry.provider.trim(),
              ...(typeof entry.name === "string" && entry.name.trim()
                ? { displayName: entry.name.trim() }
                : {}),
              ...(thinkingLevelMap.length
                ? { reasoningEfforts: thinkingLevelMap }
                : {}),
              ...(currentModel === `${entry.provider.trim()}/${entry.id.trim()}`
                ? { isDefault: true }
                : {}),
            },
          ];
        });
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
    async getRun(id) {
      const run = runs.get(id);
      if (!run) return { status: "failed", error: "Pi run is unavailable." };
      const { status, output, sessionId, model, error, usage } = run;
      return {
        status,
        output,
        sessionId,
        model,
        error,
        ...(usage ? { usage } : {}),
      };
    },
    async cancelRun(id) {
      const run = runs.get(id);
      if (!run || run.status !== "running") return false;
      run.cancelled = true;
      if (run.prompted)
        await run.client.request("abort", {}, 2_000).catch(() => undefined);
      await run.client?.close().catch(() => undefined);
      await Promise.race([
        run.completion,
        new Promise((resolve) => setTimeout(resolve, 10_000)),
      ]);
      // close() already tore down the native process. A stalled executor
      // must not hold the Runtime's concurrency slot open past the teardown
      // window; the late executor settle lands on the same terminal status.
      if (run.status === "running" && run.cancelled) run.status = "cancelled";
      return run.status === "cancelled";
    },
  };
}
