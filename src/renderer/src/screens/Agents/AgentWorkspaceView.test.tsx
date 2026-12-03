import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", async () => {
  const { t } = await vi.importActual<typeof import("../../../../shared/i18n")>(
    "../../../../shared/i18n",
  );
  const translate = (key: string, options?: Record<string, unknown>): string =>
    t(key, "zh-CN", options);
  return {
    useI18n: () => ({ t: translate }),
  };
});

import {
  NO_AGENT_RUNTIME_CAPABILITIES,
  type AgentRuntimeDefinition,
  type AgentRuntimeProbe,
} from "../../../../shared/agent-runtimes";
import { AgentWorkspaceView } from "./AgentWorkspaceView";

const one: AgentRuntimeDefinition = {
  id: "one-agent",
  name: "One",
  kind: "one",
  location: "local",
  enabled: true,
  managed: "user",
  config: {},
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
  adapterVersion: "0.1.0",
  config: {
    model: "prov/alpha",
    connect: {
      endpoint: "https://connect.agentsone.cn",
      runtimeId: "winpc-codex",
      deviceId: "device_winpc",
    },
  },
  capabilitySnapshot: {
    ...NO_AGENT_RUNTIME_CAPABILITIES,
    chat: true,
    taskDispatch: true,
    tools: true,
    artifacts: true,
    workspaceAccess: true,
    officeWorkspace: {
      protocolVersion: 1,
      operations: ["workspace.write", "workspace.process.start"],
      maxOperationBytes: 1024 * 1024,
      maxConcurrentExecutions: 2,
    },
    nativeAuth: {
      checkedAt: Date.now(),
      state: "authenticated",
      detail: "Codex reported account quota windows.",
    },
    usageLimits: {
      checkedAt: Date.now(),
      windows: [
        { id: "5h", kind: "session", label: "5-hour", usedPercent: 0 },
        { id: "week", kind: "weekly", label: "Weekly", usedPercent: 0 },
      ],
    },
  },
};

const remotePi: AgentRuntimeDefinition = {
  id: "winpc-pi",
  name: "Pi Agent",
  kind: "pi",
  location: "remote",
  enabled: true,
  managed: "user",
  adapterVersion: "0.1.0",
  config: {
    connect: {
      endpoint: "https://connect.agentsone.cn",
      runtimeId: "winpc-pi",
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

const probes: Record<string, AgentRuntimeProbe> = {
  "pi-local": {
    runtimeId: "pi-local",
    state: "healthy",
    capabilities: { ...NO_AGENT_RUNTIME_CAPABILITIES },
    checkedAt: Date.now(),
  },
  "winpc-codex": {
    runtimeId: "winpc-codex",
    state: "healthy",
    capabilities: remoteCodex.capabilitySnapshot!,
    checkedAt: Date.now(),
    nativeVersion: "0.172.0",
  },
  "winpc-pi": {
    runtimeId: "winpc-pi",
    state: "healthy",
    capabilities: remoteCodex.capabilitySnapshot!,
    checkedAt: Date.now(),
    nativeVersion: "1.6.1",
  },
};

function installModels(): {
  renameConnectDevice: ReturnType<typeof vi.fn>;
} {
  const api = {
    listAgentRuntimeModels: vi.fn().mockResolvedValue([
      { id: "prov/alpha", displayName: "Alpha", provider: "prov" },
      { id: "prov/beta", displayName: "Beta", provider: "prov" },
    ]),
    getAppVersion: vi.fn().mockResolvedValue("1.1.1"),
    renameConnectDevice: vi.fn().mockResolvedValue(undefined),
  };
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

type WorkspaceCallbacks = {
  onOpenOne: ReturnType<typeof vi.fn>;
  onOpenLocalAgent: ReturnType<typeof vi.fn>;
  onEditAppearance: ReturnType<typeof vi.fn>;
  onManageRuntime: ReturnType<typeof vi.fn>;
  onChat: ReturnType<typeof vi.fn>;
  onRevokeDevice: ReturnType<typeof vi.fn>;
  onDeviceRenamed: ReturnType<typeof vi.fn>;
};

function renderWorkspace(
  overrides: Partial<Parameters<typeof AgentWorkspaceView>[0]> = {},
): WorkspaceCallbacks {
  const callbacks = {
    onOpenOne: vi.fn(),
    onOpenLocalAgent: vi.fn(),
    onEditAppearance: vi.fn(),
    onManageRuntime: vi.fn(),
    onChat: vi.fn(),
    onRevokeDevice: vi.fn(),
    onDeviceRenamed: vi.fn(),
  };
  render(
    <AgentWorkspaceView
      runtimes={[one, localPi, remotePi, remoteCodex, webAgent]}
      probes={probes}
      devices={{
        checkedAt: Date.now(),
        devices: [
          {
            deviceId: "device_winpc",
            displayName: "WinPC",
            state: "online",
            runtimeIds: ["winpc-pi", "winpc-codex"],
            lastSeenAt: Date.now(),
            endpointHost: "connect.agentsone.cn",
            deviceFingerprint: "sha256:0123456789abcdef",
          },
        ],
      }}
      devicesLoading={false}
      {...callbacks}
      {...overrides}
    />,
  );
  return callbacks;
}

describe("AgentWorkspaceView", () => {
  beforeEach(() => localStorage.clear());

  it("keeps only One, local Pi and paired-device agents in the workspace", () => {
    installModels();
    const callbacks = renderWorkspace();
    const sidebar = screen.getByRole("complementary");
    expect(within(sidebar).getByRole("heading", { name: "本机" })).toBeTruthy();
    expect(within(sidebar).getByText("One")).toBeTruthy();
    expect(
      within(sidebar).getAllByText("Pi Agent").length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(sidebar).getByText("WinPC")).toBeTruthy();
    expect(within(sidebar).getByText("Codex")).toBeTruthy();
    expect(within(sidebar).getAllByText(/v0\.172\.0/).length).toBeGreaterThan(
      0,
    );
    expect(within(sidebar).getAllByText(/v1\.6\.1/).length).toBeGreaterThan(0);
    expect(document.querySelector(".agent-avatar-pi")).toBeTruthy();
    expect(document.querySelector(".agent-avatar-mask")).toBeTruthy();
    expect(within(sidebar).queryByText("豆包")).toBeNull();

    const localSection = within(sidebar)
      .getByRole("heading", { name: "本机" })
      .closest("section") as HTMLElement;
    fireEvent.click(within(localSection).getByRole("button", { name: /One/ }));
    expect(callbacks.onOpenOne).toHaveBeenCalledWith("one-agent");
    fireEvent.click(
      within(localSection).getByRole("button", { name: /Pi Agent/ }),
    );
    expect(callbacks.onOpenLocalAgent).toHaveBeenCalledWith("pi-local");
  });

  it("shows remote detail, opens chat, edits profile and manages the device", async () => {
    installModels();
    const callbacks = renderWorkspace();
    const sidebar = screen.getByRole("complementary");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Codex/ }));

    const detail = screen.getByRole("main");
    expect(
      await within(detail).findByRole("heading", { name: "Codex" }),
    ).toBeTruthy();
    expect(within(detail).getAllByText(/v0\.172\.0/).length).toBeGreaterThan(0);
    expect(within(detail).queryByText("智能体执行")).toBeNull();
    expect(within(detail).getByText("能力与状态")).toBeTruthy();
    expect(within(detail).getByText("大模型")).toBeTruthy();
    expect(within(detail).getByText("Agents One Connect")).toBeTruthy();
    expect(within(detail).getByText("sha256:0123456789abcdef")).toBeTruthy();

    fireEvent.click(within(detail).getByRole("button", { name: "编辑资料" }));
    expect(callbacks.onEditAppearance).toHaveBeenCalledWith(
      expect.objectContaining({ id: "winpc-codex" }),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "对话" }));
    expect(callbacks.onChat).toHaveBeenCalledWith(
      expect.objectContaining({ id: "winpc-codex" }),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "管理设备" }));
    expect(callbacks.onManageRuntime).toHaveBeenCalledWith("winpc-codex");
    fireEvent.click(within(detail).getByRole("button", { name: "撤销设备" }));
    expect(callbacks.onRevokeDevice).toHaveBeenCalledWith("device_winpc");
  });

  it("uses the fresh probe capabilities instead of a stale Runtime snapshot", () => {
    installModels();
    const staleCodex: AgentRuntimeDefinition = {
      ...remoteCodex,
      capabilitySnapshot: {
        ...NO_AGENT_RUNTIME_CAPABILITIES,
        chat: true,
        taskDispatch: true,
      },
    };
    renderWorkspace({
      runtimes: [one, localPi, remotePi, staleCodex, webAgent],
    });
    const sidebar = screen.getByRole("complementary");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Codex/ }));
    const detail = screen.getByRole("main");
    expect(
      detail.querySelectorAll(".agent-workspace-capabilities .is-ok").length,
    ).toBe(4);
    expect(
      detail.querySelectorAll(".agent-workspace-capabilities .is-missing")
        .length,
    ).toBe(0);
  });

  it("keeps remote sign-in distinct from availability and does not use stale authentication", async () => {
    installModels();
    const cached = {
      ...remoteCodex,
      capabilitySnapshot: {
        ...remoteCodex.capabilitySnapshot!,
        nativeAuth: { state: "authenticated" as const, checkedAt: 1 },
      },
    };
    renderWorkspace({
      runtimes: [cached],
      probes: {
        [cached.id]: {
          runtimeId: cached.id,
          state: "healthy",
          checkedAt: Date.now(),
          capabilities: {
            ...NO_AGENT_RUNTIME_CAPABILITIES,
            nativeAuth: { state: "unauthenticated", checkedAt: Date.now() },
          },
        },
      },
    });
    const row = within(screen.getByRole("complementary")).getByRole("button", {
      name: /Codex/,
    });
    await screen.findByText("Alpha");
    expect(row).toHaveTextContent("未登录");
    expect(row).toHaveTextContent("可调用");
    expect(
      within(screen.getByRole("main")).getByText("未登录"),
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("main")
        .querySelector(
          ".agent-workspace-detail-buttons .agent-workspace-status",
        ),
    ).not.toBeInTheDocument();
  });

  it("renames the paired device without touching Runtimes", async () => {
    const api = installModels();
    const callbacks = renderWorkspace();
    const sidebar = screen.getByRole("complementary");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Codex/ }));
    const detail = screen.getByRole("main");
    fireEvent.click(
      await within(detail).findByRole("button", { name: "重命名设备" }),
    );
    const input = await screen.findByLabelText("设备名称");
    fireEvent.change(input, { target: { value: "家中 WinPC" } });
    fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
    await waitFor(() =>
      expect(api.renameConnectDevice).toHaveBeenCalledWith(
        "device_winpc",
        "家中 WinPC",
      ),
    );
    expect(callbacks.onDeviceRenamed).toHaveBeenCalled();
  });

  it("toggles and reorders the remote model catalogue", async () => {
    installModels();
    renderWorkspace();
    const sidebar = screen.getByRole("complementary");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Codex/ }));
    const list = await waitFor(() => {
      const node = document.querySelector(
        ".agent-workspace-model-list",
      ) as HTMLElement | null;
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    const switches = within(list).getAllByRole("switch");
    expect(switches).toHaveLength(2);
    fireEvent.click(switches[1]);
    expect(within(list).getAllByRole("switch")[1]).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(within(list).getAllByRole("switch")[0]).toBeDisabled();

    fireEvent.click(within(list).getAllByRole("switch")[1]);
    fireEvent.click(within(list).getByRole("button", { name: "下移 Alpha" }));
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      expect.stringContaining("Beta"),
      expect.stringContaining("Alpha"),
    ]);
  });
});
