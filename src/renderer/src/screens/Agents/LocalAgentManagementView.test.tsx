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

vi.mock("../../components/settings/AgentRuntimesPane", () => ({
  runtimeTemplate: (
    kind: string,
    _detected: Record<string, string | null>,
    manifest?: { displayName: string; adapterVersion: string },
  ) => ({
    id: `${kind}-local`,
    name: manifest?.displayName || "Pi Agent",
    kind,
    connectionProfile: "local",
    location: "local",
    enabled: true,
    adapterVersion: manifest?.adapterVersion,
    config: {
      executablePath: "pi",
      transport: "cli",
      agentTransport: "local-cli",
      timeoutMs: 300000,
    },
  }),
  draftFromRuntime: (runtime: unknown) => ({
    ...(runtime as Record<string, unknown>),
    config: {
      ...((runtime as { config?: Record<string, unknown> }).config || {}),
    },
  }),
}));

import type { AgentRuntimeDefinition } from "../../../../shared/agent-runtimes";
import { LocalAgentManagementView } from "./LocalAgentManagementView";

const piRuntime: AgentRuntimeDefinition = {
  id: "pi-local",
  name: "Pi Agent",
  kind: "pi",
  location: "local",
  enabled: true,
  managed: "user",
  adapterVersion: "1.5.0",
  config: {
    executablePath: "C:\\Tools\\pi.exe",
    acpArgs: ["--profile", "work"],
    timeoutMs: 300000,
    transport: "cli",
  },
};

function installAPI(): {
  listAgentRuntimeAdapters: ReturnType<typeof vi.fn>;
  listAgentRuntimeModels: ReturnType<typeof vi.fn>;
  detectLocalCliPaths: ReturnType<typeof vi.fn>;
  saveAgentRuntime: ReturnType<typeof vi.fn>;
  probeAgentRuntimeDraft: ReturnType<typeof vi.fn>;
  removeAgentRuntime: ReturnType<typeof vi.fn>;
  saveAgentRuntimeAppearance: ReturnType<typeof vi.fn>;
} {
  const api = {
    listAgentRuntimeModels: vi.fn().mockResolvedValue([]),
    listAgentRuntimeAdapters: vi.fn().mockResolvedValue([
      {
        adapterId: "pi-rpc",
        vendorId: "pi",
        adapterVersion: "1.0.0",
        displayName: "Pi Agent",
        locations: ["local"],
        transports: ["local-cli"],
        kinds: ["pi"],
        localCliCommand: "pi",
        fields: [],
      },
      {
        adapterId: "claude-agent-sdk",
        vendorId: "anthropic",
        adapterVersion: "1.0.0",
        displayName: "Claude Code",
        locations: ["local"],
        transports: ["local-cli"],
        kinds: ["claude-code"],
        localCliCommand: "claude",
        fields: [],
      },
    ]),
    detectLocalCliPaths: vi.fn().mockResolvedValue({ pi: "C:\\Tools\\pi.exe" }),
    saveAgentRuntime: vi.fn(async (draft) => ({
      ...draft,
      managed: "user",
    })),
    probeAgentRuntimeDraft: vi.fn().mockResolvedValue({
      runtimeId: "pi-local",
      state: "healthy",
      capabilities: {},
      checkedAt: Date.now(),
    }),
    removeAgentRuntime: vi.fn().mockResolvedValue(true),
    saveAgentRuntimeAppearance: vi.fn(async (id, appearance) => ({
      ...piRuntime,
      id,
      name: appearance.name,
      avatar: appearance.avatar,
      color: appearance.color,
    })),
  };
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("LocalAgentManagementView", () => {
  beforeEach(() => {
    installAPI();
  });

  it("lists models from the local catalogue with the native default first, without saving", async () => {
    const api = installAPI();
    api.listAgentRuntimeModels.mockResolvedValue([
      { id: "prov/alternative", displayName: "Alternative" },
      { id: "prov/default", displayName: "Native default", isDefault: true },
    ]);
    render(
      <LocalAgentManagementView
        runtime={piRuntime}
        onBack={vi.fn()}
        onChanged={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    const section = screen.getByRole("region", { name: "大模型" });
    await within(section).findByText("Native default");
    const rows = within(section).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Native default");
    expect(rows[0]).toHaveTextContent("当前");
    expect(rows[1]).toHaveTextContent("Alternative");
    expect(screen.queryByText("运行方式")).not.toBeInTheDocument();
    expect(api.listAgentRuntimeModels).toHaveBeenCalledWith(piRuntime.id);
    expect(api.saveAgentRuntime).not.toHaveBeenCalled();
  });

  it("edits, tests and removes an existing local agent", async () => {
    const api = installAPI();
    const onBack = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <LocalAgentManagementView
        runtime={piRuntime}
        onBack={onBack}
        onChanged={() => {}}
        onSaved={() => {}}
      />,
    );

    expect(await screen.findByDisplayValue("Pi Agent")).toBeTruthy();
    expect(screen.getByDisplayValue("C:\\Tools\\pi.exe")).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("C:\\Tools\\pi.exe"), {
      target: { value: "D:\\Tools\\pi.exe" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() =>
      expect(api.saveAgentRuntime).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "pi-local",
          config: expect.objectContaining({
            executablePath: "D:\\Tools\\pi.exe",
          }),
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "检测连接" }));
    await waitFor(() => expect(api.probeAgentRuntimeDraft).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "移除本地接入" }));
    await waitFor(() =>
      expect(api.removeAgentRuntime).toHaveBeenCalledWith("pi-local"),
    );
    expect(confirm).toHaveBeenCalled();
    expect(onBack).toHaveBeenCalled();
  });

  it("edits the local agent name and avatar from the page header", async () => {
    const api = installAPI();
    render(
      <LocalAgentManagementView
        runtime={piRuntime}
        onBack={() => {}}
        onChanged={() => {}}
        onSaved={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "编辑资料" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("名称")).toHaveValue("Pi Agent");
    fireEvent.change(within(dialog).getByLabelText("名称"), {
      target: { value: "家中 Pi" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存资料" }));
    await waitFor(() =>
      expect(api.saveAgentRuntimeAppearance).toHaveBeenCalledWith(
        "pi-local",
        expect.objectContaining({ name: "家中 Pi" }),
      ),
    );
  });

  it("creates a new local agent draft and saves it", async () => {
    const api = installAPI();
    const onSaved = vi.fn();
    render(
      <LocalAgentManagementView
        onBack={() => {}}
        onChanged={() => {}}
        onSaved={onSaved}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "接入本地智能体" }),
    ).toBeTruthy();
    expect(await screen.findByDisplayValue("C:\\Tools\\pi.exe")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存并接入" }));
    await waitFor(() =>
      expect(api.saveAgentRuntime).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "pi-local",
          location: "local",
          config: expect.objectContaining({
            executablePath: "C:\\Tools\\pi.exe",
          }),
        }),
      ),
    );
    expect(onSaved).toHaveBeenCalled();
  });
});
