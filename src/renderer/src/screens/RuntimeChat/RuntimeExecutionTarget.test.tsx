import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  NO_AGENT_RUNTIME_CAPABILITIES,
  type AgentRuntimeDefinition,
} from "../../../../shared/agent-runtimes";

const activeLocale = vi.hoisted(() => ({ value: "zh-CN" as "en" | "zh-CN" }));

vi.mock("../../components/useI18n", async () => {
  const { t } = await vi.importActual<typeof import("../../../../shared/i18n")>(
    "../../../../shared/i18n",
  );
  return {
    useI18n: () => ({
      t: (key: string, options?: Record<string, unknown>): string =>
        t(key, activeLocale.value, options),
    }),
  };
});

import { RuntimeExecutionTarget } from "./RuntimeExecutionTarget";

function remoteRuntime(
  overrides: Partial<AgentRuntimeDefinition> = {},
): AgentRuntimeDefinition {
  return {
    id: "winpc-pi",
    name: "Pi Agent",
    kind: "pi",
    location: "remote",
    enabled: true,
    managed: "user",
    connectionProfile: "managed-connect",
    authRef: "secret:runtime-test",
    config: {
      endpoint: "https://connect.agentsone.cn",
      connect: {
        endpoint: "https://connect.agentsone.cn",
        runtimeId: "winpc-pi",
        deviceId: "device_home",
      },
    },
    lastProbe: { state: "healthy", checkedAt: Date.now() },
    capabilitySnapshot: {
      ...NO_AGENT_RUNTIME_CAPABILITIES,
      workspaceAccess: true,
    },
    ...overrides,
  };
}

describe("RuntimeExecutionTarget", () => {
  it("labels a local Runtime as running on this computer without remote chrome", () => {
    render(
      <RuntimeExecutionTarget
        runtime={remoteRuntime({
          location: "local",
          connectionProfile: "local",
          config: {},
        })}
        workspace="Agents-One"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "查看执行位置" }));
    expect(screen.getAllByText("本机执行").length).toBeGreaterThan(0);
    expect(screen.queryByText("服务商原生登录")).toBeNull();
    expect(screen.queryByText("Connect 凭据")).toBeNull();
  });

  it("shows the remote execution and local shared workspace facts without claiming more", () => {
    render(
      <RuntimeExecutionTarget
        runtime={remoteRuntime()}
        workspace="Agents-One"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "查看执行位置" }));

    expect(screen.getByText("本次任务的执行位置")).toBeTruthy();
    expect(screen.getByText("Agents One Connect 远程设备")).toBeTruthy();
    expect(screen.getByText("本机 · Agents-One")).toBeTruthy();
    expect(
      screen.getByText("通过 Workspace Grant 共享给远程智能体"),
    ).toBeTruthy();
    expect(screen.getByText("可用")).toBeTruthy();
    expect(screen.queryByText("当前 Runtime 未声明工作区访问能力")).toBeNull();
  });

  it("shows provider usage windows when the probe reported them", () => {
    render(
      <RuntimeExecutionTarget
        runtime={remoteRuntime({
          capabilitySnapshot: {
            ...NO_AGENT_RUNTIME_CAPABILITIES,
            workspaceAccess: true,
            usageLimits: {
              checkedAt: Date.now(),
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 37,
                  resetsAt: "2026-11-30T10:00:00.000Z",
                },
                {
                  id: "seven_day",
                  kind: "weekly",
                  label: "Weekly",
                  usedPercent: 64,
                },
              ],
            },
            nativeAuth: {
              checkedAt: Date.now(),
              state: "authenticated",
              method: "oauth",
              detail: "Pro",
            },
          },
        })}
        workspace="Agents-One"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "查看执行位置" }));
    expect(screen.getByText("服务商原生登录")).toBeTruthy();
    expect(screen.getByText("已登录")).toBeTruthy();
    expect(screen.getByText("Connect 凭据")).toBeTruthy();
    expect(screen.getByText("已配置")).toBeTruthy();
    expect(screen.getByText("办公项目文件历史")).toBeTruthy();
    expect(screen.getByText("用量额度")).toBeTruthy();
    expect(screen.getByText("5-hour")).toBeTruthy();
    expect(screen.getByText("Weekly")).toBeTruthy();
    expect(screen.getByText("37%")).toBeTruthy();
    expect(screen.getByText("64%")).toBeTruthy();
    expect(screen.getByText(/重置/)).toBeTruthy();
  });

  it("reports missing workspace capability and an unselected project honestly", () => {
    render(
      <RuntimeExecutionTarget
        runtime={remoteRuntime({
          lastProbe: { state: "degraded", checkedAt: Date.now() },
          capabilitySnapshot: {
            ...NO_AGENT_RUNTIME_CAPABILITIES,
            workspaceAccess: false,
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "查看执行位置" }));

    expect(screen.getByText("未选择项目")).toBeTruthy();
    expect(screen.getByText("能力受限")).toBeTruthy();
    expect(screen.getByText("当前 Runtime 未声明工作区访问能力")).toBeTruthy();
    expect(
      screen.queryByText("通过 Workspace Grant 共享给远程智能体"),
    ).toBeNull();
  });

  it("invokes the existing agent manager entry when available", () => {
    const onOpenAgentManager = vi.fn();
    render(
      <RuntimeExecutionTarget
        runtime={remoteRuntime()}
        workspace="Agents-One"
        onOpenAgentManager={onOpenAgentManager}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "查看执行位置" }));
    fireEvent.click(screen.getByRole("button", { name: "智能体 · Pi Agent" }));
    expect(onOpenAgentManager).toHaveBeenCalledOnce();
  });
});
