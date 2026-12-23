import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RUNTIME_INPUT_REVIEW_MS } from "./useRuntimeInputQueue";
import * as runtimeMessageAdapter from "./runtimeChatMessageAdapter";
import type { Attachment } from "../../../../shared/attachments";
import type { AgentRuntimeDefinition } from "../../../../shared/agent-runtimes";
import { t as translate } from "../../../../shared/i18n";

const i18nTestState = vi.hoisted(() => ({
  locale: "zh-CN" as "en" | "zh-CN",
  timestampCalls: 0,
}));

vi.mock("../../components/useI18n", () => {
  const t = (key: string, options?: Record<string, unknown>): string => {
    if (key === "chat.message.timestamp") i18nTestState.timestampCalls++;
    const labels: Record<string, string> = {
      "chat.emptyTitle": "今天我可以帮你做什么？",
      "chat.emptyHint": "你可以让我写代码、回答问题、搜索网页等",
      "chat.setContextFolder": "选择项目目录",
      "chat.contextFolderActive": "当前项目目录",
      "chat.removeContextFolder": "移除项目目录",
      "chat.showWorktree": "显示项目树",
      "chat.hideWorktree": "隐藏项目树",
      "chat.worktree.openTerminal": "在此打开终端",
      "chat.worktree.openTerminalFailed": "无法打开终端",
      "chat.worktree.loading": "正在加载",
      "chat.worktree.empty": "文件夹为空",
      "chat.worktree.emptyFolder": "文件夹为空",
      "chat.worktree.errorLoading": "无法读取文件夹",
    };
    return labels[key] ?? translate(key, i18nTestState.locale, options);
  };
  return { useI18n: () => ({ t }) };
});

const testAttachment: Attachment = {
  id: "attachment-1",
  kind: "text-file",
  name: "brief.txt",
  mime: "text/plain",
  size: 5,
  text: "hello",
};

vi.mock("../Chat/ChatInput", () => ({
  ChatInput: (props: {
    attachmentsEnabled?: boolean;
    allowAttachmentsWhileLoading?: boolean;
    contextUsage?: {
      used: number;
      window: number;
      estimated?: boolean;
    } | null;
    onContextUsageClick?: () => void;
    toolbarExtras?: React.ReactNode;
    slashCommands?: Array<{ name: string }>;
    onSubmit: (text: string, attachments: Attachment[]) => void;
    onAbort?: () => void;
    isLoading?: boolean;
  }) => (
    <div
      data-testid="runtime-composer"
      data-attachments={String(props.attachmentsEnabled)}
      data-attachments-while-loading={String(
        props.allowAttachmentsWhileLoading,
      )}
    >
      {props.isLoading && (
        <button type="button" onClick={props.onAbort}>
          停止测试任务
        </button>
      )}
      {props.toolbarExtras}
      {props.slashCommands
        ?.filter((command) => command.name.startsWith("/skill "))
        .map((command) => (
          <button
            key={command.name}
            onClick={() =>
              props.onSubmit(command.name + " summarize", [testAttachment])
            }
          >
            Invoke {command.name}
          </button>
        ))}
      {props.contextUsage && (
        <>
          <span
            data-testid="runtime-context"
            data-estimated={props.contextUsage.estimated ? "true" : undefined}
          >
            {props.contextUsage.used}/{props.contextUsage.window}
          </span>
          {props.onContextUsageClick ? (
            <button type="button" onClick={props.onContextUsageClick}>
              提交 Runtime 上下文压缩
            </button>
          ) : null}
        </>
      )}
      <button
        type="button"
        onClick={() => props.onSubmit("检查输入", [testAttachment])}
      >
        发送测试输入
      </button>
      <button
        type="button"
        onClick={() =>
          props.onSubmit(
            "Agents One 冒烟测试，想测试多智能协助。你负责编排、验收，Pi 负责执行，Claude 负责复核。",
            [],
          )
        }
      >
        发送明确协作输入
      </button>
      <button
        type="button"
        onClick={() => props.onSubmit("请使用多智能体协作完成这个任务。", [])}
      >
        发送泛化协作输入
      </button>
      <button type="button" onClick={() => props.onSubmit("/status", [])}>
        提交 Runtime 状态命令
      </button>
      <button
        type="button"
        onClick={() => props.onSubmit("/compact 保留接口", [])}
      >
        提交 Runtime 压缩命令
      </button>
      <button
        type="button"
        onClick={() => props.onSubmit("/statuz", [testAttachment])}
      >
        提交未知 Runtime 命令
      </button>
    </div>
  ),
}));

import RuntimeChat, {
  collaborationPermissionPreflight,
  collaborationRolePrompt,
  acceptanceFromOutput,
  collaborationWorkspacePreflight,
} from "./RuntimeChat";

function selectFullAccess(): void {
  fireEvent.click(screen.getByRole("button", { name: "管理本轮任务权限" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: /完全访问/ }));
}

const gatewayRuntime: AgentRuntimeDefinition = {
  id: "hermes-gateway",
  name: "Hermes Gateway",
  kind: "hermes",
  location: "remote",
  enabled: true,
  managed: "user",
  config: {
    transport: "http",
    endpoint: "https://example.test/agents-one/v1",
    remoteGateway: { protocol: "agents-one-v1" },
  },
};

const codexRuntime: AgentRuntimeDefinition = {
  id: "codex-local",
  name: "Codex",
  kind: "codex",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli", workspace: "D:\\default" },
};

const claudeRuntime: AgentRuntimeDefinition = {
  id: "claude-local",
  name: "Claude Code",
  kind: "claude-code",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli", workspace: "D:\\default" },
};

const piRuntime: AgentRuntimeDefinition = {
  id: "pi-local",
  name: "Pi",
  kind: "pi",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli", workspace: "D:\\default" },
};

const openCodeRuntime: AgentRuntimeDefinition = {
  id: "opencode-local",
  name: "OpenCode",
  kind: "opencode",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli", executablePath: "opencode" },
};

const hers2Runtime: AgentRuntimeDefinition = {
  id: "hermes-home2",
  name: "Hers-2",
  kind: "hermes",
  location: "remote",
  enabled: true,
  managed: "user",
  config: {
    endpoint: "https://relay.example/agents-one/v1",
    remoteGateway: { protocol: "agents-one-v1" },
  },
};

const officePiRuntime: AgentRuntimeDefinition = {
  id: "winpc-pi-office",
  name: "WinPC · Pi",
  kind: "pi",
  location: "remote",
  enabled: true,
  managed: "user",
  capabilitySnapshot: {
    chat: true,
    taskDispatch: true,
    streaming: true,
    cancellation: true,
    tools: false,
    memory: false,
    orchestration: false,
    readOnlyPlanning: false,
    mailbox: false,
    securityEvents: false,
    artifacts: true,
    workspaceAccess: false,
    officeWorkspace: {
      protocolVersion: 1 as const,
      operations: [
        "workspace.read",
        "workspace.write",
        "workspace.process.start",
      ],
      maxOperationBytes: 262144,
      maxConcurrentExecutions: 1,
    },
    permissionModes: ["analysis", "safe_write", "full_access"],
  },
  config: {
    endpoint: "https://connect.example/agents-one/v1",
    connect: {
      endpoint: "wss://connect.example/agents-one/connect",
      runtimeId: "winpc-pi-office",
      deviceId: "winpc-device",
    },
  },
};

describe("RuntimeChat inputs and persistence", () => {
  const probeAgentRuntime = vi.fn();
  const startAgentRuntimeTask = vi.fn();
  const getAgentRuntimeRun = vi.fn();
  const retryAgentRuntimeArtifact = vi.fn();
  const getAgentRuntimeModelContextWindow = vi.fn();
  const getRuntimeConversation = vi.fn();
  const saveRuntimeConversation = vi.fn();
  const forkRuntimeConversation = vi.fn();
  const saveTaskCollaboration = vi.fn();
  const updateTaskCollaborationExecution = vi.fn();
  const getTaskCollaboration = vi.fn();
  const linkTaskCollaboration = vi.fn();
  const selectFolder = vi.fn();
  const registerProjectFolder = vi.fn();
  const listProjectWorkspaces = vi.fn();
  const listRecentSessionContextFolders = vi.fn();
  const prepareProjectContext = vi.fn();
  const readDirectory = vi.fn();
  const readWorkspaceDirectory = vi.fn();
  const openTerminal = vi.fn();
  const getAgentRuntimeCommandCatalog = vi.fn();
  const executeAgentRuntimeCommand = vi.fn();
  const onAgentRuntimeCommandProgress = vi.fn();

  beforeEach(() => {
    i18nTestState.locale = "zh-CN";
    // resetAllMocks also clears leftover mockResolvedValueOnce queues, which
    // would otherwise leak across tests and break order-dependent polling.
    vi.resetAllMocks();
    probeAgentRuntime.mockResolvedValue({
      runtimeId: "hermes-gateway",
      state: "healthy",
      checkedAt: Date.now(),
      capabilities: {
        chat: true,
        taskDispatch: true,
        streaming: false,
        cancellation: true,
        tools: true,
        memory: false,
        orchestration: false,
        readOnlyPlanning: false,
        mailbox: false,
        securityEvents: false,
        artifacts: true,
        workspaceAccess: false,
      },
    });
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-1",
      runtimeId: "hermes-gateway",
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-1",
      runtimeId: "hermes-gateway",
      status: "succeeded",
      output: "输入已读取。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    retryAgentRuntimeArtifact.mockResolvedValue(null);
    getAgentRuntimeModelContextWindow.mockResolvedValue(null);
    getRuntimeConversation.mockResolvedValue(null);
    saveRuntimeConversation.mockImplementation(async (input) => ({
      ...input,
      revision: String(BigInt(input.expectedRevision || "0") + 1n),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messageCount: input.messages.length,
    }));
    forkRuntimeConversation.mockResolvedValue({ id: "branch-conversation" });
    saveTaskCollaboration.mockResolvedValue(undefined);
    updateTaskCollaborationExecution.mockResolvedValue(undefined);
    getTaskCollaboration.mockResolvedValue(null);
    linkTaskCollaboration.mockResolvedValue(undefined);
    selectFolder.mockResolvedValue("D:\\selected-project");
    registerProjectFolder.mockResolvedValue({ path: "D:\\selected-project" });
    listProjectWorkspaces.mockResolvedValue([]);
    listRecentSessionContextFolders.mockResolvedValue([]);
    prepareProjectContext.mockResolvedValue({
      id: "project-context",
      kind: "text-file",
      name: "project-project-context.txt",
      mime: "text/plain",
      size: 128,
      text: "Project context snapshot: project\n--- PROJECT FILE: README.md ---\n# Demo",
    });
    readDirectory.mockResolvedValue([
      { name: "docs", isDirectory: true },
      { name: "README.md", isDirectory: false },
    ]);
    readWorkspaceDirectory.mockResolvedValue([
      { name: "remote-docs", isDirectory: true },
      { name: "remote-README.md", isDirectory: false },
    ]);
    openTerminal.mockResolvedValue(true);
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "status",
          description: "查看运行状态",
          category: "Runtime",
          source: "desktop",
          target: "runtime-control",
          availability: "any",
        },
      ],
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockResolvedValue({
      type: "handled",
      message: "运行时：Hermes Gateway",
    });
    onAgentRuntimeCommandProgress.mockReturnValue(vi.fn());
    Object.defineProperty(window, "agentsOneAPI", {
      configurable: true,
      value: {
        probeAgentRuntime,
        startAgentRuntimeTask,
        getAgentRuntimeRun,
        retryAgentRuntimeArtifact,
        getAgentRuntimeModelContextWindow,
        getRuntimeConversation,
        saveRuntimeConversation,
        forkRuntimeConversation,
        saveTaskCollaboration,
        updateTaskCollaborationExecution,
        getTaskCollaboration,
        linkTaskCollaboration,
        selectFolder,
        registerProjectFolder,
        listProjectWorkspaces,
        listRecentSessionContextFolders,
        prepareProjectContext,
        readDirectory,
        readWorkspaceDirectory,
        openTerminal,
        getAgentRuntimeCommandCatalog,
        executeAgentRuntimeCommand,
        onAgentRuntimeCommandProgress,
        mediaFileExists: vi.fn().mockResolvedValue(false),
        conversationFileInfo: vi.fn().mockResolvedValue(null),
        conversationFileAction: vi.fn().mockResolvedValue(false),
        cancelAgentRuntimeTask: vi.fn(),
      },
    });
  });

  // @lat: [[chat-performance#Static Runtime history survives tab activation without rendering again]]
  it("does not render unchanged history when a Runtime task is hidden and shown", async () => {
    const props = {
      runId: "stable-transcript",
      runtime: codexRuntime,
      profile: "default",
      initialConversationId: "history-conversation",
      initialMessages: [
        {
          id: "u",
          role: "user" as const,
          content: "Question",
          createdAt: 1785000000000,
        },
        {
          id: "a",
          role: "agent" as const,
          content: "Historic reply",
          createdAt: 1785000000001,
        },
      ],
    };
    const { rerender } = render(<RuntimeChat {...props} active />);
    await screen.findByText("Historic reply");
    // Settle optional command/probe effects before measuring navigation alone.
    await act(async () => {});
    const calls = i18nTestState.timestampCalls;
    expect(calls).toBeGreaterThan(0);
    rerender(<RuntimeChat {...props} active={false} />);
    rerender(<RuntimeChat {...props} active />);
    expect(screen.getByText("Historic reply")).toBeInTheDocument();
    expect(i18nTestState.timestampCalls).toBe(calls);
  });

  // @lat: [[chat-performance#Live updates do not reconvert completed history]]
  it("converts only the live tail when an observed run progresses", async () => {
    vi.useFakeTimers();
    const convert = vi.spyOn(
      runtimeMessageAdapter,
      "runtimeConversationToChatMessages",
    );
    const view = render(
      <RuntimeChat
        runId="live-stable-history"
        runtime={codexRuntime}
        profile="default"
        initialConversationId="history"
        initialRuntimeRunId="run-1"
        initialMessages={[
          {
            id: "historic",
            role: "agent",
            content: "Historic",
            createdAt: 1785000000000,
          },
        ]}
      />,
    );
    try {
      getAgentRuntimeRun.mockImplementation(async () => ({
        id: "run-1",
        runtimeId: codexRuntime.id,
        status: "running",
        output: `Progress ${getAgentRuntimeRun.mock.calls.length}`,
        startedAt: 1785000000000,
        events: [],
      }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const calls = convert.mock.calls.length;
      const polls = getAgentRuntimeRun.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(950);
      });
      expect(getAgentRuntimeRun.mock.calls.length).toBeGreaterThan(polls);
      expect(convert).toHaveBeenCalledTimes(calls);
      expect(screen.getByText("Historic")).toBeInTheDocument();
    } finally {
      view.unmount();
      convert.mockRestore();
      vi.useRealTimers();
    }
  });

  it("expands a selected skill into execution input while keeping the visible user turn concise", async () => {
    window.agentsOneAPI.listRuntimeSkills = vi.fn().mockResolvedValue([
      {
        id: "user:demo",
        name: "demo",
        description: "Example",
        enabled: true,
        source: "user",
      },
    ]);
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "skill",
          target: "model",
          source: "desktop",
          availability: "idle",
          description: "Skill",
          category: "Skills",
          supportsAttachments: true,
        },
      ],
      fetchedAt: 1,
    });
    executeAgentRuntimeCommand.mockResolvedValue({
      type: "send-prompt",
      prompt: "PRIVATE SKILL DOCUMENT\nUser task: summarize",
    });
    render(
      <RuntimeChat
        runId="selected-skill"
        runtime={codexRuntime}
        profile="default"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Invoke /skill user:demo" }),
    );
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        codexRuntime.id,
        expect.objectContaining({
          prompt: expect.stringContaining("PRIVATE SKILL DOCUMENT"),
          attachments: [testAttachment],
        }),
      ),
    );
    expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
      expect.objectContaining({ name: "skill", args: "user:demo summarize" }),
    );
    expect(screen.getByText("/skill user:demo summarize")).toBeInTheDocument();
    expect(
      screen.queryByText("PRIVATE SKILL DOCUMENT"),
    ).not.toBeInTheDocument();
    expect(saveRuntimeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "user",
            content: "/skill user:demo summarize",
          }),
        ]),
      }),
    );
  });

  it("does not offer this machine's local skills in a remote agent's composer", async () => {
    window.agentsOneAPI.listRuntimeSkills = vi
      .fn()
      .mockResolvedValue([{ id: "user:private", name: "private" }]);
    render(
      <RuntimeChat
        runId="remote-skill-scope"
        runtime={hers2Runtime}
        profile="default"
      />,
    );
    await waitFor(() =>
      expect(getAgentRuntimeCommandCatalog).toHaveBeenCalled(),
    );
    expect(window.agentsOneAPI.listRuntimeSkills).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Invoke/ })).toBeNull();
  });

  // @lat: [[runtime-chat#Cancellation terminal observation]]
  it.each(["renderer", "main"] as const)(
    "keeps observing a stopped %s-owned task until its conversation is durable and accepts the next turn",
    async (owner) => {
      type Saved = Awaited<
        ReturnType<typeof window.agentsOneAPI.saveRuntimeConversation>
      >;
      let durable: Saved | null = null;
      let status = "running";
      let releaseMain: (() => void) | undefined;
      saveRuntimeConversation.mockImplementation(async (input) => {
        durable = {
          ...input,
          revision: String(BigInt(input.expectedRevision || "0") + 1n),
          createdAt: 1,
          updatedAt: 2,
          messageCount: input.messages.length,
        } as Saved;
        return durable;
      });
      getRuntimeConversation.mockImplementation(async () => durable);
      startAgentRuntimeTask.mockImplementation(async () => {
        if (durable?.activeRuntimeRunId)
          throw new Error("conversation still locked");
        const id =
          startAgentRuntimeTask.mock.calls.length === 1
            ? "cancel-run"
            : "followup-run";
        durable = {
          ...durable!,
          revision: String(BigInt(durable!.revision || "1") + 1n),
          activeRuntimeRunId: id,
          ...(owner === "main" && id === "cancel-run"
            ? { activeRuntimeRunOwner: "main" as const }
            : {}),
        };
        return {
          id,
          runtimeId: openCodeRuntime.id,
          status: "running",
          output: "",
          createdAt: 1,
          updatedAt: 2,
          conversationRevision: durable.revision,
        };
      });
      getAgentRuntimeRun.mockImplementation(async (id) => ({
        id,
        runtimeId: openCodeRuntime.id,
        status: id === "followup-run" ? "succeeded" : status,
        output: id === "followup-run" ? "NEW-TASK-OK" : "",
        error:
          status === "cancelled" ? "Runtime task was cancelled." : undefined,
        createdAt: 1,
        updatedAt: 2,
      }));
      vi.mocked(window.agentsOneAPI.cancelAgentRuntimeTask).mockImplementation(
        async () => {
          status = "cancelled";
          if (owner === "main")
            releaseMain = () => {
              durable = {
                ...durable!,
                revision: String(BigInt(durable!.revision || "1") + 1n),
                activeRuntimeRunId: undefined,
                activeRuntimeRunOwner: undefined,
                messages: [
                  ...durable!.messages,
                  {
                    id: "cancel-terminal",
                    role: "agent",
                    content: "Runtime task was cancelled.",
                    timestamp: 3,
                  },
                ],
              } as Saved;
            };
          return true;
        },
      );
      render(
        <RuntimeChat
          runId="cancel-convergence"
          runtime={openCodeRuntime}
          profile="default"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
      await waitFor(() => expect(getAgentRuntimeRun).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "停止测试任务" }));
      await waitFor(() =>
        expect(window.agentsOneAPI.cancelAgentRuntimeTask).toHaveBeenCalledWith(
          "cancel-run",
        ),
      );
      if (owner === "main") {
        expect(
          screen.getByRole("button", { name: "停止测试任务" }),
        ).toBeInTheDocument();
        releaseMain!();
      }
      await waitFor(() => expect(durable?.activeRuntimeRunId).toBeFalsy(), {
        timeout: 3500,
      });
      await waitFor(
        () =>
          expect(
            screen.queryByRole("button", { name: "停止测试任务" }),
          ).toBeNull(),
        { timeout: 3500 },
      );
      expect(
        (durable as Saved | null)?.messages.some((message) =>
          message.content.includes("cancelled"),
        ),
      ).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2),
      );
      await waitFor(
        () =>
          expect(
            (durable as Saved | null)?.messages.some((message) =>
              message.content.includes("NEW-TASK-OK"),
            ),
          ).toBe(true),
        { timeout: 3500 },
      );
    },
  );

  it("does not dispatch a Runtime task before its original user message has been saved", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    saveRuntimeConversation.mockImplementation(async (input) => {
      await gate;
      return {
        ...input,
        revision: "1",
        createdAt: 1,
        updatedAt: 2,
        messageCount: input.messages.length,
      };
    });
    render(
      <RuntimeChat
        runId="checkpoint-before-dispatch"
        runtime={openCodeRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() =>
      expect(saveRuntimeConversation).toHaveBeenCalledTimes(1),
    );
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
  });

  it("keeps the original conversation after a missing-key failure and a configuration refresh", async () => {
    const one: AgentRuntimeDefinition = {
      id: "one",
      name: "One",
      kind: "one",
      location: "local",
      enabled: true,
      managed: "user",
      config: {},
    };
    startAgentRuntimeTask.mockRejectedValueOnce(
      new Error("Configure One model and API key first"),
    );
    const changed = vi.fn();
    const { rerender } = render(
      <RuntimeChat
        runId="configuration-retry"
        runtime={one}
        profile="default"
        onConversationIdChange={changed}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await screen.findByText("Configure One model and API key first");
    const id = saveRuntimeConversation.mock.calls[0][0].id;
    rerender(
      <RuntimeChat
        runId="configuration-retry"
        runtime={{
          ...one,
          config: {
            endpoint: "https://api.deepseek.com",
            model: "deepseek-flash",
          },
        }}
        profile="default"
        initialConversationId={id}
        onConversationIdChange={changed}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2));
    expect(
      new Set(saveRuntimeConversation.mock.calls.map(([input]) => input.id)),
    ).toEqual(new Set([id]));
    expect(startAgentRuntimeTask.mock.calls[1][1].conversationContext.id).toBe(
      id,
    );
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("shows a Main-owned reply only after original storage commits and never writes a second final reply", async () => {
    let original = {
      id: "main-owned-conversation",
      revision: "2",
      title: "Original mobile task",
      runtimeId: openCodeRuntime.id,
      runtimeName: openCodeRuntime.name,
      runtimeKind: openCodeRuntime.kind,
      runtimeLocation: "local",
      createdAt: 1,
      updatedAt: 2,
      messages: [] as Array<Record<string, unknown>>,
      messageCount: 0,
      activeRuntimeRunId: "main-owned-run" as string | undefined,
      activeRuntimeRunOwner: "main" as "main" | undefined,
    };
    getRuntimeConversation.mockImplementation(async () => original);
    getAgentRuntimeRun.mockResolvedValue({
      id: "main-owned-run",
      runtimeId: openCodeRuntime.id,
      status: "succeeded",
      startedAt: 1,
      output: "Uncommitted provider final",
    });
    const view = render(
      <RuntimeChat
        runId="main-owned-observer"
        runtime={openCodeRuntime}
        profile="default"
        initialConversationId="main-owned-conversation"
        initialRuntimeRunId="main-owned-run"
      />,
    );
    await waitFor(() => expect(getAgentRuntimeRun).toHaveBeenCalled());
    expect(
      screen.queryByText("Uncommitted provider final"),
    ).not.toBeInTheDocument();
    expect(saveRuntimeConversation).not.toHaveBeenCalled();
    original = {
      ...original,
      revision: "3",
      activeRuntimeRunId: undefined,
      activeRuntimeRunOwner: undefined,
      messages: [
        {
          id: "main-owned-run-result",
          role: "agent",
          content: "Committed Main reply",
          createdAt: 3,
          execution: { runId: "main-owned-run", events: [] },
        },
      ],
      messageCount: 1,
    };
    window.dispatchEvent(
      new CustomEvent("agents-one:runtime-conversation-updated", {
        detail: { profile: "default", conversationId: original.id },
      }),
    );
    expect(await screen.findByText("Committed Main reply")).toBeInTheDocument();
    expect(saveRuntimeConversation).not.toHaveBeenCalled();
    view.unmount();
  });

  it("renders core Runtime controls in English", () => {
    i18nTestState.locale = "en";

    render(
      <RuntimeChat
        runId="runtime-english-controls"
        runtime={openCodeRuntime}
        profile="default"
        runtimeCatalog={{ [openCodeRuntime.id]: openCodeRuntime }}
        collaboration={{
          assignments: [
            {
              id: "implementation",
              role: "Implementation",
              runtimeId: openCodeRuntime.id,
            },
          ],
          execution: {
            status: "paused",
            roleRuns: [
              {
                assignmentId: "implementation",
                role: "Implementation",
                runtimeId: openCodeRuntime.id,
                status: "paused",
              },
            ],
            updatedAt: Date.now(),
          },
        }}
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Manage permissions for this task",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Model: Selected by the runtime" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", {
        name: "Reasoning level: Auto",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show web preview" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Agent collaboration dashboard"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Talk to OpenCode (Implementation)",
      }),
    );
    expect(screen.getByLabelText("Role intervention")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Instruction for the current role"),
    ).toBeInTheDocument();
  });

  it("rejects removed status commands without dispatching a task or native control", async () => {
    render(
      <RuntimeChat
        runId="runtime-command"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "提交 Runtime 状态命令" }),
    );
    await screen.findByText(
      "此命令已移除，请使用对话入口或输入框下方的模型控件。",
    );
    expect(executeAgentRuntimeCommand).not.toHaveBeenCalled();
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
  });

  it("opens a reply branch in a new task without replacing the parent conversation", async () => {
    const onConversationIdChange = vi.fn();
    const opened = vi.fn();
    window.addEventListener("agents-one:open-runtime-conversation", opened);

    render(
      <RuntimeChat
        runId="parent-task"
        runtime={piRuntime}
        profile="default"
        initialConversationId="parent-conversation"
        onConversationIdChange={onConversationIdChange}
        initialMessages={[
          {
            id: "user-1",
            role: "user",
            content: "请先完成第一步",
            createdAt: 1,
          },
          {
            id: "reply-1",
            role: "agent",
            content: "第一步已经完成",
            createdAt: 2,
          },
          {
            id: "user-2",
            role: "user",
            content: "这是父对话后续历史",
            createdAt: 3,
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByLabelText("从这条答复创建新对话分支"));

    await waitFor(() => {
      expect(forkRuntimeConversation).toHaveBeenCalledWith(
        "parent-conversation",
        expect.objectContaining({ forkedFromMessageId: "reply-1" }),
        "default",
      );
    });
    expect(opened).toHaveBeenCalledTimes(1);
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toBe(
      "branch-conversation",
    );
    expect(onConversationIdChange).not.toHaveBeenCalled();
    expect(screen.getByText("这是父对话后续历史")).toBeInTheDocument();
    expect(saveRuntimeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "parent-conversation",
        messages: expect.arrayContaining([
          expect.objectContaining({ id: "user-2" }),
        ]),
      }),
    );
    window.removeEventListener("agents-one:open-runtime-conversation", opened);
  });

  it("follows live output until the user scrolls back, then offers a jump to the latest message", () => {
    render(
      <RuntimeChat
        runId="scroll-follow"
        runtime={piRuntime}
        profile="default"
        initialMessages={[
          {
            id: "user-1",
            role: "user",
            content: "请持续展示最新进度",
            createdAt: 1,
          },
          {
            id: "reply-1",
            role: "agent",
            content: "正在执行第一步",
            createdAt: 2,
          },
        ]}
      />,
    );

    const messagePane = document.querySelector(
      ".runtime-chat .chat-messages",
    ) as HTMLDivElement;
    Object.defineProperties(messagePane, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1_200 },
      scrollTop: { configurable: true, writable: true, value: 120 },
    });

    fireEvent.scroll(messagePane);
    expect(
      screen.getByRole("button", { name: "回到最新消息" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "回到最新消息" }));
    expect(messagePane.scrollTop).toBe(1_200);
    expect(
      screen.queryByRole("button", { name: "回到最新消息" }),
    ).not.toBeInTheDocument();
  });

  it("shows compact lifecycle feedback without submitting a normal prompt", async () => {
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "compact",
          description: "压缩上下文",
          category: "Runtime",
          source: "desktop",
          target: "runtime-control",
          availability: "idle",
          argumentHint: "[保留重点]",
        },
      ],
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockResolvedValue({
      type: "handled",
      message: "Pi 上下文压缩完成：1200 → 300 tokens。",
      statePatch: {
        compacted: true,
        compaction: {
          trigger: "manual",
          tokensBefore: 1_200,
          tokensAfter: 300,
        },
      },
    });
    render(
      <RuntimeChat
        runId="runtime-compact"
        runtime={piRuntime}
        profile="default"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "提交 Runtime 压缩命令" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "确认压缩当前会话上下文" }),
    ).toBeInTheDocument();
    expect(screen.getByText("保留重点：保留接口")).toBeInTheDocument();
    expect(executeAgentRuntimeCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认压缩" }));

    expect(
      screen.queryByText("正在请求 Runtime 压缩当前会话上下文…"),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
        expect.objectContaining({ name: "compact", args: "保留接口" }),
      );
    });
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Pi 上下文压缩完成：1200 → 300 tokens。"),
    ).toBeInTheDocument();
    await waitFor(() => {
      const audit = saveRuntimeConversation.mock.calls
        .at(-1)?.[0]
        ?.messages.at(-1)?.controlAudit;
      expect(audit?.compaction).toEqual({
        trigger: "manual",
        tokensBefore: 1_200,
        tokensAfter: 300,
      });
    });
  });

  it("remembers accepted One thinking across remounts, rejects failed preferences and freezes toolbar while editing", async () => {
    localStorage.clear();
    const one: AgentRuntimeDefinition = {
      ...piRuntime,
      id: "one-preference-test",
      name: "One",
      kind: "one",
      config: { agentTransport: "local-sdk", model: "first" },
    };
    const levels = ["off", "minimal", "low", "medium", "high", "max"];
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: ["model", "thinking"].map((name) => ({
        name,
        description: name,
        category: "Runtime",
        source: "desktop",
        target: "runtime-control",
        availability: "idle",
      })),
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockImplementation(async (request) => {
      if (request.name === "model" && !request.args)
        return {
          type: "needs-input",
          input: "model-picker",
          models: [
            { id: "first", reasoningEfforts: levels },
            { id: "second", reasoningEfforts: levels },
          ],
        };
      if (request.args === "max")
        return { type: "error", message: "Rejected preference" };
      return { type: "handled", statePatch: { thinkingLevel: request.args } };
    });
    const view = render(
      <RuntimeChat
        runId="thinking-persist"
        runtime={one}
        profile="default"
        initialMessages={[
          {
            id: "one-previous-effort",
            content: "Done",
            role: "agent",
            createdAt: Date.now(),
            execution: {
              runId: "older-one",
              events: [],
              actualModel: { id: "first", effectiveThinkingLevel: "xhigh" },
            },
          },
        ]}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "思考等级：中" }),
    ).toHaveAttribute("title", expect.stringContaining("上轮：极高"));
    fireEvent.click(
      await screen.findByRole("button", { name: /模型：.*first/ }),
    );
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "高" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "false"),
    );
    expect(
      screen.getByRole("button", { name: "思考等级：中" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "高" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "最高" }));
    await screen.findByText("Rejected preference");
    expect(screen.getByRole("button", { name: "高" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.getByRole("button", { name: "思考等级：高" }),
    ).toBeInTheDocument();
    view.unmount();
    render(
      <RuntimeChat
        runId="thinking-restarted"
        runtime={one}
        profile="default"
      />,
    );
    expect(
      await screen.findByRole("button", { name: "思考等级：高" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "one-preference-test",
        expect.objectContaining({ thinkingLevel: "high" }),
      ),
    );
    localStorage.clear();
  });

  it("shows local Pi effort before opening and reuses one model query for both controls", async () => {
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: ["model", "thinking"].map((name) => ({
        name,
        description: name,
        category: "Runtime",
        source: "desktop",
        target: "runtime-control",
        availability: "idle",
      })),
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockImplementation(async (request) =>
      request.name === "model"
        ? {
            type: "needs-input",
            input: "model-picker",
            thinkingLevel: "medium",
            models: [
              {
                id: "local/test",
                isDefault: true,
                reasoningEfforts: ["medium", "high"],
              },
            ],
          }
        : { type: "handled", statePatch: { thinkingLevel: request.args } },
    );
    render(
      <RuntimeChat runId="pi-prefetch" runtime={piRuntime} profile="default" />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "思考等级：中" }),
    );
    await screen.findByRole("option", { name: "local/test" });
    fireEvent.click(screen.getByRole("button", { name: "高" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "false"),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "思考等级：高" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /模型：/ }));
    expect(await screen.findByRole("button", { name: "高" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      executeAgentRuntimeCommand.mock.calls.map(([req]) => req.name),
    ).toEqual(["model", "thinking"]);
  });

  it("routes the model label through the same Runtime /model handler", async () => {
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "model",
          description: "选择模型",
          category: "Runtime",
          source: "desktop",
          target: "runtime-control",
          availability: "any",
        },
      ],
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockImplementation(async (request) =>
      request.args
        ? {
            type: "handled",
            message: `当前会话已切换到模型：${request.args}`,
            statePatch: { model: request.args },
          }
        : {
            type: "needs-input",
            input: "model-picker",
            models: [{ id: "ark/glm-5.2" }],
          },
    );
    render(
      <RuntimeChat
        runId="runtime-model-label"
        runtime={piRuntime}
        profile="default"
      />,
    );

    const trigger = await screen.findByRole("button", {
      name: "模型：由运行时决定",
    });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.click(trigger);

    await waitFor(() =>
      expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
        expect.objectContaining({ name: "model", runtimeId: "pi-local" }),
      ),
    );
    expect(
      screen.getByRole("dialog", { name: "选择当前会话模型" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "ark/glm-5.2" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Runtime 命令正在等待补充输入。"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: "ark/glm-5.2" }));
    await waitFor(() => {
      expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
        expect.objectContaining({ name: "model", args: "ark/glm-5.2" }),
      );
    });
  });

  it("renders a readable execution-boundary badge instead of a raw host label", async () => {
    render(
      <RuntimeChat
        runId="runtime-isolation-badge"
        runtime={piRuntime}
        profile="default"
        initialMessages={[
          {
            id: "host-execution",
            role: "agent",
            content: "已完成本机分析。",
            createdAt: Date.now(),
            execution: {
              runId: "host-run",
              events: [],
              isolation: {
                level: "worktree",
                summary: "修改在隔离工作树中进行。",
              },
            },
          },
        ]}
      />,
    );

    const badge = await screen.findByLabelText("执行边界：worktree");
    expect(badge).toHaveTextContent("Worktree 分支");
    expect(badge).toHaveAttribute("title", "修改在隔离工作树中进行。");
  });

  it("keeps the composer model stable until the picker closes after a native switch", async () => {
    let resolveSwitch: ((result: Record<string, unknown>) => void) | undefined;
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "model",
          description: "选择模型",
          category: "Runtime",
          source: "desktop",
          target: "runtime-control",
          availability: "any",
        },
      ],
      fetchedAt: Date.now(),
    });
    executeAgentRuntimeCommand.mockImplementation((request) => {
      if (!request.args) {
        return Promise.resolve({
          type: "needs-input",
          input: "model-picker",
          models: [
            { id: "ark/deepseek-v4-flash" },
            { id: "ark/doubao-seed-2.1-turbo" },
          ],
        });
      }
      return new Promise((resolve) => {
        resolveSwitch = resolve;
      });
    });
    render(
      <RuntimeChat
        runId="runtime-model-optimistic"
        runtime={{
          ...piRuntime,
          config: { ...piRuntime.config, model: "ark/deepseek-v4-flash" },
        }}
        profile="default"
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "模型：ark/deepseek-v4-flash",
      }),
    );
    await screen.findByRole("dialog", { name: "选择当前会话模型" });
    fireEvent.click(
      screen.getByRole("option", { name: "ark/doubao-seed-2.1-turbo" }),
    );

    const trigger = screen.getByRole("button", {
      name: "模型：ark/deepseek-v4-flash",
    });
    expect(trigger).toBeEnabled();
    resolveSwitch?.({
      type: "handled",
      message: "当前会话已切换到模型：ark/doubao-seed-2.1-turbo",
      statePatch: { model: "ark/doubao-seed-2.1-turbo" },
    });
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "false"),
    );
    expect(trigger).toHaveTextContent("ark/deepseek-v4-flash");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(
      screen.getByRole("button", { name: "模型：ark/doubao-seed-2.1-turbo" }),
    ).toBeEnabled();
  });

  it("renders only matching native command progress as system feedback", async () => {
    let progressListener: ((progress: Record<string, unknown>) => void) | null =
      null;
    onAgentRuntimeCommandProgress.mockImplementation((listener) => {
      progressListener = listener;
      return vi.fn();
    });
    executeAgentRuntimeCommand.mockImplementation(async (request) => {
      progressListener?.({
        requestId: "other-command",
        runtimeId: "pi-local",
        phase: "progress",
        message: "这条旧命令不得显示。",
      });
      progressListener?.({
        requestId: request.requestId,
        runtimeId: request.runtimeId,
        phase: "progress",
        message: "Pi 正在整理并压缩会话上下文…",
      });
      return { type: "handled", message: "Pi 上下文压缩完成。" };
    });
    render(
      <RuntimeChat
        runId="runtime-command-progress"
        runtime={piRuntime}
        profile="default"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "提交 Runtime 压缩命令" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确认压缩" }));

    expect(
      await screen.findByText("Pi 正在整理并压缩会话上下文…"),
    ).toBeInTheDocument();
    expect(screen.queryByText("这条旧命令不得显示。")).not.toBeInTheDocument();
  });

  it("keeps unknown slash input on the control path even when it has attachments", async () => {
    executeAgentRuntimeCommand.mockResolvedValue({
      type: "error",
      message: "未知命令 /statuz。你是否想使用：/status？",
    });
    render(
      <RuntimeChat
        runId="runtime-unknown-command"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "提交未知 Runtime 命令" }),
    );

    await waitFor(() => {
      expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
        expect.objectContaining({ name: "statuz" }),
      );
    });
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      await screen.findByText("未知命令 /statuz。你是否想使用：/status？"),
    ).toBeInTheDocument();
  });

  it("refreshes an open scheduled-task conversation after its result is persisted", async () => {
    getRuntimeConversation.mockResolvedValue({
      id: "runtime-conv-schedule-open",
      title: "定时任务：知识库整理",
      createdAt: 1,
      updatedAt: 2,
      runtimeId: "pi-local",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeLocation: "local",
      workspace: "D:\\vault",
      accessMode: "full_access",
      messageCount: 2,
      messages: [
        {
          id: "scheduled-user",
          role: "user",
          content: "整理知识库",
          createdAt: 1,
        },
        {
          id: "scheduled-result",
          role: "agent",
          content: "知识库整理完成。",
          createdAt: 2,
          execution: {
            runId: "runtime-run-scheduled",
            events: [
              {
                id: "completed",
                type: "completed",
                summary: "Pi 已完成本轮任务。",
                createdAt: 2,
              },
            ],
          },
        },
      ],
    });
    render(
      <RuntimeChat
        runId="scheduled-open"
        runtime={piRuntime}
        profile="default"
        initialConversationId="runtime-conv-schedule-open"
        initialMessages={[
          {
            id: "scheduled-user",
            role: "user",
            content: "整理知识库",
            createdAt: 1,
          },
        ]}
      />,
    );

    expect(screen.queryByText("知识库整理完成。")).toBeNull();
    window.dispatchEvent(
      new CustomEvent("agents-one:runtime-conversation-updated", {
        detail: {
          profile: "default",
          conversationId: "runtime-conv-schedule-open",
        },
      }),
    );

    await screen.findByText("知识库整理完成。");
    expect(getRuntimeConversation).toHaveBeenCalledWith(
      "runtime-conv-schedule-open",
      "default",
    );
    expect(getRuntimeConversation.mock.results.at(-1)?.value).toBeDefined();
    expect(screen.getByText("完全访问")).toBeInTheDocument();
  });

  it("persists an explicit desktop policy on the observed revision and follows a later Owner update", async () => {
    const record = {
      id: "shared-policy-task",
      revision: "3",
      title: "Shared task",
      createdAt: 1,
      updatedAt: 2,
      runtimeId: "pi-local",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeLocation: "local",
      accessMode: "auto",
      messageCount: 0,
      messages: [],
    };
    getRuntimeConversation.mockResolvedValue(record);
    const patch = vi
      .fn()
      .mockResolvedValue({ ...record, revision: "4", accessMode: "analysis" });
    window.agentsOneAPI.setRuntimeConversationAccessMode = patch;
    render(
      <RuntimeChat
        runId="shared-policy"
        runtime={piRuntime}
        profile="default"
        initialConversationId={record.id}
      />,
    );
    const trigger = screen.getByRole("button", { name: "管理本轮任务权限" });
    expect(trigger).toHaveTextContent("自主模式");
    fireEvent.click(trigger);
    expect(
      screen
        .getAllByRole("menuitemradio")
        .map((el) => el.querySelector("strong")?.textContent),
    ).toEqual(["只读模式", "自主模式", "完全访问"]);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^只读/ }));
    await waitFor(() => expect(trigger).toHaveTextContent("只读模式"));
    expect(patch).toHaveBeenCalledWith(record.id, "analysis", "3", "default");
    expect(saveRuntimeConversation).not.toHaveBeenCalled();
    getRuntimeConversation.mockResolvedValue({
      ...record,
      revision: "5",
      accessMode: "full_access",
    });
    window.dispatchEvent(
      new CustomEvent("agents-one:runtime-conversation-updated", {
        detail: { profile: "default", conversationId: record.id },
      }),
    );
    await waitFor(() => expect(trigger).toHaveTextContent("完全访问"));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("resumes a scheduled Runtime run immediately when its conversation opens", async () => {
    getAgentRuntimeRun
      .mockResolvedValueOnce({
        id: "runtime-run-live-schedule",
        runtimeId: "pi-local",
        status: "running",
        startedAt: 1,
        output: "",
        events: [
          {
            id: "started",
            type: "started",
            summary: "任务已开始执行。",
            createdAt: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        id: "runtime-run-live-schedule",
        runtimeId: "pi-local",
        status: "succeeded",
        startedAt: 1,
        completedAt: 2,
        output: "定时整理完成。",
        events: [
          {
            id: "completed",
            type: "completed",
            summary: "任务执行完成。",
            createdAt: 2,
          },
        ],
      });

    render(
      <RuntimeChat
        runId="scheduled-live"
        runtime={piRuntime}
        profile="default"
        initialConversationId="runtime-conv-schedule-live"
        initialRuntimeRunId="runtime-run-live-schedule"
        initialMessages={[
          {
            id: "scheduled-user",
            role: "user",
            content: "整理知识库",
            createdAt: 1,
          },
        ]}
      />,
    );

    await screen.findByText("任务已受理，等待智能体响应…");
    await screen.findByText("定时整理完成。", {}, { timeout: 3_000 });
    expect(getAgentRuntimeRun).toHaveBeenCalledWith(
      "runtime-run-live-schedule",
    );
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "runtime-conv-schedule-live",
        activeRuntimeRunId: null,
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "agent",
            content: "定时整理完成。",
          }),
        ]),
      }),
    );
  });

  it("does not append a duplicate when background reconciliation wins the terminal race", async () => {
    getAgentRuntimeRun.mockResolvedValue({
      id: "runtime-run-background-finished",
      runtimeId: "pi-local",
      status: "succeeded",
      startedAt: 1,
      completedAt: 2,
      output: "后台完成。",
      events: [],
    });
    getRuntimeConversation.mockResolvedValue({
      id: "runtime-conv-background-finished",
      title: "定时任务：后台完成",
      createdAt: 1,
      updatedAt: 2,
      runtimeId: "pi-local",
      runtimeName: "Pi",
      runtimeKind: "pi",
      runtimeLocation: "local",
      messageCount: 2,
      messages: [
        { id: "user", role: "user", content: "执行", createdAt: 1 },
        {
          id: "result",
          role: "agent",
          content: "后台完成。",
          createdAt: 2,
          execution: {
            runId: "runtime-run-background-finished",
            events: [],
          },
        },
      ],
    });

    render(
      <RuntimeChat
        runId="scheduled-background-finished"
        runtime={piRuntime}
        profile="default"
        initialConversationId="runtime-conv-background-finished"
        initialRuntimeRunId="runtime-run-background-finished"
        initialMessages={[
          { id: "user", role: "user", content: "执行", createdAt: 1 },
        ]}
      />,
    );

    await screen.findByText("后台完成。");
    expect(screen.getAllByText("后台完成。")).toHaveLength(1);
  });

  it("blocks implementation roles before dispatch when collaboration remains read-only", () => {
    const assignment = {
      id: "implement",
      role: "实施",
      runtimeId: "pi-local",
      responsibility: "执行",
      workspaceAccess: "local_direct" as const,
    };

    expect(collaborationPermissionPreflight([assignment], "analysis")).toEqual([
      expect.objectContaining({
        assignment,
        reason: expect.stringContaining("完全访问"),
      }),
    ]);
    expect(
      collaborationPermissionPreflight([assignment], "full_access"),
    ).toEqual([]);
  });

  it("localizes collaboration preflight failures for English Runtime chats", () => {
    const translateEnglish = (
      key: string,
      options?: Record<string, unknown>,
    ): string => translate(key, "en", options);
    const implementation = {
      id: "implement",
      role: "Implementation",
      runtimeId: "pi-local",
      responsibility: "Deliver the change",
      workspaceAccess: "local_direct" as const,
    };
    const remoteEvidenceRole = {
      id: "remote-review",
      role: "Review",
      runtimeId: "hermes-home2",
      workspaceAccess: "evidence_bundle" as const,
    };

    expect(
      collaborationPermissionPreflight(
        [implementation],
        "analysis",
        [],
        translateEnglish,
      )[0]?.reason,
    ).toContain("Full access");
    expect(
      collaborationWorkspacePreflight(
        [remoteEvidenceRole],
        { "hermes-home2": hers2Runtime },
        undefined,
        translateEnglish,
      )[0]?.reason,
    ).toContain("no linked local project folder");
  });

  it("does not require a local project for work on a remote runtime's own device", () => {
    const assignment = {
      id: "remote-maintenance",
      role: "实施",
      runtimeId: "hermes-home2",
      responsibility: "维护智能体所在设备",
    };

    expect(
      collaborationWorkspacePreflight(
        [assignment],
        { "hermes-home2": hers2Runtime },
        undefined,
      ),
    ).toEqual([]);
  });

  it("accepts Office direct access for a capable remote role on a selected project", () => {
    const assignment = {
      id: "office-implement",
      role: "实施",
      runtimeId: "winpc-pi-office",
      responsibility: "修改办公项目",
    };

    expect(
      collaborationWorkspacePreflight(
        [assignment],
        { "winpc-pi-office": officePiRuntime },
        "D:\\office-project",
      ),
    ).toEqual([]);
  });

  it("rejects Office direct access without a project or a probed bridge", () => {
    const missingProject = collaborationWorkspacePreflight(
      [
        {
          id: "office-implement",
          role: "实施",
          runtimeId: "winpc-pi-office",
          workspaceAccess: "office_bridge",
        },
      ],
      { "winpc-pi-office": officePiRuntime },
      undefined,
    );
    expect(missingProject[0]?.reason).toContain("办公项目");

    const unsupported = collaborationWorkspacePreflight(
      [
        {
          id: "office-implement",
          role: "实施",
          runtimeId: "hermes-home2",
          workspaceAccess: "office_bridge",
        },
      ],
      { "hermes-home2": hers2Runtime },
      "D:\\office-project",
    );
    expect(unsupported[0]?.reason).toContain("尚未确认支持");
  });

  it("enables controlled Gateway attachments after probing artifact support", async () => {
    render(
      <RuntimeChat
        runId="chat-openclaw"
        runtime={gatewayRuntime}
        profile="default"
        initialConversationId="gateway-attachments-conversation"
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
        "data-attachments",
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await screen.findByText("brief.txt");

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "hermes-gateway",
        expect.objectContaining({
          prompt: expect.stringContaining("当前用户请求：\n检查输入"),
          mode: "safe_write",
          attachments: [testAttachment],
        }),
      ),
    );
    await screen.findByText("输入已读取。");
    // Wait for this conversation's terminal persistence checkpoint; separate
    // asynchronous chats may finish their saves in a different order.
    await waitFor(() =>
      expect(saveRuntimeConversation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "gateway-attachments-conversation",
          runtimeId: "hermes-gateway",
          activeRuntimeRunId: null,
          messages: expect.arrayContaining([
            expect.objectContaining({
              role: "user",
              content: "检查输入",
              attachments: [
                expect.objectContaining({
                  id: "attachment-1",
                  name: "brief.txt",
                  kind: "text-file",
                }),
              ],
            }),
            expect.objectContaining({ role: "agent", content: "输入已读取。" }),
          ]),
        }),
      ),
    );
  });

  it("retries an unavailable remote artifact without rerunning the task", async () => {
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-1",
      runtimeId: "hermes-gateway",
      status: "succeeded",
      output: "产物已生成。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      artifacts: [
        {
          id: "remote-report",
          kind: "file",
          label: "报告.pdf",
          unavailableReason: "下载暂时失败。",
        },
      ],
    });
    retryAgentRuntimeArtifact.mockResolvedValue({
      id: "run-1",
      runtimeId: "hermes-gateway",
      status: "succeeded",
      output: "产物已生成。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      artifacts: [
        {
          id: "remote-report",
          kind: "file",
          label: "报告.pdf",
          mime: "application/pdf",
          path: "C:\\Users\\tester\\AppData\\Local\\Temp\\报告.pdf",
        },
      ],
    });
    render(
      <RuntimeChat
        runId="chat-retry-artifact"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
        "data-attachments",
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await screen.findByRole("complementary", { name: "远程产物重新同步" });
    fireEvent.click(
      screen.getByRole("button", { name: "重新同步产物 报告.pdf" }),
    );

    await waitFor(() =>
      expect(retryAgentRuntimeArtifact).toHaveBeenCalledWith(
        "run-1",
        "remote-report",
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "远程产物重新同步" }),
      ).not.toBeInTheDocument(),
    );
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            execution: expect.objectContaining({
              artifacts: [
                expect.objectContaining({
                  id: "remote-report",
                  path: expect.stringContaining("报告.pdf"),
                }),
              ],
            }),
          }),
        ]),
      }),
    );
  });

  it("sends recent conversation context with a Gateway follow-up", async () => {
    render(
      <RuntimeChat
        runId="chat-openclaw-follow-up"
        runtime={gatewayRuntime}
        profile="default"
        initialMessages={[
          {
            id: "user-previous",
            role: "user",
            content: "先检查项目结构",
            createdAt: 1,
          },
          {
            id: "agent-previous",
            role: "agent",
            content: "已读取项目结构。",
            createdAt: 2,
          },
        ]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
        "data-attachments",
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "hermes-gateway",
        expect.objectContaining({
          prompt: expect.stringContaining("用户：先检查项目结构"),
          sessionId: undefined,
          conversation: true,
        }),
      ),
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "智能体：已读取项目结构。",
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "当前用户消息：检查输入",
    );
  });

  it("passes an explicitly selected project directory to local Codex", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-codex",
      runtimeId: "codex-local",
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-codex",
      runtimeId: "codex-local",
      status: "succeeded",
      output: "项目已读取。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="chat-codex"
        runtime={codexRuntime}
        profile="default"
      />,
    );

    expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
      "data-attachments",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
    fireEvent.click(screen.getByRole("button", { name: "选择文件夹…" }));
    await waitFor(() => expect(selectFolder).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "codex-local",
        expect.objectContaining({
          mode: "safe_write",
          fullAccessConfirmed: false,
          workspace: "D:\\selected-project",
          attachments: [testAttachment],
        }),
      ),
    );
    await screen.findByText("项目已读取。");
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runtimeId: "codex-local",
        workspace: "D:\\selected-project",
      }),
    );
  });

  it("does not inherit the agent's configured workspace in a new conversation", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-pi-dialogue",
      runtimeId: "pi-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-pi-dialogue",
      runtimeId: "pi-local",
      status: "succeeded",
      output: "普通对话已完成。",
      startedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="chat-pi-dialogue"
        runtime={piRuntime}
        profile="default"
      />,
    );

    expect(screen.getAllByText("自主模式").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "管理本轮任务权限" }));
    expect(
      screen.getByText(
        "可读取、查询、创建和编辑，支持联网检索；删除文档需要授权确认",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /自主模式/ }));
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "pi-local",
        expect.objectContaining({
          mode: "safe_write",
          workspace: undefined,
        }),
      ),
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].workspace).not.toBe(
      piRuntime.config.workspace,
    );
  });

  it("keeps a workspace-less OpenCode greeting automatic and persists the transcript", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-opencode-dialogue",
      runtimeId: "opencode-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-opencode-dialogue",
      runtimeId: "opencode-local",
      status: "succeeded",
      output: "OpenCode 已连接。",
      startedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="chat-opencode-dialogue"
        runtime={openCodeRuntime}
        profile="default"
      />,
    );

    expect(
      screen.getByRole("button", { name: "选择项目目录" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "opencode-local",
        expect.objectContaining({
          mode: "safe_write",
          workspace: undefined,
        }),
      ),
    );
    expect(await screen.findByText("OpenCode 已连接。")).toBeInTheDocument();
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runtimeKind: "opencode",
        messages: expect.arrayContaining([
          expect.objectContaining({ content: "OpenCode 已连接。" }),
        ]),
      }),
    );
    expect(
      screen.queryByText(
        "答复已收到，但本地会话记录保存失败；本轮运行已正常结束。",
      ),
    ).not.toBeInTheDocument();
  });

  it("does not claim an effective level when OpenCode ACP reports none", async () => {
    render(
      <RuntimeChat
        runId="chat-opencode-thinking-status"
        runtime={openCodeRuntime}
        profile="default"
      />,
    );

    const indicator = await screen.findByRole("status", {
      name: "思考等级：自动",
    });
    expect(indicator).toHaveTextContent("思考自动");
    expect(indicator).toHaveAttribute(
      "title",
      expect.stringContaining("当前运行时未上报实际思考等级。"),
    );
  });

  it("shows a confirmed remote level without treating it as a request", () => {
    render(
      <RuntimeChat
        runId="confirmed-effort"
        runtime={hers2Runtime}
        profile="default"
        initialMessages={[
          {
            id: "answer-with-effort",
            role: "agent",
            content: "Done",
            createdAt: Date.now(),
            execution: {
              runId: "run-with-effort",
              events: [],
              actualModel: { id: "real-model", effectiveThinkingLevel: "high" },
            },
          },
        ]}
      />,
    );
    const level = screen.getByRole("status", { name: "思考等级：高" });
    expect(level).toHaveAttribute("title", expect.stringContaining("上轮：高"));
    expect(level).toHaveTextContent("思考高");
    expect(level).not.toHaveTextContent(/自动|上轮/);
  });

  it("dispatches full access without selecting a project and displays the new permission descriptions", async () => {
    render(
      <RuntimeChat
        runId="chat-full-without-project"
        runtime={codexRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "管理本轮任务权限" }));
    expect(
      screen.getByText(
        "可读取、查询、创建和编辑，支持联网检索；删除文档需要授权确认",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "可读取、创建和编辑，支持联网检索；执行命令和删除文档无需逐条确认",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /完全访问/ }));
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "codex-local",
        expect.objectContaining({
          mode: "full_access",
          fullAccessConfirmed: true,
        }),
      ),
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].workspace).toBeUndefined();
    expect(selectFolder).not.toHaveBeenCalled();
  });

  it("starts a full-access run after the user chooses the permission", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-codex-full-access",
      runtimeId: "codex-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-codex-full-access",
      runtimeId: "codex-local",
      status: "succeeded",
      output: "已在项目目录完成更新。",
      startedAt: Date.now(),
      events: [
        {
          id: "event-tool",
          type: "tool_call",
          summary: "Codex 正在调用 bash。",
          createdAt: Date.now(),
        },
        {
          id: "event-completed",
          type: "completed",
          summary: "Codex 已完成本轮任务。",
          createdAt: Date.now(),
        },
      ],
    });
    render(
      <RuntimeChat
        runId="chat-codex-implementation"
        runtime={codexRuntime}
        profile="default"
      />,
    );

    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
    fireEvent.click(screen.getByRole("button", { name: "选择文件夹…" }));
    await waitFor(() => expect(selectFolder).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "管理本轮任务权限" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /完全访问/ }));
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "codex-local",
        expect.objectContaining({
          mode: "full_access",
          fullAccessConfirmed: true,
          workspace: "D:\\selected-project",
        }),
      ),
    );
    expect(confirm).not.toHaveBeenCalled();
    const trace = await screen.findByRole("button", { name: /执行过程/ });
    fireEvent.click(trace);
    await waitFor(() =>
      expect(screen.getAllByText("Terminal").length).toBeGreaterThan(0),
    );
    expect(screen.getAllByText("Codex 正在调用 bash。").length).toBeGreaterThan(
      0,
    );
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "agent",
            content: "已在项目目录完成更新。",
            execution: expect.objectContaining({
              runId: "run-codex-full-access",
              events: expect.arrayContaining([
                expect.objectContaining({
                  type: "tool_call",
                  summary: "Codex 正在调用 bash。",
                }),
              ]),
            }),
          }),
        ]),
      }),
    );
  });

  it("renders Gateway model and context metadata after the run completes", async () => {
    probeAgentRuntime.mockResolvedValueOnce({
      runtimeId: "hermes-home2",
      state: "healthy",
      checkedAt: Date.now(),
      capabilities: {
        chat: true,
        taskDispatch: true,
        streaming: true,
        cancellation: true,
        tools: true,
        memory: true,
        orchestration: false,
        readOnlyPlanning: false,
        mailbox: false,
        securityEvents: false,
        artifacts: true,
        artifactUpload: true,
        workspaceAccess: false,
      },
    });
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-hers-2",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValueOnce({
      id: "run-hers-2",
      runtimeId: "hermes-home2",
      status: "succeeded",
      output: "Hers-2 已完成。",
      startedAt: Date.now(),
      model: { provider: "ark", id: "glm-5.2", contextWindowTokens: 1_000_000 },
      usage: {
        inputTokens: 120,
        contextUsedTokens: 9_000,
        contextWindowTokens: 1_000_000,
      },
    });

    render(
      <RuntimeChat
        runId="chat-hers-2"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
        "data-attachments",
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await screen.findByText("Hers-2 已完成。");
    expect(screen.getByText("ark / glm-5.2")).toBeInTheDocument();
    expect(screen.getByTestId("runtime-context")).toHaveTextContent(
      "9000/1000000",
    );
  });

  it("keeps the last reported model visible while the next reply is pending", async () => {
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-model-pending",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockImplementationOnce(
      () => new Promise<never>(() => undefined),
    );

    render(
      <RuntimeChat
        runId="chat-model-pending"
        runtime={hers2Runtime}
        profile="default"
        initialMessages={[
          {
            id: "previous-answer",
            role: "agent",
            content: "上一轮答复。",
            createdAt: Date.now() - 1_000,
            execution: {
              runId: "previous-run",
              events: [],
              model: { provider: "ark", id: "glm-5.2" },
            },
          },
        ]}
      />,
    );

    expect(screen.getByText("ark / glm-5.2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(screen.getByText("ark / glm-5.2")).toBeInTheDocument();
    expect(screen.queryByText("由运行时决定")).not.toBeInTheDocument();
  });

  it("prioritizes a permission denial over a misleading provider success reply", async () => {
    const answer = "我已经删除了目标文件。";
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-remote-answer-with-error",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValueOnce({
      id: "run-remote-answer-with-error",
      runtimeId: "hermes-home2",
      status: "failed",
      output: answer,
      error: "[Agents One 权限不足] 当前自动权限不允许删除，请切换为完全访问。",
      startedAt: Date.now(),
      completedAt: Date.now(),
      events: [],
    });

    render(
      <RuntimeChat
        runId="chat-remote-answer-with-error"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await screen.findByText(
      "[Agents One 权限不足] 当前自动权限不允许删除，请切换为完全访问。",
    );
    expect(screen.queryByText(answer)).not.toBeInTheDocument();
  });

  it("keeps a remote final answer out of the thinking group when the operation also failed", async () => {
    const answer =
      "老大，删除被拒了：目标文件存在，但当前 Workspace Gateway 不允许 delete。";
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-remote-answer-with-error",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValueOnce({
      id: "run-remote-answer-with-error",
      runtimeId: "hermes-home2",
      status: "failed",
      output: answer,
      error: "Workspace operation failed",
      startedAt: Date.now(),
      completedAt: Date.now(),
      events: [
        {
          id: "remote-answer-progress",
          type: "progress",
          summary: answer,
          createdAt: Date.now(),
        },
      ],
    });

    render(
      <RuntimeChat
        runId="chat-remote-answer-with-error"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await screen.findByText(answer);
    expect(
      [...document.querySelectorAll(".chat-history-pre")].some(
        (node) => node.textContent === answer,
      ),
    ).toBe(false);
    expect(
      screen.queryByText("Workspace operation failed"),
    ).not.toBeInTheDocument();
  });

  it("shows the actual OpenCode model when the requested model falls back", () => {
    render(
      <RuntimeChat
        runId="chat-opencode-model-fallback"
        runtime={{
          ...openCodeRuntime,
          config: {
            ...openCodeRuntime.config,
            model: "opencode/deepseek-v4-flash-free",
          },
        }}
        profile="default"
        initialMessages={[
          {
            id: "opencode-answer",
            role: "agent",
            content: "我是 OpenCode。",
            createdAt: Date.now(),
            execution: {
              runId: "opencode-model-run",
              events: [],
              model: { provider: "opencode", id: "big-pickle" },
            },
          },
        ]}
      />,
    );

    expect(screen.getByText("opencode / big-pickle")).toBeInTheDocument();
    expect(
      screen.queryByText("opencode/deepseek-v4-flash-free"),
    ).not.toBeInTheDocument();
  });

  it("does not present input tokens as context occupancy", async () => {
    probeAgentRuntime.mockResolvedValueOnce({
      runtimeId: "hermes-home2",
      state: "healthy",
      checkedAt: Date.now(),
      capabilities: {
        chat: true,
        taskDispatch: true,
        streaming: true,
        cancellation: true,
        tools: true,
        memory: true,
        orchestration: false,
        readOnlyPlanning: false,
        mailbox: false,
        securityEvents: false,
        artifacts: true,
        artifactUpload: true,
        workspaceAccess: false,
      },
    });
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-hers-2-no-context",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValueOnce({
      id: "run-hers-2-no-context",
      runtimeId: "hermes-home2",
      status: "succeeded",
      output: "没有上下文占用元数据。",
      startedAt: Date.now(),
      model: { provider: "ark", id: "glm-5.2", contextWindowTokens: 1_000_000 },
      usage: { inputTokens: 120, contextWindowTokens: 1_000_000 },
    });

    render(
      <RuntimeChat
        runId="chat-hers-2-no-context"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
        "data-attachments",
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await screen.findByText("没有上下文占用元数据。");
    expect(screen.queryByTestId("runtime-context")).not.toBeInTheDocument();
    expect(getAgentRuntimeModelContextWindow).not.toHaveBeenCalled();
  });

  it("does not substitute a desktop window for missing remote capacity", () => {
    render(
      <RuntimeChat
        runId="chat-remote-unknown-context-capacity"
        runtime={hers2Runtime}
        profile="default"
        initialMessages={[
          {
            id: "unknown-window-answer",
            role: "agent",
            content: "已完成",
            createdAt: Date.now(),
            execution: {
              runId: "run-unknown-remote-window",
              events: [],
              model: { provider: "google", id: "gemini-4-hydrogen" },
              usage: { contextUsedTokens: 49_872 },
            },
          },
        ]}
      />,
    );
    expect(screen.queryByTestId("runtime-context")).not.toBeInTheDocument();
    expect(getAgentRuntimeModelContextWindow).not.toHaveBeenCalled();
  });

  it("restores local CLI context occupancy using Pi's selected model window", async () => {
    getAgentRuntimeModelContextWindow.mockResolvedValueOnce(1_000_000);
    render(
      <RuntimeChat
        runId="chat-pi-context-history"
        runtime={{
          ...piRuntime,
          config: {
            ...piRuntime.config,
            model: "ark/deepseek-v4-flash",
          },
        }}
        profile="default"
        initialMessages={[
          {
            id: "pi-context-answer",
            role: "agent",
            content: "上下文占用已上报。",
            createdAt: Date.now(),
            execution: {
              runId: "pi-context-run",
              events: [],
              model: { provider: "ark", id: "deepseek-v4-flash" },
              usage: { contextUsedTokens: 3_680 },
            },
          },
        ]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("runtime-context")).toHaveTextContent(
        "3680/1000000",
      ),
    );
    expect(getAgentRuntimeModelContextWindow).toHaveBeenCalledWith(
      "pi-local",
      "ark",
      "deepseek-v4-flash",
      "default",
    );
  });

  it("routes an interactive Runtime context gauge through /compact", async () => {
    getAgentRuntimeCommandCatalog.mockResolvedValue({
      commands: [
        {
          name: "compact",
          description: "压缩上下文",
          category: "Runtime",
          source: "desktop",
          target: "runtime-control",
          availability: "idle",
        },
      ],
      fetchedAt: Date.now(),
    });
    getAgentRuntimeModelContextWindow.mockResolvedValueOnce(1_000_000);
    executeAgentRuntimeCommand.mockResolvedValue({
      type: "handled",
      message: "compressed",
      statePatch: {
        compacted: true,
        compaction: {
          trigger: "manual",
          tokensBefore: 3680,
          tokensAfter: 450,
          tokensAfterEstimated: true,
          contextWindowTokens: 1_000_000,
        },
      },
    });
    const view = render(
      <RuntimeChat
        runId="runtime-context-compact"
        runtime={{
          ...piRuntime,
          config: { ...piRuntime.config, model: "ark/deepseek-v4-flash" },
        }}
        profile="default"
        initialMessages={[
          {
            id: "context-answer",
            role: "agent",
            content: "上下文占用已上报。",
            createdAt: Date.now(),
            execution: {
              runId: "context-run",
              events: [],
              model: { provider: "ark", id: "deepseek-v4-flash" },
              usage: { contextUsedTokens: 3_680 },
            },
          },
        ]}
      />,
    );

    await screen.findByTestId("runtime-context");
    fireEvent.click(
      await screen.findByRole("button", { name: "提交 Runtime 上下文压缩" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确认压缩" }));
    await waitFor(() =>
      expect(executeAgentRuntimeCommand).toHaveBeenCalledWith(
        expect.objectContaining({ name: "compact", runtimeId: "pi-local" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByTestId("runtime-context")).toHaveTextContent(
        "450/1000000",
      ),
    );
    const savedMessages =
      saveRuntimeConversation.mock.calls.at(-1)![0].messages;
    view.unmount();
    const reopened = render(
      <RuntimeChat
        runId="compact-reopened"
        runtime={piRuntime}
        profile="default"
        initialMessages={savedMessages}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("runtime-context")).toHaveTextContent(
        "450/1000000",
      ),
    );
    reopened.unmount();
    render(
      <RuntimeChat
        runId="compact-calibrated"
        runtime={piRuntime}
        profile="default"
        initialMessages={[
          ...savedMessages,
          {
            id: "after-compact",
            role: "agent",
            content: "continued",
            createdAt: Date.now() + 1000,
            execution: {
              runId: "newer-run",
              model: {
                id: "deepseek-v4-flash",
                contextWindowTokens: 1_000_000,
              },
              usage: { contextUsedTokens: 600 },
            },
          },
        ]}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("runtime-context")).toHaveTextContent(
        "600/1000000",
      ),
    );
  });

  it("opens the shared project tree and launches a terminal in its folder", async () => {
    render(
      <RuntimeChat
        runId="chat-pi-worktree"
        runtime={piRuntime}
        profile="default"
        initialWorkspace="D:\selected-project"
      />,
    );

    fireEvent.click(screen.getByTitle("显示项目树"));

    await screen.findByText("README.md");
    expect(readDirectory).toHaveBeenCalledWith("D:\\selected-project");

    fireEvent.click(screen.getByRole("button", { name: "在此打开终端" }));
    await waitFor(() =>
      expect(openTerminal).toHaveBeenCalledWith("D:\\selected-project"),
    );
  });

  it("opens the project tree for a remote Gateway workspace capability", async () => {
    probeAgentRuntime.mockResolvedValueOnce({
      runtimeId: "hermes-home2",
      state: "healthy",
      checkedAt: Date.now(),
      capabilities: {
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
        artifactUpload: true,
        workspaceAccess: true,
      },
    });
    render(
      <RuntimeChat
        runId="chat-hers-2-worktree"
        runtime={hers2Runtime}
        profile="default"
        initialWorkspace="test"
        initialWorkspaceId="project-test"
      />,
    );

    const treeButton = await screen.findByTitle("显示项目树");
    fireEvent.click(treeButton);

    await screen.findByText("remote-README.md");
    expect(readWorkspaceDirectory).toHaveBeenCalledWith("project-test", "");
    expect(readDirectory).not.toHaveBeenCalled();
  });

  it("offers full access for an Office Workspace Pi run and keeps the task permission", async () => {
    probeAgentRuntime.mockResolvedValueOnce({
      runtimeId: "winpc-pi",
      state: "healthy",
      checkedAt: Date.now(),
      capabilities: {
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
        permissionModes: ["analysis", "safe_write", "full_access"],
        officeWorkspace: {
          protocolVersion: 1,
          operations: [
            "workspace.read",
            "workspace.write",
            "workspace.process.start",
          ],
          maxOperationBytes: 262144,
          maxConcurrentExecutions: 1,
        },
      },
    });
    const endpoint = "https://example.test/agents-one/v1";
    render(
      <RuntimeChat
        runId="chat-winpc-pi-office"
        runtime={{
          id: "winpc-pi",
          name: "WinPC Pi",
          kind: "pi",
          adapterId: "pi-rpc",
          location: "remote",
          enabled: true,
          managed: "user",
          config: {
            endpoint,
            remoteGateway: { protocol: "agents-one-v1" },
          },
        }}
        profile="default"
        initialWorkspace="D:\\office-project"
        initialWorkspaceId="workspace-office"
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "管理本轮任务权限" }),
    );
    const fullAccess = screen.getByRole("menuitemradio", {
      name: /完全访问/,
    });
    expect(fullAccess).toBeEnabled();
    expect(fullAccess).toHaveTextContent(/可读取、创建和编辑/);
    expect(fullAccess).not.toHaveTextContent(/办公电脑执行/);
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(3);
    expect(menu).not.toHaveTextContent(/办公电脑执行|本轮授权|命令逐条确认/);
    expect(within(menu).getAllByText(/联网检索/)).toHaveLength(3);
    expect(menu.querySelectorAll("strong svg")).toHaveLength(3);
    fireEvent.click(fullAccess);
    expect(screen.queryByText("办公端选项")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "命令逐条确认" })).toBeNull();
    await waitFor(() => {
      const permissionButton = screen.getByRole("button", {
        name: "管理本轮任务权限",
      });
      expect(permissionButton).toHaveTextContent("完全访问");
    });
  });

  it("keeps remote Gateway host full access separate from the desktop Workspace Grant", async () => {
    render(
      <RuntimeChat
        runId="chat-hers-2-host-access"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    const permissionButton = await screen.findByRole("button", {
      name: "管理本轮任务权限",
    });
    fireEvent.click(permissionButton);
    const fullAccess = screen.getByRole("menuitemradio", {
      name: /完全访问/,
    });
    expect(fullAccess).toBeEnabled();
    fireEvent.click(fullAccess);
    expect(screen.getByText("完全访问")).toBeInTheDocument();
  });

  it("opens the shared Web Preview when a runtime message requests navigation", async () => {
    render(
      <RuntimeChat
        runId="chat-hers-2-web-preview"
        runtime={hers2Runtime}
        profile="default"
      />,
    );

    fireEvent(
      document,
      new CustomEvent("web-preview:navigate", {
        detail: "https://example.test/chart.html",
      }),
    );

    await waitFor(() =>
      expect(
        screen.getByDisplayValue("https://example.test/chart.html"),
      ).toBeInTheDocument(),
    );
    expect(document.querySelector(".web-preview-panel")).toBeInTheDocument();
  });

  it("uses the latest configured runtime avatar for an already-open conversation", () => {
    const avatar = "data:image/png;base64,YXZhdGFy";
    render(
      <RuntimeChat
        runId="chat-hers-2-avatar"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{
          "hermes-home2": { ...hers2Runtime, avatar },
        }}
        initialMessages={[
          {
            id: "agent-avatar-reply",
            role: "agent",
            content: "头像已更新。",
            createdAt: Date.now(),
          },
        ]}
      />,
    );

    expect(screen.getByAltText("Hers-2")).toHaveAttribute("src", avatar);
  });

  it("updates a historical turn to the latest runtime name and provider mark", () => {
    render(
      <RuntimeChat
        runId="chat-runtime-identity-refresh"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{
          "hermes-home2": { ...hers2Runtime, name: "家中 Hers" },
        }}
        initialMessages={[
          {
            id: "historical-reply",
            role: "agent",
            content: "历史回复。",
            createdAt: Date.now(),
            agentRuntimeId: "hermes-home2",
            agentName: "旧名称",
          },
        ]}
      />,
    );

    expect(screen.getByText("家中 Hers")).toBeInTheDocument();
    expect(screen.queryByText("旧名称")).not.toBeInTheDocument();
  });

  it("sends a runtime question choice as the next user turn", async () => {
    const { rerender } = render(
      <RuntimeChat
        runId="chat-runtime-question"
        runtime={piRuntime}
        profile="default"
        initialMessages={[
          {
            id: "question-user",
            role: "user",
            content: "帮我修改项目。",
            createdAt: Date.now(),
          },
          {
            id: "question-agent",
            role: "agent",
            content: [
              "需要确认范围。",
              "[Agents One 提问]",
              '{"question":"先改哪个？","choices":["代码","文档"],"allowFreeText":true}',
              "[/Agents One 提问]",
            ].join("\n"),
            createdAt: Date.now() + 1,
          },
        ]}
      />,
    );

    expect(screen.queryByText("需要确认范围。")).toBeInTheDocument();
    expect(screen.queryByText("[Agents One 提问]")).not.toBeInTheDocument();
    // A stable question callback must dispatch with the currently committed
    // runtime, not the runtime captured when the question was first rendered.
    rerender(
      <RuntimeChat
        runId="chat-runtime-question"
        runtime={codexRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "代码" }));
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        codexRuntime.id,
        expect.objectContaining({
          prompt: expect.stringContaining("代码"),
        }),
      ),
    );
  });

  it("keeps collaboration planning out of the compact composer toolbar", () => {
    const onRequestCollaboration = vi.fn();
    render(
      <RuntimeChat
        runId="chat-collaboration-entry"
        runtime={codexRuntime}
        profile="default"
        onRequestCollaboration={onRequestCollaboration}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "制定协作方案" }),
    ).not.toBeInTheDocument();
    expect(onRequestCollaboration).not.toHaveBeenCalled();
  });

  it("keeps collaboration control syntax out of ordinary single-agent requests", async () => {
    render(
      <RuntimeChat
        runId="chat-collaboration-policy"
        runtime={piRuntime}
        profile="default"
        runtimeCatalog={{
          "claude-local": claudeRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));

    const prompt = startAgentRuntimeTask.mock.calls[0][1].prompt as string;
    expect(prompt).toContain("检查输入");
    // Identity/environment/task-boundary text is owned by Main so it cannot
    // drift between Renderer surfaces.
    expect(prompt).toContain("当前用户请求：");
    expect(prompt).not.toContain("agents-one-collaboration-proposal");
  });

  it("keeps natural-language collaboration requests in single mode until the user changes mode", async () => {
    render(
      <RuntimeChat
        runId="chat-collaboration-policy-explicit"
        runtime={piRuntime}
        profile="default"
        runtimeCatalog={{
          "claude-local": claudeRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));

    const prompt = startAgentRuntimeTask.mock.calls[0][1].prompt as string;
    expect(prompt).toContain("当前用户请求：");
    expect(prompt).not.toContain("<agents-one-collaboration-proposal>");
    expect(prompt).toContain("请使用多智能体协作完成这个任务");
  });

  it("keeps environment and identity text out of the Renderer prompt", async () => {
    render(
      <RuntimeChat
        runId="chat-remote-environment-boundary"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{ "claude-local": claudeRuntime }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));

    const prompt = startAgentRuntimeTask.mock.calls[0][1].prompt as string;
    expect(prompt).toContain("当前用户请求：");
    expect(prompt).not.toContain(
      "你的原生工具、终端和绝对路径属于智能体所在设备",
    );
    expect(prompt).not.toContain("只有本轮明确附带 Workspace Grant");
    expect(prompt).not.toContain("agents-one-collaboration-proposal");
  });

  it("does not auto-start an agent-proposed collaboration without user consent", async () => {
    const onStartCollaboration = vi.fn();
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "run-unrequested-proposal",
      runtimeId: "hermes-home2",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValueOnce({
      id: "run-unrequested-proposal",
      runtimeId: "hermes-home2",
      status: "succeeded",
      output: [
        "我建议分成实施和复核两个角色。",
        "<agents-one-collaboration-proposal>",
        '{"title":"自行分工","assignments":[{"role":"实施","runtimeId":"hermes-home2"},{"role":"复核","runtimeId":"claude-local"}]}',
        "</agents-one-collaboration-proposal>",
      ].join("\n"),
      startedAt: Date.now(),
      completedAt: Date.now(),
    });

    render(
      <RuntimeChat
        runId="chat-unrequested-proposal"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{ "claude-local": claudeRuntime }}
        onStartCollaboration={onStartCollaboration}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await screen.findByText("我建议分成实施和复核两个角色。");
    expect(onStartCollaboration).not.toHaveBeenCalled();
    expect(screen.queryByText("建议启用多智能体协作")).not.toBeInTheDocument();
  });

  it("keeps a persisted runtime proposal available for optional manual adjustment", () => {
    const onRequestCollaboration = vi.fn();
    render(
      <RuntimeChat
        runId="chat-collaboration-proposal"
        runtime={piRuntime}
        profile="default"
        runtimeCatalog={{
          "pi-local": piRuntime,
          "claude-local": claudeRuntime,
        }}
        onRequestCollaboration={onRequestCollaboration}
        initialMessages={[
          {
            id: "proposal-message",
            role: "agent",
            createdAt: Date.now(),
            content: [
              "这个任务需要独立实施与复核。",
              "<agents-one-collaboration-proposal>",
              '{"title":"文档协作","reason":"需要独立复核","brief":"生成并验证文档","assignments":[{"role":"协调","runtimeId":"pi-local","responsibility":"拆分","context":"全部"},{"role":"实施","runtimeId":"claude-local","responsibility":"交付","context":"任务说明"}]}',
              "</agents-one-collaboration-proposal>",
            ].join("\n"),
          },
        ]}
      />,
    );

    expect(screen.getByText("建议启用多智能体协作")).toBeInTheDocument();
    expect(
      screen.queryByText("agents-one-collaboration-proposal"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "调整协作安排" }));
    expect(onRequestCollaboration).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "文档协作",
        assignments: expect.arrayContaining([
          expect.objectContaining({ role: "实施", runtimeId: "claude-local" }),
        ]),
      }),
    );
  });

  it("dispatches the configured collaboration for every message without relying on natural-language intent", async () => {
    const onStartCollaboration = vi.fn().mockResolvedValue({
      taskId: "chat-explicit-collaboration",
      projectFolder: "D:\\default",
      assignments: [
        {
          id: "lead",
          role: "项目负责人",
          runtimeId: "hermes-home2",
          responsibility: "编排、验收",
          workspaceAccess: "evidence_bundle",
        },
        {
          id: "implement",
          role: "实施",
          runtimeId: "pi-local",
          responsibility: "执行",
          workspaceAccess: "local_direct",
        },
        {
          id: "review",
          role: "复核",
          runtimeId: "claude-local",
          responsibility: "复核",
          workspaceAccess: "local_direct",
        },
      ],
    });
    let call = 0;
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: `explicit-run-${++call}`,
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => {
      const phase = ((Number(id.split("-").at(-1)) - 1) % 4) + 1;
      return {
        id,
        runtimeId:
          phase === 2
            ? "pi-local"
            : phase === 3
              ? "claude-local"
              : "hermes-home2",
        status: "succeeded",
        output:
          phase === 2
            ? "已完成实施。"
            : phase === 3 || phase === 4
              ? "[验收结论]\n状态：通过\n依据：#1\n结论：文件已核验。"
              : "已完成编排，下一步由 Pi 执行。",
        startedAt: Date.now(),
        completedAt: Date.now(),
        ...(phase === 2
          ? {
              artifacts: [
                {
                  kind: "file",
                  label: "multi-agent-smoke-test.txt",
                  path: "multi-agent-smoke-test.txt",
                  sha256: "b".repeat(64),
                  sourceMachine: "本机工作区",
                  changeSummary: "创建冒烟测试文件。",
                },
              ],
            }
          : {}),
      };
    });
    render(
      <RuntimeChat
        runId="chat-explicit-collaboration"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{
          "claude-local": claudeRuntime,
          "pi-local": piRuntime,
        }}
        collaboration={{
          ...(await onStartCollaboration()),
          taskMode: "collaboration",
        }}
        onStartCollaboration={onStartCollaboration}
      />,
    );

    selectFullAccess();
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(4));
    expect(
      startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
    ).toEqual(["hermes-home2", "pi-local", "claude-local", "hermes-home2"]);
    // The platform-owned remote final review receives only the verified
    // handoff/artifact evidence and must not probe a different filesystem.
    expect(startAgentRuntimeTask.mock.calls[3][1].attachments).toBeUndefined();
    const saved = saveRuntimeConversation.mock.calls.at(-1)?.[0];
    expect(linkTaskCollaboration).toHaveBeenCalledWith(
      {
        taskId: "chat-explicit-collaboration",
        conversationId: saved.id,
      },
      "default",
    );
    expect(
      saved.messages.filter(
        (message: { role: string; content: string }) =>
          message.role === "user" && message.content === "检查输入",
      ),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "调整协作安排" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "停止测试任务" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByLabelText("协作进展")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(8));
    expect(startAgentRuntimeTask.mock.calls.slice(4).map(([id]) => id)).toEqual(
      ["hermes-home2", "pi-local", "claude-local", "hermes-home2"],
    );
  });

  it("blocks incomplete collaboration instead of silently running the current agent", async () => {
    render(
      <RuntimeChat
        runId="incomplete-team"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "incomplete-team",
          taskMode: "collaboration",
          assignments: [
            {
              id: "lead",
              role: "项目负责人",
              runtimeId: "pi-local",
              responsibility: "编排",
            },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));
    await screen.findByText(
      "协作分工不完整或智能体不可用，请先调整分工；本次未派发。",
    );
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "retains live trace and stop across conversation refresh, then cancels owned branches (DAG=%s)",
    async (dag) => {
      const stopped = new Set<string>();
      startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
        id: "owned-" + runtimeId,
        runtimeId,
        status: "running",
        output: "",
        startedAt: Date.now(),
      }));
      getAgentRuntimeRun.mockImplementation(async (id: string) => ({
        id,
        runtimeId: id.slice(6),
        status: stopped.has(id) ? "cancelled" : "running",
        output: "",
        startedAt: Date.now(),
        events: [
          {
            id: "live-" + id,
            type: "progress",
            summary: "协作实时记录 " + id,
            createdAt: Date.now(),
          },
        ],
      }));
      vi.mocked(window.agentsOneAPI.cancelAgentRuntimeTask).mockImplementation(
        async (id) => {
          stopped.add(id);
          return true;
        },
      );
      const assignments = [
        {
          id: "a",
          role: "资料研究",
          runtimeId: "pi-local",
          ...(dag ? { dependsOn: [] } : {}),
        },
        {
          id: "b",
          role: "分析研判",
          runtimeId: "claude-local",
          ...(dag ? { dependsOn: [] } : {}),
        },
        {
          id: "join",
          role: "复核",
          runtimeId: "codex-local",
          ...(dag ? { dependsOn: ["a", "b"] } : {}),
        },
      ];
      render(
        <RuntimeChat
          runId="owned-live"
          runtime={piRuntime}
          profile="default"
          collaboration={{ assignments }}
          runtimeCatalog={{
            "pi-local": piRuntime,
            "claude-local": claudeRuntime,
            "codex-local": codexRuntime,
          }}
        />,
      );
      window.dispatchEvent(
        new CustomEvent("agents-one:submit-task-message", {
          detail: {
            runId: "owned-live",
            content: "协作观察与停止",
            collaboration: { taskId: "owned-task", assignments },
          },
        }),
      );
      expect(
        await screen.findByText("协作实时记录 owned-pi-local"),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(dag ? 2 : 1),
      );
      const persisted = saveRuntimeConversation.mock.calls.at(-1)![0];
      getRuntimeConversation.mockResolvedValue({
        ...persisted,
        id: persisted.id,
        revision: "999",
        messages: [
          {
            id: "stale",
            role: "agent",
            content: "旧快照不得覆盖",
            createdAt: 1,
          },
        ],
        activeRuntimeRunId: undefined,
      });
      window.dispatchEvent(
        new CustomEvent("agents-one:runtime-conversation-updated", {
          detail: { profile: "default", conversationId: persisted.id },
        }),
      );
      await waitFor(() => expect(getRuntimeConversation).toHaveBeenCalled());
      expect(screen.queryByText("旧快照不得覆盖")).not.toBeInTheDocument();
      expect(
        screen.getByText("协作实时记录 owned-pi-local"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "停止测试任务" }));
      await waitFor(
        () =>
          expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
            expect.objectContaining({
              execution: expect.objectContaining({
                status: "cancelled",
                completedAt: expect.any(Number),
              }),
            }),
            "default",
          ),
        { timeout: 5000 },
      );
      expect(window.agentsOneAPI.cancelAgentRuntimeTask).toHaveBeenCalledWith(
        "owned-pi-local",
      );
      if (dag)
        expect(window.agentsOneAPI.cancelAgentRuntimeTask).toHaveBeenCalledWith(
          "owned-claude-local",
        );
      expect(startAgentRuntimeTask).toHaveBeenCalledTimes(dag ? 2 : 1);
      expect(
        screen.queryByRole("button", { name: "停止测试任务" }),
      ).not.toBeInTheDocument();
      expect(
        startAgentRuntimeTask.mock.calls.every(
          ([, input]) => input.mode === "safe_write",
        ),
      ).toBe(true);
    },
  );
  it("reports cancellation failure without declaring the still-running agent cancelled", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "cancel-fails",
      runtimeId: "pi-local",
      status: "running",
      output: "",
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "cancel-fails",
      runtimeId: "pi-local",
      status: "running",
      output: "",
    });
    vi.mocked(window.agentsOneAPI.cancelAgentRuntimeTask).mockResolvedValue(
      false,
    );
    const assignments = [
      { id: "a", role: "资料研究", runtimeId: "pi-local", dependsOn: [] },
      { id: "b", role: "复核", runtimeId: "codex-local", dependsOn: ["a"] },
    ];
    render(
      <RuntimeChat
        runId="cancel-failure"
        runtime={piRuntime}
        profile="default"
        collaboration={{ assignments }}
        runtimeCatalog={{ "pi-local": piRuntime, "codex-local": codexRuntime }}
      />,
    );
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "cancel-failure",
          content: "停止失败反馈",
          collaboration: { taskId: "cancel-failure-task", assignments },
        },
      }),
    );
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "停止测试任务" }));
    await waitFor(
      () =>
        expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
          expect.objectContaining({
            execution: expect.objectContaining({
              status: "waiting_for_user",
              roleRuns: expect.arrayContaining([
                expect.objectContaining({
                  assignmentId: "a",
                  status: "waiting_for_user",
                  error: expect.stringContaining("尚未确认停止"),
                }),
              ]),
            }),
          }),
          "default",
        ),
      { timeout: 5000 },
    );
    expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1);
  });

  it("cancels a start that resolves after stop without dispatching downstream work", async () => {
    let finishStart!: (value: unknown) => void;
    startAgentRuntimeTask.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStart = resolve;
        }),
    );
    const assignments = [
      { id: "a", role: "资料研究", runtimeId: "pi-local", dependsOn: [] },
      { id: "b", role: "复核", runtimeId: "codex-local", dependsOn: ["a"] },
    ];
    render(
      <RuntimeChat
        runId="late-start"
        runtime={piRuntime}
        profile="default"
        collaboration={{ assignments }}
        runtimeCatalog={{ "pi-local": piRuntime, "codex-local": codexRuntime }}
      />,
    );
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "late-start",
          content: "启动时停止",
          collaboration: { taskId: "late-task", assignments },
        },
      }),
    );
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "停止测试任务" }));
    finishStart({
      id: "late-native-run",
      runtimeId: "pi-local",
      status: "running",
      output: "",
    });
    await waitFor(() =>
      expect(window.agentsOneAPI.cancelAgentRuntimeTask).toHaveBeenCalledWith(
        "late-native-run",
      ),
    );
    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          execution: expect.objectContaining({ status: "cancelled" }),
        }),
        "default",
      ),
    );
    expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1);
  });

  it("renders collaboration reasoning and tool events while the assigned runtime is still running", async () => {
    startAgentRuntimeTask.mockResolvedValueOnce({
      id: "live-collaboration-run",
      runtimeId: "pi-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
      events: [],
    });
    getAgentRuntimeRun
      .mockResolvedValueOnce({
        id: "live-collaboration-run",
        runtimeId: "pi-local",
        status: "running",
        output: "",
        startedAt: Date.now(),
        events: [
          {
            id: "thought-1",
            type: "progress",
            summary: "正在检查交付文件。",
            createdAt: Date.now(),
          },
          {
            id: "tool-1",
            type: "tool_call",
            summary: "Pi Agent 调用 read：D:\\default\\smoke-test.txt",
            createdAt: Date.now(),
            tool: {
              name: "read",
              kind: "tool",
              callId: "call-read-1",
              inputSummary: "D:\\default\\smoke-test.txt",
            },
          },
        ],
      })
      // First poll returns the running reasoning/tool events; every later poll
      // returns the succeeded run. A persistent mock (not once) keeps the test
      // stable when the collaboration DAG polls more than twice under load.
      .mockResolvedValue({
        id: "live-collaboration-run",
        runtimeId: "pi-local",
        status: "succeeded",
        output: "复核完成。",
        startedAt: Date.now(),
        completedAt: Date.now(),
        events: [],
      });

    render(
      <RuntimeChat
        runId="live-collaboration"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            {
              id: "review",
              role: "复核",
              runtimeId: "pi-local",
              responsibility: "只读复核交付物",
              workspaceAccess: "local_direct",
            },
          ],
        }}
        runtimeCatalog={{ "pi-local": piRuntime }}
      />,
    );

    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "live-collaboration",
          content: "复核冒烟测试交付物",
          collaboration: {
            taskId: "live-collaboration-task",
            projectFolder: "D:\\default",
            assignments: [
              {
                id: "review",
                role: "复核",
                runtimeId: "pi-local",
                responsibility: "只读复核交付物",
                workspaceAccess: "local_direct",
              },
            ],
          },
        },
      }),
    );

    const traces = await screen.findAllByRole("button", { name: /执行过程/ });
    for (const trace of traces) fireEvent.click(trace);
    expect(await screen.findByText("正在检查交付文件。")).toBeInTheDocument();
    expect(screen.getAllByText("Read File").length).toBeGreaterThan(0);
    expect(document.querySelector(".chat-agent-name")?.textContent).toBe("Pi");
    expect(
      (await screen.findAllByText("复核完成。", {}, { timeout: 8_000 })).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("正在检查交付文件。")).toBeInTheDocument();
  }, 15_000);

  it("routes a failed review back to implementation and closes only after re-review and lead acceptance", async () => {
    const assignments = [
      {
        id: "lead",
        role: "项目负责人",
        runtimeId: "hermes-home2",
        workspaceAccess: "evidence_bundle" as const,
      },
      {
        id: "implement",
        role: "实施",
        runtimeId: "pi-local",
        workspaceAccess: "local_direct" as const,
      },
      {
        id: "review",
        role: "复核",
        runtimeId: "claude-local",
        workspaceAccess: "local_direct" as const,
      },
    ];
    const runtimeOrder = [
      "hermes-home2",
      "pi-local",
      "claude-local",
      "pi-local",
      "claude-local",
      "hermes-home2",
    ];
    let startIndex = 0;
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: `closed-loop-${++startIndex}`,
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => {
      const attempt = Number(id.split("-").at(-1));
      const runtimeId = runtimeOrder[attempt - 1];
      const implementation = attempt === 2 || attempt === 4;
      const failedReview = attempt === 3;
      return {
        id,
        runtimeId,
        status: "succeeded",
        output: implementation
          ? `第 ${attempt === 2 ? 1 : 2} 次实施完成。`
          : failedReview
            ? "[验收结论]\n状态：不通过\n依据：#1\n结论：文件内容不符合要求，请 Pi 修正。"
            : attempt === 5 || attempt === 6
              ? "[验收结论]\n状态：通过\n依据：#1\n结论：修正后的文件符合要求。"
              : "已完成编排。",
        startedAt: Date.now(),
        completedAt: Date.now(),
        ...(implementation
          ? {
              artifacts: [
                {
                  kind: "file",
                  label: "multi-agent-smoke-test.txt",
                  path: "multi-agent-smoke-test.txt",
                  sha256: (attempt === 2 ? "a" : "b").repeat(64),
                  sourceMachine: "本机工作区",
                  changeSummary:
                    attempt === 2 ? "首次创建。" : "按复核意见修正。",
                },
              ],
            }
          : {}),
      };
    });

    render(
      <RuntimeChat
        runId="collaboration-closed-loop"
        runtime={hers2Runtime}
        profile="default"
        initialWorkspace="D:\\default"
        collaboration={{ assignments }}
        runtimeCatalog={{
          "hermes-home2": hers2Runtime,
          "pi-local": piRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );
    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-closed-loop",
          content: "闭环测试",
          collaboration: {
            taskId: "collaboration-closed-loop-task",
            assignments,
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(6));
    expect(
      startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
    ).toEqual(runtimeOrder);
    expect(startAgentRuntimeTask.mock.calls[3][1].prompt).toContain(
      "文件内容不符合要求",
    );
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-closed-loop-task",
        execution: expect.objectContaining({
          status: "succeeded",
          roleRuns: expect.arrayContaining([
            expect.objectContaining({
              assignmentId: "implement",
              attempt: 2,
              status: "succeeded",
            }),
          ]),
          acceptance: expect.objectContaining({ status: "passed" }),
        }),
      }),
      "default",
    );
  });

  it("does not dispatch a model proposal in ordinary mode even when the message mentions collaboration", async () => {
    const assignments = [
      {
        id: "lead",
        role: "项目负责人",
        runtimeId: "hermes-home2",
        workspaceAccess: "evidence_bundle" as const,
      },
      {
        id: "implement",
        role: "实施",
        runtimeId: "pi-local",
        workspaceAccess: "local_direct" as const,
      },
      {
        id: "review",
        role: "复核",
        runtimeId: "claude-local",
        workspaceAccess: "local_direct" as const,
      },
    ];
    const onStartCollaboration = vi.fn().mockResolvedValue({
      taskId: "auto-proposal-task",
      projectFolder: "D:\\default",
      assignments,
    });
    let call = 0;
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: `auto-proposal-run-${++call}`,
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId:
        id === "auto-proposal-run-2"
          ? "pi-local"
          : id === "auto-proposal-run-3"
            ? "claude-local"
            : "hermes-home2",
      status: "succeeded",
      output:
        id === "auto-proposal-run-1"
          ? [
              "我来负责安排并终验。",
              "<agents-one-collaboration-proposal>",
              JSON.stringify({
                title: "自动协作",
                brief: "生成并复核测试文件",
                assignments: [
                  { role: "协调", runtimeId: "hermes-home2" },
                  { role: "实施", runtimeId: "pi-local" },
                  { role: "复核", runtimeId: "claude-local" },
                ],
              }),
              "</agents-one-collaboration-proposal>",
            ].join("\n")
          : id === "auto-proposal-run-2"
            ? "文件已生成。"
            : "[验收结论]\n状态：通过\n依据：#1\n结论：文件符合要求。",
      startedAt: Date.now(),
      completedAt: Date.now(),
      ...(id === "auto-proposal-run-2"
        ? {
            artifacts: [
              {
                kind: "file",
                label: "smoke.txt",
                path: "smoke.txt",
                sha256: "c".repeat(64),
                sourceMachine: "本机工作区",
                changeSummary: "创建 smoke.txt。",
              },
            ],
          }
        : {}),
    }));
    render(
      <RuntimeChat
        runId="auto-proposal-chat"
        runtime={hers2Runtime}
        profile="default"
        runtimeCatalog={{
          "pi-local": piRuntime,
          "claude-local": claudeRuntime,
        }}
        onStartCollaboration={onStartCollaboration}
      />,
    );

    selectFullAccess();
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(onStartCollaboration).not.toHaveBeenCalled();
    const saved = saveRuntimeConversation.mock.calls.at(-1)?.[0];
    expect(
      saved.messages.filter(
        (message: { role: string; content: string }) =>
          message.role === "user" &&
          message.content === "请使用多智能体协作完成这个任务。",
      ),
    ).toHaveLength(1);
  });

  it("passes controlled attachments and the selected project to Claude Code", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-claude",
      runtimeId: "claude-local",
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-claude",
      runtimeId: "claude-local",
      status: "succeeded",
      output: "Claude Code 已读取项目。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="chat-claude"
        runtime={claudeRuntime}
        profile="default"
      />,
    );

    expect(screen.getByTestId("runtime-composer")).toHaveAttribute(
      "data-attachments",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
    fireEvent.click(screen.getByRole("button", { name: "选择文件夹…" }));
    await waitFor(() => expect(selectFolder).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "claude-local",
        expect.objectContaining({
          prompt: expect.stringContaining("检查输入"),
          workspace: "D:\\selected-project",
          attachments: [testAttachment],
        }),
      ),
    );
    await screen.findByText("Claude Code 已读取项目。");
    expect(saveRuntimeConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runtimeId: "claude-local",
        workspace: "D:\\selected-project",
      }),
    );
  });

  it("sends bounded conversation context when Claude Code has no resumable session", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-claude-follow-up",
      runtimeId: "claude-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-claude-follow-up",
      runtimeId: "claude-local",
      status: "succeeded",
      output: "上下文已延续。",
      startedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="chat-claude-follow-up"
        runtime={claudeRuntime}
        profile="default"
        initialMessages={[
          {
            id: "user-previous",
            role: "user",
            content: "附件标记是什么？",
            createdAt: 1,
          },
          {
            id: "agent-previous",
            role: "agent",
            content: "AO-U5-20260717",
            createdAt: 2,
          },
          {
            id: "system-previous",
            role: "system",
            content: "这条错误不应进入上下文",
            createdAt: 3,
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "claude-local",
        expect.objectContaining({
          prompt: expect.stringContaining("智能体：AO-U5-20260717"),
          sessionId: undefined,
        }),
      ),
    );
    const prompt = startAgentRuntimeTask.mock.calls[0][1].prompt as string;
    expect(prompt).toContain("当前用户消息：检查输入");
    expect(prompt).not.toContain("这条错误不应进入上下文");
  });

  it("continues Claude Code with its persisted CLI session when one exists", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-claude-resume",
      runtimeId: "claude-local",
      status: "running",
      output: "",
      startedAt: Date.now(),
      sessionId: "11111111-1111-4111-8111-111111111111",
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-claude-resume",
      runtimeId: "claude-local",
      status: "succeeded",
      output: "已续接 Claude Code 对话。",
      startedAt: Date.now(),
      sessionId: "11111111-1111-4111-8111-111111111111",
    });
    render(
      <RuntimeChat
        runId="chat-claude-resume"
        runtime={claudeRuntime}
        profile="default"
        initialRuntimeSessionId="11111111-1111-4111-8111-111111111111"
        initialMessages={[
          {
            id: "previous-user",
            role: "user",
            content: "先检查配置",
            createdAt: 1,
          },
          {
            id: "previous-agent",
            role: "agent",
            content: "配置正常。",
            createdAt: 2,
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "发送测试输入" }));

    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "claude-local",
        expect.objectContaining({
          prompt: expect.stringContaining("检查输入"),
          sessionId: "11111111-1111-4111-8111-111111111111",
        }),
      ),
    );
  });

  it("runs collaboration roles in order and forwards only real prior handoffs", async () => {
    const outputs: Record<string, string> = {
      "run-lead": "已完成任务拆分：先实施，再测试。",
      "run-implement": "已完成代码修改：src/feature.ts。",
      "run-test": "测试通过：3/3。",
    };
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id:
        runtimeId === "pi-local"
          ? "run-lead"
          : runtimeId === "codex-local"
            ? "run-implement"
            : "run-test",
      runtimeId,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId:
        id === "run-lead"
          ? "pi-local"
          : id === "run-implement"
            ? "codex-local"
            : "claude-local",
      status: "succeeded",
      output: outputs[id],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(id === "run-implement"
        ? {
            artifacts: [
              {
                kind: "diff",
                label: "Git diff",
                content: "diff --git a/src/feature.ts",
              },
            ],
          }
        : {}),
    }));

    render(
      <RuntimeChat
        runId="collaboration-runtime"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            {
              id: "lead",
              role: "协调",
              runtimeId: "pi-local",
              responsibility: "拆分与交接",
            },
            {
              id: "implement",
              role: "实施",
              runtimeId: "codex-local",
              responsibility: "开发交付",
            },
            {
              id: "test",
              role: "测试",
              runtimeId: "claude-local",
              responsibility: "测试复核",
            },
          ],
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-runtime",
          content: "完成一个三阶段协作测试",
          collaboration: {
            taskId: "collaboration-task",
            projectFolder: "D:\\collaboration-project",
            assignments: [
              {
                id: "lead",
                role: "协调",
                runtimeId: "pi-local",
                responsibility: "拆分与交接",
              },
              {
                id: "implement",
                role: "实施",
                runtimeId: "codex-local",
                responsibility: "开发交付",
              },
              {
                id: "test",
                role: "测试",
                runtimeId: "claude-local",
                responsibility: "测试复核",
              },
            ],
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(3));
    expect(
      startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
    ).toEqual(["pi-local", "codex-local", "claude-local"]);
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "只执行“协调”角色",
    );
    expect(startAgentRuntimeTask.mock.calls[1][1].prompt).toContain(
      "【协调 已完成】",
    );
    expect(startAgentRuntimeTask.mock.calls[1][1].prompt).toContain(
      "已完成任务拆分",
    );
    expect(startAgentRuntimeTask.mock.calls[2][1].prompt).toContain(
      "【实施 已完成】",
    );
    expect(startAgentRuntimeTask.mock.calls[2][1].mode).toBe("full_access");
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-task",
        execution: expect.objectContaining({ status: "needs_review" }),
      }),
      "default",
    );
  });

  it("dispatches DAG branches in parallel and waits for both before the join", async () => {
    let branchesReleased = false;
    let call = 0;
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: `dag-${runtimeId}-${++call}`,
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => {
      const runtimeId = id.split("-").slice(1, -1).join("-");
      const isBranch =
        runtimeId === "codex-local" || runtimeId === "claude-local";
      if (isBranch && !branchesReleased) {
        return {
          id,
          runtimeId,
          status: "running",
          output: "",
          startedAt: Date.now(),
        };
      }
      return {
        id,
        runtimeId,
        status: "succeeded",
        sessionId: `child-session-${runtimeId}`,
        output:
          runtimeId === "hermes-gateway"
            ? "[验收结论]\n状态：通过\n依据：#1 #2\n结论：两个分支均完成。"
            : `${runtimeId} 完成`,
        startedAt: Date.now(),
        completedAt: Date.now(),
        ...(isBranch
          ? {
              artifacts: [
                {
                  kind: "file",
                  label: `${runtimeId}.txt`,
                  path: `${runtimeId}.txt`,
                  sha256: "d".repeat(64),
                  sourceMachine: "本机工作区",
                  changeSummary: "创建分支产物。",
                },
              ],
            }
          : {}),
      };
    });
    const assignments = [
      { id: "plan", role: "设计", runtimeId: "pi-local", dependsOn: [] },
      {
        id: "front",
        role: "开发前端",
        runtimeId: "codex-local",
        dependsOn: ["plan"],
        workspaceAccess: "local_direct" as const,
      },
      {
        id: "back",
        role: "开发后端",
        runtimeId: "claude-local",
        dependsOn: ["plan"],
        workspaceAccess: "local_direct" as const,
      },
      {
        id: "join",
        role: "验收",
        runtimeId: "hermes-gateway",
        dependsOn: ["front", "back"],
        workspaceAccess: "remote_mapping" as const,
        workspaceRef: "D:\\default",
      },
    ];
    render(
      <RuntimeChat
        runId="dag-collaboration"
        runtime={piRuntime}
        profile="default"
        initialRuntimeSessionId="parent-pi-session"
        initialMessages={[
          {
            id: "parent-history",
            role: "agent",
            content: "主会话已有答复",
            createdAt: 1,
          },
        ]}
        collaboration={{ assignments }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
          "hermes-gateway": gatewayRuntime,
        }}
      />,
    );
    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "dag-collaboration",
          content: "并行开发后汇合验收",
          collaboration: {
            taskId: "dag-task",
            projectFolder: "D:\\default",
            assignments,
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(3));
    expect(
      startAgentRuntimeTask.mock.calls
        .slice(1, 3)
        .map(([runtimeId]) => runtimeId)
        .sort(),
    ).toEqual(["claude-local", "codex-local"]);
    expect(startAgentRuntimeTask).not.toHaveBeenCalledWith(
      "hermes-gateway",
      expect.anything(),
    );
    await waitFor(() => {
      expect(screen.getAllByText("执行中")).toHaveLength(2);
      expect(
        screen.getByText("Codex 正在思考并准备执行……"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Claude Code 正在思考并准备执行……"),
      ).toBeInTheDocument();
      expect(
        screen
          .getByText("主会话已有答复")
          .closest(".chat-message")
          ?.querySelector(".chat-agent-name")?.textContent,
      ).toBe("Pi");
    });
    branchesReleased = true;
    await waitFor(
      () => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(4),
      { timeout: 4_000 },
    );
    expect(startAgentRuntimeTask.mock.calls[3][0]).toBe("hermes-gateway");
    expect(startAgentRuntimeTask.mock.calls[0][1]).toMatchObject({
      profile: "default",
      collaborationContext: { taskId: "dag-task", assignmentId: "plan" },
    });
    await waitFor(
      () =>
        expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
          expect.objectContaining({
            execution: expect.objectContaining({ status: "succeeded" }),
          }),
          "default",
        ),
      { timeout: 4_000 },
    );
    expect(
      saveRuntimeConversation.mock.calls.at(-1)?.[0].runtimeSessionId,
    ).toBe("parent-pi-session");
    expect(
      saveRuntimeConversation.mock.calls
        .at(-1)?.[0]
        .messages.filter(
          (m: { role: string; content: string }) =>
            m.role === "agent" && m.content === "codex-local 完成",
        ),
    ).toHaveLength(1);
  });

  it("hides progress when a collaboration is configured but not executing", () => {
    render(
      <RuntimeChat
        runId="idle-mode"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "idle-task",
          taskMode: "collaboration",
          assignments: [
            { id: "lead", role: "项目负责人", runtimeId: piRuntime.id },
          ],
        }}
      />,
    );
    expect(screen.queryByLabelText("协作进展")).not.toBeInTheDocument();
    expect(screen.getByLabelText("任务类型")).toHaveTextContent("多智能体协作");
    expect(screen.queryByLabelText("智能体协作看板")).not.toBeInTheDocument();
  });

  it("blocks downstream roles when an implementation role has no concrete delivery", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "run-implementation-without-artifact",
      runtimeId: "codex-local",
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-implementation-without-artifact",
      runtimeId: "codex-local",
      status: "succeeded",
      output: "我已经完成实施。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    render(
      <RuntimeChat
        runId="collaboration-missing-artifact"
        runtime={codexRuntime}
        profile="default"
        collaboration={{
          assignments: [
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "test", role: "测试", runtimeId: "claude-local" },
          ],
        }}
        runtimeCatalog={{
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-missing-artifact",
          content: "先实施，再测试",
          collaboration: {
            taskId: "collaboration-missing-artifact-task",
            assignments: [
              { id: "implement", role: "实施", runtimeId: "codex-local" },
              { id: "test", role: "测试", runtimeId: "claude-local" },
            ],
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(
      screen.getByText("我已经完成实施。", { exact: false }),
    ).toBeInTheDocument();
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-missing-artifact-task",
        execution: expect.objectContaining({
          status: "waiting_for_user",
          activeAssignmentId: "implement",
          roleRuns: expect.arrayContaining([
            expect.objectContaining({
              assignmentId: "implement",
              status: "waiting_for_user",
              handoff: "我已经完成实施。",
            }),
            expect.objectContaining({
              assignmentId: "test",
              status: "blocked",
            }),
          ]),
        }),
      }),
      "default",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
    );
    const blockedExecution =
      updateTaskCollaborationExecution.mock.calls.at(-1)?.[0].execution;
    const blockedReason = blockedExecution.roleRuns.find(
      (item) => item.assignmentId === "implement",
    ).error;
    fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
      target: { value: "请补充可核验的交付物。" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存指令" }));
    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          execution: expect.objectContaining({
            roleRuns: expect.arrayContaining([
              expect.objectContaining({
                assignmentId: "implement",
                status: "waiting_for_user",
                error: blockedReason,
              }),
            ]),
          }),
        }),
        "default",
      ),
    );
    expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        "保存指令会留给后续执行；点击“发送给此智能体”才会立即执行。",
      ),
    ).toBeInTheDocument();
  });

  it("blocks a remote implementation role that only has a read-only evidence bundle", async () => {
    render(
      <RuntimeChat
        runId="collaboration-remote-preflight"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            {
              id: "implement",
              role: "实施",
              runtimeId: "hermes-gateway",
              workspaceAccess: "evidence_bundle",
            },
            { id: "test", role: "测试", runtimeId: "claude-local" },
          ],
        }}
        runtimeCatalog={{
          "hermes-gateway": gatewayRuntime,
          "claude-local": claudeRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-remote-preflight",
          content: "远程实施预检",
          collaboration: {
            taskId: "collaboration-remote-preflight-task",
            projectFolder: "D:\\project",
            assignments: [
              {
                id: "implement",
                role: "实施",
                runtimeId: "hermes-gateway",
                workspaceAccess: "evidence_bundle",
              },
              { id: "test", role: "测试", runtimeId: "claude-local" },
            ],
          },
        },
      }),
    );

    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          taskId: "collaboration-remote-preflight-task",
          execution: expect.objectContaining({
            status: "waiting_for_user",
            activeAssignmentId: "implement",
            roleRuns: expect.arrayContaining([
              expect.objectContaining({
                assignmentId: "implement",
                status: "waiting_for_user",
              }),
              expect.objectContaining({
                assignmentId: "test",
                status: "blocked",
              }),
            ]),
          }),
        }),
        "default",
      ),
    );
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(/改派本地智能体或配置远程映射/).length,
    ).toBeGreaterThan(0);
  });

  it("automatically transfers a read-only project evidence bundle to a remote testing role", async () => {
    render(
      <RuntimeChat
        runId="collaboration-remote-acceptance"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            {
              id: "acceptance",
              role: "测试验收",
              responsibility: "基于实施交付逐项验收并输出结论",
              runtimeId: "hermes-gateway",
            },
          ],
        }}
        runtimeCatalog={{
          "hermes-gateway": gatewayRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-remote-acceptance",
          content: "远程证据验收",
          collaboration: {
            taskId: "collaboration-remote-acceptance-task",
            projectFolder: "D:\\project",
            assignments: [
              {
                id: "acceptance",
                role: "测试验收",
                responsibility: "基于实施交付逐项验收并输出结论",
                runtimeId: "hermes-gateway",
              },
            ],
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/协作未启动/)).not.toBeInTheDocument();
    expect(prepareProjectContext).toHaveBeenCalledWith("D:\\project");
    expect(startAgentRuntimeTask).toHaveBeenCalledWith(
      "hermes-gateway",
      expect.objectContaining({
        attachments: [
          expect.objectContaining({ name: "project-project-context.txt" }),
        ],
      }),
    );
    const remotePrompt = startAgentRuntimeTask.mock.calls[0][1]
      .prompt as string;
    expect(remotePrompt).toContain("仅以平台转交的只读证据包为准");
    expect(remotePrompt).not.toContain("D:\\project");
  });

  it("passes the selected Office project into the collaboration configurator", () => {
    const onRequestCollaboration = vi.fn();
    render(
      <RuntimeChat
        runId="chat-collaboration-project"
        runtime={piRuntime}
        profile="default"
        runtimeCatalog={{ "pi-local": piRuntime }}
        initialWorkspace="office-fixture"
        initialWorkspaceId="workspace-office"
        onRequestCollaboration={onRequestCollaboration}
      />,
    );

    fireEvent.click(screen.getByLabelText("任务类型"));
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: "任务类型：多智能体协作" }),
    );
    expect(onRequestCollaboration).toHaveBeenCalledWith(
      undefined,
      { configureOnly: true },
      { workspaceId: "workspace-office", name: "office-fixture" },
    );
  });

  it("dispatches an Office-capable remote role against the selected project directly", async () => {
    const assignments = [
      {
        id: "implement",
        role: "实施",
        responsibility: "修改办公项目",
        runtimeId: "winpc-pi-office",
      },
    ];
    render(
      <RuntimeChat
        runId="collaboration-office-bridge"
        runtime={piRuntime}
        profile="default"
        collaboration={{ assignments }}
        runtimeCatalog={{
          "winpc-pi-office": officePiRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-office-bridge",
          content: "远程修改办公项目",
          collaboration: {
            taskId: "collaboration-office-bridge-task",
            projectFolder: "D:\\office-project",
            assignments,
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    const dispatch = startAgentRuntimeTask.mock.calls[0][1] as {
      workspace?: string;
      workspaceId?: string;
      attachments?: unknown[];
      prompt: string;
    };
    expect(dispatch.workspace).toBe("D:\\office-project");
    expect(dispatch.workspaceId).toBeUndefined();
    expect(dispatch.attachments).toBeUndefined();
    expect(dispatch.prompt).toContain("Office 工作区（直接读写）");
    expect(dispatch.prompt).toContain("/office-workspace");
    expect(dispatch.prompt).not.toContain("仅以平台转交的只读证据包为准");
    expect(prepareProjectContext).not.toHaveBeenCalled();
  });

  it("blocks a remote evidence role when no local project folder is selected", async () => {
    render(
      <RuntimeChat
        runId="collaboration-remote-evidence-without-project"
        runtime={{ ...piRuntime, config: { transport: "cli" } }}
        profile="default"
        collaboration={{
          assignments: [
            {
              id: "acceptance",
              role: "测试验收",
              runtimeId: "hermes-gateway",
              workspaceAccess: "evidence_bundle",
            },
          ],
        }}
        runtimeCatalog={{
          "hermes-gateway": gatewayRuntime,
          "pi-local": piRuntime,
        }}
      />,
    );

    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-remote-evidence-without-project",
          content: "远程证据验收",
          collaboration: {
            taskId: "collaboration-remote-evidence-without-project-task",
            assignments: [
              {
                id: "acceptance",
                role: "测试验收",
                runtimeId: "hermes-gateway",
                workspaceAccess: "evidence_bundle",
              },
            ],
          },
        },
      }),
    );

    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          taskId: "collaboration-remote-evidence-without-project-task",
          execution: expect.objectContaining({ status: "waiting_for_user" }),
        }),
        "default",
      ),
    );
    expect(prepareProjectContext).not.toHaveBeenCalled();
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(/尚未关联本地项目文件夹/).length,
    ).toBeGreaterThan(0);
  });

  it("collects concrete runtime artifacts and requires an acceptance role to cite them", async () => {
    const outputs: Record<string, string> = {
      "run-lead": "已完成任务拆分。",
      "run-implement":
        "代码已经修改。\n[交付物]\n路径：D:\\worktrees\\feature\\src\\feature.ts\nSHA-256：aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n来源机器：本机工作区\n变更摘要：新增 feature 实现。",
      "run-test": "测试已执行。",
      "run-accept":
        "[验收结论]\n状态：通过\n依据：#1、#2、#3\n结论：代码变更与测试结果均已核对。",
    };
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id:
        runtimeId === "pi-local"
          ? "run-lead"
          : runtimeId === "codex-local"
            ? "run-implement"
            : runtimeId === "claude-local"
              ? "run-test"
              : "run-accept",
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId:
        id === "run-lead"
          ? "pi-local"
          : id === "run-implement"
            ? "codex-local"
            : id === "run-test"
              ? "claude-local"
              : "hermes-gateway",
      status: "succeeded",
      output: outputs[id],
      startedAt: Date.now(),
      completedAt: Date.now(),
      ...(id === "run-implement"
        ? {
            diffSummary: " src/feature.ts | 2 ++",
            artifacts: [
              {
                kind: "file",
                label: "feature.ts",
                path: "src/feature.ts",
                sha256: "a".repeat(64),
                sourceMachine: "本机工作区",
                changeSummary: "新增 feature 实现。",
              },
              {
                kind: "worktree",
                label: "隔离工作目录",
                path: "D:\\worktrees\\feature",
              },
              {
                kind: "diff",
                label: "Git diff",
                content: "diff --git a/src/feature.ts b/src/feature.ts",
              },
            ],
          }
        : {}),
      ...(id === "run-test"
        ? {
            events: [
              {
                id: "test-result",
                type: "tool_result",
                summary: "npm test: 12 passed",
                createdAt: Date.now(),
              },
            ],
          }
        : {}),
    }));
    render(
      <RuntimeChat
        runId="collaboration-artifacts"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            { id: "lead", role: "协调", runtimeId: "pi-local" },
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            {
              id: "test",
              role: "测试",
              runtimeId: "claude-local",
              responsibility: "运行自动化测试",
            },
            {
              id: "accept",
              role: "验收",
              runtimeId: "hermes-gateway",
              responsibility: "基于真实产物验收",
            },
          ],
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
          "hermes-gateway": gatewayRuntime,
        }}
      />,
    );
    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-artifacts",
          content: "实现功能并运行测试后验收",
          collaboration: {
            taskId: "collaboration-artifacts-task",
            assignments: [
              { id: "lead", role: "协调", runtimeId: "pi-local" },
              { id: "implement", role: "实施", runtimeId: "codex-local" },
              {
                id: "test",
                role: "测试",
                runtimeId: "claude-local",
                responsibility: "运行自动化测试",
              },
              {
                id: "accept",
                role: "验收",
                runtimeId: "hermes-gateway",
                responsibility: "基于真实产物验收",
              },
            ],
          },
        },
      }),
    );
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(4));
    const acceptancePrompt = startAgentRuntimeTask.mock.calls[3][1].prompt;
    expect(acceptancePrompt).toContain("待验收的真实产物");
    expect(acceptancePrompt).toContain("产物 #1");
    expect(acceptancePrompt).toContain("npm test: 12 passed");
    // The user owns every device, so remote roles receive the real path for
    // alignment and troubleshooting instead of a redacted placeholder.
    expect(acceptancePrompt).toContain(
      "D:\\worktrees\\feature\\src\\feature.ts",
    );
    expect(acceptancePrompt).toContain("远程设备无法直接读写它");
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-artifacts-task",
        execution: expect.objectContaining({
          status: "succeeded",
          artifacts: expect.arrayContaining([
            expect.objectContaining({
              kind: "file",
              path: "src/feature.ts",
            }),
            expect.objectContaining({ kind: "code_diff" }),
            expect.objectContaining({
              kind: "test_result",
              summary: "npm test: 12 passed",
            }),
          ]),
          acceptance: expect.objectContaining({
            status: "passed",
            reviewedArtifactIds: expect.arrayContaining([expect.any(String)]),
          }),
        }),
      }),
      "default",
    );
  });

  it.each(["valid review", "missing review", "missing DAG review"])(
    "only runs final sign-off after an actual review answer (%s)",
    async (scenario) => {
      const missingReview = scenario !== "valid review";
      const dag = scenario === "missing DAG review";
      const assignments = [
        {
          id: "lead",
          role: "项目负责人",
          runtimeId: "pi-local",
          responsibility: "拆分、协调和终验汇总",
          ...(dag ? { dependsOn: [] } : {}),
        },
        {
          id: "implement",
          role: "实施",
          runtimeId: "codex-local",
          ...(dag ? { dependsOn: ["lead"] } : {}),
        },
        {
          id: "test",
          role: "测试",
          runtimeId: "claude-local",
          ...(dag ? { dependsOn: ["implement"] } : {}),
        },
        {
          id: "accept",
          role: "验收",
          runtimeId: "hermes-gateway",
          ...(dag ? { dependsOn: ["test"] } : {}),
        },
      ];
      const started: string[] = [];
      startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => {
        const runId =
          runtimeId === "pi-local" && started.includes("pi-local")
            ? "run-final-review"
            : runtimeId === "pi-local"
              ? "run-lead"
              : runtimeId === "codex-local"
                ? "run-implement"
                : runtimeId === "claude-local"
                  ? "run-test"
                  : "run-accept";
        started.push(runtimeId);
        return {
          id: runId,
          runtimeId,
          status: "running",
          output: "",
          startedAt: Date.now(),
        };
      });
      getAgentRuntimeRun.mockImplementation(async (id: string) => ({
        id,
        runtimeId:
          id === "run-implement"
            ? "codex-local"
            : id === "run-test"
              ? "claude-local"
              : id === "run-accept"
                ? "hermes-gateway"
                : "pi-local",
        status: "succeeded",
        output:
          id === "run-implement"
            ? "完成实施。\n[交付物]\n路径：D:\\project\\output.txt\nSHA-256：bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n来源机器：本机工作区\n变更摘要：创建 output.txt。"
            : id === "run-accept" && missingReview
              ? JSON.stringify({
                  type: "stream_event",
                  event: { type: "thinking_delta" },
                })
              : id === "run-accept" || id === "run-final-review"
                ? '[验收结论]\n状态：通过\n依据：#1、#2\n结论：交付和测试证据一致。\n{"reviewed":true}'
                : id === "run-test"
                  ? "测试完成。"
                  : "已完成任务拆分。",
        startedAt: Date.now(),
        completedAt: Date.now(),
        ...(id === "run-implement"
          ? {
              artifacts: [
                {
                  kind: "file",
                  label: "交付文件",
                  path: "output.txt",
                  sha256: "b".repeat(64),
                  sourceMachine: "本机工作区",
                  changeSummary: "创建 output.txt。",
                },
              ],
            }
          : {}),
        ...(id === "run-test"
          ? {
              events: [
                {
                  id: "test",
                  type: "tool_result",
                  summary: "测试通过",
                  createdAt: Date.now(),
                },
              ],
            }
          : {}),
      }));
      render(
        <RuntimeChat
          runId="collaboration-final-review"
          runtime={piRuntime}
          profile="default"
          collaboration={{
            assignments,
          }}
          runtimeCatalog={{
            "pi-local": piRuntime,
            "codex-local": codexRuntime,
            "claude-local": claudeRuntime,
            "hermes-gateway": gatewayRuntime,
          }}
        />,
      );
      selectFullAccess();
      window.dispatchEvent(
        new CustomEvent("agents-one:submit-task-message", {
          detail: {
            runId: "collaboration-final-review",
            content: "实施、测试并终验",
            collaboration: {
              taskId: "collaboration-final-review-task",
              assignments,
            },
          },
        }),
      );

      if (missingReview) {
        await waitFor(() =>
          expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
            expect.objectContaining({
              execution: expect.objectContaining({
                status: "waiting_for_user",
                roleRuns: expect.arrayContaining([
                  expect.objectContaining({
                    assignmentId: "accept",
                    status: "waiting_for_user",
                  }),
                ]),
              }),
            }),
            "default",
          ),
        );
        expect(started).toEqual([
          "pi-local",
          "codex-local",
          "claude-local",
          "hermes-gateway",
        ]);
        return;
      }
      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(5),
      );
      expect(started).toEqual([
        "pi-local",
        "codex-local",
        "claude-local",
        "hermes-gateway",
        "pi-local",
      ]);
      expect(startAgentRuntimeTask.mock.calls[4][1].prompt).toContain(
        "终验汇总",
      );
      expect(startAgentRuntimeTask.mock.calls[4][1].prompt).toContain(
        "不得自行补做其他角色的工作",
      );
    },
  );

  it("blocks successor roles when a collaboration role fails", async () => {
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: runtimeId === "pi-local" ? "run-lead" : "run-implement-failed",
      runtimeId,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId: id === "run-lead" ? "pi-local" : "codex-local",
      status: id === "run-lead" ? "succeeded" : "failed",
      output: id === "run-lead" ? "任务已拆分。" : "实施失败。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));

    render(
      <RuntimeChat
        runId="collaboration-failure"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            { id: "lead", role: "协调", runtimeId: "pi-local" },
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "test", role: "测试", runtimeId: "claude-local" },
          ],
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );
    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-failure",
          content: "失败链路测试",
          collaboration: {
            taskId: "collaboration-failure-task",
            assignments: [
              { id: "lead", role: "协调", runtimeId: "pi-local" },
              { id: "implement", role: "实施", runtimeId: "codex-local" },
              { id: "test", role: "测试", runtimeId: "claude-local" },
            ],
          },
        },
      }),
    );

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2));
    expect(
      startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
    ).toEqual(["pi-local", "codex-local"]);
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-failure-task",
        execution: expect.objectContaining({
          status: "waiting_for_user",
          roleRuns: expect.arrayContaining([
            expect.objectContaining({
              assignmentId: "test",
              status: "blocked",
            }),
          ]),
        }),
      }),
      "default",
    );
  });

  it("keeps downstream roles blocked when a runtime times out so a user can intervene safely", async () => {
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id: runtimeId === "pi-local" ? "run-lead" : "run-codex-timeout",
      runtimeId,
      status: "running",
      output: "",
      startedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId: id === "run-lead" ? "pi-local" : "codex-local",
      status: id === "run-lead" ? "succeeded" : "timed_out",
      output:
        id === "run-lead"
          ? "请实施后再测试。"
          : "Runtime task exceeded 120000ms.",
      startedAt: Date.now(),
      completedAt: Date.now(),
    }));
    render(
      <RuntimeChat
        runId="collaboration-timeout"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          assignments: [
            { id: "lead", role: "协调", runtimeId: "pi-local" },
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "test", role: "测试", runtimeId: "claude-local" },
          ],
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );
    selectFullAccess();
    window.dispatchEvent(
      new CustomEvent("agents-one:submit-task-message", {
        detail: {
          runId: "collaboration-timeout",
          content: "验证超时恢复",
          collaboration: {
            taskId: "collaboration-timeout-task",
            assignments: [
              { id: "lead", role: "协调", runtimeId: "pi-local" },
              { id: "implement", role: "实施", runtimeId: "codex-local" },
              { id: "test", role: "测试", runtimeId: "claude-local" },
            ],
          },
        },
      }),
    );
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2));
    expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: "collaboration-timeout-task",
        execution: expect.objectContaining({
          status: "waiting_for_user",
          activeAssignmentId: "implement",
          roleRuns: expect.arrayContaining([
            expect.objectContaining({
              assignmentId: "implement",
              status: "waiting_for_user",
            }),
            expect.objectContaining({
              assignmentId: "test",
              status: "blocked",
            }),
          ]),
        }),
      }),
      "default",
    );
  });

  it("pauses the active collaboration run when a role avatar opens directed dialogue", async () => {
    render(
      <RuntimeChat
        runId="collaboration-active-intervention"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "collaboration-active-task",
          assignments: [
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "review", role: "复核", runtimeId: "claude-local" },
          ],
          execution: {
            status: "running",
            brief: "实现后复核",
            updatedAt: Date.now(),
            activeAssignmentId: "implement",
            roleRuns: [
              {
                assignmentId: "implement",
                role: "实施",
                runtimeId: "codex-local",
                runtimeRunId: "active-implement-run",
                status: "running",
              },
              {
                assignmentId: "review",
                role: "复核",
                runtimeId: "claude-local",
                status: "pending",
              },
            ],
          },
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
    );

    await waitFor(() =>
      expect(window.agentsOneAPI.cancelAgentRuntimeTask).toHaveBeenCalledWith(
        "active-implement-run",
      ),
    );
    expect(
      screen.getByRole("complementary", { name: "角色人工介入" }),
    ).toBeInTheDocument();
  });

  it("reassigns the focused role without starting downstream work", async () => {
    render(
      <RuntimeChat
        runId="collaboration-role-reassign"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "collaboration-reassign-task",
          assignments: [
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "review", role: "复核", runtimeId: "claude-local" },
          ],
          execution: {
            status: "waiting_for_user",
            brief: "实现后复核",
            updatedAt: Date.now(),
            activeAssignmentId: "implement",
            roleRuns: [
              {
                assignmentId: "implement",
                role: "实施",
                runtimeId: "codex-local",
                status: "waiting_for_user",
              },
              {
                assignmentId: "review",
                role: "复核",
                runtimeId: "claude-local",
                status: "blocked",
              },
            ],
          },
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
    );
    fireEvent.change(screen.getByLabelText("改派当前角色"), {
      target: { value: "pi-local" },
    });
    fireEvent.click(screen.getByRole("button", { name: "改派当前角色" }));

    await waitFor(() =>
      expect(saveTaskCollaboration).toHaveBeenCalledWith(
        expect.objectContaining({
          taskId: "collaboration-reassign-task",
          assignments: expect.arrayContaining([
            expect.objectContaining({
              id: "implement",
              runtimeId: "pi-local",
            }),
          ]),
        }),
        "default",
      ),
    );
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(screen.getAllByText("Pi").length).toBeGreaterThan(0);
  });

  it("never sends a blocked directed request to its earlier DAG role", async () => {
    const assignments = [
      {
        id: "implement",
        role: "实施",
        runtimeId: "codex-local",
        dependsOn: [],
      },
      {
        id: "review",
        role: "复核",
        runtimeId: "claude-local",
        dependsOn: ["implement"],
      },
    ];
    render(
      <RuntimeChat
        runId="blocked-dialogue"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "blocked-dialogue",
          assignments,
          execution: {
            status: "waiting_for_user",
            brief: "先实施，再复核",
            updatedAt: 1,
            roleRuns: [
              {
                assignmentId: "implement",
                role: "实施",
                runtimeId: "codex-local",
                status: "waiting_for_user",
              },
              {
                assignmentId: "review",
                role: "复核",
                runtimeId: "claude-local",
                status: "blocked",
              },
            ],
          },
        }}
        runtimeCatalog={{
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "与 Claude Code（复核）沟通" }),
    );
    fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
      target: { value: "请现在复核" },
    });
    expect(
      screen.getByRole("button", { name: "发送给此智能体" }),
    ).toBeDisabled();
    expect(screen.getByText(/前置角色.*Codex/)).toBeInTheDocument();
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
    expect(window.agentsOneAPI.cancelAgentRuntimeTask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查看阻塞角色" }));
    expect(
      screen.getByRole("complementary", { name: "角色人工介入" }),
    ).toHaveTextContent("介入：实施");
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
  });

  it("only dispatches the selected ready DAG role even if another branch awaits recovery", async () => {
    startAgentRuntimeTask.mockResolvedValue({
      id: "review-only",
      runtimeId: "claude-local",
      status: "succeeded",
      output: "复核答复",
      events: [],
    });
    getAgentRuntimeRun.mockResolvedValue({
      id: "review-only",
      runtimeId: "claude-local",
      status: "succeeded",
      output: "复核答复",
      events: [],
    });
    render(
      <RuntimeChat
        runId="targeted-dialogue"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "targeted-dialogue",
          assignments: [
            {
              id: "unrelated",
              role: "另一路",
              runtimeId: "codex-local",
              dependsOn: [],
            },
            {
              id: "review",
              role: "检查",
              runtimeId: "claude-local",
              dependsOn: [],
            },
          ],
          execution: {
            status: "waiting_for_user",
            brief: "独立检查两路",
            updatedAt: 1,
            roleRuns: [
              {
                assignmentId: "unrelated",
                role: "另一路",
                runtimeId: "codex-local",
                status: "waiting_for_user",
              },
              {
                assignmentId: "review",
                role: "检查",
                runtimeId: "claude-local",
                status: "blocked",
              },
            ],
          },
        }}
        runtimeCatalog={{
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "与 Claude Code（检查）沟通" }),
    );
    fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
      target: { value: "只答本角色" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));
    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          execution: expect.objectContaining({
            status: "paused",
            roleRuns: [
              expect.objectContaining({
                assignmentId: "unrelated",
                status: "waiting_for_user",
              }),
              expect.objectContaining({
                assignmentId: "review",
                status: "succeeded",
              }),
            ],
          }),
        }),
        "default",
      ),
    );
    expect(startAgentRuntimeTask.mock.calls.map(([id]) => id)).toEqual([
      "claude-local",
    ]);
  });

  it("keeps avatar-directed role dialogue paused across turns and resumes downstream only on confirmation", async () => {
    let implementationAttempt = 0;
    startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
      id:
        runtimeId === "codex-local"
          ? `run-implement-dialogue-${++implementationAttempt}`
          : "run-test-after-dialogue",
      runtimeId,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    getAgentRuntimeRun.mockImplementation(async (id: string) => ({
      id,
      runtimeId: id.startsWith("run-implement-dialogue")
        ? "codex-local"
        : "claude-local",
      status: "succeeded",
      output:
        id === "run-implement-dialogue-1"
          ? "已按第一轮人工指令完成实施。"
          : id === "run-implement-dialogue-2"
            ? "已完成第二轮确认并重新验证。"
            : "测试通过。",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(id.startsWith("run-implement-dialogue")
        ? { sessionId: "codex-dialogue-session" }
        : {}),
      ...(id.startsWith("run-implement-dialogue")
        ? {
            artifacts: [
              {
                kind: "diff",
                label: "Git diff",
                content: "diff --git a/docs/guide.md",
              },
            ],
          }
        : {}),
    }));
    render(
      <RuntimeChat
        runId="collaboration-resume"
        runtime={piRuntime}
        profile="default"
        collaboration={{
          taskId: "collaboration-resume-task",
          assignments: [
            { id: "implement", role: "实施", runtimeId: "codex-local" },
            { id: "test", role: "测试", runtimeId: "claude-local" },
          ],
          execution: {
            status: "waiting_for_user",
            brief: "完成一个需要实施和测试的任务",
            updatedAt: Date.now(),
            activeAssignmentId: "implement",
            roleRuns: [
              {
                assignmentId: "implement",
                role: "实施",
                runtimeId: "codex-local",
                status: "waiting_for_user",
              },
              {
                assignmentId: "test",
                role: "测试",
                runtimeId: "claude-local",
                status: "blocked",
              },
            ],
          },
        }}
        runtimeCatalog={{
          "pi-local": piRuntime,
          "codex-local": codexRuntime,
          "claude-local": claudeRuntime,
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
    );
    fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
      target: { value: "只修改 docs 目录，并说明改动文件。" },
    });
    fireEvent.change(screen.getByLabelText("本角色权限"), {
      target: { value: "full_access" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(startAgentRuntimeTask.mock.calls[0][0]).toBe("codex-local");
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "【用户已同步给协作组】只修改 docs 目录",
    );
    expect(startAgentRuntimeTask.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        mode: "full_access",
        fullAccessConfirmed: true,
      }),
    );
    await waitFor(() =>
      expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          taskId: "collaboration-resume-task",
          execution: expect.objectContaining({
            status: "paused",
            interventions: expect.arrayContaining([
              expect.objectContaining({
                visibility: "shared",
                assignmentId: "implement",
                accessMode: "full_access",
                response: "已按第一轮人工指令完成实施。",
              }),
            ]),
          }),
        }),
        "default",
      ),
    );
    expect(
      screen.getAllByText("已按第一轮人工指令完成实施。").length,
    ).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
      target: { value: "再确认一次测试结果。" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2));
    expect(
      startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
    ).toEqual(["codex-local", "codex-local"]);
    expect(startAgentRuntimeTask.mock.calls[1][1]).toEqual(
      expect.objectContaining({ sessionId: "codex-dialogue-session" }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "继续后续任务" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "继续后续任务" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(3));
    expect(startAgentRuntimeTask.mock.calls[2][0]).toBe("claude-local");
    expect(startAgentRuntimeTask.mock.calls[2][1].prompt).toContain(
      "只修改 docs 目录",
    );
    expect(startAgentRuntimeTask.mock.calls[2][1].prompt).toContain(
      "已完成第二轮确认并重新验证。",
    );
  });
  it.each([false, true])(
    "keeps private guided replies out of downstream prompts (DAG=%s)",
    async (dag) => {
      let implementationAttempt = 0;
      startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
        id:
          runtimeId === "codex-local"
            ? `run-implement-dialogue-${++implementationAttempt}`
            : "run-test-after-dialogue",
        runtimeId,
        status: "running",
        output: "",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }));
      getAgentRuntimeRun.mockImplementation(async (id: string) => ({
        id,
        runtimeId: id.startsWith("run-implement-dialogue")
          ? "codex-local"
          : "claude-local",
        status: "succeeded",
        output:
          id === "run-implement-dialogue-1"
            ? "已按第一轮人工指令完成实施。"
            : id === "run-implement-dialogue-2"
              ? "已完成第二轮确认并重新验证。"
              : "测试通过。",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...(id.startsWith("run-implement-dialogue")
          ? { sessionId: "codex-dialogue-session" }
          : {}),
        ...(id.startsWith("run-implement-dialogue")
          ? {
              artifacts: [
                {
                  kind: "diff",
                  label: "Git diff",
                  content: "diff --git a/docs/guide.md PRIVATE_ARTIFACT_MARKER",
                },
              ],
            }
          : {}),
      }));
      render(
        <RuntimeChat
          runId="collaboration-resume"
          runtime={piRuntime}
          profile="default"
          collaboration={{
            taskId: "collaboration-resume-task",
            assignments: [
              {
                id: "implement",
                role: "实施",
                runtimeId: "codex-local",
                ...(dag ? { dependsOn: [] } : {}),
              },
              {
                id: "test",
                role: "测试",
                runtimeId: "claude-local",
                ...(dag ? { dependsOn: ["implement"] } : {}),
              },
            ],
            execution: {
              status: "waiting_for_user",
              brief: "完成一个需要实施和测试的任务",
              updatedAt: Date.now(),
              activeAssignmentId: "implement",
              roleRuns: [
                {
                  assignmentId: "implement",
                  role: "实施",
                  runtimeId: "codex-local",
                  status: "waiting_for_user",
                },
                {
                  assignmentId: "test",
                  role: "测试",
                  runtimeId: "claude-local",
                  status: "blocked",
                },
              ],
            },
          }}
          runtimeCatalog={{
            "pi-local": piRuntime,
            "codex-local": codexRuntime,
            "claude-local": claudeRuntime,
          }}
        />,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
      );
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
        target: { value: "只修改 docs 目录，并说明改动文件。" },
      });
      fireEvent.change(screen.getByLabelText("本角色权限"), {
        target: { value: "full_access" },
      });
      fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));

      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1),
      );
      expect(startAgentRuntimeTask.mock.calls[0][0]).toBe("codex-local");
      expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
        "【仅给本角色的人工指令】只修改 docs 目录",
      );
      expect(startAgentRuntimeTask.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          mode: "full_access",
          fullAccessConfirmed: true,
        }),
      );
      await waitFor(() =>
        expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
          expect.objectContaining({
            taskId: "collaboration-resume-task",
            execution: expect.objectContaining({
              status: "paused",
              interventions: expect.arrayContaining([
                expect.objectContaining({
                  visibility: "role",
                  assignmentId: "implement",
                  accessMode: "full_access",
                  response: "已按第一轮人工指令完成实施。",
                }),
              ]),
            }),
          }),
          "default",
        ),
      );
      expect(
        screen.getAllByText("已按第一轮人工指令完成实施。").length,
      ).toBeGreaterThan(0);

      fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
        target: { value: "再确认一次测试结果。" },
      });
      fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));
      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(2),
      );
      expect(
        startAgentRuntimeTask.mock.calls.map(([runtimeId]) => runtimeId),
      ).toEqual(["codex-local", "codex-local"]);
      expect(startAgentRuntimeTask.mock.calls[1][1]).toEqual(
        expect.objectContaining({ sessionId: "codex-dialogue-session" }),
      );

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "继续后续任务" }),
        ).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "继续后续任务" }));
      await waitFor(() =>
        expect(startAgentRuntimeTask).toHaveBeenCalledTimes(3),
      );
      expect(startAgentRuntimeTask.mock.calls[2][0]).toBe("claude-local");
      expect(startAgentRuntimeTask.mock.calls[2][1].prompt).not.toContain(
        "只修改 docs 目录",
      );
      expect(startAgentRuntimeTask.mock.calls[2][1].prompt).not.toContain(
        "已完成第二轮确认并重新验证。",
      );
      expect(startAgentRuntimeTask.mock.calls[2][1].prompt).not.toContain(
        "PRIVATE_ARTIFACT_MARKER",
      );
    },
  );
  it.each([false, true])(
    "keeps private replies out of handoff when no artifact is produced (DAG=%s)",
    async (dag) => {
      let implementationAttempt = 0;
      startAgentRuntimeTask.mockImplementation(async (runtimeId: string) => ({
        id:
          runtimeId === "codex-local"
            ? `run-implement-dialogue-${++implementationAttempt}`
            : "run-test-after-dialogue",
        runtimeId,
        status: "running",
        output: "",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }));
      getAgentRuntimeRun.mockImplementation(async (id: string) => ({
        id,
        runtimeId: id.startsWith("run-implement-dialogue")
          ? "codex-local"
          : "claude-local",
        status: "succeeded",
        output:
          id === "run-implement-dialogue-1"
            ? "PRIVATE_NO_ARTIFACT_RESPONSE"
            : id === "run-implement-dialogue-2"
              ? "已完成第二轮确认并重新验证。"
              : "测试通过。",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...(id.startsWith("run-implement-dialogue")
          ? { sessionId: "codex-dialogue-session" }
          : {}),
      }));
      render(
        <RuntimeChat
          runId="collaboration-resume"
          runtime={piRuntime}
          profile="default"
          collaboration={{
            taskId: "collaboration-resume-task",
            assignments: [
              {
                id: "implement",
                role: "实施",
                runtimeId: "codex-local",
                ...(dag ? { dependsOn: [] } : {}),
              },
              {
                id: "test",
                role: "测试",
                runtimeId: "claude-local",
                ...(dag ? { dependsOn: ["implement"] } : {}),
              },
            ],
            execution: {
              status: "waiting_for_user",
              brief: "完成一个需要实施和测试的任务",
              updatedAt: Date.now(),
              activeAssignmentId: "implement",
              roleRuns: [
                {
                  assignmentId: "implement",
                  role: "实施",
                  runtimeId: "codex-local",
                  status: "waiting_for_user",
                },
                {
                  assignmentId: "test",
                  role: "测试",
                  runtimeId: "claude-local",
                  status: "blocked",
                },
              ],
            },
          }}
          runtimeCatalog={{
            "pi-local": piRuntime,
            "codex-local": codexRuntime,
            "claude-local": claudeRuntime,
          }}
        />,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "与 Codex（实施）沟通" }),
      );
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.change(screen.getByLabelText("给当前角色的人工指令"), {
        target: { value: "只修改 docs 目录，并说明改动文件。" },
      });
      fireEvent.change(screen.getByLabelText("本角色权限"), {
        target: { value: "full_access" },
      });
      fireEvent.click(screen.getByRole("button", { name: "发送给此智能体" }));

      await waitFor(() =>
        expect(updateTaskCollaborationExecution).toHaveBeenLastCalledWith(
          expect.objectContaining({
            execution: expect.objectContaining({
              status: "waiting_for_user",
              interventions: expect.arrayContaining([
                expect.objectContaining({
                  visibility: "role",
                  response: "PRIVATE_NO_ARTIFACT_RESPONSE",
                }),
              ]),
              roleRuns: expect.arrayContaining([
                expect.objectContaining({
                  assignmentId: "implement",
                  handoff: undefined,
                }),
              ]),
            }),
          }),
          "default",
        ),
      );
      const last =
        updateTaskCollaborationExecution.mock.calls.at(-1)?.[0].execution;
      expect(JSON.stringify(last?.artifacts || [])).not.toContain(
        "PRIVATE_NO_ARTIFACT_RESPONSE",
      );
    },
  );
  it("keeps unsupported native input from cancelling or restarting the active run", async () => {
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-1",
      runtimeId: gatewayRuntime.id,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    window.agentsOneAPI.sendAgentRuntimeInput = vi
      .fn()
      .mockResolvedValue("unsupported");
    render(
      <RuntimeChat
        runId="native-unavailable"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    fireEvent.click(screen.getByRole("button", { name: "确认发送 ↑" }));
    await waitFor(
      () =>
        expect(
          screen.getByText(/当前运行暂不接受这类原生补充/),
        ).toBeInTheDocument(),
      { timeout: RUNTIME_INPUT_REVIEW_MS + 2000 },
    );
    expect(window.agentsOneAPI.cancelAgentRuntimeTask).not.toHaveBeenCalled();
    expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1);
  });
  it("delivers running input through the live channel without cancelling or starting another run", async () => {
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-1",
      runtimeId: gatewayRuntime.id,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    let acceptInput!: (value: "accepted") => void;
    const nativeInput = vi.fn(
      () =>
        new Promise<"accepted">((resolve) => {
          acceptInput = resolve;
        }),
    );
    window.agentsOneAPI.sendAgentRuntimeInput = nativeInput;
    render(
      <RuntimeChat
        runId="steer-native"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "停止测试任务" }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    fireEvent.click(screen.getByRole("button", { name: "确认发送 ↑" }));
    await waitFor(
      () =>
        expect(nativeInput).toHaveBeenCalledWith(
          "run-1",
          "请使用多智能体协作完成这个任务。",
        ),
      { timeout: RUNTIME_INPUT_REVIEW_MS + 2000 },
    );
    expect(
      saveRuntimeConversation.mock.calls.some(
        ([input]) =>
          input.messages.filter((m: { role: string }) => m.role === "user")
            .length === 2,
      ),
    ).toBe(false);
    expect(
      screen.queryByText(/补充说明已送达正在执行/),
    ).not.toBeInTheDocument();
    await act(async () => {
      acceptInput("accepted");
    });
    expect(screen.queryByText(/补充说明已送达/)).not.toBeInTheDocument();
    expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1);
    expect(window.agentsOneAPI.cancelAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      saveRuntimeConversation.mock.calls.some(
        ([input]) =>
          input.messages.filter((m: { role: string }) => m.role === "user")
            .length === 2,
      ),
    ).toBe(false);
  });
  it("does not claim delivery or cancel when native input rejects", async () => {
    getAgentRuntimeRun.mockResolvedValue({
      id: "run-1",
      runtimeId: gatewayRuntime.id,
      status: "running",
      output: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    window.agentsOneAPI.sendAgentRuntimeInput = vi
      .fn()
      .mockRejectedValue(new Error("transport rejected"));
    render(
      <RuntimeChat
        runId="steer-reject"
        runtime={gatewayRuntime}
        profile="default"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "发送泛化协作输入" }));
    fireEvent.click(screen.getByRole("button", { name: "确认发送 ↑" }));
    await waitFor(
      () =>
        expect(screen.getByText(/无法确认补充说明已送达/)).toBeInTheDocument(),
      { timeout: RUNTIME_INPUT_REVIEW_MS + 2000 },
    );
    expect(window.agentsOneAPI.cancelAgentRuntimeTask).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/补充说明已送达正在执行/),
    ).not.toBeInTheDocument();
  });
});

describe("Preset context transfer", () => {
  it("filters historical private replies while retaining shared guidance and same-role context", () => {
    const author = { id: "author", role: "Research", runtimeId: "pi-local" };
    const reader = { id: "reader", role: "Analysis", runtimeId: "codex-local" };
    const roles = [author, reader];
    const intervention = {
      id: "private",
      assignmentId: "author",
      visibility: "role" as const,
      content: "PRIVATE_INSTRUCTION",
      response: "PRIVATE_RESPONSE",
      createdAt: 1,
    };
    const shared = {
      id: "shared",
      assignmentId: "author",
      visibility: "shared" as const,
      content: "SHARED_INSTRUCTION",
      response: "SHARED_RESPONSE",
      createdAt: 2,
    };
    const history = [
      {
        assignmentId: "author",
        role: "Research",
        status: "succeeded" as const,
        handoff: "PRIVATE_RESPONSE",
        runtimeRunId: "private-run",
      },
    ];
    const privateArtifacts = [
      {
        id: "artifact",
        assignmentId: "author",
        role: "Research",
        kind: "file" as const,
        label: "PRIVATE_ARTIFACT",
        source: "runtime_artifact" as const,
        sourceRunId: "private-run",
        createdAt: 1,
      },
    ];
    const prompt = (recipient: typeof author, index: number): string =>
      collaborationRolePrompt(
        "BRIEF",
        roles,
        { "pi-local": piRuntime, "codex-local": codexRuntime },
        recipient,
        index,
        undefined,
        history,
        [intervention, shared],
        privateArtifacts,
      );
    expect(prompt(reader, 1)).not.toContain("PRIVATE_ARTIFACT");
    expect(prompt(reader, 1)).not.toContain("PRIVATE_INSTRUCTION");
    expect(prompt(reader, 1)).not.toContain("PRIVATE_RESPONSE");
    expect(prompt(reader, 1)).toContain("SHARED_INSTRUCTION");
    expect(prompt(author, 0)).toContain("PRIVATE_INSTRUCTION");
    expect(prompt(author, 0)).toContain("PRIVATE_RESPONSE");
  });

  it("keeps the brief while omitting deselected handoffs and keeps mandatory acceptance evidence", () => {
    const recipient = {
      id: "r",
      role: "Analysis",
      runtimeId: "pi-local",
      contextSources: [],
    };
    const handoffs = [
      {
        assignmentId: "work",
        role: "Research",
        status: "succeeded" as const,
        handoff: "PRIVATE_HANDOFF",
        startedAt: Date.now(),
      },
    ];
    const result = collaborationRolePrompt(
      "TASK_BRIEF",
      [recipient],
      { "pi-local": piRuntime },
      recipient,
      0,
      undefined,
      handoffs,
      [],
      [],
    );
    expect(result).toContain("TASK_BRIEF");
    expect(result).not.toContain("PRIVATE_HANDOFF");
    const legacy = { ...recipient, contextSources: undefined };
    expect(
      collaborationRolePrompt(
        "TASK_BRIEF",
        [legacy],
        { "pi-local": piRuntime },
        legacy,
        0,
        undefined,
        handoffs,
        [],
        [],
      ),
    ).toContain("PRIVATE_HANDOFF");
    const reviewer = { ...recipient, role: "Review and acceptance" };
    expect(
      collaborationRolePrompt(
        "TASK_BRIEF",
        [reviewer],
        { "pi-local": piRuntime },
        reviewer,
        0,
        undefined,
        handoffs,
        [],
        [],
      ),
    ).toContain("[验收结论]");
  });
  it("does not turn design advice into a file-writing role and recognizes bilingual leads", () => {
    expect(
      collaborationPermissionPreflight(
        [
          {
            role: "Design",
            responsibility: "implementation advice",
            runtimeId: "pi-local",
          },
        ],
        "analysis",
      ),
    ).toEqual([]);
    const lead = { id: "lead", role: "Project lead", runtimeId: "pi-local" };
    expect(
      collaborationRolePrompt(
        "brief",
        [lead],
        { "pi-local": piRuntime },
        lead,
        0,
        undefined,
        [],
        [],
        [],
      ),
    ).toContain("当前是起始规划阶段");
  });
});

describe("Text-only team review", () => {
  it("uses actual handoff references without fabricating file artifacts", () => {
    const handoffs = [
      {
        assignmentId: "research",
        role: "Research",
        status: "succeeded" as const,
        handoff: "Sources and findings.",
      },
    ];
    const result = acceptanceFromOutput(
      "review",
      "[验收结论]\n状态：通过\n依据：H1\n结论：依据来源完成复核。",
      [],
      handoffs,
    );
    expect(result).toMatchObject({
      status: "passed",
      reviewedArtifactIds: [],
      reviewedHandoffIds: ["research"],
    });
    expect(
      acceptanceFromOutput(
        "review",
        "[验收结论]\n状态：通过\n依据：H99",
        [],
        handoffs,
      ).status,
    ).toBe("needs_review");
    expect(
      acceptanceFromOutput("review", "[验收结论]\n状态：通过\n依据：H1", [])
        .status,
    ).toBe("needs_review");
    const reviewer = {
      id: "review",
      role: "Review and acceptance",
      runtimeId: "pi-local",
      contextSources: [],
    };
    const prompt = collaborationRolePrompt(
      "Review research",
      [{ id: "research", role: "Research" }, reviewer],
      { "pi-local": piRuntime },
      reviewer,
      1,
      undefined,
      handoffs,
      [],
      [],
    );
    expect(prompt).toContain("交接 H1");
    expect(prompt).toContain("Sources and findings.");
    expect(prompt).not.toContain("待验收的真实产物");
  });
});
