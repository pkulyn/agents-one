import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const activeLocale = vi.hoisted(() => ({ value: "zh-CN" as "en" | "zh-CN" }));

vi.mock("../../components/useI18n", async () => {
  const { t } = await vi.importActual<typeof import("../../../../shared/i18n")>(
    "../../../../shared/i18n",
  );
  const translate = (key: string, options?: Record<string, unknown>): string =>
    t(key, activeLocale.value, options);
  return {
    useI18n: () => ({ t: translate }),
  };
});

vi.mock("../../components/settings/AgentRuntimesPane", () => ({
  runtimeTemplate: vi.fn(),
  draftFromRuntime: vi.fn(),
  default: (props: {
    initialRuntimeId?: string;
    startNew?: boolean;
    pairDevice?: boolean;
    hideRemoteType?: boolean;
  }): React.JSX.Element => (
    <div
      data-testid="agent-runtime-pane"
      data-initial-runtime-id={props.initialRuntimeId || ""}
      data-start-new={props.startNew ? "true" : "false"}
      data-pair-device={props.pairDevice ? "true" : "false"}
      data-hide-remote-type={props.hideRemoteType ? "true" : "false"}
    />
  ),
}));

vi.mock("../../components/settings/OneAgentConfigurationPane", () => ({
  default: (props: {
    runtime: { id: string };
    section: string;
  }): React.JSX.Element => (
    <div
      data-testid="one-agent-config-pane"
      data-runtime-id={props.runtime.id}
      data-section={props.section}
    />
  ),
}));

vi.mock("./LocalAgentManagementView", () => ({
  LocalAgentManagementView: (props: {
    runtime?: { id: string };
    onBack: () => void;
  }): React.JSX.Element => (
    <div
      data-testid="local-agent-view"
      data-runtime-id={props.runtime?.id || "new"}
    >
      <button
        type="button"
        aria-label="返回智能体与设备"
        onClick={props.onBack}
      >
        返回
      </button>
    </div>
  ),
}));

vi.mock("./AddDeviceDialog", () => ({
  AddDeviceDialog: (props: {
    open: boolean;
    onClose: () => void;
  }): React.JSX.Element | null =>
    props.open ? (
      <div data-testid="add-device-dialog">
        <button type="button" onClick={props.onClose}>
          关闭添加设备
        </button>
      </div>
    ) : null,
}));

vi.mock("./AgentWorkspaceView", () => ({
  AgentWorkspaceView: (props: {
    runtimes: Array<{ id: string; name: string; kind: string }>;
    onOpenOne: (id: string) => void;
    onOpenLocalAgent: (id: string) => void;
    onEditAppearance: (runtime: {
      id: string;
      name?: string;
      kind?: string;
      location?: string;
      enabled?: boolean;
      managed?: string;
      config?: Record<string, unknown>;
    }) => void;
    onChat: (runtime: { id: string }) => void;
  }): React.JSX.Element => (
    <div data-testid="agent-workspace">
      <button type="button" onClick={() => props.onOpenOne("one-agent")}>
        打开 One
      </button>
      <button type="button" onClick={() => props.onOpenLocalAgent("pi-local")}>
        打开本地 Pi
      </button>
      <button
        type="button"
        onClick={() =>
          props.onEditAppearance({
            id: "winpc-codex",
            name: "Codex",
            kind: "codex",
            location: "remote",
            enabled: true,
            managed: "user",
            config: {},
          })
        }
      >
        编辑远端资料
      </button>
      <button type="button" onClick={() => props.onChat({ id: "winpc-codex" })}>
        与远端对话
      </button>
      <span>{props.runtimes.map((runtime) => runtime.name).join(",")}</span>
    </div>
  ),
}));

import type { AgentRuntimeDefinition } from "../../../../shared/agent-runtimes";
import Agents from "./Agents";

const oneRuntime: AgentRuntimeDefinition = {
  id: "one-agent",
  name: "One",
  kind: "one",
  location: "local",
  enabled: true,
  managed: "user",
  config: { agentTransport: "local-sdk", model: "deepseek-flash" },
};

const localPi: AgentRuntimeDefinition = {
  id: "pi-local",
  name: "Pi Agent",
  kind: "pi",
  location: "local",
  enabled: true,
  managed: "user",
  config: { transport: "cli" },
};

const remoteCodex: AgentRuntimeDefinition = {
  id: "winpc-codex",
  name: "Codex",
  kind: "codex",
  location: "remote",
  enabled: true,
  managed: "user",
  config: {
    connect: {
      endpoint: "https://connect.agentsone.cn",
      runtimeId: "winpc-codex",
      deviceId: "device_winpc",
    },
  },
};

const webAgent: AgentRuntimeDefinition = {
  id: "doubao-web",
  name: "豆包",
  kind: "web-agent",
  location: "local",
  enabled: true,
  managed: "user",
  config: {},
};

function installAPI(overrides: Record<string, ReturnType<typeof vi.fn>> = {}): {
  listAgentRuntimes: ReturnType<typeof vi.fn>;
  listAgentRuntimeModels: ReturnType<typeof vi.fn>;
  probeAgentRuntime: ReturnType<typeof vi.fn>;
  saveAgentRuntimeAppearance: ReturnType<typeof vi.fn>;
  listConnectDevices: ReturnType<typeof vi.fn>;
  revokeConnectDevice: ReturnType<typeof vi.fn>;
  getAgentRuntimeCredentialStatus: ReturnType<typeof vi.fn>;
} {
  const api = {
    listAgentRuntimes: vi
      .fn()
      .mockResolvedValue([oneRuntime, localPi, remoteCodex, webAgent]),
    listAgentRuntimeModels: vi.fn().mockResolvedValue([]),
    probeAgentRuntime: vi.fn().mockResolvedValue({
      state: "healthy",
      capabilities: {},
      checkedAt: Date.now(),
    }),
    saveAgentRuntimeAppearance: vi.fn(async (id, appearance) => ({
      ...oneRuntime,
      id,
      name: appearance.name,
      color: appearance.color,
      avatar: appearance.avatar,
    })),
    listConnectDevices: vi.fn().mockResolvedValue({
      devices: [],
      checkedAt: Date.now(),
    }),
    revokeConnectDevice: vi.fn().mockResolvedValue(undefined),
    getAgentRuntimeCredentialStatus: vi.fn().mockResolvedValue({
      configured: true,
    }),
    ...overrides,
  };
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("Agents", () => {
  beforeEach(() => {
    activeLocale.value = "zh-CN";
    localStorage.clear();
  });

  it("opens the unified workspace with local navigation and remote agents", async () => {
    installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);

    expect(
      await screen.findByRole("heading", { name: "智能体与设备" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加设备" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "接入本地智能体" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(await screen.findByTestId("agent-workspace")).toHaveTextContent(
      "Codex",
    );
  });

  it("opens One settings in place and returns to the workspace", async () => {
    installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "打开 One" }));
    const editor = await screen.findByTestId("one-agent-config-pane");
    expect(editor).toHaveAttribute("data-runtime-id", "one-agent");
    expect(screen.getByRole("heading", { name: "One" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "返回智能体与设备" }));
    expect(await screen.findByTestId("agent-workspace")).toBeTruthy();
  });

  it("opens local Pi management and returns to the workspace", async () => {
    installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "打开本地 Pi" }));
    expect(await screen.findByTestId("local-agent-view")).toHaveAttribute(
      "data-runtime-id",
      "pi-local",
    );
    fireEvent.click(screen.getByRole("button", { name: "返回智能体与设备" }));
    expect(await screen.findByTestId("agent-workspace")).toBeTruthy();
  });

  it("opens a new local agent page from the header action", async () => {
    installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "接入本地智能体" }),
    );
    expect(await screen.findByTestId("local-agent-view")).toHaveAttribute(
      "data-runtime-id",
      "new",
    );
  });

  it("opens the add-device dialog from the header action", async () => {
    installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "添加设备" }));
    expect(await screen.findByTestId("add-device-dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭添加设备" }));
    await waitFor(() =>
      expect(screen.queryByTestId("add-device-dialog")).toBeNull(),
    );
  });

  it("edits and saves One name and color from the One page", async () => {
    const api = installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "打开 One" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "编辑 One 资料" }),
    );
    expect(await screen.findByLabelText("名称")).toHaveValue("One");
    fireEvent.change(screen.getByLabelText("名称"), {
      target: { value: "研究助手" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
    await waitFor(() =>
      expect(api.saveAgentRuntimeAppearance).toHaveBeenCalledWith(
        "one-agent",
        expect.objectContaining({ name: "研究助手" }),
      ),
    );
  });

  it("edits a remote agent profile from the workspace", async () => {
    const api = installAPI();
    render(<Agents onChatWithRuntime={() => {}} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "编辑远端资料" }),
    );
    expect(await screen.findByLabelText("名称")).toHaveValue("Codex");
    fireEvent.change(screen.getByLabelText("名称"), {
      target: { value: "WinPC Codex" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
    await waitFor(() =>
      expect(api.saveAgentRuntimeAppearance).toHaveBeenCalledWith(
        "winpc-codex",
        expect.objectContaining({ name: "WinPC Codex" }),
      ),
    );
  });

  it("forwards a remote agent conversation to the chat entry point", async () => {
    installAPI();
    const onChatWithRuntime = vi.fn();
    render(<Agents onChatWithRuntime={onChatWithRuntime} />);
    fireEvent.click(await screen.findByRole("button", { name: "与远端对话" }));
    expect(onChatWithRuntime).toHaveBeenCalledWith(
      expect.objectContaining({ id: "winpc-codex" }),
    );
  });
});
