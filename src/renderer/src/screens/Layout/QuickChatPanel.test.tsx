import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeDefinition } from "../../../../shared/agent-runtimes";
import type { QuickChatConversation } from "../../../../shared/runtime-conversations";
import { t as translate } from "../../../../shared/i18n";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    locale: "en",
    setLocale: vi.fn(),
    t: (key: string, options?: Record<string, unknown>) =>
      translate(key, "en", options),
  }),
}));

vi.mock("../../components/AgentMarkdown", () => ({
  AgentMarkdown: ({ children }: { children: string }) => <>{children}</>,
}));

import QuickChatPanel from "./QuickChatPanel";

const runtime: AgentRuntimeDefinition = {
  id: "codex-local",
  name: "Codex",
  kind: "codex",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli" },
};

const existingChat: QuickChatConversation = {
  id: "quick-chat-1",
  title: "Release review",
  runtimeId: runtime.id,
  runtimeName: runtime.name,
  runtimeSessionId: null,
  createdAt: 1,
  updatedAt: 2,
  messages: [
    { id: "message-1", role: "user", content: "Review it", createdAt: 1 },
    { id: "message-2", role: "agent", content: "Ready", createdAt: 2 },
  ],
};

describe("QuickChatPanel", () => {
  const startAgentRuntimeTask = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    startAgentRuntimeTask.mockReset().mockResolvedValue({
      id: "runtime-run-1",
      runtimeId: runtime.id,
      status: "succeeded",
      output: "Done",
      startedAt: 3,
      finishedAt: 4,
    });
    Object.defineProperty(window, "agentsOneAPI", {
      configurable: true,
      value: {
        listQuickChats: vi.fn().mockResolvedValue([existingChat]),
        saveQuickChats: vi.fn().mockResolvedValue(undefined),
        startAgentRuntimeTask,
        getAgentRuntimeRun: vi.fn().mockResolvedValue({
          id: "runtime-run-1",
          runtimeId: runtime.id,
          status: "succeeded",
          output: "Done",
          startedAt: 3,
          finishedAt: 4,
        }),
        cancelAgentRuntimeTask: vi.fn().mockResolvedValue(true),
        abortChat: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it("keeps tool details and provisional output out of the discussion until completion", async () => {
    const interim = {
      id: "run-wait",
      runtimeId: runtime.id,
      status: "running",
      output: "provisional content",
      events: [{ type: "progress", summary: "raw tool JSON" }],
    };
    startAgentRuntimeTask.mockResolvedValueOnce(interim);
    const poll = vi.mocked(window.agentsOneAPI.getAgentRuntimeRun);
    poll.mockResolvedValueOnce(interim as never).mockResolvedValueOnce({
      ...interim,
      status: "succeeded",
      output: "Committed answer.",
    } as never);
    render(
      <QuickChatPanel
        open
        runtimes={[runtime]}
        defaultRuntimeId={runtime.id}
        profile="default"
        onClose={vi.fn()}
        onAddToTask={vi.fn()}
      />,
    );
    await screen.findByText("Ready");
    const box = screen.getByPlaceholderText("Message Codex");
    fireEvent.change(box, { target: { value: "Check the status" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const wait = await screen.findByRole("status");
    expect(wait).toHaveTextContent("Agent is thinking");
    expect(
      wait.querySelector(".quick-chat-wait-avatar .chat-dawn-ring"),
    ).toBeTruthy();
    expect(
      screen.queryByText(/raw tool JSON|provisional content/),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText("Committed answer.", {}, { timeout: 3000 }),
    ).toBeVisible();
    expect(screen.queryByText("Agent is thinking")).not.toBeInTheDocument();
  });
  it("uses the same waiting surface for legacy Hermes and only commits the IPC result", async () => {
    const hermes = {
      ...runtime,
      id: "hermes-local",
      kind: "hermes" as const,
      name: "Hermes",
    };
    let resolveReply!: (value: {
      response: string;
      sessionId?: string;
    }) => void;
    const sendMessage = vi.fn(
      () =>
        new Promise<{ response: string; sessionId?: string }>((resolve) => {
          resolveReply = resolve;
        }),
    );
    const onChatToolProgress = vi.fn();
    const onChatChunk = vi.fn();
    Object.assign(window.agentsOneAPI, {
      sendMessage,
      onChatSessionStarted: vi.fn(() => () => undefined),
      onChatToolProgress,
      onChatChunk,
    });
    render(
      <QuickChatPanel
        open
        runtimes={[hermes]}
        defaultRuntimeId={hermes.id}
        profile="default"
        onClose={vi.fn()}
        onAddToTask={vi.fn()}
      />,
    );
    const box = await screen.findByPlaceholderText("Message Hermes");
    fireEvent.change(box, { target: { value: "A short discussion" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("Agent is thinking")).toBeVisible();
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(onChatChunk).not.toHaveBeenCalled();
    expect(onChatToolProgress).not.toHaveBeenCalled();
    resolveReply({ response: "Official Hermes reply." });
    expect(await screen.findByText("Official Hermes reply.")).toBeVisible();
    expect(screen.queryByText("Agent is thinking")).not.toBeInTheDocument();
  });
  it("renders English controls and sends English conversation context", async () => {
    render(
      <QuickChatPanel
        open
        runtimes={[runtime]}
        defaultRuntimeId={runtime.id}
        profile="default"
        currentTaskTitle="Open-source release"
        onClose={() => undefined}
        onAddToTask={() => undefined}
      />,
    );

    expect(await screen.findByLabelText("Quick chat")).toBeInTheDocument();
    expect(screen.getByText("Current task: Open-source release")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Select agent" }));
    expect(
      screen.getByRole("menuitemradio", { name: /Codex.*Codex \/ Local/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitemradio").querySelector(".profile-menu-runtime"),
    ).toHaveStyle({ width: "24px", height: "24px" });
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: /Codex.*Codex \/ Local/ }),
    );

    const input = screen.getByPlaceholderText("Message Codex");
    fireEvent.change(input, { target: { value: "Continue the review" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(startAgentRuntimeTask).toHaveBeenCalledTimes(1));
    expect(startAgentRuntimeTask.mock.calls[0][1]).toMatchObject({
      mode: "safe_write",
      conversation: true,
    });
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "Here is the recent context from this quick chat.",
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "User: Review it",
    );
    expect(startAgentRuntimeTask.mock.calls[0][1].prompt).toContain(
      "Current user message: Continue the review",
    );
  });
  it("shows a single history view and adds only the chosen reply to the task draft", async () => {
    const add = vi.fn();
    render(
      <QuickChatPanel
        open
        runtimes={[runtime]}
        defaultRuntimeId={runtime.id}
        profile="default"
        currentTaskTitle="Target task"
        onClose={() => undefined}
        onAddToTask={add}
      />,
    );
    await screen.findByText("Ready");
    expect(screen.queryByText("Release review")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recent chats" }));
    expect(screen.getByText("Release review")).toBeVisible();
    expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("Message Codex"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Release review/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add to task draft" }));
    expect(add).toHaveBeenCalledWith(expect.stringContaining("Ready"));
    expect(add.mock.calls[0][0]).not.toContain("Review it");
    expect(startAgentRuntimeTask).not.toHaveBeenCalled();
  });
  it("defaults a re-opened discussion to the current task agent without showing a different agent's history", async () => {
    const pi = { ...runtime, id: "pi", kind: "pi" as const, name: "Pi" };
    const props = {
      runtimes: [runtime, pi],
      profile: "default",
      onClose: vi.fn(),
      onAddToTask: vi.fn(),
    };
    const { rerender } = render(
      <QuickChatPanel {...props} open={false} defaultRuntimeId={runtime.id} />,
    );
    rerender(<QuickChatPanel {...props} open defaultRuntimeId={pi.id} />);
    expect(await screen.findByPlaceholderText("Message Pi")).toBeVisible();
    expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recent chats" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Release review/ }),
    );
    expect(screen.getByPlaceholderText("Message Codex")).toBeVisible();
    expect(screen.getByText("Ready")).toBeVisible();
  });
  it("uses saved order and dispatches to the agent selected from the shared menu", async () => {
    const pi = { ...runtime, id: "pi", kind: "pi" as const, name: "Pi" };
    localStorage.setItem(
      "agents-one.runtime-display-order.v1",
      JSON.stringify(["pi", runtime.id]),
    );
    render(
      <QuickChatPanel
        open
        runtimes={[runtime, pi]}
        defaultRuntimeId={runtime.id}
        profile="default"
        onClose={() => undefined}
        onAddToTask={() => undefined}
      />,
    );
    await screen.findByText("Ready");
    fireEvent.click(screen.getByRole("button", { name: "Select agent" }));
    expect(screen.getAllByRole("menuitemradio")[0]).toHaveTextContent("Pi");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Pi/ }));
    const input = screen.getByPlaceholderText("Message Pi");
    fireEvent.change(input, { target: { value: "Test selected agent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(startAgentRuntimeTask).toHaveBeenCalledWith(
        "pi",
        expect.objectContaining({ conversation: true }),
      ),
    );
  });
});
