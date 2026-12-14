import { toolPermissionDecision } from "../tool-permission-policy.mjs";
import { createChildShutdown } from "../child-shutdown.mjs";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { sanitizeEventText } from "../event-stream.mjs";
import { detectCommandVersion } from "../native-version.mjs";
import { createPiOfficeBridge } from "./pi-office-bridge.mjs";
import { createDeliveryBridge } from "./delivery-bridge.mjs";
import { createWarmPool } from "./warm-pool.mjs";
import { publishDeclaredOfficeDeliveries } from "./delivery-artifacts.mjs";
import { createOpenCodeOfficeClient } from "./opencode-office-client.mjs";

const OFFICE_MCP_SCRIPT = fileURLToPath(
  new URL("./opencode-office-mcp.mjs", import.meta.url),
);

function officeOpenCodeConfig(office, delivery) {
  let base = {};
  try {
    const parsed = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      base = parsed;
  } catch {
    base = {};
  }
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
  return JSON.stringify({
    ...base,
    mcp: {
      ...(base.mcp && typeof base.mcp === "object" ? base.mcp : {}),
      [office ? "office" : "delivery"]: {
        type: "local",
        enabled: true,
        command: [process.execPath, OFFICE_MCP_SCRIPT],
        environment,
      },
    },
    ...(office
      ? {
          tools: {
            ...(base.tools && typeof base.tools === "object" ? base.tools : {}),
            bash: false,
            edit: false,
            write: false,
            read: false,
            grep: false,
            glob: false,
            list: false,
            patch: false,
            multiedit: false,
            task: false,
          },
        }
      : {}),
  });
}

const MAX_OUTPUT = 512 * 1024;
const MAX_RPC_TIMEOUT_MS = 30_000;
const DEFAULT_PROMPT_TIMEOUT_MS = 300_000;
const MAX_PROMPT_TIMEOUT_MS = 3_600_000;
const MAX_WORKSPACE_FILES = 1_000;
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024;
const DEFAULT_ENV_KEYS = [
  "PATH",
  "Path",
  "SystemRoot",
  "WINDIR",
  "ComSpec",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "LANG",
  "LC_ALL",
];
const SKIP_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
]);

export function record(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

export function text(value, max = 8_000) {
  return typeof value === "string" && value.trim()
    ? sanitizeEventText(value, max)
    : undefined;
}

export function contentText(value, depth = 0) {
  if (depth > 8) return undefined;
  if (typeof value === "string") return text(value);
  if (Array.isArray(value)) {
    const values = value
      .map((item) => contentText(item, depth + 1))
      .filter(Boolean);
    return values.length ? values.join("\n").slice(0, 8_000) : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  if (value.type === "text") return contentText(value.text, depth + 1);
  for (const key of [
    "text",
    "content",
    "output",
    "message",
    "detail",
    "error",
  ]) {
    const result = contentText(value[key], depth + 1);
    if (result) return result;
  }
  return undefined;
}

export function model(value) {
  if (typeof value === "string" && value.trim()) {
    const separator = value.indexOf("/");
    return separator > 0
      ? { provider: value.slice(0, separator), id: value.slice(separator + 1) }
      : { id: value.trim() };
  }
  if (!value || typeof value !== "object") return undefined;
  const id = text(value.id || value.model || value.name, 256);
  const provider = text(value.provider || value.vendor, 256);
  return id || provider
    ? { ...(id ? { id } : {}), ...(provider ? { provider } : {}) }
    : undefined;
}

/**
 * Read the model the ACP agent reports after applying a config option. The
 * requested value is only a fallback; the native response is authoritative.
 */
export function configuredModel(response, fallback) {
  const candidates = [];
  if (Array.isArray(response?.configOptions))
    candidates.push(...response.configOptions);
  if (response?.configOption) candidates.push(response.configOption);
  if (Array.isArray(response?.configOptions?.configOptions))
    candidates.push(...response.configOptions.configOptions);
  const selected = candidates.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item.id === "model" || item.category === "model"),
  );
  return (
    model(selected?.currentValue) ||
    model(response?.currentValue) ||
    model(response?.value) ||
    model(response?.model) ||
    fallback
  );
}

export function usage(value) {
  const source = record(value?.usage || value);
  const result = {};
  for (const [key, target] of [
    ["inputTokens", "inputTokens"],
    ["outputTokens", "outputTokens"],
    ["totalTokens", "totalTokens"],
    ["contextUsedTokens", "contextUsedTokens"],
    ["contextWindowTokens", "contextWindowTokens"],
  ]) {
    if (Number.isFinite(source[key]) && source[key] >= 0)
      result[target] = Math.floor(source[key]);
  }
  return Object.keys(result).length ? result : undefined;
}

export function summarize(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return text(value, 4_000);
  try {
    return sanitizeEventText(JSON.stringify(value), 4_000);
  } catch {
    return undefined;
  }
}

export function toolKind(value) {
  const kind = String(value || "").toLowerCase();
  if (kind.includes("mcp")) return "mcp";
  if (kind.includes("skill")) return "skill";
  if (/(terminal|shell|command|bash|execute)/.test(kind)) return "terminal";
  if (/(read|write|edit|delete|file|directory|search|glob|patch)/.test(kind))
    return "workspace";
  return "tool";
}

function workspacePath(root, requested) {
  const base = root ? resolve(root) : undefined;
  if (!base) {
    return undefined;
  }
  if (!existsSync(base)) throw new Error("OpenCode Host 工作区不存在。");
  const candidate = requested
    ? resolve(
        requested.match(/^[A-Za-z]:[\\/]|^\\\\|^\//)
          ? requested
          : base + "/" + requested,
      )
    : base;
  if (!existsSync(candidate) || !lstatSync(candidate).isDirectory())
    throw new Error("OpenCode 工作区不存在或不是目录。");
  const realBase = realpathSync(base);
  const realCandidate = realpathSync(candidate);
  const relativeCandidate = relative(realBase, realCandidate);
  if (
    relativeCandidate &&
    (relativeCandidate === ".." ||
      relativeCandidate.startsWith(
        `..${relativeCandidate.includes("\\") ? "\\" : "/"}`,
      ) ||
      isAbsolute(relativeCandidate))
  ) {
    throw new Error("OpenCode 工作区必须位于 Remote CLI Host 允许的目录内。");
  }
  return realCandidate;
}

function boundedLimit(value, fallback, maximum) {
  const candidate = Number(value);
  return Number.isFinite(candidate) && candidate >= 1
    ? Math.min(Math.floor(candidate), maximum)
    : fallback;
}

function childEnvironment(options) {
  const configured = record(options.env);
  const explicitlyAllowed = Array.isArray(options.allowedEnv)
    ? options.allowedEnv
        .filter(
          (key) =>
            typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key),
        )
        .map((key) => key.trim())
    : [];
  const allowed = new Set([...DEFAULT_ENV_KEYS, ...explicitlyAllowed]);
  const result = {};
  for (const key of allowed) {
    const value = Object.prototype.hasOwnProperty.call(configured, key)
      ? configured[key]
      : process.env[key];
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

function openCodeGoApiKey() {
  const inline = process.env.OPENCODE_AUTH_CONTENT;
  if (typeof inline === "string" && inline.trim()) {
    try {
      const parsed = JSON.parse(inline);
      const entry = parsed?.["opencode-go"];
      if (typeof entry?.key === "string" && entry.key.trim())
        return entry.key.trim();
    } catch {
      /* fall through to the on-disk credential file */
    }
  }
  const home = homedir();
  const dataHome = process.env.XDG_DATA_HOME || join(home, ".local", "share");
  const candidates = [
    join(dataHome, "opencode", "auth.json"),
    process.env.APPDATA
      ? join(process.env.APPDATA, "opencode", "auth.json")
      : undefined,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "opencode", "auth.json")
      : undefined,
  ].filter(Boolean);
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      const entry = parsed?.["opencode-go"];
      if (typeof entry?.key === "string" && entry.key.trim())
        return entry.key.trim();
    } catch {
      /* try the next credential location */
    }
  }
  return typeof process.env.OPENCODE_API_KEY === "string" &&
    process.env.OPENCODE_API_KEY.trim()
    ? process.env.OPENCODE_API_KEY.trim()
    : undefined;
}

function openCodeHasCredentials() {
  const parse = (value) => {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : undefined;
    } catch {
      return undefined;
    }
  };
  const inline = process.env.OPENCODE_AUTH_CONTENT;
  if (typeof inline === "string" && inline.trim()) {
    const parsed = parse(inline);
    if (parsed && Object.keys(parsed).length) return true;
  }
  const home = homedir();
  const dataHome = process.env.XDG_DATA_HOME || join(home, ".local", "share");
  const candidates = [
    join(dataHome, "opencode", "auth.json"),
    process.env.APPDATA
      ? join(process.env.APPDATA, "opencode", "auth.json")
      : undefined,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "opencode", "auth.json")
      : undefined,
  ].filter(Boolean);
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = parse(readFileSync(file, "utf8"));
      if (parsed && Object.keys(parsed).length) return true;
    } catch {
      /* try the next credential location */
    }
  }
  return [
    "OPENCODE_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
  ].some(
    (key) =>
      typeof process.env[key] === "string" && Boolean(process.env[key].trim()),
  );
}

async function openCodeUsageLimits(checkedAt = Date.now()) {
  const apiKey = openCodeGoApiKey();
  if (!apiKey)
    return { checkedAt, windows: [], unavailable: { reason: "unsupported" } };
  try {
    const response = await fetch("https://opencode.ai/zen/go/v1/usage", {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4_000),
    });
    if (response.status === 401 || response.status === 403)
      return { checkedAt, windows: [], unavailable: { reason: "unsupported" } };
    if (!response.ok)
      return {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "probeFailed",
          message: `OpenCode usage request failed (HTTP ${response.status}).`,
        },
      };
    const body = await response.json();
    const usage = body?.usage;
    const add = (id, kind, label, duration, value) => {
      const percent = Number(value?.percent);
      if (!Number.isFinite(percent)) return;
      const resetsAt =
        typeof value?.resetsAt === "string" && value.resetsAt.trim()
          ? value.resetsAt.trim()
          : undefined;
      windows.push({
        id,
        kind,
        label,
        usedPercent: Math.max(0, Math.min(100, percent)),
        ...(resetsAt ? { resetsAt } : {}),
        ...(duration ? { windowDurationMins: duration } : {}),
      });
    };
    const windows = [];
    add("go_rolling", "session", "Go · Session", 5 * 60, usage?.rolling);
    add("go_weekly", "weekly", "Go · Weekly", 7 * 24 * 60, usage?.weekly);
    add("go_monthly", "monthly", "Go · Monthly", undefined, usage?.monthly);
    return windows.length
      ? { checkedAt, windows }
      : {
          checkedAt,
          windows: [],
          unavailable: { reason: "probeFailed" },
        };
  } catch (cause) {
    return {
      checkedAt,
      windows: [],
      unavailable: {
        reason: "probeFailed",
        message: sanitizeEventText(
          cause instanceof Error ? cause.message : String(cause),
        ),
      },
    };
  }
}

function snapshot(root, maxFiles = MAX_WORKSPACE_FILES) {
  if (!root) return new Map();
  const entries = new Map();
  const visit = (directory) => {
    if (entries.size >= maxFiles) return;
    let children;
    try {
      children = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const child of children) {
      if (entries.size >= maxFiles || SKIP_DIRECTORIES.has(child.name))
        continue;
      const full = resolve(directory, child.name);
      if (child.isSymbolicLink()) continue;
      if (child.isDirectory()) {
        visit(full);
        continue;
      }
      if (!child.isFile()) continue;
      try {
        const bytes = readFileSync(full);
        entries.set(relative(root, full).replaceAll("\\", "/"), {
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      } catch {
        // A file may disappear while the CLI is working; it is not an adapter error.
      }
    }
  };
  visit(root);
  return entries;
}

function changedFiles(before, root, maxFiles = MAX_WORKSPACE_FILES) {
  const after = snapshot(root, maxFiles);
  const changed = new Set();
  for (const [path, entry] of after) {
    if (JSON.stringify(before.get(path)) !== JSON.stringify(entry))
      changed.add(path);
  }
  for (const path of before.keys()) if (!after.has(path)) changed.add(path);
  return [...changed].sort().slice(0, 100);
}

export class AcpClient {
  constructor(
    child,
    {
      onUpdate,
      mode,
      onPermissionDenied,
      authorizeTool,
      onNonJsonLine,
      office,
      mcpServers = [],
    },
  ) {
    this.onPermissionDenied = onPermissionDenied;
    this.onNonJsonLine = onNonJsonLine;
    this.child = child;
    this.mcpServers = Array.isArray(mcpServers) ? mcpServers : [];
    this.office = office;
    this.shutdown = createChildShutdown(child);
    this.onUpdate = onUpdate;
    this.mode = mode;
    this.authorizeTool = authorizeTool;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionId = undefined;
    this.configOptions = [];
    this.replayingHistory = false;
    this.closed = false;
    this.lines = createInterface({ input: child.stdout });
    this.lines.on("line", (line) => {
      if (!line.trim()) return;
      let value;
      try {
        value = JSON.parse(line);
      } catch {
        // Some agents print protocol-external text (for example a one-time
        // OAuth URL) between JSON frames; hand it to the adapter instead of
        // dropping it.
        this.onNonJsonLine?.(line);
        return;
      }
      try {
        this.handle(value);
      } catch {
        // ACP diagnostics are intentionally not copied into user-visible output.
      }
    });
    child.on("error", (cause) =>
      this.fail(cause instanceof Error ? cause : new Error(String(cause))),
    );
    child.on("close", (code) => {
      if (!this.closed)
        this.fail(
          new Error(`OpenCode ACP 进程已退出（${code ?? "unknown"}）。`),
        );
    });
  }

  /**
   * Rebind the per-Run context on a warm client. The child process and the
   * native session stay untouched; only the handlers and the Office client
   * that belong to the next Run are replaced.
   */
  bind({
    onUpdate,
    mode,
    authorizeTool,
    onPermissionDenied,
    office,
    onNonJsonLine,
  } = {}) {
    this.onUpdate = onUpdate;
    if (mode !== undefined) this.mode = mode;
    this.authorizeTool = authorizeTool;
    this.onPermissionDenied = onPermissionDenied;
    this.office = office;
    this.onNonJsonLine = onNonJsonLine;
    this.replayingHistory = false;
  }

  get dead() {
    return this.closed || this.child?.exitCode !== null;
  }

  handle(value) {
    const message = record(value);
    if (
      message.id !== undefined &&
      (message.result !== undefined || message.error !== undefined)
    ) {
      const pending = this.pending.get(String(message.id));
      if (!pending) return;
      this.pending.delete(String(message.id));
      clearTimeout(pending.timer);
      if (message.error)
        pending.reject(
          new Error(text(message.error.message) || "OpenCode ACP 请求失败。"),
        );
      else pending.resolve(message.result);
      return;
    }
    if (message.method === "session/update") {
      if (!this.replayingHistory) this.onUpdate(record(message.params));
      return;
    }
    if (message.id !== undefined && typeof message.method === "string") {
      if (message.method === "session/request_permission")
        void this.permission(
          message.id,
          message.method,
          record(message.params),
        );
      else
        void this.clientRequest(
          message.id,
          message.method,
          record(message.params),
        );
    }
  }

  async clientRequest(id, method, params) {
    if (!this.office) {
      this.send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: "Agents One Host 未启用此 ACP 客户端请求。",
        },
      });
      return;
    }
    if (!this.sessionId || params.sessionId !== this.sessionId) {
      this.send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: "ACP client request is not bound to the current session.",
        },
      });
      return;
    }
    try {
      let result;
      switch (method) {
        case "fs/read_text_file":
          result = await this.office.readTextFile(params);
          break;
        case "fs/write_text_file":
          result = await this.office.writeTextFile(params);
          break;
        case "terminal/create":
          result = await this.office.createTerminal(params);
          break;
        case "terminal/output":
          result = await this.office.terminalOutput(params);
          break;
        case "terminal/wait_for_exit":
          result = await this.office.waitForTerminalExit(params);
          break;
        case "terminal/kill":
          result = await this.office.killTerminal(params);
          break;
        case "terminal/release":
          result = await this.office.releaseTerminal(params);
          break;
        default:
          throw new Error(`ACP client method is not supported: ${method}`);
      }
      this.send({ jsonrpc: "2.0", id, result: result || {} });
    } catch (cause) {
      this.send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message:
            cause instanceof Error
              ? cause.message
              : "ACP client request failed.",
        },
      });
    }
  }

  async permission(id, method, params) {
    if (method !== "session/request_permission") {
      this.send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: "Agents One Host 未启用此 ACP 客户端请求。",
        },
      });
      return;
    }
    const deny = (reason) => {
      this.onPermissionDenied?.(reason);
      this.send({
        jsonrpc: "2.0",
        id,
        result: { outcome: { outcome: "cancelled" } },
      });
    };
    if (!this.sessionId || params.sessionId !== this.sessionId) {
      deny("[Agents One 权限不足] 工具权限请求未绑定当前会话，未执行该请求。");
      return;
    }
    if (record(params.toolCall).kind === "switch_mode") {
      deny(
        "[Agents One 权限不足] 工具请求不能自动切换会话权限模式；请在 Runtime 设置中选择原生模式后重新发送任务。",
      );
      return;
    }
    const tool = record(params.toolCall);
    const name = String(tool.title || tool.kind || "tool");
    const toolInput = { ...tool, input: record(tool.rawInput) };
    const decision = toolPermissionDecision(this.mode, name, toolInput);
    const allowed =
      decision === "allow" ||
      (decision === "confirm" &&
        (await Promise.resolve()
          .then(() => this.authorizeTool?.(name, toolInput))
          .catch(() => false)));
    if (!allowed || this.closed) {
      deny(
        "[Agents One 权限不足] 本次工具请求未获授权，未执行；删除需要本次确认。",
      );
      return;
    }
    const options = params.options;
    const kinds = new Set([
      "allow_once",
      "allow_always",
      "reject_once",
      "reject_always",
    ]);
    const ids = new Set();
    if (
      !Array.isArray(options) ||
      !options.length ||
      options.length > 64 ||
      options.some((option) => {
        if (
          !option ||
          typeof option !== "object" ||
          Array.isArray(option) ||
          typeof option.optionId !== "string" ||
          !option.optionId.trim() ||
          !kinds.has(option.kind) ||
          ids.has(option.optionId)
        )
          return true;
        ids.add(option.optionId);
        return false;
      })
    ) {
      deny(
        "[Agents One 权限不足] Runtime 未提供有效的一次性授权选项，未授予持续权限，工具请求未执行。",
      );
      return;
    }
    const selected = options.find((option) => option.kind === "allow_once");
    if (!selected) {
      deny(
        "[Agents One 权限不足] Runtime 未提供有效的一次性授权选项，未授予持续权限，工具请求未执行。",
      );
      return;
    }
    this.send({
      jsonrpc: "2.0",
      id,
      result: { outcome: { outcome: "selected", optionId: selected.optionId } },
    });
  }

  send(value) {
    if (!this.closed) this.child.stdin.write(`${JSON.stringify(value)}\n`);
  }

  request(method, params, timeoutMs = MAX_RPC_TIMEOUT_MS) {
    if (this.closed) return Promise.reject(new Error("OpenCode ACP 已关闭。"));
    const id = this.nextId++;
    return new Promise((resolveResult, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(String(id));
        reject(new Error(`OpenCode ACP 请求超时：${method}`));
      }, timeoutMs);
      this.pending.set(String(id), { resolve: resolveResult, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  fail(cause) {
    if (this.closed) return;
    this.closed = true;
    this.lines.close();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(cause);
    }
    this.pending.clear();
  }

  async initialize() {
    const result = await this.request("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "Agents One Remote CLI Host", version: "0.1.0" },
      clientCapabilities: {
        fs: {
          readTextFile: Boolean(this.office?.readTextFile),
          writeTextFile: Boolean(this.office?.writeTextFile),
        },
        terminal: Boolean(this.office?.createTerminal),
      },
    });
    return record(result);
  }

  async newSession(cwd, requestedSessionId) {
    const init = await this.initialize();
    const agentCaps = record(init.agentCapabilities);
    const caps = record(agentCaps.sessionCapabilities);
    const canResume =
      caps.resume === true ||
      (caps.resume &&
        typeof caps.resume === "object" &&
        !Array.isArray(caps.resume));
    if (requestedSessionId && !canResume && agentCaps.loadSession !== true) {
      throw new Error("OpenCode ACP 当前版本不支持恢复已有 session。");
    }
    const method =
      requestedSessionId && canResume
        ? "session/resume"
        : requestedSessionId
          ? "session/load"
          : "session/new";
    const params = requestedSessionId
      ? { sessionId: requestedSessionId, cwd, mcpServers: this.mcpServers }
      : { cwd, mcpServers: this.mcpServers };
    this.replayingHistory = method === "session/load";
    let result;
    try {
      result = record(await this.request(method, params));
    } finally {
      this.replayingHistory = false;
    }
    const sessionId = requestedSessionId || result.sessionId;
    if (typeof sessionId !== "string" || !sessionId.trim())
      throw new Error("OpenCode ACP 未返回有效 sessionId。");
    this.sessionId = sessionId;
    this.configOptions = Array.isArray(result.configOptions)
      ? result.configOptions
      : Array.isArray(init.configOptions)
        ? init.configOptions
        : [];
    return { sessionId, init, result };
  }

  /** ACP agents expose provider-declared thought levels as a config option. */
  thinkingOptions() {
    const option = this.configOptions.find(
      (item) =>
        item &&
        typeof item === "object" &&
        (item.category === "thought_level" ||
          item.id === "variant" ||
          item.id === "thinking"),
    );
    if (
      !option ||
      typeof option.id !== "string" ||
      !Array.isArray(option.options)
    )
      return undefined;
    return {
      id: option.id,
      values: option.options.flatMap((entry) =>
        entry && typeof entry.value === "string" ? [entry.value] : [],
      ),
      current:
        typeof option.currentValue === "string"
          ? option.currentValue
          : typeof option.value === "string"
            ? option.value
            : undefined,
    };
  }

  async setThinking(level) {
    const option = this.thinkingOptions();
    if (!option?.values.includes(level))
      throw new Error("ACP 未提供该思考等级。");
    await this.request("session/set_config_option", {
      sessionId: this.sessionId,
      configId: option.id,
      value: level,
    });
  }

  prompt(value, timeoutMs) {
    if (!this.sessionId) throw new Error("OpenCode ACP session 尚未创建。");
    return this.request(
      "session/prompt",
      {
        sessionId: this.sessionId,
        prompt: [{ type: "text", text: value }],
      },
      timeoutMs,
    );
  }

  cancel() {
    if (this.sessionId)
      this.send({
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId: this.sessionId },
      });
  }

  close() {
    this.fail(new Error("OpenCode ACP 已关闭。"));
    return this.shutdown();
  }
}

function emit(context, run, type, data) {
  context.emit({ id: `${run.id}:${run.sequence++}`, type, data });
}

function modelFromInit(init) {
  const options = Array.isArray(init.configOptions) ? init.configOptions : [];
  const option = options.find(
    (item) => item && (item.id === "model" || item.category === "model"),
  );
  return model(option?.currentValue ?? option?.value);
}

// A delivery-only MCP server is not an Office grant. ACP completion
// updates often omit the tool name, so correlate within this run only.
export function markOfficeTool(run, update, tool, granted) {
  if (!granted) return;
  const { callId } = tool;
  const office = [update.name, update.toolName, update.title].some(
    (value) =>
      typeof value === "string" &&
      /^(?:Run\s+)?(?:mcp_+)?office_+(?:read|write|edit|ls|grep|bash|deliver_file)(?:\s|$)/i.test(
        value.trim(),
      ),
  );
  if (office && callId) (run.officeCallIds ??= new Set()).add(callId);
  if (office || (callId && run.officeCallIds?.has(callId))) tool.office = true;
}

export function toolEvent(update) {
  if (!["tool_call", "tool_call_update"].includes(update.sessionUpdate))
    return undefined;
  const name =
    text(update.title || update.name || update.toolName || update.kind, 256) ||
    "工具";
  const callId = text(
    update.toolCallId || update.callId || update.call_id,
    256,
  );
  const tool = {
    name,
    kind: toolKind(update.kind),
    ...(callId ? { callId } : {}),
    ...(summarize(update.rawInput)
      ? { inputSummary: summarize(update.rawInput) }
      : {}),
    // ACP content arrives as typed blocks; extract their text instead of
    // stringifying the whole array into the trace summary.
    ...(contentText(update.content) ||
    summarize(update.rawOutput || update.output)
      ? {
          outputSummary:
            contentText(update.content) ||
            summarize(update.rawOutput || update.output),
        }
      : {}),
  };
  const status = String(update.status || "").toLowerCase();
  return {
    type: ["failed", "error", "cancelled", "canceled"].includes(status)
      ? "tool.failed"
      : ["completed", "complete", "success", "succeeded", "done"].includes(
            status,
          )
        ? "tool.completed"
        : "tool.started",
    data: { tool },
  };
}

function executableConfig(options) {
  const command =
    typeof options.executablePath === "string" && options.executablePath.trim()
      ? options.executablePath.trim()
      : "opencode";
  if (/\.(cmd|ps1)$/i.test(command))
    throw new Error(
      "Remote OpenCode Host 需要 opencode.exe 或可直接执行的 OpenCode 命令，不使用 shell shim。",
    );
  const args =
    Array.isArray(options.acpArgs) && options.acpArgs.length
      ? [...options.acpArgs]
      : ["acp"];
  const has = (name) =>
    args.includes(name) || args.some((item) => item.startsWith(`${name}=`));
  // The ACP subcommand selects models through session/set_config_option.
  // Passing --model here makes OpenCode exit before the ACP handshake.
  if (options.agent && !has("--agent")) args.push("--agent", options.agent);
  return { command, args };
}

async function publishChangedArtifacts(
  root,
  before,
  context,
  run,
  maxFiles,
  maxArtifactBytes,
) {
  if (!root || typeof context.publishArtifact !== "function") return;
  for (const path of changedFiles(before, root, maxFiles)) {
    const full = resolve(root, path);
    let bytes;
    try {
      bytes = readFileSync(full);
    } catch {
      continue;
    }
    if (!bytes.length || bytes.length > maxArtifactBytes) continue;
    await context.publishArtifact({
      id: `${run.id}:${path}`,
      name: path,
      mime:
        extname(path).toLowerCase() === ".json"
          ? "application/json"
          : "text/plain",
      bytes,
    });
  }
}

async function executeRun(run, input, context, options, pool) {
  let terminalStatus;
  let officeBridge;
  let deliveryBridge;
  let officeClient;
  let officeConfig;
  let warmKey = "";
  let warmHandle;
  let officeUrl;
  let deliveryUrl;
  let sessionResult;
  let sessionInit;
  const mode =
    input.execution?.permissionMode ||
    input.input?.permissionMode ||
    (["analysis", "safe_write", "full_access", "implementation"].includes(
      input.mode,
    )
      ? input.mode
      : input.execution?.permission === "write"
        ? "full_access"
        : "analysis");
  const maxOutput = boundedLimit(
    options.maxOutputBytes,
    MAX_OUTPUT,
    8 * 1024 * 1024,
  );
  const maxWorkspaceFiles = boundedLimit(
    options.maxWorkspaceFiles,
    MAX_WORKSPACE_FILES,
    10_000,
  );
  const maxArtifactBytes = boundedLimit(
    options.maxArtifactBytes,
    MAX_ARTIFACT_BYTES,
    16 * 1024 * 1024,
  );
  const requestedWorkspace = input.workspace || input.input?.workspace;
  let cwd;
  try {
    cwd = workspacePath(options.workspaceRoot, requestedWorkspace);
    const office = input.officeWorkspace || input.input?.officeWorkspace;
    const requestedSessionId = input.sessionId || input.input?.sessionId;
    // The key describes how the process was started; the native session is
    // verified separately so a new conversation never inherits another one.
    // A process holding an Office MCP endpoint must not cross Grant turns.
    warmKey = office
      ? ""
      : JSON.stringify([mode, cwd, Boolean(context.publishArtifact)]);
    warmHandle = warmKey ? pool?.acquire(warmKey) : undefined;
    if (
      warmHandle &&
      (!requestedSessionId || warmHandle.sessionId !== requestedSessionId)
    ) {
      void warmHandle.dispose?.();
      warmHandle = undefined;
    }
    if (warmHandle) {
      officeBridge = warmHandle.officeBridge;
      deliveryBridge = warmHandle.deliveryBridge;
      officeUrl = warmHandle.officeUrl;
      deliveryUrl = warmHandle.deliveryUrl;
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
          publishArtifact: context.publishArtifact,
          hostWorkspace: cwd,
          office: officeBridge
            ? {
                url: officeUrl,
                token: officeBridge.token,
                virtualCwd: office ? office.virtualCwd : undefined,
                rootPath: office ? office.rootPath : undefined,
              }
            : null,
        });
    }
    if (office && !officeBridge) {
      if (
        typeof office.grantId !== "string" ||
        !Array.isArray(office.scopes) ||
        !context.workspaceBridge
      )
        throw new Error("OpenCode Office bridge requires a valid Grant.");
      officeBridge = createPiOfficeBridge({
        workspaceBridge: context.workspaceBridge,
        grantId: office.grantId,
        hostCwd: cwd,
        officeRoot: office.rootPath,
        virtualCwd: office.virtualCwd,
        scopes: office.scopes,
      });
      officeUrl = await officeBridge.listen();
    }
    if (officeBridge) {
      officeClient = createOpenCodeOfficeClient({
        bridgeUrl: officeUrl,
        token: officeBridge.token,
        virtualCwd: office ? office.virtualCwd : undefined,
      });
    }
    if (typeof context.publishArtifact === "function" && !deliveryBridge) {
      deliveryBridge = createDeliveryBridge({
        publishArtifact: context.publishArtifact,
        hostWorkspace: cwd,
        office:
          officeBridge && officeUrl && office
            ? {
                url: officeUrl,
                token: officeBridge.token,
                virtualCwd: office.virtualCwd,
                rootPath: office.rootPath,
              }
            : null,
      });
      deliveryUrl = await deliveryBridge.listen();
    }
    const deliveryInfo = deliveryBridge
      ? { url: deliveryUrl, token: deliveryBridge.token }
      : null;
    if (officeBridge || deliveryInfo) {
      officeConfig = officeOpenCodeConfig(
        officeBridge && officeUrl && office
          ? {
              url: officeUrl,
              token: officeBridge.token,
              virtualCwd: office.virtualCwd,
            }
          : null,
        deliveryInfo || null,
      );
    }
    let child;
    if (!warmHandle) {
      const invocation = executableConfig({
        ...options,
        model: options.model || input.model || input.input?.model,
      });
      child = spawn(invocation.command, invocation.args, {
        cwd,
        env: {
          ...childEnvironment(options),
          ...(officeConfig ? { OPENCODE_CONFIG_CONTENT: officeConfig } : {}),
          OPENCODE_PERMISSION: JSON.stringify({
            "*": mode === "full_access" ? "allow" : "ask",
            edit: mode === "full_access" ? "allow" : "ask",
            bash: mode === "full_access" ? "allow" : "ask",
            task: mode === "full_access" ? "allow" : "ask",
          }),
        },
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    }
    const clientOptions = {
      mode,
      ...(officeClient ? { office: officeClient } : {}),
      authorizeTool: context.authorizeTool,
      onPermissionDenied: (reason) => {
        run.permissionDenied = reason;
        emit(context, run, "run.status", {
          summary: reason,
          code: "permission_denied",
        });
      },
      onUpdate: (params) => {
        const update = record(params.update || params);
        const answer =
          update.sessionUpdate === "agent_message_chunk"
            ? contentText(update)
            : undefined;
        if (answer) {
          run.output = `${run.output}${answer}`.slice(-maxOutput);
          emit(context, run, "assistant.delta", {
            text: answer,
            ...(run.model ? { model: run.model } : {}),
          });
        }
        const thought =
          update.sessionUpdate === "agent_thought_chunk"
            ? contentText(update)
            : undefined;
        if (thought)
          emit(context, run, "reasoning.summary", {
            streamedSummary: true,
            reasoningSummary: thought,
          });
        const tool = toolEvent(update);
        if (tool) {
          markOfficeTool(run, update, tool.data.tool, office);
          const callId = tool.data?.tool?.callId;
          const previous = callId ? run.toolStates.get(callId) : undefined;
          if (!callId || previous !== tool.type) {
            emit(context, run, tool.type, tool.data);
            if (callId) run.toolStates.set(callId, tool.type);
          }
        }
        const updateModel = model(update.model);
        if (updateModel) run.model = { ...(run.model || {}), ...updateModel };
        const updateUsage = usage(update.usage || update);
        if (updateUsage) run.usage = { ...(run.usage || {}), ...updateUsage };
      },
    };
    if (warmHandle) {
      run.client = warmHandle.client;
      run.client.bind(clientOptions);
    } else {
      run.client = new AcpClient(child, clientOptions);
    }
    const before = snapshot(cwd, maxWorkspaceFiles);
    const session = warmHandle
      ? {
          sessionId: warmHandle.sessionId,
          init: warmHandle.init,
          result: warmHandle.sessionResult,
        }
      : await run.client.newSession(cwd, requestedSessionId);
    sessionResult = session.result;
    sessionInit = session.init;
    run.sessionId = session.sessionId;
    const requestedModel = input.model || input.input?.model;
    if (requestedModel) {
      const updated = await run.client.request("session/set_config_option", {
        sessionId: session.sessionId,
        configId: "model",
        value: requestedModel,
      });
      run.model = configuredModel(updated, model(requestedModel));
    }
    run.model =
      run.model || modelFromInit(session.init) || model(session.result.model);
    const thinkingLevel = input.thinkingLevel || input.input?.thinkingLevel;
    if (thinkingLevel) await run.client.setThinking(thinkingLevel);
    const result = record(
      await run.client.prompt(
        input.input?.text || input.text || "",
        boundedLimit(
          options.promptTimeoutMs,
          DEFAULT_PROMPT_TIMEOUT_MS,
          MAX_PROMPT_TIMEOUT_MS,
        ),
      ),
    );
    run.model = run.model || model(result.model);
    run.usage = run.usage || usage(result);
    if (run.output)
      emit(context, run, "assistant.completed", {
        text: run.output,
        ...(run.model ? { model: run.model } : {}),
        ...(run.usage ? { usage: run.usage } : {}),
      });
    if (officeBridge) {
      const written = officeBridge.writtenFiles();
      for (const artifact of written) {
        if (!run.cancelRequested)
          await context.publishArtifact?.({
            name: artifact.path,
            mime:
              extname(artifact.path).toLowerCase() === ".json"
                ? "application/json"
                : "text/plain",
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
          emit(context, run, "progress", { summary: message }),
      });
    } else {
      await publishChangedArtifacts(
        cwd,
        before,
        context,
        run,
        maxWorkspaceFiles,
        maxArtifactBytes,
      );
    }
    if (!run.cancelRequested && run.permissionDenied)
      run.error = run.permissionDenied;
    terminalStatus = run.cancelRequested
      ? "cancelled"
      : run.permissionDenied
        ? "failed"
        : "succeeded";
  } catch (cause) {
    run.error = run.cancelRequested
      ? undefined
      : text(cause instanceof Error ? cause.message : String(cause)) ||
        "OpenCode ACP 运行失败。";
    terminalStatus = run.cancelRequested ? "cancelled" : "failed";
  } finally {
    const client = run.client;
    const reusable =
      Boolean(pool) &&
      warmKey &&
      terminalStatus === "succeeded" &&
      !run.cancelRequested &&
      !run.permissionDenied &&
      client &&
      !client.dead;
    if (reusable) {
      deliveryBridge?.unbind();
      const entry = {
        client,
        sessionId: run.sessionId,
        init: sessionInit,
        sessionResult,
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
        await client?.close();
      } catch {
        run.error = "OpenCode ACP process shutdown was not confirmed.";
        terminalStatus = "failed";
      }
      try {
        await deliveryBridge?.close();
      } catch {
        run.error ||= "OpenCode delivery bridge shutdown was not confirmed.";
        terminalStatus = "failed";
      }
      try {
        await officeBridge?.close();
      } catch {
        run.error ||= "OpenCode Office bridge shutdown was not confirmed.";
        terminalStatus = "failed";
      }
    }
    run.status = terminalStatus;
    run.completedAt = Date.now();
  }
}

export function createOpenCodeAcpAdapter(options = {}) {
  const runs = new Map();
  // Warm native processes are reused for continuation turns and recycled after
  // ten idle minutes, so a follow-up turn skips spawn and the ACP handshake.
  const pool =
    options.warm === false
      ? undefined
      : createWarmPool({
          idleMs: Number.isFinite(options.warmIdleMs)
            ? Math.max(30_000, options.warmIdleMs)
            : 10 * 60_000,
        });
  const capabilities = {
    eventStream: {
      reasoningSummaries: true,
      toolEvents: true,
      modelMetadata: true,
      usageMetadata: true,
    },
    tasks: { start: true, get: true, cancel: true },
    permissions: {
      interactive: true,
      policy: "run-bound-deletion-confirmation",
    },
    sessions: { create: true, resume: true },
    artifacts: { publish: true },
    officeWorkspace: true,
    modelSelection: true,
  };
  const manifest = {
    adapterId: "opencode-acp",
    vendorId: "opencode",
    version: "0.1.2",
    displayName: "OpenCode ACP",
    protocol: "acp",
  };
  return {
    manifest,
    capabilities,
    nativeVersion: () =>
      detectCommandVersion(
        typeof options.executablePath === "string" &&
          options.executablePath.trim()
          ? options.executablePath.trim()
          : "opencode",
      ),
    async startRun(input, context) {
      const vendorRunId = `opencode_${randomUUID()}`;
      const run = {
        id: vendorRunId,
        status: "running",
        output: "",
        sequence: 1,
        toolStates: new Map(),
      };
      runs.set(vendorRunId, run);
      run.completion = executeRun(run, input, context, options, pool);
      return { vendorRunId, status: "running" };
    },
    async dispose() {
      await pool?.disposeAll();
    },
    async getRun(vendorRunId) {
      const run = runs.get(vendorRunId);
      if (!run) return { status: "failed", error: "OpenCode 运行记录不存在。" };
      return {
        status: run.status,
        ...(run.output ? { output: run.output } : {}),
        ...(run.error ? { error: run.error } : {}),
        ...(run.sessionId ? { sessionId: run.sessionId } : {}),
        ...(run.model ? { model: run.model } : {}),
        ...(run.usage ? { usage: run.usage } : {}),
      };
    },
    async cancelRun(vendorRunId) {
      const run = runs.get(vendorRunId);
      if (!run || ["succeeded", "failed", "cancelled"].includes(run.status))
        return false;
      run.cancelRequested = true;
      run.client?.cancel();
      await run.client?.close().catch(() => undefined);
      await run.completion;
      return true;
    },
    async listModels() {
      let client;
      try {
        const invocation = executableConfig(options);
        const cwd = workspacePath(options.workspaceRoot, undefined, "analysis");
        const child = spawn(invocation.command, invocation.args, {
          cwd,
          env: childEnvironment(options),
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
        });
        client = new AcpClient(child, {
          mode: "analysis",
          onUpdate: () => undefined,
        });
        const session = await client.newSession(cwd);
        const configOptions = Array.isArray(session.result?.configOptions)
          ? session.result.configOptions
          : Array.isArray(session.init?.configOptions)
            ? session.init.configOptions
            : [];
        const modelOption = configOptions.find(
          (item) =>
            item &&
            typeof item === "object" &&
            (item.id === "model" || item.category === "model"),
        );
        const current =
          modelFromInit(session.init) || model(session.result?.model);
        const currentId = current
          ? `${current.provider || ""}/${current.id}`
          : undefined;
        const thinking = client.thinkingOptions();
        const levels = thinking?.values || [];
        const models = Array.isArray(modelOption?.options)
          ? modelOption.options.slice(0, 100).flatMap((item, index) => {
              if (!item || typeof item.value !== "string" || !item.value.trim())
                return [];
              const id = item.value.trim();
              const label =
                typeof item.name === "string" && item.name.trim()
                  ? item.name.trim()
                  : typeof item.label === "string" && item.label.trim()
                    ? item.label.trim()
                    : undefined;
              const selected = currentId ? id === currentId : index === 0;
              return [
                {
                  id,
                  ...(label ? { displayName: label } : {}),
                  ...(levels.length ? { reasoningEfforts: levels } : {}),
                  ...(selected && thinking?.current
                    ? { defaultReasoningEffort: thinking.current }
                    : {}),
                  ...(selected ? { isDefault: true } : {}),
                },
              ];
            })
          : [];
        return models;
      } catch {
        return [];
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
    async probe() {
      const invocation = executableConfig(options);
      let client;
      let timer;
      try {
        const cwd = workspacePath(options.workspaceRoot, undefined, "analysis");
        const child = spawn(invocation.command, invocation.args, {
          cwd,
          env: childEnvironment(options),
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
        });
        client = new AcpClient(child, {
          mode: "analysis",
          onUpdate: () => undefined,
        });
        const initialize = client.initialize();
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("OpenCode ACP probe timed out.")),
            5_000,
          );
        });
        const init = record(await Promise.race([initialize, timeout]));
        const agentInfo = record(init.agentInfo);
        const runtimeVersion = text(agentInfo.version, 128);
        const sessionCapabilities = record(
          record(init.agentCapabilities).sessionCapabilities,
        );
        capabilities.sessions = {
          ...capabilities.sessions,
          resume:
            sessionCapabilities.resume === true ||
            Boolean(
              sessionCapabilities.resume &&
              typeof sessionCapabilities.resume === "object" &&
              !Array.isArray(sessionCapabilities.resume),
            ) ||
            record(init.agentCapabilities).loadSession === true,
        };
        const hasCredentials = openCodeHasCredentials();
        capabilities.nativeAuth = {
          checkedAt: Date.now(),
          state: hasCredentials ? "authenticated" : "unauthenticated",
          method: hasCredentials
            ? openCodeGoApiKey()
              ? "api_key"
              : "unknown"
            : "none",
        };
        capabilities.usageLimits = await openCodeUsageLimits(Date.now());
        return {
          healthy: true,
          capabilities,
          manifest: {
            ...manifest,
            ...(runtimeVersion ? { runtimeVersion } : {}),
          },
          protocolVersion: init.protocolVersion,
          ...(agentInfo.name
            ? {
                message: `${agentInfo.name}${runtimeVersion ? ` ${runtimeVersion}` : ""} ACP ready.`,
              }
            : {}),
        };
      } catch (cause) {
        return {
          healthy: false,
          capabilities: {},
          message:
            text(cause instanceof Error ? cause.message : String(cause)) ||
            "OpenCode ACP executable is unavailable.",
        };
      } finally {
        if (timer) clearTimeout(timer);
        await client?.close();
      }
    },
  };
}

export const createRemoteOpenCodeAdapter = createOpenCodeAcpAdapter;
