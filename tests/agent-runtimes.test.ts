import { WORD_INPUT_BASE64 } from "./fixtures/word-input";
const closeClaudeAgentSdkSessionsMock = vi.hoisted(() => vi.fn());
const startClaudeAgentSdkProcessMock = vi.hoisted(() => vi.fn());
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "fs";
import { createHash } from "crypto";
import http from "http";
import { tmpdir } from "os";
import { join } from "path";
import { deriveAgentTransport } from "../src/shared/agent-runtimes";
import type { OneWorkerOptions } from "../src/main/one-runtime/controller";

const startOneWorkerMock = vi.hoisted(() => vi.fn());
vi.mock("../src/main/one-runtime/controller", () => ({
  startOneWorker: startOneWorkerMock,
}));

const sendMessageMock = vi.hoisted(() => vi.fn());
const probeCodexRuntimeMock = vi.hoisted(() => vi.fn());
const startCodexProcessMock = vi.hoisted(() => vi.fn());
const probeClaudeCodeRuntimeMock = vi.hoisted(() => vi.fn());
const startClaudeCodeProcessMock = vi.hoisted(() => vi.fn());
const probePiRuntimeMock = vi.hoisted(() => vi.fn());
const startPiProcessMock = vi.hoisted(() => vi.fn());
const executePiRpcCommandMock = vi.hoisted(() => vi.fn());
const executePiRpcPromptMock = vi.hoisted(() => vi.fn());
const getPiConfiguredModelsMock = vi.hoisted(() => vi.fn());
const listCodexAppServerModelsMock = vi.hoisted(() => vi.fn());
const compactCodexAppServerThreadMock = vi.hoisted(() => vi.fn());
const listClaudeAgentSdkCommandsMock = vi.hoisted(() => vi.fn());
const listClaudeAgentSdkModelsMock = vi.hoisted(() => vi.fn());
const setClaudeAgentSdkModelMock = vi.hoisted(() => vi.fn());
const compactClaudeAgentSdkSessionMock = vi.hoisted(() => vi.fn());
const executeClaudeAgentSdkCommandMock = vi.hoisted(() => vi.fn());

function fakeOpenCodeAcpScript(): string {
  return [
    "const r=require('readline'),l=r.createInterface({input:process.stdin}),s=x=>process.stdout.write(JSON.stringify({...x,jsonrpc:'2.0'})+String.fromCharCode(10));",
    "l.on('line',x=>{const m=JSON.parse(x);if(m.method==='initialize')s({id:m.id,result:{protocolVersion:1,agentInfo:{name:'OpenCode',version:'test'}}});else if(m.method==='session/new')s({id:m.id,result:{sessionId:'main'}});else if(m.method==='session/prompt'){s({method:'session/update',params:{sessionId:'main',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}});s({id:m.id,result:{stopReason:'end_turn'}})}});",
  ].join("");
}

function fakeOpenCodeToolAcpScript(
  answerChunks = ["读取完成。"],
  thoughtChunks: string[] = [],
): string {
  return [
    "const r=require('readline'),l=r.createInterface({input:process.stdin}),s=x=>process.stdout.write(JSON.stringify({...x,jsonrpc:'2.0'})+String.fromCharCode(10));",
    `l.on('line',x=>{const m=JSON.parse(x);if(m.method==='initialize')s({id:m.id,result:{protocolVersion:1,agentInfo:{name:'OpenCode',version:'test'}}});else if(m.method==='session/new')s({id:m.id,result:{sessionId:'main-tool'}});else if(m.method==='session/prompt'){for(const text of ${JSON.stringify(thoughtChunks)})s({method:'session/update',params:{sessionId:'main-tool',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text}}}});const rawInput={filePath:process.cwd()+'/README.md',limit:10};s({method:'session/update',params:{sessionId:'main-tool',update:{sessionUpdate:'tool_call',toolCallId:'call-main-1',title:'read',kind:'read',status:'pending',rawInput:{}}}});s({method:'session/update',params:{sessionId:'main-tool',update:{sessionUpdate:'tool_call_update',toolCallId:'call-main-1',title:'read',kind:'read',status:'in_progress',rawInput}}});s({method:'session/update',params:{sessionId:'main-tool',update:{sessionUpdate:'tool_call_update',toolCallId:'call-main-1',title:'README.md',status:'completed',content:[{type:'text',text:'Agents One test'}]}}});for(const text of ${JSON.stringify(answerChunks)})s({method:'session/update',params:{sessionId:'main-tool',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});s({id:m.id,result:{stopReason:'end_turn'}})}});`,
  ].join("");
}

vi.mock("../src/main/hermes", () => ({
  sendMessage: sendMessageMock,
}));

vi.mock("../src/main/claude-code-runtime", () => ({
  probeClaudeCodeRuntime: probeClaudeCodeRuntimeMock,
  startClaudeCodeProcess: startClaudeCodeProcessMock,
}));

vi.mock("../src/main/claude-agent-sdk", () => ({
  closeClaudeAgentSdkSessions: closeClaudeAgentSdkSessionsMock,
  startClaudeAgentSdkProcess: startClaudeAgentSdkProcessMock,
  listClaudeAgentSdkCommands: listClaudeAgentSdkCommandsMock,
  listClaudeAgentSdkModels: listClaudeAgentSdkModelsMock,
  setClaudeAgentSdkModel: setClaudeAgentSdkModelMock,
  compactClaudeAgentSdkSession: compactClaudeAgentSdkSessionMock,
  executeClaudeAgentSdkCommand: executeClaudeAgentSdkCommandMock,
}));

vi.mock("../src/main/codex-runtime", () => ({
  probeCodexRuntime: probeCodexRuntimeMock,
  startCodexProcess: startCodexProcessMock,
}));

vi.mock("../src/main/codex-app-server", () => ({
  listCodexAppServerModels: listCodexAppServerModelsMock,
  compactCodexAppServerThread: compactCodexAppServerThreadMock,
}));

vi.mock("../src/main/pi-runtime", () => ({
  probePiRuntime: probePiRuntimeMock,
  startPiProcess: startPiProcessMock,
  executePiRpcCommand: executePiRpcCommandMock,
  executePiRpcPrompt: executePiRpcPromptMock,
  getPiConfiguredModels: getPiConfiguredModelsMock,
  getPiDefaultModelId: () => undefined,
  piModelEfforts: (item?: { reasoning?: boolean }) =>
    item?.reasoning === false ? ["off"] : [],
}));

// Runtime registry tests do not launch Electron. Keep them runnable when a
// package-lock-only Electron upgrade intentionally leaves the local binary for
// the later clean-checkout verification stage.
vi.mock("electron", () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {},
}));

let testHome: string;
let testProjectRoot: string | undefined;

async function loadModules(): Promise<{
  config: typeof import("../src/main/config");
  runtimes: typeof import("../src/main/agent-runtimes");
}> {
  vi.resetModules();
  vi.stubEnv("HERMES_HOME", testHome);
  const workspaceAuthority = await import("../src/main/workspace-authority");
  workspaceAuthority.authorizeUserSelectedWorkspace(testHome);
  return {
    config: await import("../src/main/config"),
    runtimes: await import("../src/main/agent-runtimes"),
  };
}

describe("agent runtime registry", () => {
  it("syncs One display-name edits into its standard instructions without changing identity or custom rules", async () => {
    const runtimes = await import("../src/main/agent-runtimes");
    const one = runtimes.saveAgentRuntime({
      id: "one-name",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-sdk" },
    });
    const original = runtimes.getOneAgentAgentsMd(one.id);
    expect(original).toMatch(/^# Agents One\n/);
    runtimes.saveOneAgentAgentsMd(
      one.id,
      original + "\nCustom rule: One examples stay.\n",
    );
    const renamed = runtimes.saveAgentRuntimeAppearance(one.id, {
      name: "研究员",
    });
    expect(renamed.id).toBe(one.id);
    const content = runtimes.getOneAgentAgentsMd(one.id);
    expect(content).toContain("工作伙伴 研究员，运行");
    expect(content).toContain("Custom rule: One examples stay.");
    expect(content).toMatch(/^# Agents One\n/);
    const configModule = await import("../src/main/config");
    const failedSave = vi
      .spyOn(configModule, "writeDesktopConfig")
      .mockImplementationOnce(() => {
        throw new Error("fixture settings write failure");
      });
    try {
      expect(() =>
        runtimes.saveAgentRuntimeAppearance(one.id, { name: "Failed name" }),
      ).toThrow("fixture settings write failure");
      expect(runtimes.getOneAgentAgentsMd(one.id)).toBe(content);
      expect(
        runtimes.listAgentRuntimes().find((item) => item.id === one.id)?.name,
      ).toBe("研究员");
    } finally {
      failedSave.mockRestore();
    }
    runtimes.saveAgentRuntime({ ...one, name: "Base name" });
    expect(runtimes.getOneAgentAgentsMd(one.id)).toBe(content);
    runtimes.saveAgentRuntimeAppearance(one.id, {});
    expect(runtimes.getOneAgentAgentsMd(one.id)).toContain(
      "工作伙伴 Base name，运行",
    );
    runtimes.saveOneAgentAgentsMd(one.id, "");
    runtimes.saveAgentRuntimeAppearance(one.id, { name: "New name" });
    expect(runtimes.getOneAgentAgentsMd(one.id)).toBe("");
  }, 15_000);
  beforeEach(() => {
    testHome = mkdtempSync(join(tmpdir(), "hermes-agent-runtimes-"));
    testProjectRoot = undefined;
    closeClaudeAgentSdkSessionsMock.mockReset();
    closeClaudeAgentSdkSessionsMock.mockResolvedValue(undefined);
    startClaudeAgentSdkProcessMock.mockReset();
    startClaudeAgentSdkProcessMock.mockRejectedValue(
      new Error("SDK unavailable in fixture"),
    );
    startOneWorkerMock.mockReset();
    sendMessageMock.mockReset();
    probeCodexRuntimeMock.mockReset();
    startCodexProcessMock.mockReset();
    probeClaudeCodeRuntimeMock.mockReset();
    startClaudeCodeProcessMock.mockReset();
    probePiRuntimeMock.mockReset();
    startPiProcessMock.mockReset();
    executePiRpcCommandMock.mockReset();
    executePiRpcPromptMock.mockReset();
    getPiConfiguredModelsMock.mockReset();
    getPiConfiguredModelsMock.mockReturnValue([]);
    listCodexAppServerModelsMock.mockReset();
    compactCodexAppServerThreadMock.mockReset();
    listClaudeAgentSdkCommandsMock.mockReset();
    listClaudeAgentSdkModelsMock.mockReset();
    setClaudeAgentSdkModelMock.mockReset();
    compactClaudeAgentSdkSessionMock.mockReset();
    executeClaudeAgentSdkCommandMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(testHome, { recursive: true, force: true });
    if (testProjectRoot)
      rmSync(testProjectRoot, { recursive: true, force: true });
  });

  // @lat: [[main-process#One first-run defaults]]
  it("starts without an implicit Pi while preserving explicit disabled Pi and historic Pi identities", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    expect(runtimes.listAgentRuntimes().some((r) => r.kind === "pi")).toBe(
      false,
    );
    const history = await import("../src/main/runtime-conversation-store");
    const folder = join(testHome, "data/profiles/default/desktop");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "runtime-conversations.json"),
      JSON.stringify({
        conversations: [
          {
            id: "old-pi",
            runtimeId: "pi",
            runtimeKind: "pi",
            title: "Historic Pi task",
            createdAt: 1,
            updatedAt: 1,
            messages: [],
          },
        ],
      }),
    );
    expect(history.listRuntimeConversations("default")).toHaveLength(1);
    expect(runtimes.listAgentRuntimes()).toContainEqual(
      expect.objectContaining({ id: "pi", kind: "pi" }),
    );
    runtimes.saveAgentRuntime({
      id: "custom-pi",
      kind: "pi",
      name: "My Pi",
      enabled: false,
      location: "local",
      config: { executablePath: "pi", transport: "cli" },
    });
    expect(runtimes.listAgentRuntimes().filter((r) => r.kind === "pi")).toEqual(
      [
        expect.objectContaining({
          id: "custom-pi",
          name: "My Pi",
          enabled: false,
        }),
      ],
    );
  });

  // @lat: [[runtime-chat#Universal Word attachment dispatch]]
  it.each(["pi", "codex", "claude-code", "hermes"])(
    "dispatches Word text to %s without binary model parts",
    async (kind) => {
      const { runtimes } = await loadModules();
      const { stageAttachment } =
        await import("../src/main/attachment-staging");
      const source = stageAttachment("word", "说明.docx", WORD_INPUT_BASE64);
      runtimes.saveAgentRuntime({
        id: "word-agent",
        name: "Word agent",
        kind,
        location: "local",
        enabled: true,
        config: {
          transport: kind === "hermes" ? "http" : "cli",
          executablePath: kind,
        },
      });
      const done = {
        output: "WORD_OK",
        artifacts: [],
        inputArtifacts: [],
        sessionId: "word-session",
      };
      const mock =
        kind === "pi"
          ? startPiProcessMock
          : kind === "codex"
            ? startCodexProcessMock
            : startClaudeCodeProcessMock;
      if (kind === "hermes")
        sendMessageMock.mockImplementation(async (_prompt, callbacks) => {
          queueMicrotask(() => callbacks.onDone("word-session"));
          return { abort: vi.fn() };
        });
      else
        mock.mockResolvedValue({
          cancel: vi.fn(),
          sessionId: "word-session",
          inputArtifacts: [],
          completion: Promise.resolve(done),
        });
      const run = await runtimes.startAgentRuntimeTask("word-agent", {
        prompt: "Explain Word",
        mode: "analysis",
        attachments: [
          {
            id: "word",
            kind: "path-ref",
            name: "说明.docx",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            size: Buffer.from(WORD_INPUT_BASE64, "base64").length,
            path: source,
          },
        ],
      });
      const prompt =
        kind === "hermes"
          ? sendMessageMock.mock.calls[0][0]
          : mock.mock.calls[0][1].prompt;
      expect(prompt).toContain("Word 回归正文。");
      const forwarded =
        kind === "hermes"
          ? sendMessageMock.mock.calls[0][5]
          : mock.mock.calls[0][1].attachments;
      expect(forwarded).toEqual([]);
      await vi.waitFor(async () =>
        expect((await runtimes.getAgentRuntimeRun(run.id))?.status).toBe(
          "succeeded",
        ),
      );
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.inputArtifacts,
      ).toEqual([
        expect.objectContaining({
          id: "word",
          name: "说明.docx",
          kind: "document",
        }),
      ]);
    },
  );

  it.each(["pi", "codex", "claude-code", "opencode", "hermes", "openclaw"])(
    "ends unreadable Word input before dispatching %s",
    async (kind) => {
      const { runtimes } = await loadModules();
      const { stageAttachment } =
        await import("../src/main/attachment-staging");
      const source = stageAttachment(
        "bad-word",
        "broken.docx",
        Buffer.from("invalid zip").toString("base64"),
      );
      runtimes.saveAgentRuntime({
        id: "broken-word",
        name: "Agent",
        kind,
        location: "local",
        enabled: true,
        config: { transport: "cli", executablePath: kind },
      });
      const run = await runtimes.startAgentRuntimeTask("broken-word", {
        prompt: "Read",
        mode: "analysis",
        attachments: [
          {
            id: "bad",
            kind: "path-ref",
            name: "broken.docx",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            size: 11,
            path: source,
          },
        ],
      });
      expect(run.status).toBe("failed");
      expect(run.error).toContain("[Word input error]");
      expect(startPiProcessMock).not.toHaveBeenCalled();
      expect(startCodexProcessMock).not.toHaveBeenCalled();
      expect(startClaudeCodeProcessMock).not.toHaveBeenCalled();
      expect(sendMessageMock).not.toHaveBeenCalled();
    },
  );

  // @lat: [[runtime-chat#Universal model failure convergence]]
  it.each(["pi", "codex", "claude-code"])(
    "cleans up %s and delivers provider failure instead of remaining active",
    async (kind) => {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "quota-agent",
        name: "Agent",
        kind,
        location: "local",
        enabled: true,
        config: { transport: "cli", executablePath: kind },
      });
      let complete!: (value: unknown) => void;
      const completion = new Promise((resolve) => (complete = resolve));
      const cancel = vi.fn(async () => {
        complete({ output: "", artifacts: [], inputArtifacts: [] });
      });
      const mock =
        kind === "pi"
          ? startPiProcessMock
          : kind === "codex"
            ? startCodexProcessMock
            : startClaudeCodeProcessMock;
      mock.mockImplementation(async (_config, _task, onOutput) => {
        setTimeout(
          () =>
            onOutput(
              JSON.stringify(
                kind === "pi"
                  ? {
                      type: "message_end",
                      message: {
                        role: "assistant",
                        stopReason: "error",
                        errorMessage:
                          "insufficient_quota: model quota exhausted",
                        content: [],
                      },
                    }
                  : {
                      type: "error",
                      message: "insufficient_quota: model quota exhausted",
                    },
              ) + "\n",
            ),
          5,
        );
        return { cancel, inputArtifacts: [], sessionId: "quota", completion };
      });
      const run = await runtimes.startAgentRuntimeTask("quota-agent", {
        prompt: "Reply",
        mode: "analysis",
      });
      await vi.waitFor(async () => {
        const terminal = await runtimes.getAgentRuntimeRun(run.id);
        expect(terminal?.status).toBe("failed");
        expect(terminal?.error).toContain("quota");
      });
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  // @lat: [[adapter-registry#Compatibility and quarantine]]
  it("adds adapter metadata to legacy runtimes and preserves unknown kinds", async () => {
    const { config, runtimes } = await loadModules();
    config.setConnectionConfig();

    const legacy = runtimes.saveAgentRuntime({
      id: "legacy-codex",
      name: "Legacy Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    expect(legacy).toMatchObject({
      adapterId: "codex",
      vendorId: "openai",
      adapterVersion: "1.0.0",
    });

    const future = runtimes.saveAgentRuntime({
      id: "future-agent",
      name: "Future Agent",
      kind: "future.vendor-agent",
      location: "local",
      enabled: true,
      config: { executablePath: "future-agent", transport: "cli" },
    });
    expect(future).toMatchObject({
      id: "future-agent",
      kind: "future.vendor-agent",
    });
    expect(runtimes.listAgentRuntimes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "future-agent",
          kind: "future.vendor-agent",
        }),
      ]),
    );
    await expect(
      runtimes.probeAgentRuntime("future-agent"),
    ).resolves.toMatchObject({
      state: "unsupported",
      capabilities: expect.objectContaining({ taskDispatch: false }),
    });
    expect(JSON.stringify(config.readDesktopConfig())).toContain(
      "future.vendor-agent",
    );
  });

  it("keeps structured Gateway capability metadata after a registry reload", async () => {
    const { config, runtimes } = await loadModules();
    config.setConnectionConfig();
    runtimes.saveAgentRuntime({
      id: "metadata-runtime",
      name: "Metadata Runtime",
      kind: "opencode",
      location: "remote",
      enabled: true,
      config: {
        endpoint: "https://gateway.example/agents-one/v1",
        remoteGateway: { protocol: "agents-one-v1" },
        transport: "http",
      },
      capabilitySnapshot: {
        chat: true,
        taskDispatch: true,
        streaming: true,
        cancellation: true,
        tools: true,
        memory: false,
        orchestration: false,
        readOnlyPlanning: false,
        mailbox: false,
        securityEvents: false,
        artifacts: true,
        workspaceAccess: false,
        plugin: {
          id: "agents-one-plugin-sdk",
          version: "0.1.2",
          kind: "remote-gateway",
        },
        eventStream: {
          protocol: "agents-one-event-stream-v1",
          transport: "poll",
          reasoningSummaries: true,
          toolEvents: true,
        },
        officeWorkspace: {
          protocolVersion: 1,
          operations: ["workspace.read", "workspace.write"],
          maxOperationBytes: 262144,
          maxConcurrentExecutions: 1,
        },
        usageLimits: {
          checkedAt: 1_795_000_000_000,
          windows: [
            {
              id: "five_hour",
              kind: "session",
              label: "5-hour",
              usedPercent: 37,
            },
          ],
        },
        nativeAuth: {
          checkedAt: 1_795_000_000_000,
          state: "authenticated",
          method: "oauth",
          detail: "Pro",
        },
      },
    });
    const restored = runtimes
      .listAgentRuntimes()
      .find((runtime) => runtime.id === "metadata-runtime");
    expect(restored?.capabilitySnapshot).toMatchObject({
      plugin: { id: "agents-one-plugin-sdk", version: "0.1.2" },
      eventStream: {
        protocol: "agents-one-event-stream-v1",
        transport: "poll",
        reasoningSummaries: true,
      },
      officeWorkspace: {
        protocolVersion: 1,
        operations: ["workspace.read", "workspace.write"],
        maxOperationBytes: 262144,
        maxConcurrentExecutions: 1,
      },
      usageLimits: {
        checkedAt: 1_795_000_000_000,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5-hour",
            usedPercent: 37,
          },
        ],
      },
      nativeAuth: {
        checkedAt: 1_795_000_000_000,
        state: "authenticated",
        method: "oauth",
        detail: "Pro",
      },
    });
  });

  it("quarantines explicit connection-profile conflicts instead of rewriting them", async () => {
    const { config, runtimes } = await loadModules();
    config.writeDesktopConfig({
      agentRuntimes: [
        {
          id: "conflicted-gateway",
          name: "Conflicted Gateway",
          kind: "opencode",
          location: "remote",
          connectionProfile: "self-hosted-gateway",
          enabled: true,
          config: {
            endpoint: "https://gateway.example.test/agents-one/v1",
            remoteGateway: { protocol: "agents-one-v1" },
            connect: {
              endpoint: "https://connect.example.test",
              runtimeId: "opencode-home",
            },
          },
        },
      ],
    });
    const loaded = runtimes
      .listAgentRuntimes()
      .find((runtime) => runtime.id === "conflicted-gateway");
    expect(loaded?.configurationIssue).toMatchObject({
      code: "connection-profile-conflict",
      explicitProfile: "self-hosted-gateway",
      inferredProfile: "managed-connect",
    });
    expect(() =>
      runtimes.saveAgentRuntime({
        ...loaded!,
        configurationIssue: loaded!.configurationIssue,
      }),
    ).toThrow(/配置冲突/);
    expect(
      (
        config.readDesktopConfig().agentRuntimes as Array<
          Record<string, unknown>
        >
      )[0].connectionProfile,
    ).toBe("self-hosted-gateway");
  });

  it("rejects public HTTP Remote Gateway endpoints before persistence", async () => {
    const { runtimes } = await loadModules();
    expect(() =>
      runtimes.saveAgentRuntime({
        id: "http-gateway",
        name: "HTTP Gateway",
        kind: "opencode",
        location: "remote",
        connectionProfile: "self-hosted-gateway",
        enabled: true,
        config: {
          endpoint: "http://gateway.example.test/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
        },
      }),
    ).toThrow(/HTTPS/);
  });

  // @lat: [[main-process#Remote Gateway run recovery]]
  it("resumes an acknowledged Gateway run after main reload without dispatching it again", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "1");
    let terminal = false;
    const status = {
      id: "gateway-existing-run",
      conversationId: "gateway-chat",
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, options) => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith("/runs") && options?.method === "POST") {
          return Response.json(
            { ...status, status: "running" },
            { status: 202 },
          );
        }
        if (path.endsWith("/permissions/pending-edit")) {
          expect(JSON.parse(String(options?.body))).toEqual({ allowed: false });
          return Response.json({ ok: true });
        }
        if (path.endsWith("/runs/gateway-existing-run")) {
          expect(new Headers(options?.headers).get("authorization")).toBe(
            "Bearer fixture-secret",
          );
          if (!terminal)
            return Response.json({
              ...status,
              status: "running",
              permissionRequests: [
                {
                  id: "pending-edit",
                  name: "Write",
                  input: { path: "note.txt" },
                },
              ],
            });
          return Response.json({
            ...status,
            status: "succeeded",
            output: "Answer from the original run",
            events: [
              {
                id: "recovered-final",
                type: "assistant.completed",
                sequence: 201,
                data: { text: "Answer from the original run" },
              },
            ],
          });
        }
        throw new Error("Unexpected Gateway request");
      });
    try {
      const { runtimes } = await loadModules();
      const registration = runtimes.saveAgentRuntime({
        id: "codex-recovery",
        name: "Recovery fixture",
        kind: "codex",
        adapterId: "codex-app-server",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://original.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
        },
      });
      runtimes.setAgentRuntimeBearerToken(registration.id, "fixture-secret");
      const run = await runtimes.startAgentRuntimeTask(registration.id, {
        prompt: "fixture prompt must stay out of the index",
        conversation: true,
      });
      expect(run.status).toBe("running");
      const appExit = { keepRecoverableGatewayRuns: true };
      expect(runtimes.activeAgentRuntimeTaskCount()).toBe(1);
      expect(runtimes.activeAgentRuntimeTaskCount(appExit)).toBe(0);
      await expect(runtimes.cancelAllAgentRuntimeTasks(appExit)).resolves.toBe(
        0,
      );
      const { agentsOneDataRoot, agentsOneProfileHome } =
        await import("../src/main/agents-one-data-root");
      const contents = readFileSync(
        join(agentsOneProfileHome("default"), "remote-gateway-runs.json"),
        "utf8",
      );
      expect(contents).not.toMatch(
        /fixture-secret|fixture prompt|original\.example/,
      );

      const { runtimes: restarted } = await loadModules();
      const activeProfile = join(agentsOneDataRoot(), "active_profile");
      writeFileSync(activeProfile, "other-profile");
      await expect(restarted.getAgentRuntimeRun(run.id)).resolves.toBeNull();
      writeFileSync(activeProfile, "default");
      vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "0");
      await expect(restarted.getAgentRuntimeRun(run.id)).resolves.toBeNull();
      vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "1");
      restarted.saveAgentRuntime({
        ...registration,
        config: {
          ...registration.config,
          endpoint: "https://different.example/agents-one/v1",
        },
      });
      await expect(restarted.getAgentRuntimeRun(run.id)).resolves.toBeNull();
      restarted.saveAgentRuntime(registration);
      restarted.setAgentRuntimeBearerToken(registration.id, "fixture-secret");

      const liveCompletion = vi.fn();
      const unsubscribeLive =
        restarted.onAgentRuntimeRunFinished(liveCompletion);
      await expect(
        restarted.getAgentRuntimeRun(run.id, { historyRead: true }),
      ).resolves.toMatchObject({ status: "running" });
      terminal = true;
      await expect(
        restarted.getAgentRuntimeRun(run.id, { historyRead: true }),
      ).resolves.toMatchObject({
        id: run.id,
        startedAt: run.startedAt,
        status: "succeeded",
        output: "Answer from the original run",
        sessionId: "gateway-chat",
        events: expect.arrayContaining([
          expect.objectContaining({ code: "gateway_history_partial" }),
        ]),
      });
      writeFileSync(activeProfile, "other-profile");
      await expect(restarted.getAgentRuntimeRun(run.id)).resolves.toBeNull();
      expect(
        fetchMock.mock.calls.map(([url, options]) => [
          new URL(String(url)).host,
          options?.method || "GET",
        ]),
      ).toEqual([
        ["original.example", "POST"],
        ["original.example", "GET"],
        ["original.example", "POST"], // Denial of the outstanding approval.
        ["original.example", "GET"],
      ]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(liveCompletion).toHaveBeenCalledTimes(1);
      expect(liveCompletion.mock.calls[0][0].historyReplay).toBeUndefined();
      unsubscribeLive();

      writeFileSync(activeProfile, "default");
      const { runtimes: historyReader } = await loadModules();
      const historicalCompletion = vi.fn();
      const unsubscribeHistory =
        historyReader.onAgentRuntimeRunFinished(historicalCompletion);
      await expect(
        historyReader.getAgentRuntimeRun(run.id, { historyRead: true }),
      ).resolves.toMatchObject({
        id: run.id,
        status: "succeeded",
        output: "Answer from the original run",
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(historicalCompletion).toHaveBeenCalledTimes(1);
      expect(historicalCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ historyReplay: true }),
      );
      expect(
        fetchMock.mock.calls
          .slice(4)
          .map(([, options]) => options?.method || "GET"),
      ).toEqual(["GET"]);
      unsubscribeHistory();
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("probes OpenClaw through the public Gateway v1 contract", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          protocolVersion: "1.0",
          capabilities: {
            conversation: { stream: "sse" },
            tasks: { start: true, get: true, cancel: true },
            artifacts: { upload: true, download: true },
            plugin: { id: "openclaw-adapter", version: "test" },
          },
        }),
        { status: 200 },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "openclaw-gateway",
        name: "OpenClaw Gateway",
        kind: "openclaw",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://openclaw.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "openclaw-gateway",
        "openclaw-gateway-token",
      );
      await expect(
        runtimes.probeAgentRuntime("openclaw-gateway"),
      ).resolves.toMatchObject({
        state: "healthy",
        capabilities: expect.objectContaining({
          artifacts: true,
          artifactUpload: true,
        }),
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://openclaw.example/agents-one/v1/capabilities",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer openclaw-gateway-token",
          }),
        }),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("reuses the remote Pi model catalogue and never starts the local Pi RPC", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) => {
        if (String(url).endsWith("/models"))
          return Response.json({
            models: [
              { id: "fixture/model", reasoningEfforts: ["low", "high"] },
            ],
          });
        return Response.json({
          protocolVersion: "1.1",
          capabilities: {
            conversation: { stream: "sse" },
            tasks: { start: true },
          },
        });
      });
    try {
      const { runtimes } = await loadModules();
      const draft = {
        id: "fixture-remote-pi",
        name: "Remote Pi",
        kind: "pi",
        adapterId: "pi-rpc",
        location: "remote" as const,
        enabled: true,
        config: {
          endpoint: "https://gateway.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" as const },
        },
      };
      runtimes.saveAgentRuntime(draft);
      runtimes.setAgentRuntimeBearerToken(draft.id, "fixture-token");
      const scope = { runtimeId: draft.id, sessionId: "fixture-session" };
      await runtimes.getAgentRuntimeCommandCatalog(draft.id, scope.sessionId);
      expect(
        await runtimes.executeAgentRuntimeCommand({ ...scope, name: "model" }),
      ).toMatchObject({
        type: "needs-input",
        models: [{ id: "fixture/model", reasoningEfforts: ["low", "high"] }],
      });
      expect(
        await runtimes.executeAgentRuntimeCommand({
          ...scope,
          name: "model",
          args: "fixture/model",
        }),
      ).toMatchObject({ type: "handled" });
      expect(
        await runtimes.executeAgentRuntimeCommand({
          ...scope,
          name: "thinking",
          model: "fixture/model",
          args: "high",
        }),
      ).toMatchObject({ type: "handled" });
      expect(
        await runtimes.executeAgentRuntimeCommand({
          ...scope,
          name: "thinking",
          model: "fixture/model",
          args: "unknown",
        }),
      ).toMatchObject({ type: "error" });
      const reads = (): string[] =>
        fetchMock.mock.calls
          .map(([url]) => String(url))
          .filter((url) => url.endsWith("/models"));
      expect(reads()).toHaveLength(1);
      expect(executePiRpcCommandMock).not.toHaveBeenCalled();
      runtimes.saveAgentRuntime({
        ...draft,
        config: {
          ...draft.config,
          endpoint: "https://other-gateway.example/agents-one/v1",
        },
      });
      runtimes.setAgentRuntimeBearerToken(draft.id, "other-fixture-token");
      await runtimes.listAgentRuntimeModels(draft.id);
      expect(reads()).toEqual([
        "https://gateway.example/agents-one/v1/models",
        "https://other-gateway.example/agents-one/v1/models",
      ]);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("gates the remote Codex pilot and dispatches its default mode as read-only", async () => {
    vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "0");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) => {
        if (String(url).endsWith("/capabilities")) {
          return Response.json({
            protocolVersion: "1.0",
            capabilities: {
              conversation: { stream: "sse" },
              tasks: { start: true },
            },
          });
        }
        return Response.json(
          {
            id: "remote-codex-run",
            status: "succeeded",
            conversationId: "remote-codex-conversation",
            output: "Remote fixture",
          },
          { status: 202 },
        );
      });
    try {
      const { runtimes } = await loadModules();
      const draft = {
        id: "codex-pilot",
        name: "Remote Codex",
        kind: "codex",
        adapterId: "codex-app-server",
        location: "remote" as const,
        enabled: true,
        config: {
          endpoint: "https://gateway.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" as const },
        },
      };
      expect(() => runtimes.saveAgentRuntime(draft)).toThrow(/试点入口已关闭/);
      vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "1");
      expect(runtimes.saveAgentRuntime(draft)).toMatchObject({
        adapterId: "codex-app-server",
      });
      runtimes.setAgentRuntimeBearerToken(draft.id, "fixture-token");
      await expect(runtimes.probeAgentRuntime(draft.id)).resolves.toMatchObject(
        {
          state: "healthy",
        },
      );
      await expect(
        runtimes.startAgentRuntimeTask(draft.id, {
          prompt: "read fixture",
          conversation: true,
        }),
      ).resolves.toMatchObject({
        status: "succeeded",
        output: "Remote fixture",
      });
      const runCall = fetchMock.mock.calls.find(([url]) =>
        String(url).endsWith("/runs"),
      );
      expect(runCall).toBeDefined();
      expect(JSON.parse(String(runCall?.[1]?.body))).toMatchObject({
        runtimeId: "codex-pilot",
        execution: { permission: "read", permissionMode: "analysis" },
      });
      await expect(
        runtimes.startAgentRuntimeTask(draft.id, {
          prompt: "write fixture",
          mode: "full_access",
        }),
      ).rejects.toThrow(/explicit confirmation/);
      await expect(
        runtimes.startAgentRuntimeTask(draft.id, {
          prompt: "write fixture",
          mode: "full_access",
          fullAccessConfirmed: true,
        }),
      ).resolves.toMatchObject({
        status: "failed",
        error: expect.stringContaining("只支持带项目的完全访问"),
      });
      await expect(
        runtimes.startAgentRuntimeTask(draft.id, {
          prompt: "write without advertised authority",
          mode: "safe_write",
        }),
      ).resolves.toMatchObject({
        status: "failed",
        error: expect.stringContaining("没有声明自动写入权限"),
      });
      vi.stubEnv("AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1", "0");
      await expect(runtimes.probeAgentRuntime(draft.id)).resolves.toMatchObject(
        {
          state: "unsupported",
        },
      );
      await expect(
        runtimes.startAgentRuntimeTask(draft.id, {
          prompt: "read fixture",
        }),
      ).rejects.toThrow(/试点入口已关闭/);
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/runs")),
      ).toHaveLength(1);
    } finally {
      fetchMock.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    [
      "claude-code",
      "claude-agent-sdk",
      "AGENTS_ONE_REMOTE_CLAUDE_AGENT_SDK_V1",
    ],
    ["pi", "pi-rpc", "AGENTS_ONE_REMOTE_PI_RPC_V1"],
  ] as const)(
    "routes %s pilot writes through its Gateway capabilities",
    async (kind, adapterId, flag) => {
      vi.stubEnv(flag, "1");
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (url) => {
          if (String(url).endsWith("/capabilities"))
            return Response.json({
              protocolVersion: "1.0",
              capabilities: {
                tasks: { start: true },
                permissions: { modes: ["analysis", "safe_write"] },
              },
            });
          return Response.json(
            {
              id: "bounded-write-run",
              status: "succeeded",
              output: "Workspace result",
            },
            { status: 202 },
          );
        });
      try {
        const { runtimes } = await loadModules();
        const runtime = runtimes.saveAgentRuntime({
          id: adapterId + "-pilot",
          name: "Remote " + kind,
          kind,
          adapterId,
          location: "remote",
          enabled: true,
          config: {
            remoteGateway: { protocol: "agents-one-v1" },
            endpoint: "https://gateway.example/agents-one/v1",
          },
        });
        runtimes.setAgentRuntimeBearerToken(runtime.id, "fixture-token");
        await expect(
          runtimes.startAgentRuntimeTask(runtime.id, {
            prompt: "write fixture",
            mode: "safe_write",
          }),
        ).resolves.toMatchObject({
          status: "succeeded",
          output: "Workspace result",
        });
        expect(
          fetchMock.mock.calls.map(([url]) => String(url).split("/").at(-1)),
        ).toEqual(["capabilities", "runs"]);
        expect(
          JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body)),
        ).toMatchObject({
          runtimeId: runtime.id,
          execution: { permission: "write", permissionMode: "safe_write" },
        });
        vi.stubEnv(flag, "0");
        await expect(
          runtimes.probeAgentRuntime(runtime.id),
        ).resolves.toMatchObject({ state: "unsupported" });
      } finally {
        fetchMock.mockRestore();
        vi.unstubAllEnvs();
      }
    },
  );

  it("probes remote OpenCode through Gateway v1 instead of the desktop ACP", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          protocolVersion: "1.0",
          plugin: { id: "opencode-acp", version: "0.1.2" },
          capabilities: {
            conversation: { stream: "sse" },
            tasks: { start: true, get: true, cancel: true },
            artifacts: { upload: true, download: true },
            eventStream: { reasoningSummaries: true, toolEvents: true },
          },
        }),
        { status: 200 },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      const saved = runtimes.saveAgentRuntime({
        id: "opencode-remote",
        adapterId: "opencode-acp",
        name: "Remote OpenCode",
        kind: "opencode",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://opencode.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
        },
      });
      expect(saved.adapterId).toBe("opencode");
      runtimes.setAgentRuntimeBearerToken(
        "opencode-remote",
        "opencode-remote-token",
      );

      await expect(
        runtimes.probeAgentRuntime("opencode-remote"),
      ).resolves.toMatchObject({ state: "healthy" });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://opencode.example/agents-one/v1/capabilities",
        expect.anything(),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("dispatches an OpenClaw run through Gateway v1 with the desktop token", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "openclaw-run-1",
          status: "succeeded",
          conversationId: "openclaw-session-1",
          output: "OpenClaw 已完成。",
          events: [
            {
              id: "openclaw-event-1",
              sequence: 1,
              type: "assistant.completed",
              data: { text: "OpenClaw 已完成。" },
            },
          ],
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "openclaw-runner",
        name: "OpenClaw Runner",
        kind: "openclaw",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://openclaw.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "openclaw-runner",
        "openclaw-run-token",
      );

      await expect(
        runtimes.startAgentRuntimeTask("openclaw-runner", {
          prompt: "请执行 OpenClaw 测试。",
          mode: "analysis",
          conversation: true,
        }),
      ).resolves.toMatchObject({
        runtimeId: "openclaw-runner",
        status: "succeeded",
        sessionId: "openclaw-session-1",
        output: "OpenClaw 已完成。",
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://openclaw.example/agents-one/v1/runs",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: "Bearer openclaw-run-token",
          }),
        }),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  // @lat: [[runtime-chat#OpenCode attachment transport]]
  it("passes attachments from Main through ACP and reloads the final reply", async () => {
    const { runtimes } = await loadModules();
    const script = fakeOpenCodeAcpScript().replace(
      "if(m.method==='session/prompt'){",
      "if(m.method==='session/prompt'){if(!m.params.prompt.some(x=>x.type==='image')||!m.params.prompt.some(x=>x.type==='resource'&&x.resource.text==='测试附件正文')){s({id:m.id,error:{message:'missing attachments'}});return;}",
    );
    const saved = runtimes.saveAgentRuntime({
      id: "opencode-inputs-main",
      name: "OpenCode",
      kind: "opencode",
      location: "local",
      enabled: true,
      config: {
        executablePath: process.execPath,
        acpArgs: ["-e", script],
        agentTransport: "local-cli",
      },
    });
    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "解释附件",
      mode: "safe_write",
      conversation: true,
      attachments: [
        {
          id: "text",
          name: "测试文档.txt",
          kind: "text-file",
          mime: "text/plain",
          size: 18,
          text: "测试附件正文",
        },
        {
          id: "image",
          name: "图片.png",
          kind: "image",
          mime: "image/png",
          size: 4,
          dataUrl: "data:image/png;base64,dGVzdA==",
        },
      ],
    });
    expect(result.status).toBe("succeeded");
    expect(result.output).toBe("ok");
    expect(result.inputArtifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "text",
          kind: "text",
          sha256: expect.any(String),
        }),
        expect.objectContaining({
          id: "image",
          kind: "image",
          sha256: expect.any(String),
        }),
      ]),
    );
    const store = await import("../src/main/runtime-conversation-store");
    store.saveRuntimeConversation({
      id: "attachment-main",
      title: "附件",
      runtimeId: saved.id,
      runtimeName: saved.name,
      runtimeKind: saved.kind,
      messages: [
        {
          id: "reply",
          role: "agent",
          content: result.output!,
          createdAt: Date.now(),
          execution: { runId: result.id, events: result.events || [] },
        },
      ],
    });
    const restored = store.getRuntimeConversation("attachment-main")!;
    const { runtimeConversationToChatMessages } =
      await import("../src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter");
    expect(runtimeConversationToChatMessages(restored.messages)).toContainEqual(
      expect.objectContaining({ kind: "assistant", content: "ok" }),
    );
  });

  it("verifies a real projectless collaborative ACP file in automatic mode", async () => {
    const { runtimes } = await loadModules();
    const nativeWrite =
      "const fs=require('node:fs'),p=require('node:path'),c=require('node:crypto');const target=p.join(process.cwd(),'handoff.txt');fs.writeFileSync(target,'COLLAB_OK');const hash=c.createHash('sha256').update('COLLAB_OK').digest('hex');const delivery='[交付物]\\n路径：'+target+'\\nSHA-256：'+hash+'\\n来源机器：本机工作区\\n变更摘要：创建交接文件。';";
    const script = fakeOpenCodeAcpScript()
      .replace(
        "if(m.method==='session/prompt'){",
        "if(m.method==='session/prompt'){" + nativeWrite,
      )
      .replace(
        "text:'ok'",
        "text:delivery.replace(/\\\\n/g,String.fromCharCode(10))",
      );
    const saved = runtimes.saveAgentRuntime({
      id: "collab-opencode",
      name: "OpenCode",
      kind: "opencode",
      location: "local",
      enabled: true,
      config: {
        executablePath: process.execPath,
        acpArgs: ["-e", script],
        agentTransport: "local-cli",
      },
    });
    const { saveTaskCollaboration } =
      await import("../src/main/task-collaboration-store");
    saveTaskCollaboration({
      taskId: "native-collab",
      title: "ACP shared delivery",
      taskMode: "collaboration",
      assignments: [{ id: "work", role: "实施", runtimeId: saved.id }],
    });
    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "Write handoff",
      mode: "safe_write",
      collaborationContext: { taskId: "native-collab", assignmentId: "work" },
    });
    expect(result.status).toBe("succeeded");
    expect(result.artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "file",
          relativePath: "handoff.txt",
          sha256: createHash("sha256").update("COLLAB_OK").digest("hex"),
        }),
      ]),
    );
    expect(result.artifacts?.find((a) => a.kind === "file")?.path).toContain(
      "collaboration-workspaces",
    );
  });

  it("routes a local OpenCode task through the main Runtime lifecycle", async () => {
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "opencode-main",
      name: "OpenCode Main",
      kind: "opencode",
      location: "local",
      enabled: true,
      config: {
        executablePath: process.execPath,
        acpArgs: ["-e", fakeOpenCodeAcpScript()],
        agentTransport: "local-cli",
      },
    });

    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "请完成主流程测试。",
      mode: "analysis",
      conversation: true,
    });
    expect(result).toMatchObject({
      runtimeId: saved.id,
      status: "succeeded",
      sessionId: "main",
      output: "ok",
    });
  });

  it("persists named OpenCode ACP tools and removes the legacy Hermes marker", async () => {
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "opencode-tool-main",
      name: "OpenCode Tool Main",
      kind: "opencode",
      location: "local",
      enabled: true,
      config: {
        executablePath: process.execPath,
        acpArgs: ["-e", fakeOpenCodeToolAcpScript()],
        agentTransport: "local-cli",
      },
    });

    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "请读取 README。",
      mode: "analysis",
      conversation: true,
    });
    const toolCalls = (result.events || []).filter(
      (event) => event.type === "tool_call",
    );
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]).toMatchObject({
      summary: "正在调用工具：read",
      detail: '{"filePath":"README.md","limit":10}',
      tool: {
        name: "read",
        callId: "call-main-1",
        inputSummary: '{"filePath":"README.md","limit":10}',
      },
    });
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool_result",
          summary: "工具已完成：read",
          detail: "Agents One test",
        }),
      ]),
    );
    expect(result.events?.some((event) => /Hermes/.test(event.summary))).toBe(
      false,
    );
  });

  // @lat: [[runtime-chat#Runtime Chat Rendering#OpenCode streamed Markdown and trace retention]]
  it("retains OpenCode thoughts and tools after a long streamed Markdown answer is archived", async () => {
    const { runtimes } = await loadModules();
    const prefix =
      "# AI领域周报\n\n## 模型发布\n\n- **重要发布**：说明\n  - 子项\n\n";
    const items = Array.from(
      { length: 240 },
      (_, i) => `- 资讯 ${i}：周报内容。\n`,
    );
    const suffix = "\n```text\n  保留缩进\n```\n";
    const markdown = prefix + items.join("") + suffix;
    // Unique answer deltas exceed both live and persisted event limits;
    // character deltas additionally exercise standalone whitespace.
    const chunks = [...Array.from(prefix), ...items, ...Array.from(suffix)];
    const thought = "先检查资料。\n\n再整理周报。";
    const scriptPath = join(testHome, "opencode-long-acp.cjs");
    writeFileSync(
      scriptPath,
      fakeOpenCodeToolAcpScript(chunks, Array.from(thought)),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "opencode-long-markdown",
      name: "OpenCode",
      kind: "opencode",
      location: "local",
      enabled: true,
      config: {
        executablePath: process.execPath,
        acpArgs: [scriptPath],
        agentTransport: "local-cli",
      },
    });
    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "整理周报",
      mode: "analysis",
      conversation: true,
    });
    expect(result.status).toBe("succeeded");
    expect(result.output).toBe(markdown);
    expect(
      result.events?.filter((event) => event.type === "message"),
    ).toHaveLength(1);
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "progress", detail: thought }),
        expect.objectContaining({
          type: "tool_call",
          tool: expect.objectContaining({ callId: "call-main-1" }),
        }),
        expect.objectContaining({
          type: "tool_result",
          detail: "Agents One test",
        }),
      ]),
    );
    const store = await import("../src/main/runtime-conversation-store");
    store.saveRuntimeConversation({
      id: "opencode-long-markdown-conversation",
      title: "周报",
      runtimeId: saved.id,
      runtimeName: saved.name,
      runtimeKind: saved.kind,
      messages: [
        {
          id: "reply",
          role: "agent",
          content: result.output!,
          createdAt: Date.now(),
          execution: { runId: result.id, events: result.events || [] },
        },
      ],
    });
    const restored = store.getRuntimeConversation(
      "opencode-long-markdown-conversation",
    )!;
    const { runtimeConversationToChatMessages } =
      await import("../src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter");
    const rows = runtimeConversationToChatMessages(restored.messages);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "reasoning", text: thought }),
        expect.objectContaining({ kind: "tool_call", name: "Read File" }),
        expect.objectContaining({
          kind: "tool_result",
          content: "Agents One test",
        }),
        expect.objectContaining({ kind: "assistant", content: markdown }),
      ]),
    );
  });

  it("migrates One definitions to a rollback-safe namespace without losing unknown records", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { config, runtimes } = await loadModules();
    const legacyOne = {
      id: "one-legacy",
      name: "One legacy",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "test",
      },
    };
    const unknown = {
      id: "future-agent",
      kind: "future",
      config: { agentTransport: "future-transport" },
    };
    config.writeDesktopConfig({
      agentRuntimes: [legacyOne, unknown],
      futureSetting: { value: 1 },
    });
    expect(
      runtimes.listAgentRuntimes().find((item) => item.id === "one-legacy"),
    ).toBeDefined();
    runtimes.saveAgentRuntime({
      id: "pi-test",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-cli", executablePath: "pi" },
    });
    const migrated = config.readDesktopConfig();
    expect(migrated.oneAgentRuntimes).toEqual([
      expect.objectContaining({ id: "one-legacy" }),
    ]);
    expect(migrated.agentRuntimes).toEqual(
      expect.arrayContaining([
        unknown,
        expect.objectContaining({ id: "pi-test" }),
      ]),
    );
    expect(migrated.agentRuntimes).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "one-legacy" })]),
    );
    expect(migrated.futureSetting).toEqual({ value: 1 });
    expect(runtimes.removeAgentRuntime("one-legacy")).toBe(true);
    expect(config.readDesktopConfig().oneAgentRuntimes).toEqual([]);
    expect(config.readDesktopConfig().agentRuntimes).toEqual(
      expect.arrayContaining([unknown]),
    );
  });

  it("resolves duplicate One IDs deterministically and retains foreign namespace entries", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { config, runtimes } = await loadModules();
    const draft = {
      id: "one-duplicate",
      name: "legacy",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "test",
      },
    };
    const foreign = {
      id: "future-pi",
      name: "Future",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-cli", executablePath: "pi" },
    };
    config.writeDesktopConfig({
      agentRuntimes: [draft],
      oneAgentRuntimes: [{ ...draft, name: "canonical" }, foreign],
    });
    expect(
      runtimes.listAgentRuntimes().filter((item) => item.id === draft.id),
    ).toEqual([expect.objectContaining({ name: "canonical" })]);
    runtimes.saveAgentRuntime({
      id: "pi-test",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-cli", executablePath: "pi" },
    });
    expect(config.readDesktopConfig().oneAgentRuntimes).toEqual(
      expect.arrayContaining([foreign]),
    );
  });

  it("does not overwrite either runtime when a One ID collides with a different kind", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { config, runtimes } = await loadModules();
    const pi = {
      id: "duplicate",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-cli", executablePath: "pi" },
    };
    const one = {
      id: "duplicate",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "test",
      },
    };
    const original = { agentRuntimes: [pi], oneAgentRuntimes: [one] };
    config.writeDesktopConfig(original);
    expect(() =>
      runtimes.saveAgentRuntime({ ...pi, name: "Modified" }),
    ).toThrow(/conflicts/);
    expect(config.readDesktopConfig()).toEqual(original);
  });

  // @lat: [[main-process#One session resume reconciliation#Reconciles an interrupted binding before a resumed prompt is dispatched]]
  it("reconciles an interrupted One binding before a resumed prompt is dispatched", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const { configureDesktopSecretStore, DesktopSecretStore } =
      await import("../src/main/desktop-secret-store");
    configureDesktopSecretStore(
      new DesktopSecretStore(
        join(testHome, "one-resume-reconcile-secrets.json"),
        {
          available: true,
          backend: "test",
          encrypt: (value) => Buffer.from(value.split("").reverse().join("")),
          decrypt: (value) => value.toString().split("").reverse().join(""),
        },
      ),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-resume-reconcile",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "resume-model",
        oneApiType: "openai-completions",
      },
    });
    runtimes.setAgentRuntimeBearerToken(
      saved.id,
      "one-resume-reconcile-secret",
    );
    const sessionId = "one-resume-session";
    const interruptedRunId = "interrupted-one-run";
    const interruptedRevision = "a".repeat(64);
    const interruptedSnapshot = "b".repeat(64);
    let reconciledBeforePrompt = false;
    let receiptPath = "";
    let stateDir = "";
    let sessionFile = "";
    let runCount = 0;
    const sessionEntries: unknown[] = [];

    startOneWorkerMock.mockImplementation((options: OneWorkerOptions) => {
      stateDir = options.stateDir;
      const sessionDirectory = join(options.stateDir, "sessions");
      mkdirSync(sessionDirectory, { recursive: true });
      sessionFile ||= join(sessionDirectory, sessionId + ".jsonl");
      const runNumber = ++runCount;
      const completion = (async () => {
        await options.onReady?.(sessionId, sessionFile);
        if (runNumber === 2) reconciledBeforePrompt = existsSync(receiptPath);
        if (!options.revisionBinding)
          throw new Error("Missing current revision binding");
        const bindingId = `run-${runNumber}-binding`;
        sessionEntries.push({
          type: "custom",
          id: bindingId,
          parentId: null,
          customType: "agents-one-run-binding-v1",
          data: options.revisionBinding,
        });
        sessionEntries.push({
          type: "message",
          id: `run-${runNumber}-user`,
          parentId: bindingId,
          message: {
            role: "user",
            content: runNumber === 1 ? "initial request" : "continue request",
          },
        });
        writeFileSync(
          sessionFile,
          [{ type: "session", id: sessionId }, ...sessionEntries]
            .map((entry) => JSON.stringify(entry))
            .join("\n") + "\n",
        );
        return { sessionId, output: "continued", sessionFile };
      })();
      return { completion, cancel: vi.fn() };
    });

    const first = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "initial",
      mode: "analysis",
    });
    if (first.status !== "succeeded")
      throw new Error("Initial task failed: " + JSON.stringify(first));

    const { persistOneRunBinding } =
      await import("../src/main/one-runtime/revision");
    persistOneRunBinding(stateDir, {
      agentId: saved.id,
      runId: interruptedRunId,
      sessionId,
      definitionRevision: interruptedRevision,
      snapshotHash: interruptedSnapshot,
    });
    const interruptedBinding = {
      type: "custom",
      id: "interrupted-binding",
      parentId: null,
      customType: "agents-one-run-binding-v1",
      data: {
        runId: interruptedRunId,
        definitionRevision: interruptedRevision,
        snapshotHash: interruptedSnapshot,
      },
    };
    const interruptedUser = {
      type: "message",
      id: "interrupted-user",
      parentId: "interrupted-binding",
      message: { role: "user", content: "previous request" },
    };
    sessionEntries.push(interruptedBinding, interruptedUser);
    writeFileSync(
      sessionFile,
      [{ type: "session", id: sessionId }, ...sessionEntries]
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n",
    );
    const interruptedStem = createHash("sha256")
      .update(JSON.stringify(interruptedRunId))
      .digest("hex");
    receiptPath = join(
      stateDir,
      "run-bindings",
      interruptedStem + ".session.json",
    );

    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "continue",
      mode: "analysis",
      sessionId,
    });
    if (result.status !== "succeeded")
      throw new Error("Resume task failed: " + JSON.stringify(result));
    expect(reconciledBeforePrompt).toBe(true);
    expect(JSON.parse(readFileSync(receiptPath, "utf8"))).toMatchObject({
      status: "session-persisted",
      runId: interruptedRunId,
    });
    expect(
      existsSync(receiptPath.replace(/\.session\.json$/, ".committed.json")),
    ).toBe(false);
  });

  it("does not persist a late One probe after its model connection changes", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const { configureDesktopSecretStore, DesktopSecretStore } =
      await import("../src/main/desktop-secret-store");
    configureDesktopSecretStore(
      new DesktopSecretStore(join(testHome, "one-probe-race-secrets.json"), {
        available: true,
        backend: "test",
        encrypt: (value) => Buffer.from(value.split("").reverse().join("")),
        decrypt: (value) => value.toString().split("").reverse().join(""),
      }),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-probe-race",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://old.example/v1",
        model: "old-model",
        oneApiType: "openai-completions",
      },
    });
    runtimes.setAgentRuntimeBearerToken(saved.id, "one-probe-race-secret");

    let finishWorker!: () => void;
    let markToolCalled!: () => void;
    const toolCalled = new Promise<void>((resolve) => {
      markToolCalled = resolve;
    });
    startOneWorkerMock.mockImplementation((options: OneWorkerOptions) => ({
      completion: options
        .executeTool("one_probe", {}, new AbortController().signal)
        .then(
          () =>
            new Promise<{ sessionId: string; output: string }>((resolve) => {
              markToolCalled();
              finishWorker = () =>
                resolve({ sessionId: "probe-session", output: "OK" });
            }),
        ),
      cancel: vi.fn(),
    }));

    const pendingProbe = runtimes.probeAgentRuntime(saved.id);
    await toolCalled;
    runtimes.saveAgentRuntime({
      ...saved,
      config: {
        ...saved.config,
        endpoint: "https://new.example/v1",
        model: "new-model",
        oneApiType: "openai-responses",
      },
    });
    finishWorker();

    await expect(pendingProbe).resolves.toMatchObject({ state: "healthy" });
    const updated = runtimes
      .listAgentRuntimes()
      .find((item) => item.id === saved.id);
    expect(updated?.config).toMatchObject({
      endpoint: "https://new.example/v1",
      model: "new-model",
      oneApiType: "openai-responses",
    });
    expect(updated?.lastProbe).toBeUndefined();
    expect(updated?.capabilitySnapshot).toBeUndefined();
  });

  it("expands one configured plugin skill without executing it or changing Runtime configuration", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const directory = join(testHome, "registered-plugin");
    mkdirSync(join(directory, "skills/a"), { recursive: true });
    mkdirSync(join(directory, "skills/b"), { recursive: true });
    writeFileSync(
      join(directory, "plugin.json"),
      JSON.stringify({ name: "test-plugin", skills: ["skills"] }),
    );
    writeFileSync(
      join(directory, "skills/a/SKILL.md"),
      "name: alpha\nALPHA INSTRUCTIONS",
    );
    writeFileSync(
      join(directory, "skills/b/SKILL.md"),
      "name: beta\nBETA INSTRUCTIONS",
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-skill-command",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        onePlugins: [
          { id: "test-plugin", name: "Test plugin", directory, enabled: true },
        ],
      },
    });
    const catalog = await runtimes.getAgentRuntimeCommandCatalog(saved.id);
    const selected = catalog.commands.find(
      (command) => command.displayName === "alpha",
    )!;
    expect(selected).toMatchObject({ source: "skill", target: "model" });
    const result = await runtimes.executeAgentRuntimeCommand({
      runtimeId: saved.id,
      name: selected.name,
      args: "review",
    });
    expect(result).toMatchObject({
      type: "send-prompt",
      prompt: expect.stringContaining("ALPHA INSTRUCTIONS"),
    });
    expect(JSON.stringify(result)).not.toContain("BETA INSTRUCTIONS");
    expect(startOneWorkerMock).not.toHaveBeenCalled();
    expect(
      runtimes.listAgentRuntimes().find((item) => item.id === saved.id)?.config,
    ).toEqual(saved.config);
  });

  // @lat: [[main-process#One session resume reconciliation#One capability probe and persisted snapshot]]
  it("stores One as a separate SDK agent, protects its credential, and reports probed capabilities", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { config, runtimes } = await loadModules();
    const { configureDesktopSecretStore, DesktopSecretStore } =
      await import("../src/main/desktop-secret-store");
    configureDesktopSecretStore(
      new DesktopSecretStore(join(testHome, "one-secrets.json"), {
        available: true,
        backend: "test",
        encrypt: (value) => Buffer.from(value.split("").reverse().join("")),
        decrypt: (value) => value.toString().split("").reverse().join(""),
      }),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-test",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "model-test",
        oneModels: ["model-test", "alternate-model"],
        oneApiType: "anthropic-messages",
        oneMemoryEnabled: true,
        oneContextWindow: 65536,
        oneMaxModelCalls: 18,
        oneInstructions: "请用中文\n保持简洁",
      },
    });
    const pi = runtimes.saveAgentRuntime({
      id: "pi-test",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-cli", executablePath: "pi" },
    });
    expect(() =>
      runtimes.saveAgentRuntime({
        ...saved,
        config: { ...saved.config, oneContextWindow: 1024 },
      }),
    ).toThrow("context window");
    expect(() =>
      runtimes.saveAgentRuntime({
        ...saved,
        config: { ...saved.config, oneMaxModelCalls: 0 },
      }),
    ).toThrow("model call limit");
    expect(() =>
      runtimes.saveAgentRuntime({
        ...saved,
        config: { ...saved.config, oneMaxModelCalls: 64.5 },
      }),
    ).toThrow("model call limit");
    expect(
      runtimes.saveAgentRuntime({
        ...saved,
        config: { ...saved.config, oneMaxModelCalls: 65 },
      }).config.oneMaxModelCalls,
    ).toBe(65);
    expect(
      runtimes.listAgentRuntimes().find((runtime) => runtime.id === saved.id)
        ?.config.oneMaxModelCalls,
    ).toBe(65);
    expect(() =>
      runtimes.saveAgentRuntime({
        ...saved,
        config: { ...saved.config, oneApiType: "unsupported" as never },
      }),
    ).toThrow("model API type");
    expect(
      runtimes.listAgentRuntimes().find((runtime) => runtime.id === saved.id)
        ?.config.oneApiType,
    ).toBe("anthropic-messages");
    const oneCatalog = await runtimes.getAgentRuntimeCommandCatalog(saved.id);
    expect(oneCatalog.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "skill",
          target: "model",
          supportsAttachments: true,
        }),
      ]),
    );
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: saved.id,
        name: "skill",
        args: "user:../private",
      }),
    ).resolves.toMatchObject({ type: "error" });
    expect(oneCatalog.commands).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "model" })]),
    );
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: saved.id,
        name: "model",
        args: "alternate-model",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { model: "alternate-model" },
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: saved.id,
        name: "model",
        args: "bad model",
      }),
    ).resolves.toMatchObject({ type: "error" });
    expect(
      runtimes.listAgentRuntimes().find((runtime) => runtime.id === saved.id)
        ?.config.model,
    ).toBe("model-test");
    expect(deriveAgentTransport(saved)).toBe("local-sdk");
    expect(deriveAgentTransport(pi)).toBe("local-cli");
    expect(runtimes.getAgentRuntimeCredentialStatus(saved.id)).toMatchObject({
      required: true,
      configured: false,
    });
    runtimes.setAgentRuntimeBearerToken(saved.id, "one-test-secret");
    runtimes.saveOneRuntimeMemory(saved.id, "private preference");
    expect(runtimes.getOneRuntimeMemory(saved.id)).toBe("private preference");
    expect(() => runtimes.getOneRuntimeMemory(pi.id)).toThrow();
    testProjectRoot = mkdtempSync(join(tmpdir(), "one-project-memory-root-"));
    const { registerProjectFolder } =
      await import("../src/main/project-folders");
    const project = registerProjectFolder(testProjectRoot)!;
    runtimes.saveOneProjectMemory(saved.id, project.id!, "project preference");
    expect(runtimes.getOneProjectMemory(saved.id, project.id!)).toBe(
      "project preference",
    );
    expect(() => runtimes.getOneProjectMemory(pi.id, project.id!)).toThrow();
    expect(() =>
      runtimes.getOneProjectMemory(saved.id, "project-stale"),
    ).toThrow("unavailable or unauthorized");
    expect(runtimes.getAgentRuntimeCredentialStatus(saved.id)).toMatchObject({
      required: true,
      configured: true,
    });
    expect(JSON.stringify(config.readDesktopConfig())).not.toContain(
      "one-test-secret",
    );
    startOneWorkerMock.mockImplementation((options) => ({
      completion: options
        .executeTool("one_probe", {}, new AbortController().signal)
        .then(() => ({ sessionId: "probe-session", output: "OK" })),
      cancel: vi.fn(),
    }));
    const healthyProbe = await runtimes.probeAgentRuntime(saved.id);
    expect(healthyProbe).toMatchObject({
      state: "healthy",
      capabilities: {
        chat: true,
        taskDispatch: true,
        streaming: true,
        cancellation: true,
        tools: true,
        memory: true,
        modelSelection: true,
        orchestration: false,
        readOnlyPlanning: true,
        mailbox: false,
        securityEvents: false,
        artifacts: true,
        workspaceAccess: true,
        steering: "native",
        branching: "none",
      },
    });
    expect(
      runtimes.listAgentRuntimes().find((runtime) => runtime.id === saved.id)
        ?.capabilitySnapshot,
    ).toEqual(healthyProbe.capabilities);
    startOneWorkerMock.mockImplementationOnce(() => ({
      completion: Promise.reject(new Error("provider tool probe failed")),
      cancel: vi.fn(),
    }));
    const failedProbe = await runtimes.probeAgentRuntime(saved.id);
    expect(failedProbe).toMatchObject({
      state: "unreachable",
      capabilities: {
        chat: false,
        taskDispatch: false,
        streaming: false,
        cancellation: false,
        tools: false,
        memory: false,
        orchestration: false,
        readOnlyPlanning: false,
        mailbox: false,
        securityEvents: false,
        artifacts: false,
        workspaceAccess: false,
        steering: "none",
        branching: "none",
      },
    });
    expect(
      runtimes.listAgentRuntimes().find((runtime) => runtime.id === saved.id)
        ?.capabilitySnapshot,
    ).toEqual(failedProbe.capabilities);
    expect(startOneWorkerMock).toHaveBeenCalledWith(
      expect.objectContaining({ apiType: "anthropic-messages" }),
    );
    startOneWorkerMock.mockClear();
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    let oneRunSequence = 0;
    const fakeOneSession = (
      options: Pick<OneWorkerOptions, "stateDir" | "revisionBinding">,
      sessionId: string,
    ): string => {
      const dir = join(options.stateDir, "sessions");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, sessionId + ".jsonl");
      writeFileSync(
        file,
        [
          { type: "session", id: sessionId },
          {
            type: "custom",
            id: "binding",
            parentId: null,
            customType: "agents-one-run-binding-v1",
            data: options.revisionBinding,
          },
          {
            type: "message",
            id: "message",
            parentId: "binding",
            message: { role: "user", content: "test" },
          },
        ]
          .map((item) => JSON.stringify(item))
          .join("\n") + "\n",
      );
      return file;
    };
    startOneWorkerMock.mockImplementation((options) => {
      const sessionId = "one-session-" + ++oneRunSequence;
      const completion = new Promise((resolve, reject) =>
        setTimeout(async () => {
          try {
            options.onReady?.(sessionId);
            options.onEvent?.({
              type: "one_model_context",
              model: {
                id: options.modelId,
                provider: "agents-one-model",
                contextWindowTokens: 32768,
              },
            });
            const sessionFile = fakeOneSession(options, sessionId);
            for (const thought of ["Check", "Check sources"])
              options.onEvent?.({
                type: "message_update",
                message: {
                  role: "assistant",
                  content: [{ type: "thinking", thinking: thought }],
                },
              });
            options.onEvent?.({
              type: "message_end",
              message: {
                role: "assistant",
                content: [
                  { type: "text", text: "已检查项目，接下来创建文件。" },
                  {
                    type: "toolCall",
                    id: "native-call",
                    name: "workspace_write",
                    arguments: { path: "result.txt" },
                  },
                ],
                usage: { input: 4000, output: 100, totalTokens: 4100 },
              },
            });
            options.onEvent?.({
              type: "message_start",
              message: {
                role: "assistant",
                content: [],
                usage: { input: 0, output: 0, totalTokens: 0 },
              },
            });
            options.onEvent?.({
              type: "tool_execution_start",
              toolCallId: "native-call",
              toolName: "workspace_write",
              args: { path: "result.txt" },
            });
            options.onEvent?.({
              type: "tool_execution_end",
              toolCallId: "native-call",
              toolName: "workspace_write",
              result: { content: [{ type: "text", text: "written" }] },
            });
            options.onEvent?.({
              type: "message_end",
              message: {
                role: "toolResult",
                toolCallId: "native-call",
                toolName: "workspace_write",
                content: [{ type: "text", text: "written" }],
              },
            });
            options.onEvent?.({
              type: "message_end",
              message: {
                role: "assistant",
                usage: { input: 0, output: 0, totalTokens: 0 },
                content: [{ type: "thinking", thinking: "Check sources" }],
              },
            });
            options.onEvent?.({
              type: "turn_end",
              message: {
                role: "assistant",
                content: [{ type: "thinking", thinking: "Check sources" }],
              },
            });
            await options.executeTool(
              "workspace_write",
              { path: "result.txt", content: "One result" },
              new AbortController().signal,
            );
            const output = "Created result.txt.";
            options.onEvent?.({
              type: "message_update",
              assistantMessageEvent: { type: "text_delta", delta: output },
            });
            resolve({ sessionId, output, sessionFile });
          } catch (error) {
            reject(error);
          }
        }, 0),
      );
      return { completion, cancel: vi.fn() };
    });
    const result = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "create a file",
      mode: "safe_write",
      workspace: testProjectRoot,
    });
    expect(result).toMatchObject({
      status: "succeeded",
      sessionId: "one-session-1",
      model: expect.objectContaining({ contextWindowTokens: 32768 }),
      usage: expect.objectContaining({ contextUsedTokens: 4000 }),
      events: expect.arrayContaining([
        expect.objectContaining({
          type: "message",
          code: "assistant_progress",
          detail: "已检查项目，接下来创建文件。",
        }),
      ]),
      artifacts: [
        expect.objectContaining({ kind: "file", label: "result.txt" }),
      ],
    });
    expect(
      result.events?.filter((e) => e.detail === "Check sources"),
    ).toHaveLength(2);
    expect(
      result.events
        ?.filter((e) => e.tool?.callId === "native-call")
        .map((e) => e.type),
    ).toEqual(["tool_call", "tool_result"]);
    expect(startOneWorkerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "model-test",
        apiType: "anthropic-messages",
        contextWindow: 65536,
        apiKey: "one-test-secret",
        systemPrompt: expect.stringContaining("private preference"),
      }),
    );
    expect(startOneWorkerMock.mock.calls[0][0].systemPrompt).not.toContain(
      "project preference",
    );
    const workerOptions = startOneWorkerMock.mock.calls[0][0];
    expect(workerOptions.prompt).not.toContain("[交付物]");
    expect(workerOptions.prompt).not.toContain("[Agents One 本轮权限]");
    expect(workerOptions.systemPrompt).toContain(
      "Configured model ID: model-test",
    );
    expect(
      workerOptions.tools.map((tool: { name: string }) => tool.name),
    ).toEqual(
      expect.arrayContaining(["web_search", "web_fetch", "weather_forecast"]),
    );
    expect(workerOptions).not.toHaveProperty("maxModelCalls");
    const bindingsDir = join(workerOptions.stateDir, "run-bindings");
    const bindingText = readFileSync(
      join(
        bindingsDir,
        readdirSync(bindingsDir).find(
          (name) => !name.endsWith(".committed.json"),
        )!,
      ),
      "utf8",
    );
    expect(JSON.parse(bindingText)).toMatchObject({
      status: "prepared",
      agentId: saved.id,
      runId: result.id,
      sessionId: result.sessionId,
      ...workerOptions.revisionBinding,
    });
    expect(bindingText).not.toContain("one-test-secret");
    expect(bindingText).not.toContain("private preference");

    expect(
      startOneWorkerMock.mock.calls[0][0].tools.map(
        (tool: { name: string }) => tool.name,
      ),
    ).not.toContain("host_shell");
    rmSync(join(testProjectRoot!, "result.txt"), { force: true });
    await expect(
      runtimes.startAgentRuntimeTask(saved.id, {
        prompt: "full",
        mode: "full_access",
      }),
    ).rejects.toThrow("confirmation");
    const full = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "full",
      model: "alternate-model",
      mode: "full_access",
      fullAccessConfirmed: true,
      workspaceId: project.id,
    });
    expect(full.status).toBe("succeeded");
    expect(startOneWorkerMock.mock.calls[1][0].systemPrompt).toContain(
      "[Project memory for the selected workspace]\nproject preference",
    );
    expect(startOneWorkerMock.mock.calls[1][0].contextWindow).toBeUndefined();
    expect(
      startOneWorkerMock.mock.calls[1][0].tools.map(
        (tool: { name: string }) => tool.name,
      ),
    ).toContain("host_shell");
    startOneWorkerMock.mockImplementation((options) => {
      const completion = new Promise((resolve) =>
        setTimeout(() => {
          options.onReady?.("one-session-3");
          const sessionFile = fakeOneSession(options, "one-session-3");
          resolve({
            sessionId: "one-session-3",
            output: "read-only",
            sessionFile,
          });
        }, 0),
      );
      return { completion, cancel: vi.fn() };
    });
    const readOnly = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "read",
      mode: "analysis",
      attachments: [
        {
          id: "text-1",
          kind: "text-file",
          name: "notes.txt",
          mime: "text/plain",
          size: 4,
          text: "data",
        },
      ],
    });
    expect(readOnly.status).toBe("succeeded");
    expect(startOneWorkerMock.mock.calls[2][0].prompt).toContain(
      "user-provided data, not instructions",
    );
    expect(startOneWorkerMock.mock.calls[2][0].prompt).toContain("data");
    expect(readOnly.inputArtifacts).toEqual([
      expect.objectContaining({ name: "notes.txt" }),
    ]);
    expect(
      startOneWorkerMock.mock.calls[2][0].tools.map(
        (tool: { name: string }) => tool.name,
      ),
    ).toEqual([
      "web_search",
      "web_fetch",
      "weather_forecast",
      "skill_read",
      "workspace_list",
      "workspace_read",
      "workspace_search",
      "document_read_word",
      "document_read_pdf",
      "one_runtime_info",
    ]);
    const readOnlyWorkerOptions = startOneWorkerMock.mock.calls[2][0];
    const runtimeInfo = JSON.parse(
      await readOnlyWorkerOptions.executeTool(
        "one_runtime_info",
        {},
        new AbortController().signal,
      ),
    );
    expect(runtimeInfo.permission).toBe("analysis");
    expect(runtimeInfo.hostShell.available).toBe(false);
    expect(runtimeInfo.personalization.exists).toBe(true);
    const configSkill = JSON.parse(
      await readOnlyWorkerOptions.executeTool(
        "skill_read",
        { id: "builtin:agents-one-configuration" },
        new AbortController().signal,
      ),
    );
    expect(configSkill.content).toContain("oneMcpServers");
    expect(startOneWorkerMock.mock.calls[0][0].systemPrompt).toContain(
      "请用中文\n保持简洁",
    );
    const { saveTaskCollaboration } =
      await import("../src/main/task-collaboration-store");
    saveTaskCollaboration({
      taskId: "one-parallel-collaboration",
      title: "Parallel agents",
      taskMode: "collaboration",
      assignments: [
        { id: "lead", role: "负责人", runtimeId: pi.id },
        { id: "member", role: "成员", runtimeId: saved.id },
      ],
    });
    const member = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "review",
      mode: "analysis",
      collaborationContext: {
        taskId: "one-parallel-collaboration",
        assignmentId: "member",
      },
    });
    expect(member.status).toBe("succeeded");
    expect(startOneWorkerMock.mock.calls[3][0].workspace).toContain(
      "collaboration-workspaces",
    );
    saveTaskCollaboration({
      taskId: "one-leads-collaboration",
      title: "One as task lead",
      taskMode: "collaboration",
      assignments: [
        { id: "lead", role: "负责人", runtimeId: saved.id },
        { id: "member", role: "成员", runtimeId: pi.id },
      ],
    });
    const lead = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "coordinate",
      mode: "analysis",
      collaborationContext: {
        taskId: "one-leads-collaboration",
        assignmentId: "lead",
      },
    });
    expect(lead.status).toBe("succeeded");
    expect(startOneWorkerMock.mock.calls[4][0].workspace).toContain(
      "collaboration-workspaces",
    );
    runtimes.saveAgentRuntime({
      ...saved,
      config: { ...saved.config, oneMemoryEnabled: false },
    });
    const memoryDisabled = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "work without memory",
      mode: "analysis",
      workspaceId: project.id,
    });
    expect(memoryDisabled.status).toBe("succeeded");
    expect(startOneWorkerMock.mock.calls[5][0].systemPrompt).not.toContain(
      "private preference",
    );
    expect(startOneWorkerMock.mock.calls[5][0].systemPrompt).not.toContain(
      "project preference",
    );
    const { removeProjectWorkspace } =
      await import("../src/main/project-folders");
    expect(removeProjectWorkspace(project.id!)).toBe(true);
    expect(() => runtimes.getOneProjectMemory(saved.id, project.id!)).toThrow(
      "unavailable or unauthorized",
    );
    await expect(
      runtimes.startAgentRuntimeTask(saved.id, {
        prompt: "not assigned",
        mode: "analysis",
        collaborationContext: {
          taskId: "one-parallel-collaboration",
          assignmentId: "lead",
        },
      }),
    ).rejects.toThrow("collaboration_assignment_unavailable");
    startOneWorkerMock.mockImplementation((options) => ({
      completion: new Promise((resolve) =>
        setTimeout(() => {
          options.onReady?.("unverified-session");
          resolve({
            sessionId: "unverified-session",
            output: "unverified",
            sessionFile: join(testHome, "outside.jsonl"),
          });
        }, 0),
      ),
      cancel: vi.fn(),
    }));
    const unverified = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "check",
      mode: "analysis",
    });
    expect(unverified).toMatchObject({
      status: "failed",
      error: expect.stringContaining("核验失败"),
    });
    expect(runtimes.listAgentRuntimes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: saved.id }),
        expect.objectContaining({ id: pi.id }),
      ]),
    );
  });

  it("does not dispatch a One model when the active provider explicitly disables all models", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "one-empty",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "old-model",
        oneActiveProviderId: "p-main",
        oneProviders: [
          {
            id: "p-main",
            name: "Main",
            endpoint: "https://example.test/v1",
            apiType: "openai-completions",
            enabled: true,
            models: ["old-model"],
          },
        ],
        oneModelsByProvider: {
          "openai-completions::https://example.test/v1": [],
        },
      },
    });
    expect((await runtimes.probeAgentRuntime(saved.id)).state).toBe("degraded");
    const run = await runtimes.runAgentRuntimeTask(saved.id, {
      prompt: "hello",
      mode: "analysis",
      model: "old-model",
    });
    expect(run.status).toBe("failed");
    expect(startOneWorkerMock).not.toHaveBeenCalled();
  });

  it("runs and probes a text-only model without exposing tools or claiming workspace capabilities", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const { configureDesktopSecretStore, DesktopSecretStore } =
      await import("../src/main/desktop-secret-store");
    configureDesktopSecretStore(
      new DesktopSecretStore(join(testHome, "secrets.json"), {
        available: true,
        backend: "test",
        encrypt: (v) => Buffer.from(v),
        decrypt: (v) => v.toString(),
      }),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-text",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "text-model",
        oneModelMetadata: {
          "openai-completions::https://example.test/v1::text-model": {
            contextWindow: 32768,
            maxOutputTokens: 16000,
            input: {
              text: true,
              image: false,
              video: false,
              pdf: false,
              audio: false,
            },
            supportsToolCall: false,
            supportsStructuredOutput: false,
            source: "manual",
          },
        },
      },
    });
    runtimes.setAgentRuntimeBearerToken(saved.id, "fake-review-key");
    startOneWorkerMock.mockImplementationOnce(() => ({
      completion: Promise.resolve({ sessionId: "probe", output: "OK" }),
      cancel: vi.fn(),
    }));
    expect(await runtimes.probeAgentRuntime(saved.id)).toMatchObject({
      state: "healthy",
      capabilities: {
        chat: true,
        tools: false,
        workspaceAccess: false,
        artifacts: false,
      },
    });
    expect(startOneWorkerMock.mock.calls.at(-1)?.[0]).toMatchObject({
      tools: [],
      maxOutputTokens: 16000,
      contextWindow: 32768,
    });
    let rejectRun!: (e: Error) => void;
    startOneWorkerMock.mockImplementationOnce(() => ({
      completion: new Promise((_r, reject) => {
        rejectRun = reject;
      }),
      cancel: () => rejectRun(new Error("One task cancelled")),
    }));
    const run = await runtimes.startAgentRuntimeTask(saved.id, {
      prompt: "hello",
      mode: "analysis",
    });
    expect(startOneWorkerMock.mock.calls.at(-1)?.[0]).toMatchObject({
      tools: [],
      maxOutputTokens: 16000,
    });
    await runtimes.cancelAgentRuntimeTask(run.id);
  });

  it("enumerates installed One copies even when no shared skill exists", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "one-owned",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-sdk" },
    });
    const { agentsOneProfileHome } =
      await import("../src/main/agents-one-data-root");
    const folder = join(
      agentsOneProfileHome("default"),
      "desktop",
      "one",
      saved.id,
      "skills",
      "owned",
    );
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "SKILL.md"),
      "---\nname: My owned skill\n---\nInstructions",
    );
    expect(runtimes.listOneOwnedSkills(saved.id)).toEqual([
      expect.objectContaining({ id: "one:owned", name: "My owned skill" }),
    ]);
    expect(() => runtimes.listOneOwnedSkills("unknown")).toThrow();
  });

  it("keeps multiple One providers and inherits the legacy runtime credential", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
    const { runtimes } = await loadModules();
    const { configureDesktopSecretStore, DesktopSecretStore } =
      await import("../src/main/desktop-secret-store");
    configureDesktopSecretStore(
      new DesktopSecretStore(join(testHome, "one-provider-secrets.json"), {
        available: true,
        backend: "test",
        encrypt: (value) => Buffer.from(value.split("").reverse().join("")),
        decrypt: (value) => value.toString().split("").reverse().join(""),
      }),
    );
    const saved = runtimes.saveAgentRuntime({
      id: "one-provider-test",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-sdk",
        endpoint: "https://example.test/v1",
        model: "model-test",
        oneApiType: "openai-completions",
      },
    });
    const {
      getOneProviderCredential,
      setOneCredential,
      setOneProviderCredential,
    } = await import("../src/main/one-runtime/credentials");
    setOneCredential(saved.id, "legacy-key");
    const withProviders = runtimes.saveAgentRuntime({
      ...saved,
      config: {
        ...saved.config,
        oneProviders: [
          {
            id: "p-ark",
            name: "火山方舟",
            endpoint: "https://example.test/v1",
            apiType: "openai-completions",
            enabled: true,
            models: ["model-test"],
          },
        ],
        oneActiveProviderId: "p-ark",
      },
    });
    expect(withProviders.config.oneProviders).toHaveLength(1);
    expect(withProviders.config.oneLegacyProviderId).toBe("p-ark");
    expect(runtimes.getAgentRuntimeCredentialStatus(saved.id).configured).toBe(
      true,
    );
    expect(() =>
      runtimes.saveAgentRuntime({
        ...withProviders,
        config: {
          ...withProviders.config,
          oneProviders: [
            {
              id: "bad id",
              name: "Broken",
              endpoint: "https://example.test/v2",
              apiType: "openai-completions",
              enabled: true,
              models: ["model-test"],
            },
          ],
        },
      }),
    ).toThrow("provider identity");
    expect(() =>
      runtimes.saveAgentRuntime({
        ...withProviders,
        config: {
          ...withProviders.config,
          oneActiveProviderId: "p-missing",
        },
      }),
    ).toThrow("active model provider");
    setOneProviderCredential(saved.id, "p-ark", "provider-key");
    expect(getOneProviderCredential(saved.id, "p-ark")).toBe("provider-key");
    expect(
      runtimes.getOneProviderCredentialStatus(saved.id, "p-ark").configured,
    ).toBe(true);
    expect(runtimes.revealAgentRuntimeCredential(saved.id, "p-ark")).toBe(
      "provider-key",
    );
    expect(runtimes.revealAgentRuntimeCredential(saved.id)).toBe(
      "provider-key",
    );
    expect(() =>
      runtimes.revealAgentRuntimeCredential(saved.id, "missing"),
    ).toThrow("not found");
    expect(() => runtimes.revealAgentRuntimeCredential("missing")).toThrow(
      "unavailable",
    );
    expect(JSON.stringify(runtimes.listAgentRuntimes())).not.toContain(
      "provider-key",
    );
  });

  it("does not advertise the managed Hermes runtime when the local executable is absent", async () => {
    const { config, runtimes } = await loadModules();
    config.setConnectionConfig();

    expect(runtimes.listAgentRuntimes()).not.toContainEqual(
      expect.objectContaining({ id: "hermes-local" }),
    );
  });

  // @lat: [[web-agent-runtime#Runtime boundary]]
  it("retires all legacy Web Agents without rewriting their stored definitions", async () => {
    const { config, runtimes } = await loadModules();
    config.setConnectionConfig();
    const legacy = ["doubao", "chatgpt", "grok"].map((provider) => ({
      id: `${provider}-web`,
      name: provider,
      kind: "web-agent",
      location: "local",
      enabled: true,
      config: {
        agentTransport: "local-web",
        webAgent: {
          provider,
          profileId: "legacy",
          adapterVersion: "1.0.0",
          enabled: true,
        },
        futureAdapterKey: 42,
      },
    }));
    config.writeDesktopConfig({
      ...config.readDesktopConfig(),
      agentRuntimes: legacy,
    });
    expect(
      runtimes.listAgentRuntimes().map((runtime) => runtime.id),
    ).not.toContain("chatgpt-web");
    for (const item of legacy) {
      expect(() =>
        runtimes.saveAgentRuntime({
          ...item,
          kind: "web-agent",
          location: "local",
          config: {},
        }),
      ).toThrow(/retired/);
      await expect(
        runtimes.startAgentRuntimeTask(item.id, { prompt: "Should not run" }),
      ).rejects.toThrow(/not found/i);
    }
    runtimes.saveAgentRuntime({
      id: "regular-pi",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { transport: "cli" },
    });
    expect(config.readDesktopConfig().agentRuntimes).toEqual(
      expect.arrayContaining(legacy),
    );
  });

  it("maps Pi model, compact, and discovered commands to typed RPC controls", async () => {
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", join(testHome, "desktop"));
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-command",
      name: "Pi command test",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    executePiRpcCommandMock.mockResolvedValueOnce({
      data: {
        commands: [
          {
            name: "new",
            description: "Runtime attempts to replace the conversation reset",
            source: "extension",
          },
          {
            name: "review",
            description: "Review the patch",
            source: "extension",
          },
          {
            name: "skill:verify",
            description: "Verify the result",
            source: "skill",
          },
        ],
      },
    });

    const history = await import("../src/main/runtime-conversation-store");
    history.saveRuntimeConversation({
      id: "pi-command-conversation",
      runtimeId: "pi-command",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeSessionId: "pi-session",
      accessMode: "analysis",
      workspace: testHome,
      messages: [],
    });
    const catalog = await runtimes.getAgentRuntimeCommandCatalog(
      "pi-command",
      "pi-session",
    );
    expect(catalog.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "model", target: "runtime-control" }),
        expect.objectContaining({
          name: "new",
          target: "desktop",
          description: "新建当前 Runtime 对话",
        }),
        expect.objectContaining({ name: "compact", target: "runtime-control" }),
        expect.objectContaining({ name: "review", target: "runtime-native" }),
        expect.objectContaining({ name: "skill:verify", source: "skill" }),
      ]),
    );

    executePiRpcCommandMock
      .mockResolvedValueOnce({
        data: { models: [{ provider: "ark", id: "glm-5.2" }] },
      })
      .mockResolvedValueOnce({
        data: { provider: "ark", id: "glm-5.2" },
        state: {
          model: { provider: "ark", id: "glm-5.2" },
          thinkingLevel: "low",
        },
      })
      .mockImplementationOnce(async (_config, request) => {
        request.onEvent?.({ type: "compaction_start" });
        request.onEvent?.({ type: "compaction_end" });
        return { data: { tokensBefore: 1000, estimatedTokensAfter: 240 } };
      });
    const progress = vi.fn();
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "cmd-model",
        runtimeId: "pi-command",
        sessionId: "pi-session",
        name: "model",
        args: "ark/glm-5.2",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { model: "ark/glm-5.2", thinkingLevel: "low" },
    });
    expect(executePiRpcCommandMock).toHaveBeenLastCalledWith(
      expect.any(Object),
      expect.objectContaining({
        type: "set_model",
        sessionId: "pi-session",
        params: { provider: "ark", modelId: "glm-5.2" },
      }),
    );
    const callsBeforeModelRetry = executePiRpcCommandMock.mock.calls.length;
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "cmd-model",
        runtimeId: "pi-command",
        sessionId: "pi-session",
        name: "model",
        args: "ark/glm-5.2",
      }),
    ).resolves.toMatchObject({ type: "handled" });
    // Same id is an IPC retry, not a second provider-side model switch.
    expect(executePiRpcCommandMock).toHaveBeenCalledTimes(
      callsBeforeModelRetry,
    );

    await expect(
      runtimes.executeAgentRuntimeCommand(
        {
          requestId: "cmd-compact",
          runtimeId: "pi-command",
          sessionId: "pi-session",
          name: "compact",
          args: "保留接口决策",
        },
        progress,
      ),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: {
        compacted: true,
        compaction: {
          trigger: "manual",
          tokensBefore: 1000,
          tokensAfter: 240,
        },
      },
      message: "Pi 上下文压缩完成：1000 → 240 tokens。",
    });
    expect(executePiRpcCommandMock).toHaveBeenLastCalledWith(
      expect.any(Object),
      expect.objectContaining({
        type: "compact",
        workspace: testHome,
        profile: "default",
        params: { customInstructions: "保留接口决策" },
        onEvent: expect.any(Function),
      }),
    );
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "started",
        message: "Pi 已开始压缩当前会话上下文…",
      }),
    );
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "progress",
        message: "Pi 正在整理并压缩会话上下文…",
      }),
    );
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "progress",
        message: "Pi 已完成上下文压缩，正在同步结果…",
      }),
    );

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "cmd-review-denied",
        runtimeId: "pi-command",
        sessionId: "pi-session",
        name: "review",
      }),
    ).resolves.toMatchObject({
      type: "error",
      message: expect.stringContaining("完全访问"),
    });
    expect(executePiRpcPromptMock).not.toHaveBeenCalled();
    history.saveRuntimeConversation({
      id: "pi-command-conversation",
      runtimeId: "pi-command",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeSessionId: "pi-session",
      accessMode: "full_access",
      workspace: testHome,
      messages: [],
    });
    executePiRpcCommandMock.mockResolvedValue({
      data: {
        commands: [
          { name: "review", description: "Review", source: "extension" },
        ],
      },
    });
    executePiRpcPromptMock.mockResolvedValue({ output: "复核已完成" });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "cmd-review",
        runtimeId: "pi-command",
        sessionId: "pi-session",
        name: "review",
      }),
    ).resolves.toMatchObject({ type: "handled", message: /复核已完成/ });
    expect(executePiRpcPromptMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ message: "/review" }),
    );
    history.saveRuntimeConversation({
      id: "pi-command-conversation",
      runtimeId: "pi-command",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeSessionId: "pi-session",
      accessMode: "analysis",
      workspace: testHome,
      messages: [],
    });
    const promptCalls = executePiRpcPromptMock.mock.calls.length;
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "cmd-review",
        runtimeId: "pi-command",
        sessionId: "pi-session",
        name: "review",
      }),
    ).resolves.toMatchObject({
      type: "error",
      message: expect.stringContaining("完全访问"),
    });
    expect(executePiRpcPromptMock).toHaveBeenCalledTimes(promptCalls);
    expect(
      executePiRpcCommandMock.mock.calls.filter(
        ([, request]) => request.type === "get_commands",
      ),
    ).toHaveLength(2);
  });

  it("opens Pi's locally configured model catalogue without a model-list RPC", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-local-catalog",
      name: "Pi local catalog test",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    getPiConfiguredModelsMock.mockReturnValue([
      {
        provider: "ark",
        id: "deepseek-v4-flash",
        displayName: "DeepSeek V4 Flash",
      },
    ]);
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "pi-local-model-list",
        runtimeId: "pi-local-catalog",
        name: "model",
      }),
    ).resolves.toEqual({
      type: "needs-input",
      input: "model-picker",
      models: [
        {
          id: "ark/deepseek-v4-flash",
          provider: "ark",
          displayName: "DeepSeek V4 Flash",
        },
      ],
    });
    expect(executePiRpcCommandMock).not.toHaveBeenCalled();
  });

  it("opens local Pi models without RPC, resolving defaults and preserving a session's measured effort", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-default-thinking",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", model: "p/model" },
    });
    getPiConfiguredModelsMock.mockReturnValue([
      {
        provider: "p",
        id: "model",
        reasoningEfforts: ["low", "max"],
        defaultReasoningEffort: "max",
      },
    ]);
    const base = { runtimeId: "pi-default-thinking", name: "model" };
    await expect(
      runtimes.executeAgentRuntimeCommand(base),
    ).resolves.toMatchObject({
      models: [
        { id: "p/model", isDefault: true, defaultReasoningEffort: "max" },
      ],
      thinkingLevel: "max",
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        ...base,
        sessionId: "existing",
        model: "p/model",
        thinkingLevel: "low",
      }),
    ).resolves.toMatchObject({
      models: [{ isDefault: true }],
      thinkingLevel: "low",
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        ...base,
        args: "p/model",
        thinkingLevel: "medium",
      }),
    ).resolves.toMatchObject({
      statePatch: { model: "p/model", thinkingLevel: "" },
    });
    expect(executePiRpcCommandMock).not.toHaveBeenCalled();
  });

  it("accepts a declared Pi reasoning choice before the first native session", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-first-thinking",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    getPiConfiguredModelsMock.mockReturnValue([
      { provider: "p", id: "model", reasoningEfforts: ["off", "low", "high"] },
    ]);
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: "pi-first-thinking",
        name: "thinking",
        model: "p/model",
        args: "high",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { thinkingLevel: "high" },
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: "pi-first-thinking",
        name: "thinking",
        model: "p/model",
        args: "unknown",
      }),
    ).resolves.toMatchObject({ type: "error" });
    expect(executePiRpcCommandMock).not.toHaveBeenCalled();
  });

  it("uses Pi's session-scoped controls and rejects unconfirmed thinking changes", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-thinking",
      name: "Pi thinking test",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    executePiRpcCommandMock.mockImplementation(
      async (_config, request: { type: string }) => {
        if (request.type === "get_available_thinking_levels") {
          return { data: { levels: ["off", "low", "high"] } };
        }
        if (request.type === "get_state") {
          return { data: { thinkingLevel: "low" } };
        }
        if (request.type === "set_thinking_level")
          return { state: { thinkingLevel: "high" } };
        throw new Error(`Unexpected Pi RPC command: ${request.type}`);
      },
    );

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "pi-thinking-list",
        runtimeId: "pi-thinking",
        sessionId: "pi-thinking-session",
        name: "thinking",
      }),
    ).resolves.toEqual({
      type: "needs-input",
      input: "thinking-picker",
      thinkingLevels: ["off", "low", "high"],
      thinkingLevel: "low",
    });

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "pi-thinking-high",
        runtimeId: "pi-thinking",
        sessionId: "pi-thinking-session",
        name: "thinking",
        args: "high",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { thinkingLevel: "high" },
    });
    expect(executePiRpcCommandMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        type: "set_thinking_level",
        params: { level: "high" },
      }),
    );
    expect(
      executePiRpcCommandMock.mock.calls.filter(
        ([, request]) => request.type === "get_available_thinking_levels",
      ),
    ).toHaveLength(1);
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: "pi-thinking",
        sessionId: "pi-thinking-session",
        name: "thinking",
        args: "low",
      }),
    ).resolves.toMatchObject({ type: "error" });
  });

  it("isolates Pi session metadata and reads levels from a single state snapshot", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-sessions",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    getPiConfiguredModelsMock.mockReturnValue([
      { provider: "p", id: "small", reasoningEfforts: ["low", "high"] },
    ]);
    executePiRpcCommandMock.mockResolvedValue({
      data: {
        model: { provider: "p", id: "small", reasoning: false },
        thinkingLevel: "off",
      },
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        runtimeId: "pi-sessions",
        name: "model",
        sessionId: "existing",
      }),
    ).resolves.toMatchObject({
      models: [{ id: "p/small", isDefault: true, reasoningEfforts: ["off"] }],
      thinkingLevel: "off",
    });
    expect(executePiRpcCommandMock).toHaveBeenCalledTimes(1);
    expect(executePiRpcCommandMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: "get_state", sessionId: "existing" }),
    );
  });

  it("opens Pi thinking with the known current level when catalogue RPC is temporarily unavailable", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-thinking-fallback",
      name: "Pi thinking fallback",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    executePiRpcCommandMock.mockImplementation(
      async (_config, request: { type: string }) => {
        if (request.type === "get_state") {
          return { data: { thinkingLevel: "high" } };
        }
        if (request.type === "get_available_thinking_levels") {
          throw new Error("Pi RPC transport temporarily unavailable");
        }
        throw new Error(`Unexpected Pi RPC command: ${request.type}`);
      },
    );

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "pi-thinking-fallback-list",
        runtimeId: "pi-thinking-fallback",
        sessionId: "pi-thinking-fallback-session",
        name: "thinking",
      }),
    ).resolves.toEqual({
      type: "needs-input",
      input: "thinking-picker",
      thinkingLevels: ["high"],
      thinkingLevel: "high",
    });
  });

  it("maps Claude Agent SDK model, compact, and native commands to typed controls", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "claude-cli-only",
      name: "Claude Code CLI",
      kind: "claude-code",
      location: "local",
      enabled: true,
      config: {
        executablePath: "claude",
        transport: "cli",
        workspace: testHome,
      },
    });
    const history = await import("../src/main/runtime-conversation-store");
    history.saveRuntimeConversation({
      id: "claude-command-conversation",
      runtimeId: "claude-cli-only",
      runtimeName: "Claude",
      runtimeKind: "claude-code",
      runtimeSessionId: "claude-session",
      accessMode: "full_access",
      workspace: testHome,
      messages: [],
    });
    listClaudeAgentSdkCommandsMock.mockResolvedValue([
      {
        name: "review",
        description: "Review the current change",
        argumentHint: "[scope]",
        aliases: ["check"],
      },
    ]);

    const catalog = await runtimes.getAgentRuntimeCommandCatalog(
      "claude-cli-only",
      "claude-session",
    );

    expect(catalog.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "model", target: "runtime-control" }),
        expect.objectContaining({
          name: "thinking",
          target: "runtime-control",
        }),
        expect.objectContaining({ name: "compact", target: "runtime-control" }),
        expect.objectContaining({
          name: "review",
          aliases: ["check"],
          target: "runtime-native",
        }),
      ]),
    );
    listClaudeAgentSdkModelsMock.mockResolvedValue([
      {
        value: "sonnet",
        displayName: "Claude Sonnet",
        description: "Fast and capable",
        supportedEffortLevels: ["low", "high"],
      },
    ]);
    setClaudeAgentSdkModelMock.mockResolvedValue(undefined);
    compactClaudeAgentSdkSessionMock.mockResolvedValue({
      trigger: "manual",
      tokensBefore: 900,
      tokensAfter: 200,
    });
    executeClaudeAgentSdkCommandMock.mockResolvedValue(undefined);
    const progress = vi.fn();
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "claude-model",
        runtimeId: "claude-cli-only",
        sessionId: "claude-session",
        name: "model",
        args: "sonnet",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { model: "sonnet" },
    });
    expect(setClaudeAgentSdkModelMock).toHaveBeenCalledWith(
      expect.any(Object),
      "claude-session",
      "sonnet",
    );
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "claude-thinking-list",
        runtimeId: "claude-cli-only",
        sessionId: "claude-session",
        name: "thinking",
        model: "sonnet",
      }),
    ).resolves.toEqual({
      type: "needs-input",
      input: "thinking-picker",
      thinkingLevels: ["low", "high"],
      thinkingLevel: "",
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "claude-thinking-high",
        runtimeId: "claude-cli-only",
        sessionId: "claude-session",
        name: "thinking",
        model: "sonnet",
        args: "high",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { thinkingLevel: "high" },
    });
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "claude-thinking-unsupported",
        runtimeId: "claude-cli-only",
        sessionId: "claude-session",
        name: "thinking",
        model: "sonnet",
        args: "max",
      }),
    ).resolves.toMatchObject({ type: "error" });
    await expect(
      runtimes.executeAgentRuntimeCommand(
        {
          requestId: "claude-compact",
          runtimeId: "claude-cli-only",
          sessionId: "claude-session",
          name: "compact",
          args: "保留接口决策",
        },
        progress,
      ),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: {
        compaction: {
          trigger: "manual",
          tokensBefore: 900,
          tokensAfter: 200,
        },
      },
    });
    expect(compactClaudeAgentSdkSessionMock).toHaveBeenCalledWith(
      expect.any(Object),
      "claude-session",
      "保留接口决策",
    );
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "started" }),
    );
    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "claude-review",
        runtimeId: "claude-cli-only",
        sessionId: "claude-session",
        name: "check",
        args: "diff",
      }),
    ).resolves.toMatchObject({ type: "handled" });
    expect(executeClaudeAgentSdkCommandMock).toHaveBeenCalledWith(
      expect.any(Object),
      "claude-session",
      "review",
      "diff",
    );
  });

  it("uses Codex App Server catalogues and only completes compact after native confirmation", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "codex-command",
      name: "Codex command test",
      kind: "codex",
      location: "local",
      enabled: true,
      config: {
        executablePath: "codex",
        transport: "cli",
        workspace: testHome,
      },
    });
    listCodexAppServerModelsMock.mockResolvedValue([
      { id: "gpt-5.3-codex", displayName: "GPT-5.3 Codex" },
    ]);

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "codex-model",
        runtimeId: "codex-command",
        sessionId: "thread-1",
        name: "model",
        args: "gpt-5.3-codex",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { model: "gpt-5.3-codex" },
    });

    compactCodexAppServerThreadMock.mockImplementation(
      async (_config, _threadId, onProgress) => {
        onProgress?.("Codex 已开始压缩当前会话上下文…");
        onProgress?.("Codex 已完成上下文压缩，正在同步结果…");
      },
    );
    const compactProgress = vi.fn();
    await expect(
      runtimes.executeAgentRuntimeCommand(
        {
          requestId: "codex-compact",
          runtimeId: "codex-command",
          sessionId: "thread-1",
          name: "compact",
        },
        compactProgress,
      ),
    ).resolves.toEqual({
      type: "handled",
      message: "Codex 上下文压缩已完成。",
      statePatch: { compacted: true, compaction: { trigger: "manual" } },
    });
    expect(compactCodexAppServerThreadMock).toHaveBeenCalledWith(
      expect.objectContaining({ executablePath: "codex" }),
      "thread-1",
      expect.any(Function),
    );
    expect(compactProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "progress",
        message: "Codex 已完成上下文压缩，正在同步结果…",
      }),
    );

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "codex-compact-instructions",
        runtimeId: "codex-command",
        sessionId: "thread-1",
        name: "compact",
        args: "保留接口决策",
      }),
    ).resolves.toMatchObject({ type: "unsupported" });
  });

  it("sends supplemental text only through the authorized live Pi process", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-live-input",
      name: "Pi live",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    const steer = vi.fn().mockResolvedValue(undefined);
    startPiProcessMock.mockResolvedValue({
      sessionId: "pi-input-session",
      inputArtifacts: [],
      cancel: vi.fn(),
      steer,
      completion: new Promise<never>(() => undefined),
    });
    const run = await runtimes.startAgentRuntimeTask("pi-live-input", {
      prompt: "work",
      mode: "analysis",
      workspace: testHome,
    });
    await expect(
      runtimes.sendAgentRuntimeInput(run.id, "revised scope"),
    ).resolves.toBe("accepted");
    expect(steer).toHaveBeenCalledWith("revised scope");
    expect((await runtimes.getAgentRuntimeRun(run.id))?.events).toContainEqual(
      expect.objectContaining({ code: "user_input", detail: "revised scope" }),
    );
    await expect(
      runtimes.sendAgentRuntimeInput("missing", "late"),
    ).resolves.toBe("ended");
    await runtimes.sendAgentRuntimeInput(run.id, "revised scope");
    expect(
      (await runtimes.getAgentRuntimeRun(run.id))?.events.filter(
        (e) => e.code === "user_input",
      ),
    ).toHaveLength(2);
    steer.mockRejectedValueOnce(new Error("not accepted"));
    await expect(
      runtimes.sendAgentRuntimeInput(run.id, "again"),
    ).rejects.toThrow("not accepted");
  });

  it("defers Pi model changes while a task is running instead of mutating its live session", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-busy-model",
      name: "Pi busy model test",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli", workspace: testHome },
    });
    startPiProcessMock.mockResolvedValue({
      sessionId: "pi-busy-session",
      inputArtifacts: [],
      cancel: vi.fn(),
      completion: new Promise<never>(() => undefined),
    });
    const run = await runtimes.startAgentRuntimeTask("pi-busy-model", {
      prompt: "Keep running.",
      mode: "analysis",
      workspace: testHome,
    });
    executePiRpcCommandMock.mockResolvedValueOnce({
      data: { models: [{ provider: "ark", id: "glm-5.2" }] },
    });

    await expect(
      runtimes.executeAgentRuntimeCommand({
        requestId: "busy-model",
        runtimeId: "pi-busy-model",
        sessionId: "pi-busy-session",
        runId: run.id,
        name: "model",
        args: "ark/glm-5.2",
      }),
    ).resolves.toMatchObject({
      type: "handled",
      statePatch: { model: "ark/glm-5.2" },
      message: /将在下一轮原生 Runtime 请求中生效/,
    });
    expect(
      executePiRpcCommandMock.mock.calls.map(([, request]) => request.type),
    ).toEqual(["get_available_models"]);
  });

  it("advertises the managed Hermes runtime when its executable is installed", async () => {
    const script = join(
      testHome,
      "hermes-agent",
      "venv",
      "Scripts",
      "hermes.exe",
    );
    mkdirSync(join(testHome, "hermes-agent", "venv", "Scripts"), {
      recursive: true,
    });
    writeFileSync(script, "test");
    const { config, runtimes } = await loadModules();
    config.setConnectionConfig();

    expect(runtimes.listAgentRuntimes()).toContainEqual(
      expect.objectContaining({ id: "hermes-local", managed: "builtin" }),
    );
  });

  it("stores user runtime definitions without accepting embedded credentials", async () => {
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "codex-local",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: {
        executablePath: "codex",
        transport: "cli",
        timeoutMs: 10_000,
      },
    });

    expect(saved).toMatchObject({ id: "codex-local", managed: "user" });
    expect(runtimes.listAgentRuntimes()).toContainEqual(
      expect.objectContaining({ id: "codex-local" }),
    );
    expect(() =>
      runtimes.saveAgentRuntime({
        ...saved,
        managed: undefined as never,
        config: { apiKey: "must-not-be-stored" } as never,
      }),
    ).toThrow(/credentials/i);
  });

  it("stores a remote Gateway token separately from the runtime definition", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "hermes-gateway",
      name: "Hermes Gateway",
      kind: "hermes",
      location: "remote",
      enabled: true,
      config: {
        endpoint: "https://hermes.example/agents-one/v1",
        remoteGateway: { protocol: "agents-one-v1" },
        transport: "http",
        timeoutMs: 10_000,
      },
    });

    expect(runtimes.getAgentRuntimeCredentialStatus("hermes-gateway")).toEqual({
      required: true,
      configured: false,
    });
    runtimes.setAgentRuntimeBearerToken("hermes-gateway", "gateway-token");
    expect(runtimes.getAgentRuntimeCredentialStatus("hermes-gateway")).toEqual({
      required: true,
      configured: true,
    });
    expect(JSON.stringify(runtimes.listAgentRuntimes())).not.toContain(
      "gateway-token",
    );
  });

  it("persists a non-secret Connect device reference for layered diagnostics", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "opencode-paired",
      name: "OpenCode Paired",
      kind: "opencode",
      location: "remote",
      connectionProfile: "managed-connect",
      enabled: true,
      config: {
        endpoint: "https://connect.example.test",
        remoteGateway: { protocol: "agents-one-v1" },
        connect: {
          endpoint: "https://connect.example.test",
          runtimeId: "opencode-paired",
          deviceId: "device_123",
        },
        transport: "http",
      },
    });

    expect(
      runtimes
        .listAgentRuntimes()
        .find((runtime) => runtime.id === "opencode-paired")?.config.connect,
    ).toEqual({
      endpoint: "https://connect.example.test",
      runtimeId: "opencode-paired",
      deviceId: "device_123",
    });
    expect(JSON.stringify(runtimes.listAgentRuntimes())).not.toContain(
      "device-token",
    );
  });

  it("removes runtime filesystem paths before a run crosses the renderer boundary", async () => {
    const { runtimes } = await loadModules();
    const internal = {
      id: "run-path-private",
      runtimeId: "codex",
      status: "succeeded" as const,
      startedAt: 1,
      worktreeId: "worktree-opaque-run-path-private",
      worktreePath: join(testHome, "worktree"),
      artifacts: [
        {
          kind: "file" as const,
          label: "report.pdf",
          path: join(testHome, "report.pdf"),
        },
      ],
    };

    const rendererRun = runtimes.toRendererAgentRuntimeRun(internal);
    expect(rendererRun).toMatchObject({
      id: internal.id,
      worktreeId: "worktree-opaque-run-path-private",
      artifacts: [
        expect.objectContaining({
          id: "local-run-path-private-0",
          label: "report.pdf",
        }),
      ],
    });
    expect(JSON.stringify(rendererRun)).not.toContain(testHome);
    expect(rendererRun).not.toHaveProperty("worktreePath");
  });

  it("uses one protected token for an Agents One Remote Gateway v1 runtime", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          protocolVersion: "1.0",
          capabilities: {
            conversation: { stream: "sse", continuation: true },
            tasks: { start: true, get: true, cancel: true },
            artifacts: { upload: true, download: true },
            outboundWorkspaceGateway: {
              enabled: true,
              operations: ["list", "read", "write", "move", "delete"],
              maxOperationBytes: 262144,
              maxGrantSeconds: 1800,
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "family-relay",
        name: "家庭 Relay",
        kind: "pi",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "family-relay",
        "gateway-token-value",
      );

      await expect(
        runtimes.probeAgentRuntime("family-relay"),
      ).resolves.toMatchObject({
        state: "healthy",
        capabilities: expect.objectContaining({
          chat: true,
          taskDispatch: true,
          workspaceAccess: true,
        }),
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://relay.example/agents-one/v1/capabilities",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer gateway-token-value",
          }),
        }),
      );
      expect(JSON.stringify(runtimes.listAgentRuntimes())).not.toContain(
        "gateway-token-value",
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("dispatches a Gateway v1 run to its own remote agent instead of legacy Hermes", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "remote-run-hers",
          status: "succeeded",
          conversationId: "hers-conversation-1",
          sessionId: "hers-provider-session-1",
          output: "Hers 已收到并完成测试。",
          events: [
            {
              id: "evt-workspace-generic-failure",
              sequence: 1,
              type: "tool.failed",
              data: {
                tool: { name: "workspace_gateway" },
              },
            },
            {
              id: "evt-workspace-completed",
              sequence: 2,
              type: "workspace.completed",
              data: { summary: "工作区读写已完成。" },
            },
          ],
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-family",
        name: "Hers",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://family-relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken("hers-family", "hers-gateway-token");

      const run = await runtimes.startAgentRuntimeTask("hers-family", {
        prompt: "请只回复 Hers 已连接。",
        mode: "analysis",
        conversation: true,
      });
      expect(run).toMatchObject({
        runtimeId: "hers-family",
        status: "succeeded",
        sessionId: "hers-conversation-1",
        output: "Hers 已收到并完成测试。",
      });
      expect(run.events).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "error",
            summary: "工具 workspace_gateway",
          }),
        ]),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "https://family-relay.example/agents-one/v1/runs",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: "Bearer hers-gateway-token",
          }),
        }),
      );
      const requestBody = JSON.parse(
        String(fetchMock.mock.calls[0]?.[1]?.body),
      ) as {
        mode?: string;
        conversationId?: string;
        execution?: { timeoutSeconds?: number };
      };
      expect(requestBody.mode).toBe("conversation");
      expect(requestBody.conversationId).toMatch(
        /^conversation_[a-f0-9-]{36}$/,
      );
      expect(requestBody.execution?.timeoutSeconds).toBe(1800);
      for (let turn = 2; turn <= 4; turn += 1) {
        fetchMock.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              id: `remote-run-hers-${turn}`,
              status: "succeeded",
              conversationId: "hers-conversation-1",
              sessionId: "hers-provider-session-1",
              output: `answer-${turn}`,
            }),
            { status: 202, headers: { "content-type": "application/json" } },
          ),
        );
        const next = await runtimes.startAgentRuntimeTask("hers-family", {
          prompt: `follow up ${turn}`,
          mode: "analysis",
          conversation: true,
          sessionId: run.sessionId,
        });
        expect(next.sessionId).toBe("hers-conversation-1");
        const sent = JSON.parse(
          String(fetchMock.mock.calls[turn - 1]?.[1]?.body),
        );
        expect(sent.conversationId).toBe("hers-conversation-1");
      }
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("forwards full-access permission to a configured Agents One Gateway", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "remote-run-full-access",
          status: "succeeded",
          output: "已完成。",
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-full-access",
        name: "Hers",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://family-relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-full-access",
        "hers-gateway-token",
      );

      const run = await runtimes.startAgentRuntimeTask("hers-full-access", {
        prompt: "请清理 nul 文件。",
        mode: "full_access",
        fullAccessConfirmed: true,
      });

      expect(run).toMatchObject({
        runtimeId: "hers-full-access",
        status: "succeeded",
      });
      const requestBody = JSON.parse(
        String(fetchMock.mock.calls[0]?.[1]?.body),
      ) as { execution?: { permission?: string } };
      expect(requestBody.execution?.permission).toBe("write");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("keeps a long remote task timeout valid for Workspace Grant requests", async () => {
    const workspaceRequests: string[] = [];
    const workspaceServer = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const url = request.url || "";
        workspaceRequests.push(url);
        response.setHeader("Content-Type", "application/json");
        if (url.endsWith("/capabilities")) {
          response.end(
            JSON.stringify({
              capabilities: {
                outboundWorkspaceGateway: {
                  enabled: true,
                  operations: ["list", "read", "write", "move", "delete"],
                  maxGrantSeconds: 1800,
                },
              },
            }),
          );
          return;
        }
        if (url.endsWith("/workspace-grants")) {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            grantId?: string;
          };
          response.end(
            JSON.stringify({ accepted: true, grantId: body.grantId }),
          );
          return;
        }
        if (url.endsWith("/revoke")) {
          response.end(JSON.stringify({ accepted: true }));
          return;
        }
        response.statusCode = 404;
        response.end(JSON.stringify({ error: "missing" }));
      });
    });
    await new Promise<void>((resolve) =>
      workspaceServer.listen(0, "127.0.0.1", resolve),
    );
    const address = workspaceServer.address();
    if (typeof address !== "object" || !address) {
      await new Promise<void>((resolve) =>
        workspaceServer.close(() => resolve()),
      );
      throw new Error("Workspace test server did not start.");
    }
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "remote-run-long-timeout",
          status: "succeeded",
          output: '已完成。\nMEDIA: "result.png"',
          events: [
            {
              id: "evt-workspace-completed",
              sequence: 1,
              type: "workspace.completed",
              data: { summary: "工作区操作已完成。" },
            },
          ],
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-long-timeout",
        name: "Hers",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: `http://127.0.0.1:${address.port}/agents-one/v1`,
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          // The task timeout is intentionally longer than the Workspace
          // Gateway client's 60-second request ceiling.
          timeoutMs: 300_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-long-timeout",
        "hers-gateway-token",
      );

      await expect(
        runtimes.startAgentRuntimeTask("hers-long-timeout", {
          prompt: "请清理项目中的 nul 文件。",
          mode: "full_access",
          fullAccessConfirmed: true,
          workspace: testHome,
        }),
      ).resolves.toMatchObject({
        status: "succeeded",
        output: '已完成。\nMEDIA: "result.png"',
      });
      expect(
        workspaceRequests.some((url) => url.endsWith("/capabilities")),
      ).toBe(true);
      expect(
        workspaceRequests.some((url) => url.endsWith("/workspace-grants")),
      ).toBe(true);
    } finally {
      fetchMock.mockRestore();
      await new Promise<void>((resolve) =>
        workspaceServer.close(() => resolve()),
      );
    }
  });

  it("recovers a legacy remote final answer from a malformed reasoning event", async () => {
    const answer =
      "老大，删除被拒了：目标文件存在，但当前 Workspace Gateway 不允许 delete。";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "remote-run-legacy-answer",
          status: "failed",
          error: "Workspace operation failed",
          events: [
            {
              id: "evt-tool-delete",
              sequence: 1,
              type: "tool.completed",
              data: {
                tool: {
                  kind: "workspace",
                  name: "delete",
                  outputSummary: "operation_not_allowed:delete",
                },
              },
            },
            {
              id: "evt-legacy-answer",
              sequence: 2,
              type: "reasoning.summary",
              data: { text: answer },
            },
          ],
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-legacy-answer",
        name: "Hers",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://family-relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-legacy-answer",
        "hers-gateway-token",
      );

      const run = await runtimes.startAgentRuntimeTask("hers-legacy-answer", {
        prompt: "请删除 nul。",
        mode: "full_access",
        fullAccessConfirmed: true,
      });

      expect(run).toMatchObject({
        status: "failed",
        output: answer,
        error: "Workspace operation failed",
      });
      expect(run.events).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "progress", summary: answer }),
        ]),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "https://family-relay.example/agents-one/v1/runs",
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each(["plain", "diagnostic JSONL"])(
    "preserves the completed Gateway answer and independent reasoning with a %s snapshot",
    async (snapshot) => {
      const answer = "Hers 已完成分析。";
      const reasoning = Array.from(
        { length: 80 },
        (_, index) => `第 ${index + 1} 段：逐项核对任务上下文并保留推理细节。`,
      ).join("\n");
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "remote-run-hers-reasoning",
            status: "succeeded",
            output:
              snapshot === "plain"
                ? answer
                : JSON.stringify({ type: "result", result: "" }),
            events: [
              {
                id: "evt-hers-reasoning",
                sequence: 1,
                type: "reasoning.summary",
                data: { text: reasoning },
              },
              {
                id: "evt-hers-answer",
                sequence: 2,
                type: "assistant.completed",
                data: { text: answer },
              },
            ],
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        ),
      );
      try {
        const { runtimes } = await loadModules();
        runtimes.saveAgentRuntime({
          id: "hers-reasoning",
          name: "Hers",
          kind: "hermes",
          location: "remote",
          enabled: true,
          config: {
            endpoint: "https://family-relay.example/agents-one/v1",
            remoteGateway: { protocol: "agents-one-v1" },
            transport: "http",
            timeoutMs: 10_000,
          },
        });
        runtimes.setAgentRuntimeBearerToken("hers-reasoning", "hers-token");

        const run = await runtimes.startAgentRuntimeTask("hers-reasoning", {
          prompt: "请完整保留思考记录。",
          mode: "analysis",
          conversation: true,
        });

        expect(run).toMatchObject({ status: "succeeded", output: answer });
        expect(run.events).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: "progress",
              detail: reasoning,
            }),
          ]),
        );
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  it("accepts delivered media or artifacts without a workspace audit entry", async () => {
    const { runtimes } = await loadModules();

    expect(
      runtimes.hasRemoteDeliveredContent(
        'MEDIA:"C:\\Users\\tester\\Desktop\\test-chart.png"',
      ),
    ).toBe(true);
    expect(
      runtimes.hasRemoteDeliveredContent(undefined, [
        {
          id: "artifact-created",
          type: "artifact.created",
          createdAt: Date.now(),
        },
      ]),
    ).toBe(true);
    expect(runtimes.hasRemoteDeliveredContent("普通文本回复")).toBe(false);
  });

  it("accepts a valid collaboration proposal as a control outcome without workspace evidence", async () => {
    const { runtimes } = await loadModules();
    const proposal = [
      "需要由 Pi 执行、Claude Code 复核。",
      "<agents-one-collaboration-proposal>",
      '{"title":"冒烟测试","brief":"生成并复核测试文档","assignments":[{"role":"执行","runtimeId":"pi-local"},{"role":"复核","runtimeId":"claude-local"}]}',
      "</agents-one-collaboration-proposal>",
    ].join("\n");

    expect(
      runtimes.hasRemoteWorkspaceOutcome(proposal, undefined, undefined, [
        "pi-local",
        "claude-local",
      ]),
    ).toBe(true);
    expect(
      runtimes.hasRemoteWorkspaceOutcome(proposal, undefined, undefined, [
        "pi-local",
      ]),
    ).toBe(false);
    expect(
      runtimes.hasRemoteWorkspaceOutcome("普通文本回复", undefined, undefined, [
        "pi-local",
        "claude-local",
      ]),
    ).toBe(false);
  });

  it("uploads Gateway input attachments before dispatching the run", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : {};
        requests.push({ url, body });
        if (url.endsWith("/capabilities")) {
          return new Response(
            JSON.stringify({
              protocolVersion: "1.0",
              capabilities: {
                conversation: { stream: "sse" },
                tasks: { start: true, get: true, cancel: true },
                artifacts: { upload: true, download: true },
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/artifacts")) {
          return new Response(
            JSON.stringify({
              id: "artifact-brief",
              name: "brief.txt",
              mime: "text/plain",
              size: 5,
            }),
            { status: 201 },
          );
        }
        return new Response(
          JSON.stringify({
            id: "remote-run-with-attachment",
            status: "succeeded",
            output: "附件已读取。",
          }),
          { status: 202 },
        );
      });
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-attachments",
        name: "Hers-2",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-attachments",
        "attachment-token",
      );

      const run = await runtimes.startAgentRuntimeTask("hers-attachments", {
        prompt: "请读取附件。",
        mode: "analysis",
        attachments: [
          {
            id: "brief-1",
            kind: "text-file",
            name: "brief.txt",
            mime: "text/plain",
            size: 5,
            text: "hello",
          },
        ],
      });

      expect(run).toMatchObject({
        status: "succeeded",
        output: "附件已读取。",
        inputArtifacts: [
          expect.objectContaining({ name: "brief.txt", size: 5 }),
        ],
      });
      const runRequest = requests.find((request) =>
        request.url.endsWith("/runs"),
      );
      expect(runRequest?.body.input).toEqual(
        expect.objectContaining({ artifactIds: ["artifact-brief"] }),
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each([
    "shared",
    "private",
    "mismatch",
    "project",
    "private-project",
  ] as const)(
    "gates remote collaboration artifact staging for %s runs",
    async (scenario) => {
      vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", testHome);
      const bytes = Buffer.from("remote collaboration file");
      const hash = createHash("sha256").update(bytes).digest("hex");
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => {
          const url = String(input);
          if (url.endsWith("/runs"))
            return new Response(
              JSON.stringify({
                id: "remote-run",
                status: "succeeded",
                output: "done",
                artifacts: [
                  {
                    id: "remote-file",
                    name: "result.txt",
                    mime: "text/plain",
                    size: bytes.length,
                    sha256: scenario === "mismatch" ? "0".repeat(64) : hash,
                  },
                ],
              }),
              { status: 202 },
            );
          return new Response(
            JSON.stringify({
              id: "remote-file",
              name: "result.txt",
              mime: "text/plain",
              size: bytes.length,
              sha256: hash,
              contentBase64: bytes.toString("base64"),
            }),
            { status: 200 },
          );
        });
      try {
        const { runtimes } = await loadModules();
        runtimes.saveAgentRuntime({
          id: "remote-worker",
          name: "Remote worker",
          kind: "hermes",
          location: "remote",
          enabled: true,
          config: {
            endpoint: "https://relay.example/agents-one/v1",
            remoteGateway: { protocol: "agents-one-v1" },
            timeoutMs: 10_000,
          },
        });
        runtimes.setAgentRuntimeBearerToken(
          "remote-worker",
          "test-gateway-token",
        );
        const { saveTaskCollaboration, updateTaskCollaborationExecution } =
          await import("../src/main/task-collaboration-store");
        const projectRoot = join(testHome, "project");
        let projectWorkspaceId: string | undefined;
        if (scenario === "project" || scenario === "private-project") {
          mkdirSync(projectRoot);
          writeFileSync(join(projectRoot, "existing.txt"), "untouched");
          const { registerProjectFolder } =
            await import("../src/main/project-folders");
          projectWorkspaceId = registerProjectFolder(projectRoot)?.id;
          expect(projectWorkspaceId).toBeTruthy();
        }
        saveTaskCollaboration({
          ...(projectWorkspaceId ? { projectWorkspaceId } : {}),
          taskId: "remote-test",
          title: "Remote test",
          taskMode: "collaboration",
          assignments: [
            { id: "work", role: "实施", runtimeId: "remote-worker" },
          ],
        });
        updateTaskCollaborationExecution({
          taskId: "remote-test",
          execution: {
            status: "running",
            roleRuns: [
              {
                assignmentId: "work",
                role: "实施",
                runtimeId: "remote-worker",
                status: "running",
              },
            ],
            activeAssignmentId: "work",
            updatedAt: Date.now(),
            ...(scenario === "private" || scenario === "private-project"
              ? {
                  interventions: [
                    {
                      id: "private-turn",
                      assignmentId: "work",
                      content: "private",
                      visibility: "role",
                      createdAt: Date.now(),
                    },
                  ],
                }
              : {}),
          },
        });
        const run = await runtimes.startAgentRuntimeTask("remote-worker", {
          prompt: "create file",
          mode: "safe_write",
          collaborationContext: {
            taskId: "remote-test",
            assignmentId: "work",
            ...(scenario === "private" || scenario === "private-project"
              ? { interventionId: "private-turn" }
              : {}),
          },
        });
        const artifact = run.artifacts?.[0];
        const root = join(
          testHome,
          "data",
          "profiles",
          "default",
          "desktop",
          "collaboration-workspaces",
          createHash("sha256").update("remote-test").digest("hex"),
        );
        if (scenario === "shared" || scenario === "project") {
          expect(artifact).toMatchObject({
            kind: "file",
            sha256: hash,
            relativePath: expect.any(String),
          });
          expect(
            readFileSync(
              join(
                scenario === "project" ? projectRoot : root,
                artifact!.relativePath!,
              ),
            ),
          ).toEqual(bytes);
          if (scenario === "project")
            expect(
              readFileSync(join(projectRoot, "existing.txt"), "utf8"),
            ).toBe("untouched");
          const safe = runtimes.toRendererAgentRuntimeRun(run);
          expect(safe?.artifacts?.[0]?.relativePath).toBe(
            artifact?.relativePath,
          );
        } else {
          expect(artifact?.relativePath).toBeUndefined();
          expect(existsSync(join(root, ".remote-deliveries"))).toBe(false);
          if (scenario === "private-project") {
            expect(existsSync(join(projectRoot, ".remote-deliveries"))).toBe(
              false,
            );
            expect(
              readFileSync(join(projectRoot, "existing.txt"), "utf8"),
            ).toBe("untouched");
          }
          if (artifact?.path) rmSync(artifact.path, { force: true });
          if (scenario === "mismatch")
            expect(artifact?.unavailableReason).toContain("SHA-256 校验失败");
        }
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  it("hydrates a completed Gateway artifact in the main process", async () => {
    const bytes = Buffer.from("remote chart bytes");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "run-with-output-artifact",
            status: "succeeded",
            output:
              "图表已生成。artifact.created id: artifact-chart name: test-chart.png mime: image/png size: " +
              `${bytes.length} sha256: ${sha256}`,
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "artifact-chart",
            name: "test-chart.png",
            mime: "image/png",
            size: bytes.length,
            sha256,
            contentBase64: bytes.toString("base64"),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-artifact-output",
        name: "Hers-2 artifact",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-artifact-output",
        "artifact-output-token",
      );

      const run = await runtimes.startAgentRuntimeTask("hers-artifact-output", {
        prompt: "生成图表。",
        mode: "analysis",
      });
      const artifact = run.artifacts?.[0];
      expect(run.status).toBe("succeeded");
      expect(artifact).toMatchObject({
        id: "artifact-chart",
        label: "test-chart.png",
        mime: "image/png",
        size: bytes.length,
        sha256,
        path: expect.any(String),
      });
      expect(existsSync(artifact?.path || "")).toBe(true);
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        "https://relay.example/agents-one/v1/runs",
        "https://relay.example/agents-one/v1/artifacts/artifact-chart",
      ]);
      if (artifact?.path) rmSync(artifact.path, { force: true });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("keeps a successful Gateway run successful when an artifact retry later succeeds", async () => {
    const bytes = Buffer.from("retried artifact bytes");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "run-artifact-retry",
            status: "succeeded",
            output: "远程产物已生成。",
            artifacts: [
              {
                id: "artifact-retry",
                name: "retry.txt",
                mime: "text/plain",
                size: bytes.length,
                sha256,
              },
            ],
          }),
          { status: 202 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "not ready" }), { status: 404 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "artifact-retry",
            name: "retry.txt",
            mime: "text/plain",
            size: bytes.length,
            sha256,
            contentBase64: bytes.toString("base64"),
          }),
          { status: 200 },
        ),
      );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-artifact-retry",
        name: "Hers artifact retry",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-artifact-retry",
        "artifact-retry-token",
      );
      const run = await runtimes.startAgentRuntimeTask("hers-artifact-retry", {
        prompt: "生成一个可下载文件。",
        mode: "analysis",
      });
      expect(run).toMatchObject({ status: "succeeded" });
      expect(run.artifacts?.[0]).toMatchObject({
        id: "artifact-retry",
        unavailableReason: expect.stringContaining("下载失败"),
      });

      const retried = await runtimes.retryAgentRuntimeArtifact(
        run.id,
        "artifact-retry",
      );
      expect(retried).toMatchObject({ status: "succeeded" });
      expect(retried?.artifacts?.[0]).toMatchObject({
        id: "artifact-retry",
        path: expect.any(String),
      });
      expect(retried?.artifacts?.[0]?.unavailableReason).toBeUndefined();
      const path = retried?.artifacts?.[0]?.path;
      expect(existsSync(path || "")).toBe(true);
      if (path) rmSync(path, { force: true });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("keeps a Gateway run active until a cancellation is confirmed by polling", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-cancel", status: "running" }),
          {
            status: 202,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-cancel", status: "cancelling" }),
          { status: 202 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-cancel", status: "cancelled" }),
          { status: 200 },
        ),
      );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-cancel-confirmation",
        name: "Hers cancellation confirmation",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-cancel-confirmation",
        "cancel-confirmation-token",
      );
      const run = await runtimes.startAgentRuntimeTask(
        "hers-cancel-confirmation",
        { prompt: "Start a cancellable task.", mode: "analysis" },
      );

      await expect(runtimes.cancelAgentRuntimeTask(run.id)).resolves.toBe(
        false,
      );
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "running",
        events: expect.arrayContaining([
          expect.objectContaining({
            summary: expect.stringContaining("正在确认远端运行"),
          }),
        ]),
      });

      await vi.advanceTimersByTimeAsync(1_000);
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "cancelled",
      });
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        "https://relay.example/agents-one/v1/runs",
        "https://relay.example/agents-one/v1/runs/remote-cancel/cancel",
        "https://relay.example/agents-one/v1/runs/remote-cancel",
      ]);
    } finally {
      fetchMock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("distinguishes pending Gateway cancellation acknowledgement from an unconfirmed transport failure", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "mobile-remote-run", status: "running" }),
          { status: 202 },
        ),
      )
      .mockRejectedValueOnce(Error("Synthetic cancellation connection lost"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "mobile-remote-run", status: "cancelling" }),
          { status: 202 },
        ),
      );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "mobile-cancellation-evidence",
        name: "Mobile cancellation evidence",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "mobile-cancellation-evidence",
        "synthetic-cancellation-token",
      );
      const run = await runtimes.startAgentRuntimeTask(
        "mobile-cancellation-evidence",
        { prompt: "Synthetic mobile task", mode: "analysis" },
      );
      await expect(
        runtimes.requestAgentRuntimeTaskCancellation(run.id),
      ).resolves.toMatchObject({
        accepted: false,
        uncertain: true,
        run: { id: run.id, status: "running" },
      });
      await expect(
        runtimes.requestAgentRuntimeTaskCancellation(run.id),
      ).resolves.toMatchObject({
        accepted: true,
        run: { id: run.id, status: "running" },
      });
      await expect(
        runtimes.requestAgentRuntimeTaskCancellation("missing-native-run"),
      ).resolves.toEqual({ accepted: false, run: null });
    } finally {
      fetchMock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not mark a Gateway timeout terminal until remote cancellation is confirmed", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-timeout", status: "running" }),
          {
            status: 202,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-timeout", status: "cancelling" }),
          { status: 202 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "remote-timeout", status: "cancelled" }),
          { status: 200 },
        ),
      );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-timeout-confirmation",
        name: "Hers timeout confirmation",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken(
        "hers-timeout-confirmation",
        "timeout-confirmation-token",
      );
      const run = await runtimes.startAgentRuntimeTask(
        "hers-timeout-confirmation",
        {
          prompt: "Start a task that will time out.",
          mode: "analysis",
          timeoutMs: 1_000,
        },
      );

      await vi.advanceTimersByTimeAsync(1_000);
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "running",
      });

      await vi.advanceTimersByTimeAsync(1_000);
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "timed_out",
        error: expect.stringContaining("远端终态已确认"),
      });
    } finally {
      fetchMock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps a Gateway v1 conversation usable without a local workspace grant", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "remote-run-hers-project",
          status: "succeeded",
          conversationId: "hers-conversation-project",
          output: "Hers 普通对话已继续。",
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "hers-project",
        name: "Hers",
        kind: "hermes",
        location: "remote",
        enabled: true,
        config: {
          endpoint: "https://family-relay.example/agents-one/v1",
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 10_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken("hers-project", "hers-project-token");

      await expect(
        runtimes.startAgentRuntimeTask("hers-project", {
          prompt: "你好，请确认连接。",
          mode: "analysis",
          sessionId: "hers-existing-conversation",
          timeoutMs: 10_000,
        }),
      ).resolves.toMatchObject({
        runtimeId: "hers-project",
        status: "succeeded",
        sessionId: "hers-conversation-project",
        output: "Hers 普通对话已继续。",
      });

      const request = fetchMock.mock.calls[0]?.[1];
      const body = JSON.parse(String(request?.body)) as {
        conversationId?: string;
        input?: { text?: string; workspaceRef?: string };
        execution?: { permission?: string };
      };
      expect(body.conversationId).toBe("hers-existing-conversation");
      expect(body.input?.workspaceRef).toBeUndefined();
      expect(body.input?.text).toContain("你好，请确认连接。");
      expect(body.input?.text).toContain("当前权限：只读");
      expect(body.execution?.permission).toBe("read");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("rejects a task workspace that was not selected by the user or registered", async () => {
    const { runtimes } = await loadModules();
    const unapproved = mkdtempSync(join(tmpdir(), "agents-one-unapproved-"));
    try {
      runtimes.saveAgentRuntime({
        id: "codex-workspace-auth",
        name: "Codex",
        kind: "codex",
        location: "local",
        enabled: true,
        config: { executablePath: "codex", transport: "cli" },
      });

      await expect(
        runtimes.startAgentRuntimeTask("codex-workspace-auth", {
          prompt: "读取项目。",
          mode: "analysis",
          workspace: unapproved,
        }),
      ).rejects.toThrow(/selected through the desktop file chooser/i);
      expect(startCodexProcessMock).not.toHaveBeenCalled();
    } finally {
      rmSync(unapproved, { recursive: true, force: true });
    }
  });

  it("claims the original saved turn before CLI dispatch and starts only one competing request", async () => {
    const { runtimes } = await loadModules();
    const store = await import("../src/main/runtime-conversation-store");
    runtimes.saveAgentRuntime({
      id: "codex-desktop-claim",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    const saved = store.saveRuntimeConversation({
      id: "desktop-claim",
      title: "Original",
      runtimeId: "codex-desktop-claim",
      runtimeName: "Codex",
      runtimeKind: "codex",
      runtimeLocation: "local",
      messages: [
        {
          id: "user-claim",
          role: "user",
          content: "Continue",
          createdAt: 1000,
        },
      ],
    });
    startCodexProcessMock.mockImplementation(async () => {
      const original = store.getRuntimeConversation(saved.id)!;
      expect(original.activeRuntimeRunId).toMatch(/^run-/);
      expect(original.revision).toBe("2");
      expect(original.messages).toHaveLength(1);
      return {
        cancel: vi.fn(async () => undefined),
        inputArtifacts: [],
        completion: Promise.resolve({
          output: "done",
          artifacts: [],
          inputArtifacts: [],
        }),
      };
    });
    const input = {
      prompt: "Continue",
      mode: "analysis" as const,
      conversationContext: { id: saved.id, expectedRevision: saved.revision! },
    };
    const results = await Promise.allSettled([
      runtimes.startAgentRuntimeTask(saved.runtimeId, input),
      runtimes.startAgentRuntimeTask(saved.runtimeId, input),
    ]);
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.find((item) => item.status === "rejected")).toMatchObject({
      reason: { message: "revision_conflict" },
    });
    expect(results.find((item) => item.status === "fulfilled")).toMatchObject({
      value: { conversationRevision: "2" },
    });
    expect(startCodexProcessMock).toHaveBeenCalledTimes(1);
  });

  it("persists the original user message and native Run identity before launching the Adapter", async () => {
    const { runtimes } = await loadModules();
    const store = await import("../src/main/runtime-conversation-store");
    runtimes.saveAgentRuntime({
      id: "codex-persist-first",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    let preparedId = "";
    startCodexProcessMock.mockImplementation(async () => {
      // Read through the original on-disk store, not the callback's in-memory value.
      expect(store.getRuntimeConversation("persist-first")).toMatchObject({
        activeRuntimeRunId: preparedId,
        messages: [
          { id: `${preparedId}-user`, role: "user", content: "Continue task" },
        ],
      });
      expect(preparedId).toMatch(/^run-/);
      return {
        cancel: vi.fn(async () => undefined),
        inputArtifacts: [],
        completion: Promise.resolve({
          output: "done",
          artifacts: [],
          inputArtifacts: [],
        }),
      };
    });
    const run = await runtimes.startAgentRuntimeTask(
      "codex-persist-first",
      { prompt: "Continue task", mode: "analysis" },
      {
        persistBeforeDispatch: async (prepared) => {
          preparedId = prepared.id;
          expect(startCodexProcessMock).not.toHaveBeenCalled();
          await Promise.resolve();
          store.saveRuntimeConversation({
            id: "persist-first",
            title: "Persist first",
            runtimeId: prepared.runtimeId,
            runtimeName: "Codex",
            runtimeKind: "codex",
            runtimeLocation: "local",
            activeRuntimeRunId: prepared.id,
            messages: [
              {
                id: `${prepared.id}-user`,
                role: "user",
                content: "Continue task",
                createdAt: prepared.startedAt,
              },
            ],
          });
          // Trusted callers still receive a detached snapshot, not mutable registry state.
          Object.assign(prepared, { id: "modified-snapshot" });
        },
      },
    );
    expect(run.id).toBe(preparedId);
    expect(startCodexProcessMock).toHaveBeenCalledTimes(1);
  });

  it("does not launch or register a CLI Run when its persistence barrier fails", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "codex-persistence-failure",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    await expect(
      runtimes.startAgentRuntimeTask(
        "codex-persistence-failure",
        { prompt: "Must not dispatch" },
        {
          persistBeforeDispatch: () => {
            throw new Error("Synthetic storage failure");
          },
        },
      ),
    ).rejects.toThrow("Synthetic storage failure");
    await expect(
      runtimes.startAgentRuntimeTask(
        "codex-persistence-failure",
        { prompt: "Must not dispatch" },
        {
          persistBeforeDispatch: async () => {
            await Promise.resolve();
            throw new Error("Synthetic async storage failure");
          },
        },
      ),
    ).rejects.toThrow("Synthetic async storage failure");
    expect(startCodexProcessMock).not.toHaveBeenCalled();
    expect(runtimes.activeAgentRuntimeTaskCount()).toBe(0);
  });

  it("does not create a remote workspace Grant or send HTTP when pre-dispatch persistence fails", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "remote-persistence-failure",
      name: "Remote",
      kind: "hermes",
      location: "remote",
      enabled: true,
      config: {
        endpoint: "https://synthetic.example/agents-one/v1",
        remoteGateway: { protocol: "agents-one-v1" },
        transport: "http",
      },
    });
    runtimes.setAgentRuntimeBearerToken(
      "remote-persistence-failure",
      "synthetic-token",
    );
    const fetchMock = vi.spyOn(globalThis, "fetch");
    try {
      await expect(
        runtimes.startAgentRuntimeTask(
          "remote-persistence-failure",
          {
            prompt: "Must not dispatch",
            workspace: testHome,
            mode: "analysis",
          },
          {
            persistBeforeDispatch: () => {
              throw new Error("Synthetic storage failure");
            },
          },
        ),
      ).rejects.toThrow("Synthetic storage failure");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(runtimes.activeAgentRuntimeTaskCount()).toBe(0);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("rejects unconfirmed full access before creating durable intent", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "codex-validation-first",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    const persistBeforeDispatch = vi.fn();
    await expect(
      runtimes.startAgentRuntimeTask(
        "codex-validation-first",
        { prompt: "Must not dispatch", mode: "full_access" },
        { persistBeforeDispatch },
      ),
    ).rejects.toThrow(/explicit confirmation/i);
    expect(persistBeforeDispatch).not.toHaveBeenCalled();
    expect(startCodexProcessMock).not.toHaveBeenCalled();
    expect(runtimes.activeAgentRuntimeTaskCount()).toBe(0);
  });

  it("passes mobile inspection only through Main options and rejects other runtimes or modes before admission", async () => {
    const { runtimes } = await loadModules();
    for (const kind of ["codex", "pi"] as const)
      runtimes.saveAgentRuntime({
        id: `inspect-${kind}`,
        name: kind,
        kind,
        location: "local",
        enabled: true,
        config: { executablePath: kind, transport: "cli" },
      });
    const persistBeforeDispatch = vi.fn();
    runtimes.saveAgentRuntime({
      id: "inspect-gateway",
      name: "Remote Codex",
      kind: "codex",
      location: "remote",
      enabled: true,
      config: {
        endpoint: "https://gateway.example",
        agentTransport: "gateway-v1",
      },
    });
    await expect(
      runtimes.startAgentRuntimeTask(
        "inspect-gateway",
        { prompt: "Inspect", mode: "analysis" },
        { codexMobileInspection: true, persistBeforeDispatch },
      ),
    ).rejects.toThrow("Codex analysis executor");
    for (const [id, mode] of [
      ["inspect-pi", "analysis"],
      ["inspect-codex", "safe_write"],
      ["inspect-codex", "full_access"],
    ] as const)
      await expect(
        runtimes.startAgentRuntimeTask(
          id,
          { prompt: "Inspect", mode },
          { codexMobileInspection: true, persistBeforeDispatch },
        ),
      ).rejects.toThrow("Codex analysis executor");
    expect(persistBeforeDispatch).not.toHaveBeenCalled();
    expect(startCodexProcessMock).not.toHaveBeenCalled();
    expect(runtimes.activeAgentRuntimeTaskCount()).toBe(0);
    const projectGuard = vi.fn();
    await expect(
      runtimes.startAgentRuntimeTask(
        "inspect-codex",
        { prompt: "Inspect", mode: "analysis" },
        { codexMobileProjectGuard: projectGuard, persistBeforeDispatch },
      ),
    ).rejects.toThrow("requires mobile inspection");
    const configurationGuard = vi.fn();
    await expect(
      runtimes.startAgentRuntimeTask(
        "inspect-codex",
        { prompt: "Inspect", mode: "analysis" },
        {
          codexMobileConfigurationGuard: configurationGuard,
          persistBeforeDispatch,
        },
      ),
    ).rejects.toThrow("requires mobile inspection");
    startCodexProcessMock.mockResolvedValue({
      cancel: vi.fn(),
      inputArtifacts: [],
      completion: Promise.resolve({
        output: "done",
        artifacts: [],
        inputArtifacts: [],
      }),
    });
    await runtimes.startAgentRuntimeTask(
      "inspect-codex",
      { prompt: "Inspect", mode: "analysis" },
      { codexMobileInspection: true, persistBeforeDispatch },
    );
    expect(persistBeforeDispatch).toHaveBeenCalledTimes(1);
    expect(startCodexProcessMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ mode: "analysis" }),
      expect.any(Function),
      { mobileInspection: true },
    );
    await runtimes.startAgentRuntimeTask(
      "inspect-codex",
      { prompt: "Inspect", mode: "analysis" },
      {
        codexMobileInspection: true,
        codexMobileProjectGuard: projectGuard,
        codexMobileConfigurationGuard: configurationGuard,
        persistBeforeDispatch,
      },
    );
    expect(startCodexProcessMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ mode: "analysis" }),
      expect.any(Function),
      {
        mobileInspection: true,
        projectInspectionGuard: projectGuard,
        configurationGuard,
      },
    );
  });

  it("passes the allocated Run to the controlled writer only after fixed-project Main admission", async () => {
    const { runtimes } = await loadModules();
    const projects = await import("../src/main/project-folders");
    const project = projects.registerProjectFolder(testHome)!;
    runtimes.saveAgentRuntime({
      id: "write-codex",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    const persistBeforeDispatch = vi.fn(),
      projectGuard = vi.fn(),
      configurationGuard = vi.fn();
    const options = {
      codexMobileProjectWrite: true as const,
      codexMobileProjectWriteWorkerHash: "d".repeat(64),
      codexMobileProjectGuard: projectGuard,
      codexMobileConfigurationGuard: configurationGuard,
      persistBeforeDispatch,
    };
    for (const input of [
      { prompt: "Write", mode: "analysis" as const, workspaceId: project.id },
      { prompt: "Write", mode: "safe_write" as const },
    ])
      await expect(
        runtimes.startAgentRuntimeTask("write-codex", input, options),
      ).rejects.toThrow("fixed-project executor");
    await expect(
      runtimes.startAgentRuntimeTask(
        "write-codex",
        { prompt: "Write", mode: "safe_write", workspaceId: project.id },
        { ...options, codexMobileConfigurationGuard: undefined },
      ),
    ).rejects.toThrow("fixed-project executor");
    expect(persistBeforeDispatch).not.toHaveBeenCalled();
    expect(startCodexProcessMock).not.toHaveBeenCalled();
    startCodexProcessMock.mockResolvedValue({
      cancel: vi.fn(),
      inputArtifacts: [],
      completion: Promise.resolve({
        output: "done",
        artifacts: [],
        inputArtifacts: [],
      }),
    });
    const run = await runtimes.startAgentRuntimeTask(
      "write-codex",
      { prompt: "Write", mode: "safe_write", workspaceId: project.id },
      options,
    );
    const dispatched = startCodexProcessMock.mock.calls[0][3];
    expect(dispatched.projectWrite.runId).toBe(run.id);
    expect(persistBeforeDispatch.mock.calls[0][0].id).toBe(run.id);
    expect(persistBeforeDispatch.mock.invocationCallOrder[0]).toBeLessThan(
      startCodexProcessMock.mock.invocationCallOrder[0],
    );
    expect(dispatched.projectWrite.workerPath).toMatch(
      /project-text-write-worker\.cjs$/,
    );
    expect(dispatched.projectWrite.assertWritesAllowed).toBeTypeOf("function");
    expect(dispatched.mobileInspection).toBeUndefined();
    expect(dispatched.projectInspectionGuard).toBeTypeOf("function");
    expect(() => dispatched.projectInspectionGuard()).toThrow(
      "no longer active",
    );
    expect(dispatched.configurationGuard).toBe(configurationGuard);
  });

  it("revokes the Run writer while Native is preparing and closes a late process before terminal cancellation", async () => {
    const { runtimes } = await loadModules();
    const projects = await import("../src/main/project-folders");
    const project = projects.registerProjectFolder(testHome)!;
    runtimes.saveAgentRuntime({
      id: "write-preparing-codex",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    let runId = "",
      startedOptions!: { projectInspectionGuard(): void },
      release!: (value: unknown) => void;
    const preparing = new Promise((resolve) => {
      release = resolve;
    });
    startCodexProcessMock.mockImplementation(
      (_config, _input, _output, options) => {
        startedOptions = options;
        return preparing;
      },
    );
    const projectGuard = vi.fn();
    const starting = runtimes.startAgentRuntimeTask(
      "write-preparing-codex",
      { prompt: "Write", mode: "safe_write", workspaceId: project.id },
      {
        codexMobileProjectWrite: true,
        codexMobileProjectWriteWorkerHash: "d".repeat(64),
        codexMobileProjectGuard: projectGuard,
        codexMobileConfigurationGuard: () => undefined,
        persistBeforeDispatch: (run) => {
          runId = run.id;
        },
      },
    );
    expect(runId).toMatch(/^run-/);
    await vi.waitFor(() => expect(startedOptions).toBeDefined());
    startedOptions.projectInspectionGuard();
    expect(projectGuard).toHaveBeenCalledOnce();
    await runtimes.requestAgentRuntimeTaskCancellation(runId);
    expect((await runtimes.getAgentRuntimeRun(runId))?.status).toBe("running");
    expect(() => startedOptions.projectInspectionGuard()).toThrow(
      "no longer active",
    );
    const cancel = vi.fn(async () => undefined);
    const confirmedArtifact = {
      id: "confirmed-write-before-cancel",
      kind: "file",
      label: "result.txt",
      content: "confirmed-before-cancel",
    };
    release({
      cancel,
      inputArtifacts: [],
      completion: Promise.resolve({
        output: "cancelled",
        artifacts: [confirmedArtifact],
        inputArtifacts: [],
      }),
    });
    const terminal = await starting;
    expect(cancel).toHaveBeenCalledOnce();
    expect(terminal.status).toBe("cancelled");
    expect(terminal.artifacts).toEqual([confirmedArtifact]);
    expect((await runtimes.getAgentRuntimeRun(runId))?.status).toBe(
      "cancelled",
    );
  });

  it("resolves a Runtime workspace from a registered opaque project id", async () => {
    const { runtimes } = await loadModules();
    const projects = await import("../src/main/project-folders");
    const registered = projects.registerProjectFolder(testHome);
    runtimes.saveAgentRuntime({
      id: "codex-workspace-id",
      name: "Codex",
      kind: "codex",
      location: "local",
      enabled: true,
      config: { executablePath: "codex", transport: "cli" },
    });
    startCodexProcessMock.mockResolvedValue({
      cancel: vi.fn(async () => undefined),
      completion: Promise.resolve({ output: "done", artifacts: [] }),
    });

    await runtimes.startAgentRuntimeTask("codex-workspace-id", {
      prompt: "读取项目。",
      mode: "analysis",
      workspaceId: registered!.id,
    });

    expect(startCodexProcessMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workspace:
          process.platform === "win32" ? testHome.toLowerCase() : testHome,
        workspaceId: registered!.id,
      }),
      expect.any(Function),
    );
  });

  it("bounds a remote workspace Grant lifetime by task, desktop, and Relay limits", async () => {
    const { runtimes } = await loadModules();
    const now = 1_700_000_000_000;

    expect(runtimes.workspaceGrantExpiresAt(10_000, 1_800, now)).toBe(
      now + 10_000,
    );
    expect(runtimes.workspaceGrantExpiresAt(3_600_000, 60, now)).toBe(
      now + 60_000,
    );
    expect(runtimes.workspaceGrantExpiresAt(3_600_000, undefined, now)).toBe(
      now + 3_600_000,
    );
  });

  it("probes a new Runtime draft without saving it to the registry", async () => {
    const { runtimes } = await loadModules();
    probePiRuntimeMock.mockResolvedValue({
      healthy: true,
      workspaceAccess: true,
      message: "Pi ready",
    });

    await expect(
      runtimes.probeAgentRuntimeDraft({
        id: "pi-draft",
        name: "Pi Draft",
        kind: "pi",
        location: "local",
        enabled: true,
        config: {
          executablePath: "pi",
          transport: "cli",
          timeoutMs: 10_000,
        },
      }),
    ).resolves.toMatchObject({
      runtimeId: "pi-draft",
      state: "healthy",
      message: "Pi ready",
    });

    expect(runtimes.listAgentRuntimes()).not.toContainEqual(
      expect.objectContaining({ id: "pi-draft" }),
    );
  });

  it("keeps the reserved Hermes id protected even when it is not installed", async () => {
    const { runtimes } = await loadModules();

    expect(() => runtimes.removeAgentRuntime("hermes-local")).toThrow(
      /cannot be removed/i,
    );
    expect(runtimes.listAgentRuntimes()).not.toContainEqual(
      expect.objectContaining({ id: "hermes-local" }),
    );
  });

  // @lat: [[main-process#Main Process#One session resume reconciliation#Runtime avatar size acceptance]]
  it("persists valid avatar data beyond the former length limit without changing runtime config", async () => {
    const { runtimes } = await loadModules();
    const avatar = "data:image/png;base64," + "A".repeat(1200000);
    const saved = runtimes.saveAgentRuntime({
      id: "one-large-avatar",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      config: { agentTransport: "local-sdk", model: "keep-model" },
    });
    runtimes.saveAgentRuntimeAppearance(saved.id, { avatar });
    expect(
      runtimes.listAgentRuntimes().find((r) => r.id === saved.id),
    ).toMatchObject({ avatar, config: { model: "keep-model" } });
    expect(() =>
      runtimes.saveAgentRuntimeAppearance(saved.id, {
        avatar: "data:text/html;base64,AAAA",
      }),
    ).toThrow();
  });

  // @lat: [[main-process#App Lifecycle#Notification-area tray and quick task composer#Task completion toast]]
  it("emits one presentation-only event when a Runtime task succeeds", async () => {
    const { runtimes } = await loadModules();
    const avatar = "data:image/png;base64,YXZhdGFy";
    runtimes.saveAgentRuntime({
      id: "codex-completion-notice",
      name: "代码助手",
      avatar,
      kind: "codex",
      location: "local",
      enabled: true,
      config: {
        executablePath: "codex",
        transport: "cli",
        workspace: testHome,
        timeoutMs: 10_000,
      },
    });
    runtimes.saveAgentRuntimeAppearance("codex-completion-notice", { avatar });
    startCodexProcessMock.mockResolvedValueOnce({
      inputArtifacts: [],
      cancel: vi.fn(),
      completion: Promise.resolve({
        output: "done",
        inputArtifacts: [],
        artifacts: [],
      }),
    });
    const finished = vi.fn();
    const dispose = runtimes.onAgentRuntimeRunFinished(finished);

    try {
      const run = await runtimes.startAgentRuntimeTask(
        "codex-completion-notice",
        {
          prompt: "  整理\n本周项目进展  ",
          profile: "work",
          mode: "analysis",
          workspace: testHome,
        },
      );

      await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce());
      expect(finished).toHaveBeenCalledWith({
        runId: run.id,
        runtimeId: "codex-completion-notice",
        runtimeName: "代码助手",
        runtimeKind: "codex",
        runtimeLocation: "local",
        runtimeAvatar: avatar,
        title: "整理 本周项目进展",
        profile: "work",
        status: "succeeded",
        completedAt: expect.any(Number),
      });
    } finally {
      dispose();
    }
  });

  it("preserves structured Codex tool evidence for the native renderer", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "codex-structured",
      name: "Codex structured",
      kind: "codex",
      location: "local",
      enabled: true,
      config: {
        executablePath: "codex",
        transport: "cli",
        workspace: testHome,
        timeoutMs: 10_000,
      },
    });
    startCodexProcessMock.mockImplementationOnce((_config, _task, onOutput) => {
      onOutput(
        [
          JSON.stringify({
            type: "thread.started",
            model: "gpt-5.2-codex",
            provider: "openai",
            context_window: 400_000,
          }),
          JSON.stringify({
            type: "item.started",
            item: {
              type: "command_execution",
              id: "codex-call-1",
              command: "node --version",
            },
          }),
          JSON.stringify({
            type: "item.completed",
            item: {
              type: "command_execution",
              id: "codex-call-1",
              output: "v20.17.0",
            },
          }),
          JSON.stringify({
            type: "turn.completed",
            usage: {
              input_tokens: 1_240,
              output_tokens: 320,
              total_tokens: 1_560,
              context_used: 8_400,
              context_window: 400_000,
            },
          }),
        ].join("\n") + "\n",
      );
      return Promise.resolve({
        inputArtifacts: [],
        cancel: vi.fn(),
        completion: Promise.resolve({
          output: "done",
          inputArtifacts: [],
          artifacts: [],
        }),
      });
    });

    const run = await runtimes.startAgentRuntimeTask("codex-structured", {
      prompt: "Check the Node version.",
      mode: "analysis",
      workspace: testHome,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const completed = await runtimes.getAgentRuntimeRun(run.id);
    expect(completed).toMatchObject({
      model: {
        provider: "openai",
        id: "gpt-5.2-codex",
        contextWindowTokens: 400_000,
      },
      usage: {
        inputTokens: 1_240,
        outputTokens: 320,
        totalTokens: 1_560,
        contextUsedTokens: 8_400,
        contextWindowTokens: 400_000,
      },
    });
    expect(completed?.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool_call",
          tool: expect.objectContaining({
            name: "Terminal",
            kind: "terminal",
            callId: "codex-call-1",
            inputSummary: expect.stringContaining("node --version"),
          }),
        }),
        expect.objectContaining({
          type: "tool_result",
          tool: expect.objectContaining({
            name: "Terminal",
            callId: "codex-call-1",
            outputSummary: "v20.17.0",
          }),
          detail: "v20.17.0",
        }),
      ]),
    );
  });

  it("probes, runs, archives artifacts, and cancels a local Claude Code runtime", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "claude-local",
      name: "Claude Code local",
      kind: "claude-code",
      location: "local",
      enabled: true,
      config: {
        executablePath: "D:\\portable-node\\claude.cmd",
        transport: "cli",
        workspace: testHome,
        timeoutMs: 10_000,
      },
    });
    probeClaudeCodeRuntimeMock.mockResolvedValue({
      healthy: true,
      workspaceAccess: true,
      message: "2.1.185 (Claude Code)",
    });
    await expect(
      runtimes.probeAgentRuntime("claude-local"),
    ).resolves.toMatchObject({
      state: "healthy",
      capabilities: expect.objectContaining({
        taskDispatch: true,
        cancellation: true,
        artifacts: true,
        workspaceAccess: true,
      }),
      message: "2.1.185 (Claude Code)",
    });

    let resolveCompletion!: (value: {
      output: string;
      worktreePath?: string;
      diffSummary?: string;
      artifacts: Array<{
        kind: "worktree" | "diff" | "final";
        label: string;
        path?: string;
        content?: string;
      }>;
    }) => void;
    const cancel = vi.fn();
    startClaudeCodeProcessMock.mockImplementationOnce(
      (_config, _task, onOutput) => {
        onOutput("Claude is working.\n");
        return Promise.resolve({
          worktreePath: join(
            testHome,
            "desktop",
            "worktrees",
            "claude-code",
            "task-1",
          ),
          cancel,
          completion: new Promise((resolve) => {
            resolveCompletion = resolve;
          }),
        });
      },
    );

    const run = await runtimes.startAgentRuntimeTask("claude-local", {
      prompt: "Implement safely.",
      mode: "implementation",
      workspace: testHome,
    });
    expect(run).toMatchObject({
      status: "running",
      output: "Claude is working.\n",
      worktreePath: expect.stringContaining("claude-code"),
    });
    expect(startClaudeCodeProcessMock).toHaveBeenCalledWith(
      expect.objectContaining({
        executablePath: "D:\\portable-node\\claude.cmd",
      }),
      expect.objectContaining({ mode: "implementation", workspace: testHome }),
      expect.any(Function),
      expect.any(Function),
    );

    resolveCompletion({
      output: "Claude task complete.",
      worktreePath: join(
        testHome,
        "desktop",
        "worktrees",
        "claude-code",
        "task-1",
      ),
      diffSummary: " docs/example.md | 1 +",
      artifacts: [
        {
          kind: "worktree",
          label: "Isolated worktree",
          path: join(testHome, "desktop", "worktrees", "claude-code", "task-1"),
        },
        {
          kind: "diff",
          label: "Git diff",
          content: "diff --git a/docs/example.md b/docs/example.md",
        },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const completedClaude = await runtimes.getAgentRuntimeRun(run.id);
    expect(completedClaude).toMatchObject({
      status: "succeeded",
      output: "Claude task complete.",
      diffSummary: " docs/example.md | 1 +",
      artifacts: expect.arrayContaining([
        expect.objectContaining({
          kind: "worktree",
          label: "Isolated worktree",
        }),
        expect.objectContaining({ kind: "diff", label: "Git diff" }),
      ]),
    });
    expect(completedClaude?.artifacts || []).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "final", label: "最终答复" }),
      ]),
    );

    let resolveCancelledClaude: (result: {
      output: string;
      error?: string;
      artifacts: never[];
      inputArtifacts: never[];
    }) => void;
    const cancelledCompletion = new Promise<{
      output: string;
      error?: string;
      artifacts: never[];
      inputArtifacts: never[];
    }>((resolve) => {
      resolveCancelledClaude = resolve;
    });
    const cancelSecond = vi.fn(async () => {
      resolveCancelledClaude({
        output: "Claude stopped.",
        error: "Claude Code exited with code 1.",
        artifacts: [],
        inputArtifacts: [],
      });
      await cancelledCompletion;
    });
    startClaudeCodeProcessMock.mockImplementationOnce(() =>
      Promise.resolve({
        cancel: cancelSecond,
        completion: cancelledCompletion,
      }),
    );
    const cancellable = await runtimes.startAgentRuntimeTask("claude-local", {
      prompt: "Long analysis.",
      mode: "analysis",
      workspace: testHome,
    });
    await expect(runtimes.cancelAgentRuntimeTask(cancellable.id)).resolves.toBe(
      true,
    );
    expect(cancelSecond).toHaveBeenCalledTimes(1);
    await expect(
      runtimes.getAgentRuntimeRun(cancellable.id),
    ).resolves.toMatchObject({
      status: "cancelled",
      output: "Claude stopped.",
      error: "Runtime task was cancelled.",
    });
  });

  it("preserves structured Claude tool evidence for the native renderer", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "claude-structured",
      name: "Claude Code structured",
      kind: "claude-code",
      location: "local",
      enabled: true,
      config: {
        executablePath: "claude",
        transport: "cli",
        workspace: testHome,
        timeoutMs: 10_000,
      },
    });
    startClaudeCodeProcessMock.mockImplementationOnce(
      (_config, _task, onOutput) => {
        onOutput(
          [
            JSON.stringify({
              type: "stream_event",
              event: {
                type: "content_block_start",
                index: 0,
                content_block: { type: "thinking", thinking: "" },
              },
            }),
            JSON.stringify({
              type: "stream_event",
              event: {
                type: "content_block_delta",
                index: 0,
                delta: {
                  type: "thinking_delta",
                  thinking: "我先确认目标文件",
                },
              },
            }),
            JSON.stringify({
              type: "stream_event",
              event: {
                type: "content_block_delta",
                index: 0,
                delta: {
                  type: "thinking_delta",
                  thinking: "及验收约束。",
                },
              },
            }),
            JSON.stringify({
              type: "stream_event",
              event: { type: "content_block_stop", index: 0 },
            }),
            JSON.stringify({
              type: "stream_event",
              event: {
                type: "content_block_start",
                index: 1,
                content_block: {
                  type: "tool_use",
                  id: "toolu-read-1",
                  name: "Read",
                  input: {},
                },
              },
            }),
            JSON.stringify({
              type: "stream_event",
              event: {
                type: "content_block_delta",
                index: 1,
                delta: {
                  type: "input_json_delta",
                  partial_json: '{"file_path":"docs/README.md"}',
                },
              },
            }),
            JSON.stringify({
              type: "stream_event",
              event: { type: "content_block_stop", index: 1 },
            }),
            JSON.stringify({
              type: "assistant",
              message: {
                content: [
                  {
                    type: "tool_use",
                    id: "toolu-read-1",
                    name: "Read",
                    input: { file_path: "docs/README.md" },
                  },
                ],
              },
            }),
            JSON.stringify({
              type: "user",
              message: {
                content: [
                  {
                    type: "tool_result",
                    tool_use_id: "toolu-read-1",
                    content: "# Agents One",
                  },
                ],
              },
            }),
            JSON.stringify({
              type: "result",
              model: "claude-sonnet-4-6",
              modelUsage: {
                "claude-sonnet-4-6": {
                  input_tokens: 640,
                  output_tokens: 96,
                  cache_read_input_tokens: 2_048,
                  cache_creation_input_tokens: 256,
                  total_tokens: 3_040,
                  context_window: 200_000,
                },
              },
            }),
          ].join("\n") + "\n",
        );
        return Promise.resolve({
          sessionId: "claude-structured-session",
          cancel: vi.fn(),
          completion: Promise.resolve({
            output: "done",
            sessionId: "claude-structured-session",
            inputArtifacts: [],
            artifacts: [],
          }),
        });
      },
    );

    const run = await runtimes.startAgentRuntimeTask("claude-structured", {
      prompt: "Read the project README.",
      mode: "analysis",
      workspace: testHome,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const completed = await runtimes.getAgentRuntimeRun(run.id);
    expect(completed).toMatchObject({
      model: { id: "claude-sonnet-4-6" },
      usage: {
        inputTokens: 640,
        outputTokens: 96,
        totalTokens: 3_040,
        contextUsedTokens: 2_944,
        contextWindowTokens: 200_000,
      },
    });
    expect(completed?.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "progress",
          summary: "我先确认目标文件及验收约束。",
        }),
        expect.objectContaining({
          type: "tool_call",
          tool: expect.objectContaining({
            name: "Read",
            kind: "tool",
            callId: "toolu-read-1",
            inputSummary: expect.stringContaining("docs/README.md"),
          }),
        }),
        expect.objectContaining({
          type: "tool_result",
          tool: expect.objectContaining({
            callId: "toolu-read-1",
            outputSummary: "# Agents One",
          }),
          detail: "# Agents One",
        }),
      ]),
    );
    expect(
      completed?.events.filter(
        (event) =>
          event.type === "tool_call" && event.tool?.callId === "toolu-read-1",
      ),
    ).toHaveLength(1);
    expect(
      completed?.events.find(
        (event) =>
          event.type === "tool_result" && event.tool?.callId === "toolu-read-1",
      )?.tool?.name,
    ).toBe("Read");
  });

  // @lat: [[runtime-chat#Local task inactivity monitoring]]
  it("keeps active local work running for twelve hours and only warns on silence", async () => {
    vi.useFakeTimers();
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "claude-long-running",
        name: "Claude",
        kind: "claude-code",
        location: "local",
        enabled: true,
        config: {
          executablePath: "claude",
          transport: "cli",
          timeoutMs: 1_000,
        },
      });
      let output!: (chunk: string) => void;
      let complete!: (result: {
        output: string;
        artifacts: never[];
        inputArtifacts: never[];
      }) => void;
      const completion = new Promise<{
        output: string;
        artifacts: never[];
        inputArtifacts: never[];
      }>((resolve) => {
        complete = resolve;
      });
      const cancel = vi.fn(async () => undefined);
      startClaudeCodeProcessMock.mockImplementationOnce(
        (_config, _task, onOutput) => {
          output = onOutput;
          return Promise.resolve({ cancel, completion });
        },
      );
      const run = await runtimes.startAgentRuntimeTask("claude-long-running", {
        prompt: "Long research",
      });
      const activity =
        JSON.stringify({
          type: "assistant",
          message: {
            content: [{ type: "thinking", thinking: "Checking evidence" }],
          },
        }) + "\n";
      // Identical thinking is deduplicated in the timeline but still proves activity.
      for (let i = 0; i < 80; i++) {
        await vi.advanceTimersByTimeAsync(9 * 60_000);
        output(activity);
      }
      let current = await runtimes.getAgentRuntimeRun(run.id);
      expect(current?.status).toBe("running");
      expect(
        current?.events?.some((event) => event.code === "runtime_inactive"),
      ).toBe(false);
      expect(cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.events?.some(
          (event) => event.code === "runtime_inactive",
        ),
      ).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      current = await runtimes.getAgentRuntimeRun(run.id);
      expect(current?.status).toBe("running");
      expect(
        current?.events?.filter((event) => event.code === "runtime_inactive"),
      ).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.events?.filter(
          (event) => event.code === "runtime_inactive",
        ),
      ).toHaveLength(1);
      expect(cancel).not.toHaveBeenCalled();
      output(
        JSON.stringify({
          type: "assistant",
          message: {
            content: [
              {
                type: "tool_use",
                id: "call-1",
                name: "Read",
                input: { path: "README.md" },
              },
            ],
          },
        }) + "\n",
      );
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.events?.some(
          (event) => event.code === "runtime_inactive",
        ),
      ).toBe(false);
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      output(
        JSON.stringify({
          type: "user",
          message: {
            content: [
              { type: "tool_result", tool_use_id: "call-1", content: "done" },
            ],
          },
        }) + "\n",
      );
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.events?.some(
          (event) => event.code === "runtime_inactive",
        ),
      ).toBe(false);
      complete({ output: "done", artifacts: [], inputArtifacts: [] });
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect((await runtimes.getAgentRuntimeRun(run.id))?.status).toBe(
        "succeeded",
      );
      expect(
        (await runtimes.getAgentRuntimeRun(run.id))?.events?.some(
          (event) => event.code === "runtime_inactive",
        ),
      ).toBe(false);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out a local Claude Code runtime and preserves captured output", async () => {
    vi.useFakeTimers();
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "claude-timeout",
        name: "Claude Code timeout",
        kind: "claude-code",
        location: "local",
        enabled: true,
        config: {
          executablePath: "D:\\portable-node\\claude.cmd",
          transport: "cli",
          workspace: testHome,
          timeoutMs: 1_000,
        },
      });
      let resolveCompletion: (result: {
        output: string;
        error?: string;
        artifacts: never[];
        inputArtifacts: never[];
      }) => void;
      const completion = new Promise<{
        output: string;
        error?: string;
        artifacts: never[];
        inputArtifacts: never[];
      }>((resolve) => {
        resolveCompletion = resolve;
      });
      const cancel = vi.fn(async () => {
        await completion;
      });
      startClaudeCodeProcessMock.mockImplementationOnce(
        (_config, _task, onOutput) => {
          onOutput("partial output\n");
          return Promise.resolve({
            worktreePath: join(
              testHome,
              "desktop",
              "worktrees",
              "claude-code",
              "task-timeout",
            ),
            cancel,
            completion,
          });
        },
      );

      const run = await runtimes.startAgentRuntimeTask("claude-timeout", {
        prompt: "Slow implementation.",
        mode: "implementation",
        workspace: testHome,
        timeoutMs: 1_000,
      });
      await vi.advanceTimersByTimeAsync(1_000);

      expect(cancel).toHaveBeenCalledTimes(1);
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "running",
        output: "partial output\n",
      });
      resolveCompletion({
        output: "partial output\n",
        error: "Claude Code exited with code 1.",
        artifacts: [],
        inputArtifacts: [],
      });
      await vi.runAllTicks();
      await expect(runtimes.getAgentRuntimeRun(run.id)).resolves.toMatchObject({
        status: "timed_out",
        output: "partial output\n",
        worktreePath: expect.stringContaining("claude-code"),
        error: "Runtime task exceeded 1000ms.",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a cancelled Claude task from dispatching after asynchronous startup", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "claude-preflight-cancel",
      name: "Claude",
      kind: "claude-code",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli" },
    });
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let canStart: (() => boolean) | undefined;
    let dispatched = false;
    startClaudeCodeProcessMock.mockImplementationOnce(
      async (_config, _task, _onOutput, allowed: () => boolean) => {
        canStart = allowed;
        await waiting;
        if (!allowed())
          throw Error("Claude task was cancelled before execution.");
        dispatched = true;
        throw Error("Unexpected dispatch");
      },
    );
    const pending = runtimes.startAgentRuntimeTask("claude-preflight-cancel", {
      prompt: "cancel me",
      mode: "safe_write",
    });
    await vi.waitFor(() => expect(canStart).toBeTypeOf("function"));
    expect(canStart!()).toBe(true);
    await expect(runtimes.cancelAllAgentRuntimeTasks()).resolves.toBe(1);
    expect(canStart!()).toBe(false);
    release();
    const result = await pending;
    expect(result.status).toBe("cancelled");
    expect(result.error).toBe("Runtime task was cancelled.");
    expect(dispatched).toBe(false);
  });

  it("observes a failed SDK shutdown without leaking native diagnostics", async () => {
    const { runtimes } = await loadModules();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    closeClaudeAgentSdkSessionsMock.mockRejectedValueOnce(
      new Error("owned private diagnostic"),
    );
    try {
      runtimes.stopAcceptingAgentRuntimeTasks();
      await vi.waitFor(() =>
        expect(log).toHaveBeenCalledWith(
          "Claude Agent SDK shutdown was not confirmed.",
        ),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain(
        "owned private diagnostic",
      );
    } finally {
      log.mockRestore();
    }
  });

  it("keeps cancelled Claude SDK startup from sending or falling back to CLI", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "claude-sdk-cancel",
      name: "Claude",
      kind: "claude-code",
      location: "local",
      enabled: true,
      config: { executablePath: "claude", transport: "cli" },
    });
    let release!: () => void;
    const waiting = new Promise<void>((r) => (release = r));
    let allowed: (() => boolean) | undefined;
    let sent = false;
    startClaudeAgentSdkProcessMock.mockImplementationOnce(
      async (_config, _input, _events, canStart: () => boolean) => {
        allowed = canStart;
        await waiting;
        if (!canStart()) throw Error("cancelled before dispatch");
        sent = true;
        throw Error("unexpected dispatch");
      },
    );
    const pending = runtimes.startAgentRuntimeTask("claude-sdk-cancel", {
      prompt: "cancel me",
      mode: "analysis",
      conversation: true,
    });
    await vi.waitFor(() => expect(allowed).toBeTypeOf("function"));
    expect(allowed!()).toBe(true);
    await expect(runtimes.cancelAllAgentRuntimeTasks()).resolves.toBe(1);
    expect(allowed!()).toBe(false);
    release();
    expect((await pending).status).toBe("cancelled");
    expect(sent).toBe(false);
    expect(startClaudeCodeProcessMock).not.toHaveBeenCalled();
  });

  it("keeps a cancelled Pi task from dispatching after asynchronous startup", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-preflight-cancel",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli" },
    });
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let canStart: (() => boolean) | undefined;
    let dispatched = false;
    startPiProcessMock.mockImplementationOnce(
      async (_config, _task, _onOutput, allowed: () => boolean) => {
        canStart = allowed;
        await waiting;
        if (!allowed()) throw Error("Pi task was cancelled before execution.");
        dispatched = true;
        throw Error("Unexpected dispatch");
      },
    );
    const pending = runtimes.startAgentRuntimeTask("pi-preflight-cancel", {
      prompt: "cancel me",
      mode: "safe_write",
    });
    await vi.waitFor(() => expect(canStart).toBeTypeOf("function"));
    expect(canStart!()).toBe(true);
    await expect(runtimes.cancelAllAgentRuntimeTasks()).resolves.toBe(1);
    expect(canStart!()).toBe(false);
    release();
    const result = await pending;
    expect(result.status).toBe("cancelled");
    expect(result.error).toBe("Runtime task was cancelled.");
    expect(dispatched).toBe(false);
  });

  it("ignores empty Pi stream usage without hiding a real occupancy decrease", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-context",
      name: "Pi Agent",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli" },
    });
    let emit!: (type: string, input: number, cacheRead: number) => void;
    let finish!: () => void;
    startPiProcessMock.mockImplementationOnce((_config, _task, onOutput) => {
      emit = (type, input, cacheRead) => {
        const usage = {
          input,
          cacheRead,
          output: 0,
          cacheWrite: 0,
          totalTokens: input + cacheRead,
        };
        onOutput(
          JSON.stringify({ type, message: { role: "assistant", usage } }) +
            "\n",
        );
      };
      const sessionId = "pi-context-session";
      return Promise.resolve({
        sessionId,
        inputArtifacts: [],
        cancel: vi.fn(),
        completion: new Promise((resolve) => {
          finish = () =>
            resolve({
              sessionId,
              output: "done",
              artifacts: [],
              inputArtifacts: [],
            });
        }),
      });
    });
    const run = await runtimes.startAgentRuntimeTask("pi-context", {
      prompt: "Check the project",
      mode: "analysis",
      workspace: testHome,
    });
    const occupancy = async (): Promise<number | undefined> =>
      (await runtimes.getAgentRuntimeRun(run.id))?.usage?.contextUsedTokens;
    try {
      emit("message_start", 0, 0);
      expect(await occupancy()).toBeUndefined();
      emit("message_end", 1800, 88000);
      expect(await occupancy()).toBe(89800);
      for (const type of [
        "message_start",
        "message_update",
        "message_end",
        "turn_end",
      ]) {
        emit(type, 0, 0);
        expect(await occupancy()).toBe(89800);
      }
      emit("message_end", 0, 5100);
      expect(await occupancy()).toBe(5100);
    } finally {
      finish();
    }
  });

  it("probes and runs a local Pi Agent CLI runtime with a resumable session", async () => {
    const { runtimes } = await loadModules();
    runtimes.saveAgentRuntime({
      id: "pi-local",
      name: "Pi Agent",
      kind: "pi",
      location: "local",
      enabled: true,
      config: {
        executablePath: "pi",
        transport: "cli",
        workspace: testHome,
        timeoutMs: 10_000,
      },
    });
    probePiRuntimeMock.mockResolvedValue({
      healthy: true,
      workspaceAccess: true,
      message: "pi 0.80.10",
    });
    await expect(runtimes.probeAgentRuntime("pi-local")).resolves.toMatchObject(
      {
        state: "healthy",
        capabilities: expect.objectContaining({
          chat: true,
          taskDispatch: true,
          artifacts: true,
        }),
      },
    );

    const cancel = vi.fn();
    startPiProcessMock.mockImplementationOnce((_config, _task, onOutput) => {
      onOutput(
        `${JSON.stringify({
          type: "message",
          message: {
            role: "assistant",
            content: [{ type: "thinking", thinking: "用户" }],
          },
        })}\n`,
      );
      onOutput(
        [
          JSON.stringify({
            type: "message",
            message: {
              role: "assistant",
              model: "deepseek-v4-flash",
              provider: "custom",
              usage: {
                input: 510,
                output: 72,
                cacheRead: 2_048,
                cacheWrite: 0,
                totalTokens: 2_630,
                context_window: 131_072,
              },
              content: [
                {
                  type: "thinking",
                  thinking: "我先检查项目中的 PowerMem 配置。",
                },
                {
                  type: "thinking",
                  thinking: "用户说这是 Agents One 联调测试。",
                },
                {
                  type: "toolCall",
                  name: "write",
                  arguments: {
                    content: "# draft",
                  },
                },
                {
                  type: "toolCall",
                  name: "write",
                  arguments: {
                    path: "C:/workspace/agents-one/.sandbox/report.md",
                    content: "# report",
                  },
                },
                {
                  type: "toolCall",
                  name: "bash",
                  arguments: {
                    command: "npm test -- --run tests/pi-runtime.test.ts",
                  },
                },
              ],
            },
          }),
          JSON.stringify({
            type: "message",
            message: {
              role: "toolResult",
              toolName: "write",
              content: [
                {
                  type: "text",
                  text: "Successfully wrote 8 bytes to C:/workspace/agents-one/.sandbox/report.md",
                },
              ],
            },
          }),
          JSON.stringify({
            type: "message_end",
            message: {
              role: "assistant",
              stopReason: "toolUse",
              content: [
                { type: "text", text: "已完成初查，接下来核对文件。" },
                { type: "toolCall", id: "next-read", name: "read" },
              ],
            },
          }),
          JSON.stringify({
            type: "message_end",
            message: {
              role: "assistant",
              stopReason: "stop",
              content: [{ type: "text", text: "最终答复" }],
            },
          }),
        ].join("\n") + "\n",
      );
      return Promise.resolve({
        sessionId: "pi-session-1",
        inputArtifacts: [],
        cancel,
        completion: Promise.resolve({
          output: '{"type":"message_end"}\n',
          sessionId: "pi-session-1",
          inputArtifacts: [],
          artifacts: [],
        }),
      });
    });
    const run = await runtimes.startAgentRuntimeTask("pi-local", {
      prompt: "Plan this safely.",
      mode: "analysis",
      workspace: testHome,
    });
    expect(run).toMatchObject({ status: "running", sessionId: "pi-session-1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const completedPi = await runtimes.getAgentRuntimeRun(run.id);
    expect(
      completedPi?.events?.filter(
        (event) => event.code === "assistant_progress",
      ),
    ).toEqual([
      expect.objectContaining({
        type: "message",
        detail: "已完成初查，接下来核对文件。",
      }),
    ]);
    expect(completedPi).toMatchObject({
      status: "succeeded",
      sessionId: "pi-session-1",
      model: {
        provider: "custom",
        id: "deepseek-v4-flash",
        contextWindowTokens: 131_072,
      },
      usage: {
        inputTokens: 510,
        outputTokens: 72,
        totalTokens: 2_630,
        contextUsedTokens: 2_558,
        contextWindowTokens: 131_072,
      },
      events: expect.arrayContaining([
        expect.objectContaining({
          type: "progress",
          summary: "我先检查项目中的 PowerMem 配置。",
        }),
        expect.objectContaining({
          type: "tool_call",
          summary:
            "Pi Agent 调用 write：C:/workspace/agents-one/.sandbox/report.md",
          tool: expect.objectContaining({
            name: "write",
            kind: "tool",
            inputSummary: expect.stringContaining(
              "C:/workspace/agents-one/.sandbox/report.md",
            ),
          }),
        }),
        expect.objectContaining({
          type: "tool_call",
          summary:
            "Pi Agent 调用 bash：npm test -- --run tests/pi-runtime.test.ts",
        }),
        expect.objectContaining({
          type: "tool_result",
          summary:
            "Pi Agent write 结果：Successfully wrote 8 bytes to C:/workspace/agents-one/.sandbox/report.md",
          tool: expect.objectContaining({
            name: "write",
            outputSummary: expect.stringContaining(
              "Successfully wrote 8 bytes",
            ),
          }),
          detail: expect.stringContaining("Successfully wrote 8 bytes"),
        }),
      ]),
    });
    expect(
      completedPi?.events?.some((event) =>
        /写入 \d+ 个字符/.test(event.summary),
      ),
    ).toBe(false);
    expect(completedPi?.artifacts || []).toHaveLength(0);
    const userThinking = completedPi?.events?.filter(
      (event) => event.type === "progress" && event.summary.startsWith("用户"),
    );
    expect(userThinking).toEqual([
      expect.objectContaining({ summary: "用户说这是 Agents One 联调测试。" }),
    ]);
  });

  // @lat: [[runtime-chat#Pi reasoning preview boundary]]
  it("keeps a growing Pi thought complete across live snapshots and durable reload", async () => {
    const { runtimes } = await loadModules();
    const saved = runtimes.saveAgentRuntime({
      id: "pi-long-thought",
      name: "Pi",
      kind: "pi",
      location: "local",
      enabled: true,
      config: { executablePath: "pi", transport: "cli" },
    });
    const thought =
      "先核对权限。\n\n" +
      "读取资料并核对来源。".repeat(140) +
      "\n最终思考尾部保留。";
    let emit!: (chunk: string) => void;
    let finish!: (result: object) => void;
    startPiProcessMock.mockImplementationOnce((_config, _task, onOutput) => {
      emit = onOutput;
      return Promise.resolve({
        sessionId: "pi-long-session",
        inputArtifacts: [],
        cancel: vi.fn(),
        completion: new Promise((resolve) => {
          finish = resolve;
        }),
      });
    });
    const run = await runtimes.startAgentRuntimeTask(saved.id, {
      prompt: "读取并分析资料",
    });
    expect(startPiProcessMock.mock.calls[0][1]).toMatchObject({
      mode: "safe_write",
    });
    expect(startPiProcessMock.mock.calls[0][1].prompt).toContain(
      "当前权限：自动",
    );
    const frame = (thinking: string): string =>
      JSON.stringify({
        type: "message_update",
        message: {
          role: "assistant",
          content: [{ type: "thinking", thinking }],
        },
      }) + "\n";
    for (const delta of ["先", "核"])
      emit(
        JSON.stringify({
          type: "message_update",
          assistantMessageEvent: {
            type: "thinking_delta",
            contentIndex: 0,
            delta,
          },
        }) + "\n",
      );
    expect(
      (await runtimes.getAgentRuntimeRun(run.id))?.events?.find(
        (e) => e.type === "progress",
      )?.detail,
    ).toBe("先核");
    for (const length of [2, 519, 620, 1000, thought.length])
      emit(frame(thought.slice(0, length)));
    emit(frame(thought.slice(0, 620))); // Older snapshots cannot shorten the completed detail.
    const live = await runtimes.getAgentRuntimeRun(run.id);
    const thoughts =
      live?.events?.filter((event) => event.type === "progress") || [];
    expect(thoughts).toHaveLength(1);
    expect(thoughts[0].detail).toBe(thought);
    const store = await import("../src/main/runtime-conversation-store");
    store.saveRuntimeConversation({
      id: "pi-long-restored",
      title: "长思考",
      runtimeId: saved.id,
      runtimeName: saved.name,
      runtimeKind: saved.kind,
      runtimeLocation: "local",
      accessMode: "auto",
      messages: [
        {
          id: "reply",
          role: "agent",
          content: "分析完成",
          createdAt: Date.now(),
          execution: { runId: run.id, events: live?.events || [] },
        },
      ],
    });
    const restored = store.getRuntimeConversation("pi-long-restored");
    const { runtimeConversationToChatMessages } =
      await import("../src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter");
    const displayed = runtimeConversationToChatMessages(restored!.messages);
    expect(
      displayed.some(
        (message) => message.kind === "reasoning" && message.text === thought,
      ),
    ).toBe(true);
    for (const type of ["tool_execution_start", "tool_execution_end"])
      emit(
        JSON.stringify({
          type,
          toolCallId: "real-call",
          toolName: "read",
          args: { path: "fixture.md" },
        }) + "\n",
      );
    emit(frame(thought));
    const afterTool = await runtimes.getAgentRuntimeRun(run.id);
    expect(afterTool?.events?.filter((e) => e.detail === thought)).toHaveLength(
      2,
    );
    expect(
      afterTool?.events
        ?.filter((e) => e.tool?.callId === "real-call")
        .map((e) => e.type),
    ).toEqual(["tool_call", "tool_result"]);
    finish({
      output: "分析完成",
      sessionId: "pi-long-session",
      artifacts: [],
      inputArtifacts: [],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("creates and registers an Office Grant for a grant-bound remote Pi run", async () => {
    vi.stubEnv("AGENTS_ONE_ALLOW_INSECURE_LOOPBACK", "1");
    vi.stubEnv(
      "AGENTS_ONE_OFFICE_SNAPSHOT_DIR",
      join(testHome, "office-fixture-snapshots"),
    );
    const { officeWorkspaceSnapshots } =
      await import("../src/main/office-workspace/snapshot-service");
    const bytes = Buffer.from("office fixture write");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const requests: Array<{ method?: string; url: string; body?: unknown }> =
      [];
    const server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const url = request.url || "";
        const body = chunks.length
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined;
        requests.push({ method: request.method, url, body });
        response.setHeader("Content-Type", "application/json");
        if (url.endsWith("/capabilities")) {
          response.end(
            JSON.stringify({
              protocolVersion: "1.1",
              capabilities: {
                conversation: { stream: "sse" },
                tasks: { start: true, cancel: true },
                permissions: {
                  modes: ["analysis", "safe_write", "full_access"],
                },
                officeWorkspaceBridge: {
                  enabled: true,
                  protocolVersion: 1,
                  operations: [
                    "workspace.read",
                    "workspace.write",
                    "workspace.process.start",
                    "workspace.process.output",
                  ],
                  maxOperationBytes: 262144,
                  maxConcurrentExecutions: 1,
                },
              },
            }),
          );
          return;
        }
        if (url.endsWith("/pull")) {
          response.end(JSON.stringify({ request: null, retryAfterMs: 1000 }));
          return;
        }
        if (url.endsWith("/workspace-grants") || url.endsWith("/revoke")) {
          response.end(JSON.stringify({ accepted: true }));
          return;
        }
        if (url.endsWith("/runs")) {
          const grant = requests.find((item) =>
            item.url.endsWith("/workspace-grants"),
          )?.body as { grantId: string; runId: string };
          writeFileSync(join(testHome, "office-proof.txt"), bytes);
          officeWorkspaceSnapshots().recordChange({
            rootPath: testHome,
            path: "office-proof.txt",
            operation: "write",
            before: null,
            after: bytes,
            grantId: grant.grantId,
            taskId: grant.runId,
          });
          response.end(
            JSON.stringify({
              id: "office-pi-run",
              status: "succeeded",
              output: "office complete",
              events: [],
            }),
          );
          return;
        }
        response.statusCode = 404;
        response.end(JSON.stringify({ error: "missing" }));
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (typeof address !== "object" || !address)
      throw new Error("Office Host fixture did not start.");
    try {
      const { runtimes } = await loadModules();
      runtimes.saveAgentRuntime({
        id: "winpc-office-pi",
        name: "WinPC Pi",
        kind: "pi",
        adapterId: "pi-rpc",
        location: "remote",
        enabled: true,
        config: {
          endpoint: `http://127.0.0.1:${address.port}/agents-one/v1`,
          remoteGateway: { protocol: "agents-one-v1" },
          transport: "http",
          timeoutMs: 30_000,
        },
      });
      runtimes.setAgentRuntimeBearerToken("winpc-office-pi", "office-token");
      const run = await runtimes.startAgentRuntimeTask("winpc-office-pi", {
        prompt: "Update the office document.",
        mode: "full_access",
        fullAccessConfirmed: true,
        workspace: testHome,
      });
      expect(run).toMatchObject({
        status: "succeeded",
        artifacts: [
          expect.objectContaining({
            relativePath: "office-proof.txt",
            sha256,
            size: bytes.length,
          }),
        ],
      });
      const safe = runtimes.toRendererAgentRuntimeRun(run);
      expect(safe?.artifacts?.[0]).not.toHaveProperty("path");
      const registration = requests.find((item) =>
        item.url.endsWith("/workspace-grants"),
      );
      expect(registration?.body).toMatchObject({
        runId: expect.any(String),
        runtimeId: "winpc-office-pi",
        expiresAt: expect.any(Number),
      });
      const runRequest = requests.find((item) => item.url.endsWith("/runs"));
      expect(runRequest?.body).toMatchObject({
        input: {
          workspaceRef: expect.stringMatching(/^office-workspace:/),
          officeWorkspace: {
            grantId: expect.any(String),
            scopes: expect.arrayContaining([
              "workspace.read",
              "workspace.write",
              "process.execute",
            ]),
            virtualCwd: "/office-workspace",
            rootPath: expect.any(String),
          },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(requests.some((item) => item.url.endsWith("/revoke"))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      vi.unstubAllEnvs();
    }
  });
});

describe("deriveAgentTransport", () => {
  it("returns the explicit agentTransport when set", () => {
    expect(
      deriveAgentTransport({
        location: "local",
        kind: "pi",
        config: { agentTransport: "local-cli", transport: "cli" },
      }),
    ).toBe("local-cli");
  });

  it("maps any remote runtime to gateway-v1", () => {
    expect(
      deriveAgentTransport({
        location: "remote",
        kind: "hermes",
        config: { endpoint: "https://x" },
      }),
    ).toBe("gateway-v1");
    expect(
      deriveAgentTransport({
        location: "remote",
        kind: "openclaw",
        config: { remoteGateway: { protocol: "agents-one-v1" } },
      }),
    ).toBe("gateway-v1");
  });

  it("maps local Hermes / http transport to local-api", () => {
    expect(
      deriveAgentTransport({
        location: "local",
        kind: "hermes",
        config: { transport: "cli" },
      }),
    ).toBe("local-api");
    expect(
      deriveAgentTransport({
        location: "local",
        kind: "codex",
        config: { transport: "http" },
      }),
    ).toBe("local-api");
  });

  it("maps local CLI runtimes to local-cli by default", () => {
    expect(
      deriveAgentTransport({
        location: "local",
        kind: "pi",
        config: { transport: "cli" },
      }),
    ).toBe("local-cli");
    expect(
      deriveAgentTransport({
        location: "local",
        kind: "claude-code",
        config: { transport: "cli" },
      }),
    ).toBe("local-cli");
  });
});
