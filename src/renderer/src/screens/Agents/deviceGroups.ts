import type {
  AgentRuntimeDefinition,
  AgentRuntimeProbe,
} from "../../../../shared/agent-runtimes";

export interface RemoteRuntimeDeviceGroup {
  deviceId: string | null;
  runtimes: AgentRuntimeDefinition[];
  availableCount: number;
}

/**
 * Group remote Runtimes by their non-secret Connect device identity. Device
 * grouping is presentation-only: each Runtime keeps its own id, creds and
 * action state. Records without a device id stay in a separate legacy group.
 */
export function groupRemoteRuntimesByDevice(
  runtimes: AgentRuntimeDefinition[],
  probes: Record<string, AgentRuntimeProbe | undefined> = {},
): RemoteRuntimeDeviceGroup[] {
  const groups = new Map<string, RemoteRuntimeDeviceGroup>();
  for (const runtime of runtimes) {
    const rawDeviceId = runtime.config.connect?.deviceId?.trim();
    const groupKey = rawDeviceId || "__legacy_remote__";
    const group = groups.get(groupKey) || {
      deviceId: rawDeviceId || null,
      runtimes: [],
      availableCount: 0,
    };
    group.runtimes.push(runtime);
    if (runtime.enabled && probes[runtime.id]?.state === "healthy") {
      group.availableCount += 1;
    }
    groups.set(groupKey, group);
  }
  return [...groups.values()];
}
