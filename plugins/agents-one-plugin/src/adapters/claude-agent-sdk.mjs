import { randomUUID } from "node:crypto";
import { basename, extname, isAbsolute } from "node:path";
import { sanitizeEventText } from "../event-stream.mjs";
import { createPiOfficeBridge } from "./pi-office-bridge.mjs";
import { createDeliveryBridge } from "./delivery-bridge.mjs";
import { publishDeclaredOfficeDeliveries } from "./delivery-artifacts.mjs";
import { createClaudeOfficeTools } from "./claude-office-tools.mjs";
import {
  readWorkspaceArtifact,
  resolveHostWorkspace,
  resolveWorkspaceToolPath,
} from "./remote-workspace.mjs";
import { detectCommandVersion } from "../native-version.mjs";

const manifest = {
  adapterId: "claude-agent-sdk",
  vendorId: "anthropic",
  version: "0.1.0",
  displayName: "Claude Code",
  protocol: "claude-agent-sdk",
};
const readTools = ["Read", "Glob", "Grep"];
const writeTools = ["Write", "Edit"];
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
const MAX_OUTPUT = 512 * 1024;
const MAX_TOOL_CALLS = 128;
const reasoningEfforts = new Set(["low", "medium", "high", "xhigh", "max"]);

/** Accept only effort levels the Claude Agent SDK defines. */
function reasoningEffort(value) {
  return typeof value === "string" && reasoningEfforts.has(value)
    ? value
    : undefined;
}

function usageFromResult(result) {
  const usage = result?.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const input = Number(usage.input_tokens);
  const output = Number(usage.output_tokens);
  if (!Number.isFinite(input) || !Number.isFinite(output)) return undefined;
  const cacheRead = Number(usage.cache_read_input_tokens);
  const cacheCreate = Number(usage.cache_creation_input_tokens);
  const contextUsed = [
    Number.isFinite(input) ? input : 0,
    Number.isFinite(cacheRead) ? cacheRead : 0,
    Number.isFinite(cacheCreate) ? cacheCreate : 0,
  ].reduce((total, value) => total + Math.max(0, value), 0);
  const modelUsage =
    result?.modelUsage && typeof result.modelUsage === "object"
      ? Object.values(result.modelUsage).find(
          (item) => item && typeof item === "object",
        )
      : undefined;
  const contextWindow = Number(modelUsage?.contextWindow);
  return {
    inputTokens: Math.max(0, Math.floor(input)),
    outputTokens: Math.max(0, Math.floor(output)),
    totalTokens: Math.max(0, Math.floor(input + output)),
    ...(contextUsed > 0
      ? { contextUsedTokens: Math.max(0, Math.floor(contextUsed)) }
      : {}),
    ...(Number.isFinite(contextWindow) && contextWindow > 0
      ? { contextWindowTokens: Math.floor(contextWindow) }
      : {}),
  };
}

function summarizeToolInput(value) {
  if (value === undefined || value === null) return undefined;
  try {
    return sanitizeEventText(JSON.stringify(value), 4_000);
  } catch {
    return undefined;
  }
}

function summarizeToolResult(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return sanitizeEventText(value, 4_000);
  try {
    return sanitizeEventText(JSON.stringify(value), 4_000);
  } catch {
    return undefined;
  }
}

function localEnvironment(options) {
  const env = {};
  const publicKeys = [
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
  ];
  for (const key of [...publicKeys, ...(options.allowedEnv || [])]) {
    if (typeof key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
      continue;
    const value = options.env?.[key] ?? process.env[key];
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

function toolPath(cwd, supported, name, args = {}) {
  if (
    !supported.has(name) ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args)
  )
    return undefined;
  if (name === "Grep" || name === "Glob") {
    const pattern = name === "Glob" ? args.pattern : args.glob;
    if (
      pattern !== undefined &&
      (typeof pattern !== "string" ||
        pattern.includes("..") ||
        isAbsolute(pattern) ||
        /^[A-Za-z]:|^\\\\/.test(pattern))
    )
      return undefined;
    return resolveWorkspaceToolPath(cwd, args.path ?? ".", false);
  }
  return resolveWorkspaceToolPath(cwd, args.file_path, name === "Write");
}

function emit(run, context, type, data) {
  context.emit({ id: `${run.id}:${++run.sequence}`, type, data });
}

async function execute(run, input, context, options) {
  let timer;
  let status = "failed";
  let officeBridge;
  let deliveryBridge;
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
      throw new Error("Claude Host supports only selection/read/write modes.");
    const cwd = resolveHostWorkspace(
      options.workspaceRoot,
      input.workspace || input.input?.workspace,
    );
    const office = input.officeWorkspace || input.input?.officeWorkspace;
    const fullAccess = mode === "full_access";
    if (office && !context.workspaceBridge)
      throw new Error(
        "Claude Office bridge requires the Host workspace queue.",
      );
    const tools = new Set(
      mode === "safe_write" || fullAccess
        ? [...readTools, ...writeTools]
        : readTools,
    );
    let officeMcp;
    let officeUrl;
    if (office) {
      if (typeof office.grantId !== "string" || !Array.isArray(office.scopes))
        throw new Error("Claude Office Grant is invalid.");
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
    }
    let deliveryInfo;
    if (deliveryBridge) {
      deliveryInfo = {
        url: await deliveryBridge.listen(),
        token: deliveryBridge.token,
      };
    }
    if (officeBridge && officeUrl) {
      const sdk = await import("@anthropic-ai/claude-agent-sdk");
      officeMcp = await createClaudeOfficeTools({
        sdk,
        officeUrl,
        token: officeBridge.token,
        scopes: office.scopes,
        virtualCwd: office.virtualCwd,
        delivery: deliveryInfo || null,
      });
    } else if (deliveryInfo) {
      const sdk = await import("@anthropic-ai/claude-agent-sdk");
      officeMcp = await createClaudeOfficeTools({
        sdk,
        delivery: deliveryInfo,
      });
    }
    const writes = new Map();
    const savedOutput = new Set();
    const session = input.sessionId || input.input?.sessionId;
    const query =
      options.query || (await import("@anthropic-ai/claude-agent-sdk")).query;
    if (run.abort.signal.aborted) return;
    const env = localEnvironment(options);
    const matchesSession = (value) =>
      Boolean(run.sessionId && value === run.sessionId);
    const preTool = async (request, id) => {
      if (officeMcp && request.tool_name.startsWith("mcp__office__")) return {};
      if (!matchesSession(request.session_id))
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason:
              "This tool request does not belong to the current Claude session.",
          },
        };
      const path = toolPath(cwd, tools, request.tool_name, request.tool_input);
      // Full access deliberately leaves the native CLI free to use its own
      // tools and paths on the execution host. Paths inside the native cwd are
      // still recorded as delivery evidence; paths outside it are simply not
      // claimed as workspace artifacts.
      if (!path && !fullAccess)
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason:
              "Tool or path is outside this Runtime's workspace authority.",
          },
        };
      if (
        id &&
        path &&
        writeTools.includes(request.tool_name) &&
        writes.size < MAX_TOOL_CALLS
      )
        writes.set(id, path);
      return {};
    };
    const postTool = async (request, id) => {
      if (officeMcp && request.tool_name.startsWith("mcp__office__")) return {};
      const path = matchesSession(request.session_id)
        ? writes.get(id)
        : undefined;
      if (path && savedOutput.size < MAX_TOOL_CALLS) savedOutput.add(path);
      writes.delete(id);
      return {};
    };
    let releasePrompt;
    const ready = new Promise((resolve) => {
      releasePrompt = resolve;
    });
    const prompt = (async function* () {
      if (await ready)
        yield {
          type: "user",
          message: { role: "user", content: text },
          parent_tool_use_id: null,
        };
    })();
    const effort = reasoningEffort(
      input.thinkingLevel || input.input?.thinkingLevel,
    );
    run.query = query({
      prompt,
      options: {
        cwd,
        env,
        abortController: run.abort,
        ...(fullAccess
          ? {
              permissionMode: "bypassPermissions",
              allowDangerouslySkipPermissions: true,
              settingSources: ["user", "project", "local"],
            }
          : {
              permissionMode: "default",
              tools: officeBridge ? [] : [...tools],
              allowedTools: officeBridge
                ? officeMcp.allowedTools
                : [...tools, ...(officeMcp?.allowedTools || [])],
              // Restricted modes still need the user settings source so the
              // native Claude login is discoverable; the tool allowlist above
              // remains the execution boundary.
              settingSources: ["user"],
            }),
        persistSession: true,
        includePartialMessages: true,
        strictMcpConfig: !fullAccess,
        ...(officeMcp ? { mcpServers: { office: officeMcp.server } } : {}),
        hooks: {
          PreToolUse: [{ hooks: [preTool] }],
          PostToolUse: [{ hooks: [postTool] }],
        },
        ...(session ? { resume: session } : {}),
        ...(options.model || input.model || input.input?.model
          ? { model: options.model || input.model || input.input?.model }
          : {}),
        ...(effort ? { effort } : {}),
        ...(options.executablePath
          ? { pathToClaudeCodeExecutable: options.executablePath }
          : {}),
      },
    });
    const configuredTimeout = Number(options.promptTimeoutMs);
    timer = setTimeout(
      () => {
        run.timedOut = true;
        run.abort.abort();
      },
      Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? Math.min(configuredTimeout, 3_600_000)
        : 300_000,
    );
    const initialize = run.query.initializationResult;
    try {
      if (
        typeof initialize !== "function" ||
        (await initialize.call(run.query)).hooks_applied !== true ||
        run.abort.signal.aborted
      )
        throw new Error(
          "Claude did not confirm Host tool-policy registration.",
        );
      releasePrompt(true);
    } finally {
      releasePrompt(false);
    }
    let result;
    for await (const frame of run.query) {
      if (run.abort.signal.aborted) break;
      if (frame.type === "system" && frame.subtype === "init") {
        if (
          typeof frame.session_id !== "string" ||
          !frame.session_id ||
          (session && frame.session_id !== session)
        )
          throw new Error("Claude did not return the expected native session.");
        if (
          !frame.cwd ||
          resolveHostWorkspace(options.workspaceRoot, frame.cwd) !== cwd
        )
          throw new Error(
            "Claude native session belongs to a different workspace.",
          );
        run.sessionId = frame.session_id;
        if (typeof frame.model === "string") run.model = { id: frame.model };
        continue;
      }
      if (!run.sessionId || frame.session_id !== run.sessionId) continue;
      if (
        frame.type === "stream_event" &&
        frame.event?.type === "content_block_delta" &&
        frame.event.delta?.type === "text_delta" &&
        typeof frame.event.delta.text === "string"
      ) {
        run.output = (run.output + frame.event.delta.text).slice(-MAX_OUTPUT);
        emit(run, context, "assistant.delta", { text: frame.event.delta.text });
      }
      if (
        frame.type === "stream_event" &&
        frame.event?.type === "content_block_delta" &&
        frame.event.delta?.type === "thinking_delta" &&
        typeof frame.event.delta.thinking === "string"
      ) {
        // Claude exposes reasoning the same way OpenCode does; presenting it
        // keeps the desktop trace consistent across remote runtimes.
        emit(run, context, "reasoning.summary", {
          streamedSummary: true,
          reasoningSummary: frame.event.delta.thinking,
        });
      }
      if (frame.type === "assistant") {
        for (const tool of frame.message?.content || []) {
          if (
            tool.type === "tool_use" &&
            typeof tool.id === "string" &&
            (tools.has(tool.name) ||
              (officeMcp && tool.name.startsWith("mcp__office__")))
          ) {
            emit(run, context, "tool.started", {
              tool: {
                callId: tool.id,
                name: tool.name,
                kind: "workspace",
                ...(officeMcp ? { office: true } : {}),
                ...(summarizeToolInput(tool.input)
                  ? { inputSummary: summarizeToolInput(tool.input) }
                  : {}),
              },
            });
            run.toolNames.set(tool.id, tool.name);
          }
        }
      }
      if (frame.type === "user") {
        for (const toolResult of frame.message?.content || []) {
          if (
            toolResult.type === "tool_result" &&
            typeof toolResult.tool_use_id === "string" &&
            // Only settle tool calls this adapter announced, so every
            // completion in the trace has a matching started step.
            run.toolNames.has(toolResult.tool_use_id) &&
            run.toolResults.has(toolResult.tool_use_id) === false
          ) {
            run.toolResults.add(toolResult.tool_use_id);
            emit(
              run,
              context,
              toolResult.is_error ? "tool.failed" : "tool.completed",
              {
                tool: {
                  callId: toolResult.tool_use_id,
                  name: run.toolNames.get(toolResult.tool_use_id) || "工具",
                  kind: "workspace",
                  ...(officeMcp ? { office: true } : {}),
                  ...(summarizeToolResult(toolResult.content)
                    ? { outputSummary: summarizeToolResult(toolResult.content) }
                    : {}),
                },
              },
            );
          }
        }
      }
      if (frame.type === "result") result = frame;
    }
    if (run.timedOut) throw new Error("Claude Host run timed out.");
    if (run.cancelled) return;
    if (!result || result.subtype !== "success" || result.is_error)
      throw new Error("Claude SDK ended without a successful result.");
    if (typeof result.result === "string")
      run.output = result.result.slice(-MAX_OUTPUT);
    run.usage = usageFromResult(result);
    if (run.output)
      emit(run, context, "assistant.completed", {
        text: run.output,
        model: run.model,
        ...(run.usage ? { usage: run.usage } : {}),
      });
    if (typeof context.publishArtifact === "function") {
      if (officeBridge) {
        const written = officeBridge.writtenFiles();
        for (const artifact of written) {
          if (run.abort.signal.aborted) break;
          await context.publishArtifact({
            name: artifact.path,
            mime: artifact.path.toLowerCase().endsWith(".json")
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
            emit(run, context, "progress", { summary: message }),
        });
      } else {
        for (const path of savedOutput) {
          const bytes = readWorkspaceArtifact(cwd, path);
          if (bytes && !run.abort.signal.aborted)
            await context.publishArtifact({
              name: basename(path),
              mime:
                extname(path).toLowerCase() === ".json"
                  ? "application/json"
                  : "text/plain",
              bytes,
            });
        }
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
    try {
      await run.query?.close?.();
    } catch {
      run.error = "Claude SDK shutdown could not be confirmed.";
      status = "failed";
    }
    try {
      await deliveryBridge?.close();
    } catch {
      run.error ||= "Claude delivery bridge shutdown could not be confirmed.";
      status = "failed";
    }
    try {
      await officeBridge?.close();
    } catch {
      run.error ||= "Claude Office bridge shutdown could not be confirmed.";
      status = "failed";
    }
    run.status = run.cancelled && !run.error ? "cancelled" : status;
  }
}

function claudeUsageLimits(response, checkedAt = Date.now()) {
  if (!response?.rate_limits_available || !response.rate_limits)
    return {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported" },
    };
  const windows = [];
  const add = (id, kind, label, value) => {
    const usedPercent = Number(value?.utilization);
    if (!Number.isFinite(usedPercent)) return;
    windows.push({
      id,
      kind,
      label,
      usedPercent: Math.max(0, Math.min(100, usedPercent)),
      ...(typeof value?.resets_at === "string" && value.resets_at.trim()
        ? { resetsAt: value.resets_at.trim() }
        : {}),
    });
  };
  add("five_hour", "session", "5-hour", response.rate_limits.five_hour);
  add("seven_day", "weekly", "Weekly", response.rate_limits.seven_day);
  if (Array.isArray(response.rate_limits.model_scoped)) {
    for (const entry of response.rate_limits.model_scoped.slice(0, 8)) {
      const name =
        typeof entry?.display_name === "string"
          ? entry.display_name.trim()
          : "";
      if (!name) continue;
      add(
        `seven_day_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        "weekly",
        `Weekly · ${name}`,
        entry,
      );
    }
  }
  const extra = response.rate_limits.extra_usage;
  if (extra?.is_enabled) {
    const percent =
      Number.isFinite(extra.utilization) && extra.utilization >= 0
        ? extra.utilization
        : extra.monthly_limit > 0 && Number.isFinite(extra.used_credits)
          ? (extra.used_credits / extra.monthly_limit) * 100
          : undefined;
    if (percent !== undefined)
      windows.push({
        id: "monthly_spend",
        kind: "monthly",
        label: "Monthly spend",
        usedPercent: Math.max(0, Math.min(100, percent)),
      });
  }
  return {
    checkedAt,
    windows,
    ...(windows.length ? {} : { unavailable: { reason: "probeFailed" } }),
  };
}

async function probeClaude(options) {
  let sdk;
  let timer;
  const abort = new AbortController();
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const cwd = resolveHostWorkspace(options.workspaceRoot);
    const query =
      options.query || (await import("@anthropic-ai/claude-agent-sdk")).query;
    const prompt = (async function* () {
      await waiting;
      yield* [];
    })();
    sdk = query({
      prompt,
      options: {
        cwd,
        env: localEnvironment(options),
        abortController: abort,
        tools: [],
        settingSources: ["user"],
        strictMcpConfig: true,
        mcpServers: {},
        hooks: {
          PreToolUse: [
            {
              hooks: [
                async () => ({
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse",
                    permissionDecision: "deny",
                    permissionDecisionReason: "Probe does not execute tools.",
                  },
                }),
              ],
            },
          ],
        },
        ...(options.executablePath
          ? { pathToClaudeCodeExecutable: options.executablePath }
          : {}),
      },
    });
    const initialized = await Promise.race([
      sdk.initializationResult(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Claude SDK handshake timed out.")),
          5_000,
        );
      }),
    ]);
    if (initialized.hooks_applied !== true)
      throw new Error("Claude did not confirm Host tool-policy registration.");
    if (
      typeof sdk.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET ===
      "function"
    ) {
      try {
        const response = await Promise.race([
          sdk.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error("Claude usage probe timed out.")),
              4_000,
            ),
          ),
        ]);
        capabilities.usageLimits = claudeUsageLimits(response);
      } catch {
        capabilities.usageLimits = {
          checkedAt: Date.now(),
          windows: [],
          unavailable: { reason: "probeFailed" },
        };
      }
    } else {
      delete capabilities.usageLimits;
    }
    if (typeof sdk.accountInfo === "function") {
      try {
        const account = await Promise.race([
          sdk.accountInfo(),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error("Claude account probe timed out.")),
              4_000,
            ),
          ),
        ]);
        const source =
          typeof account?.apiKeySource === "string"
            ? account.apiKeySource
            : typeof account?.tokenSource === "string"
              ? account.tokenSource
              : "";
        const method =
          /api.?key/i.test(source) && !/none/i.test(source)
            ? source === "ANTHROPIC_API_KEY"
              ? "environment"
              : "api_key"
            : account?.subscriptionType || /oauth/i.test(source)
              ? "oauth"
              : "unknown";
        capabilities.nativeAuth = {
          checkedAt: Date.now(),
          state: "authenticated",
          method,
          ...(typeof account?.subscriptionType === "string" &&
          account.subscriptionType.trim()
            ? { detail: account.subscriptionType.trim() }
            : {}),
        };
      } catch (error) {
        capabilities.nativeAuth = {
          checkedAt: Date.now(),
          state: "unknown",
          detail: sanitizeEventText(
            error instanceof Error ? error.message : String(error),
          ),
        };
      }
    }
    return { healthy: true, capabilities, manifest };
  } catch (error) {
    return {
      healthy: false,
      capabilities: {},
      message: sanitizeEventText(
        error instanceof Error ? error.message : String(error),
      ),
    };
  } finally {
    clearTimeout(timer);
    abort.abort();
    release();
    await sdk?.close?.();
  }
}

export function createClaudeAgentSdkAdapter(options = {}) {
  const runs = new Map();
  return {
    manifest,
    capabilities,
    nativeVersion: () =>
      detectCommandVersion(options.executablePath || "claude"),
    probe: () => probeClaude(options),
    async listModels() {
      const abort = new AbortController();
      let instance;
      try {
        const create =
          options.query ||
          (await import("@anthropic-ai/claude-agent-sdk")).query;
        instance = create({
          prompt: (async function* () {
            yield* [];
          })(),
          options: {
            cwd: resolveHostWorkspace(options.workspaceRoot),
            env: localEnvironment(options),
            abortController: abort,
            tools: [],
            settingSources: ["user"],
            strictMcpConfig: true,
            mcpServers: {},
            ...(options.executablePath
              ? { pathToClaudeCodeExecutable: options.executablePath }
              : {}),
          },
        });
        if (typeof instance.supportedModels !== "function") return [];
        const models = await instance.supportedModels();
        return (Array.isArray(models) ? models : [])
          .slice(0, 100)
          .flatMap((entry) => {
            if (
              !entry ||
              typeof entry.value !== "string" ||
              !entry.value.trim()
            )
              return [];
            return [
              {
                id: entry.value.trim(),
                ...(typeof entry.displayName === "string" &&
                entry.displayName.trim()
                  ? { displayName: entry.displayName.trim() }
                  : {}),
                ...(Array.isArray(entry.supportedEffortLevels)
                  ? {
                      reasoningEfforts: entry.supportedEffortLevels.filter(
                        (level) => typeof level === "string",
                      ),
                    }
                  : {}),
              },
            ];
          });
      } catch {
        return [];
      } finally {
        abort.abort();
        await Promise.resolve(instance?.close?.()).catch(() => undefined);
      }
    },
    async startRun(input, context) {
      const id = `claude_${randomUUID()}`;
      const run = {
        id,
        status: "running",
        output: "",
        sequence: 0,
        abort: new AbortController(),
        toolResults: new Set(),
        toolNames: new Map(),
      };
      runs.set(id, run);
      run.completion = execute(run, input, context, options);
      return { vendorRunId: id, status: "running" };
    },
    async getRun(id) {
      const run = runs.get(id);
      if (!run)
        return { status: "failed", error: "Claude run is unavailable." };
      const { status, sessionId, model, output, error, usage } = run;
      return {
        status,
        sessionId,
        model,
        output,
        error,
        ...(usage ? { usage } : {}),
      };
    },
    async cancelRun(id) {
      const run = runs.get(id);
      if (!run || run.status !== "running") return false;
      run.cancelled = true;
      run.abort.abort();
      // Abort acceptance is independent of asynchronous SDK iterator cleanup.
      // The Host tracks the cancelling state and publishes the terminal result
      // when execute() finishes closing the SDK query.
      return true;
    },
  };
}
