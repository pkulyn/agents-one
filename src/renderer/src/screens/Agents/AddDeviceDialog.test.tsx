import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

vi.mock("../../components/settings/AgentRuntimesPane", () => ({
  runtimeTemplate: () => ({
    id: "hermes-gateway",
    name: "Remote device",
    kind: "hermes",
    connectionProfile: "managed-connect",
    location: "remote",
    enabled: true,
    config: {
      endpoint: "",
      transport: "http",
      remoteGateway: { protocol: "agents-one-v1" },
      timeoutMs: 300000,
    },
  }),
}));

import { AddDeviceDialog } from "./AddDeviceDialog";

function installAPI(): {
  previewAgentsOneConnectPairingCode: ReturnType<typeof vi.fn>;
  completeAgentsOneConnectPairingPreview: ReturnType<typeof vi.fn>;
} {
  const preview = {
    sessionId: "session-pair",
    runtimeId: "winpc-pi",
    displayName: "WinPC",
    expiresAt: Date.now() + 600000,
    deviceFingerprint: "sha256:0123456789abcdef",
    runtimes: [
      {
        runtimeId: "winpc-pi",
        displayName: "Pi Agent",
        kind: "pi",
        adapterId: "pi-rpc",
        adapterVersion: "1.0.0",
      },
      {
        runtimeId: "winpc-codex",
        displayName: "Codex",
        kind: "codex",
        adapterId: "codex-app-server",
      },
    ],
  };
  const api = {
    previewAgentsOneConnectPairingCode: vi.fn().mockResolvedValue(preview),
    completeAgentsOneConnectPairingPreview: vi.fn().mockResolvedValue({
      id: "winpc-pi",
      name: "WinPC",
      kind: "pi",
      location: "remote",
      enabled: true,
      managed: "user",
      config: {},
    }),
  };
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("AddDeviceDialog", () => {
  beforeEach(() => {
    installAPI();
  });

  it("previews a pairing code and saves the whole device", async () => {
    const api = installAPI();
    const onPaired = vi.fn();
    const onClose = vi.fn();
    render(<AddDeviceDialog open onClose={onClose} onPaired={onPaired} />);

    const input = screen.getByPlaceholderText(
      "粘贴 WinPC 上生成的配对链接或 10 位校验码",
    );
    fireEvent.change(input, { target: { value: "t6rl-jhwd-82" } });
    fireEvent.click(screen.getByRole("button", { name: "预览设备" }));

    await waitFor(() =>
      expect(api.previewAgentsOneConnectPairingCode).toHaveBeenCalledWith(
        "T6RLJHWD82",
        undefined,
        undefined,
      ),
    );
    expect(await screen.findByText("Pi Agent")).toBeTruthy();
    expect(screen.getByText("Codex")).toBeTruthy();
    expect(screen.getByText("sha256:0123456789abcdef")).toBeTruthy();
    expect(screen.getByDisplayValue("WinPC")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存并接入" }));
    await waitFor(() =>
      expect(api.completeAgentsOneConnectPairingPreview).toHaveBeenCalledWith(
        "session-pair",
        expect.objectContaining({
          id: "winpc-pi",
          name: "WinPC",
          location: "remote",
        }),
      ),
    );
    expect(onPaired).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("uses a custom Connect endpoint and keeps SSH explicit but unavailable", async () => {
    const api = installAPI();
    render(<AddDeviceDialog open onClose={() => {}} onPaired={() => {}} />);

    fireEvent.click(
      screen.getByRole("button", { name: /高级：自定义 Connect 地址/ }),
    );
    const endpoint = screen.getByPlaceholderText(
      "https://connect.agentsone.cn",
    );
    fireEvent.change(endpoint, {
      target: { value: "https://connect.example.test" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("粘贴 WinPC 上生成的配对链接或 10 位校验码"),
      {
        target: {
          value: "https://connect.example.test/pair/T6RLJHWD82",
        },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "预览设备" }));
    await waitFor(() =>
      expect(api.previewAgentsOneConnectPairingCode).toHaveBeenCalledWith(
        "T6RLJHWD82",
        undefined,
        "https://connect.example.test",
      ),
    );

    fireEvent.click(screen.getByRole("tab", { name: /SSH 反向隧道/ }));
    expect(screen.getByText(/当前版本未启用 SSH 反向隧道/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "测试连接并预览" }),
    ).toBeDisabled();
  });
});
