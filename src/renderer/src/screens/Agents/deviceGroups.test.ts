import { describe, expect, it } from "vitest";
import {
  NO_AGENT_RUNTIME_CAPABILITIES,
  type AgentRuntimeDefinition,
} from "../../../../shared/agent-runtimes";
import { groupRemoteRuntimesByDevice } from "./deviceGroups";

function runtime(
  id: string,
  deviceId?: string,
  enabled = true,
): AgentRuntimeDefinition {
  return {
    id,
    name: id,
    kind: "pi",
    location: "remote",
    enabled,
    managed: "user",
    config: {
      endpoint: "https://connect.agentsone.cn",
      connect: {
        endpoint: "https://connect.agentsone.cn",
        runtimeId: id,
        ...(deviceId ? { deviceId } : {}),
      },
    },
  };
}

describe("groupRemoteRuntimesByDevice", () => {
  it("keeps providers from the same device together and preserves Runtime identity", () => {
    const groups = groupRemoteRuntimesByDevice([
      runtime("pi", "device_c65fa310"),
      runtime("codex", "device_c65fa310"),
      runtime("claude", "device_other"),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      deviceId: "device_c65fa310",
    });
    expect(groups[0]?.runtimes.map((item) => item.id)).toEqual(["pi", "codex"]);
    expect(groups[1]?.runtimes.map((item) => item.id)).toEqual(["claude"]);
  });

  it("counts only enabled healthy probes as available", () => {
    const runtimes = [
      runtime("pi", "device_home"),
      runtime("codex", "device_home"),
      runtime("disabled", "device_home", false),
    ];
    const groups = groupRemoteRuntimesByDevice(runtimes, {
      pi: {
        runtimeId: "pi",
        state: "healthy",
        capabilities: NO_AGENT_RUNTIME_CAPABILITIES,
        checkedAt: Date.now(),
      },
      codex: {
        runtimeId: "codex",
        state: "degraded",
        capabilities: NO_AGENT_RUNTIME_CAPABILITIES,
        checkedAt: Date.now(),
      },
    });

    expect(groups[0]?.availableCount).toBe(1);
    expect(groups[0]?.runtimes).toHaveLength(3);
  });

  it("keeps a legacy remote record that lacks a device id readable", () => {
    const groups = groupRemoteRuntimesByDevice([
      runtime("legacy"),
      runtime("connected", "device_home"),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.deviceId).toBeNull();
    expect(groups[0]?.runtimes[0]?.id).toBe("legacy");
  });
});
