import { describe, expect, it } from "vitest";
import type { AgentRuntimeDefinition } from "../shared/agent-runtimes";
import { runtimeEnvironmentContext } from "./runtime-environment-context";

function runtime(
  patch: Partial<AgentRuntimeDefinition> &
    Pick<AgentRuntimeDefinition, "id" | "kind" | "location">,
): AgentRuntimeDefinition {
  return {
    name: patch.id,
    enabled: true,
    managed: "user",
    config: {},
    ...patch,
  };
}

describe("Runtime environment context", () => {
  it("states the local product identity and separates the client from the execution device", () => {
    const context = runtimeEnvironmentContext(
      runtime({ id: "pi-local", kind: "pi", location: "local" }),
      { mode: "safe_write", hasWorkspace: false },
    );
    expect(context).toContain("你是 Pi Agent");
    expect(context).toContain("本机");
    expect(context).toContain("Agents One 桌面客户端");
    expect(context).toContain("本轮未关联项目");
    expect(context).toContain("[Agents One 提问]");
  });

  it("describes a remote host without pretending it is the desktop project", () => {
    const context = runtimeEnvironmentContext(
      runtime({
        id: "claude-home",
        name: "Claude Home",
        kind: "claude-code",
        location: "remote",
        adapterId: "claude-agent-sdk",
        config: {
          endpoint: "https://gateway.example/v1",
          remoteGateway: { protocol: "agents-one-v1" },
        },
      }),
      { mode: "full_access", hasWorkspace: false },
    );
    expect(context).toContain("你是 Claude Code");
    expect(context).toContain("本会话显示名「Claude Home」");
    expect(context).toContain("远端执行主机");
    expect(context).toContain("原生完整权限");
    expect(context).toContain("不要要求用户为执行设备上的任务关联桌面项目");
    expect(context).toContain("不要尝试读取 Agents One 客户端的配置");
  });

  it("does not add a second identity layer to the built-in One runtime", () => {
    expect(
      runtimeEnvironmentContext(
        runtime({ id: "one", kind: "one", location: "local" }),
        { mode: "analysis", hasWorkspace: true },
      ),
    ).toBe("");
  });
});
