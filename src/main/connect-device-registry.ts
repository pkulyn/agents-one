import { readDesktopConfig, writeDesktopConfig } from "./config";

const REGISTRY_KEY = "agentsOneConnectDevices";

export interface ConnectDeviceRegistryEntry {
  deviceId: string;
  endpoint: string;
  displayName?: string;
  deviceFingerprint?: string;
  connectorVersion?: string;
  runtimeIds: string[];
  createdAt: number;
  lastSeenAt?: number;
  revokedAt?: number;
}

function validEntry(value: unknown): value is ConnectDeviceRegistryEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.deviceId === "string" &&
    entry.deviceId.length > 0 &&
    entry.deviceId.length <= 128 &&
    typeof entry.endpoint === "string" &&
    entry.endpoint.length > 0 &&
    entry.endpoint.length <= 2048 &&
    Array.isArray(entry.runtimeIds) &&
    entry.runtimeIds.every(
      (id) => typeof id === "string" && id.length <= 128,
    ) &&
    typeof entry.createdAt === "number" &&
    Number.isFinite(entry.createdAt)
  );
}

/** Read the non-secret Connect device registry without trusting unknown data. */
export function listConnectDeviceRegistry(): ConnectDeviceRegistryEntry[] {
  const config = readDesktopConfig();
  const value = config[REGISTRY_KEY];
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, 64).flatMap((item) => {
    if (!validEntry(item) || seen.has(item.deviceId)) return [];
    seen.add(item.deviceId);
    return [
      {
        deviceId: item.deviceId,
        endpoint: item.endpoint,
        runtimeIds: [...new Set(item.runtimeIds)].slice(0, 32),
        createdAt: item.createdAt,
        ...(typeof item.displayName === "string" && item.displayName.trim()
          ? { displayName: item.displayName.trim().slice(0, 120) }
          : {}),
        ...(typeof item.deviceFingerprint === "string" &&
        item.deviceFingerprint.trim()
          ? { deviceFingerprint: item.deviceFingerprint.trim().slice(0, 80) }
          : {}),
        ...(typeof item.connectorVersion === "string" &&
        item.connectorVersion.trim()
          ? { connectorVersion: item.connectorVersion.trim().slice(0, 64) }
          : {}),
        ...(typeof item.lastSeenAt === "number" &&
        Number.isFinite(item.lastSeenAt)
          ? { lastSeenAt: item.lastSeenAt }
          : {}),
        ...(typeof item.revokedAt === "number" &&
        Number.isFinite(item.revokedAt)
          ? { revokedAt: item.revokedAt }
          : {}),
      },
    ];
  });
}

/** Upsert pairing identity only; tokens stay in the protected secret store. */
export function rememberConnectDevice(input: {
  deviceId: string;
  endpoint: string;
  displayName?: string;
  deviceFingerprint?: string;
  connectorVersion?: string;
  runtimeIds: string[];
}): void {
  const deviceId = input.deviceId.trim().slice(0, 128);
  const endpoint = input.endpoint.trim().slice(0, 2048);
  if (!deviceId || !endpoint) return;
  const config = readDesktopConfig();
  const existing = Array.isArray(config[REGISTRY_KEY])
    ? config[REGISTRY_KEY].filter(validEntry)
    : [];
  const previous = existing.find((item) => item.deviceId === deviceId);
  const next: ConnectDeviceRegistryEntry = {
    deviceId,
    endpoint,
    runtimeIds: [
      ...new Set([
        ...(previous?.runtimeIds || []),
        ...input.runtimeIds.filter((id) => typeof id === "string" && id.trim()),
      ]),
    ].slice(0, 32),
    createdAt: previous?.createdAt || Date.now(),
    ...(input.displayName?.trim() || previous?.displayName
      ? {
          displayName: (
            input.displayName?.trim() || previous?.displayName
          )?.slice(0, 120),
        }
      : {}),
    ...(input.deviceFingerprint?.trim() || previous?.deviceFingerprint
      ? {
          deviceFingerprint: (
            input.deviceFingerprint?.trim() || previous?.deviceFingerprint
          )?.slice(0, 80),
        }
      : {}),
    ...(input.connectorVersion?.trim() || previous?.connectorVersion
      ? {
          connectorVersion: (
            input.connectorVersion?.trim() || previous?.connectorVersion
          )?.slice(0, 64),
        }
      : {}),
    ...(previous?.lastSeenAt ? { lastSeenAt: previous.lastSeenAt } : {}),
    ...(previous?.revokedAt ? { revokedAt: previous.revokedAt } : {}),
  };
  config[REGISTRY_KEY] = [
    next,
    ...existing.filter((item) => item.deviceId !== deviceId),
  ].slice(0, 64);
  writeDesktopConfig(config);
}

/** Update only the non-secret device label shown in the agent workspace. */
export function renameConnectDevice(
  deviceId: string,
  displayName: string,
): void {
  const normalizedId = deviceId.trim();
  const normalizedName = displayName.trim().slice(0, 120);
  if (!normalizedId || !normalizedName)
    throw new Error("Device id and display name are required.");
  const config = readDesktopConfig();
  const existing = Array.isArray(config[REGISTRY_KEY])
    ? config[REGISTRY_KEY].filter(validEntry)
    : [];
  const index = existing.findIndex((item) => item.deviceId === normalizedId);
  if (index === -1) throw new Error("Paired device was not found.");
  existing[index] = {
    ...existing[index],
    displayName: normalizedName,
  };
  config[REGISTRY_KEY] = existing;
  writeDesktopConfig(config);
}

/** Preserve the device record while marking its gateway authorization revoked. */
export function markConnectDeviceRevoked(deviceId: string): void {
  const config = readDesktopConfig();
  const existing = Array.isArray(config[REGISTRY_KEY])
    ? config[REGISTRY_KEY].filter(validEntry)
    : [];
  const index = existing.findIndex((item) => item.deviceId === deviceId);
  if (index === -1) return;
  existing[index] = { ...existing[index], revokedAt: Date.now() };
  config[REGISTRY_KEY] = existing;
  writeDesktopConfig(config);
}
