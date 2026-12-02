import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDesktopConfig, writeDesktopConfig } from "./config";
import {
  listConnectDeviceRegistry,
  markConnectDeviceRevoked,
  rememberConnectDevice,
  renameConnectDevice,
} from "./connect-device-registry";

let root = "";
let previous: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agents-one-device-registry-"));
  previous = process.env.AGENTS_ONE_USER_DATA_DIR;
  process.env.AGENTS_ONE_USER_DATA_DIR = root;
  writeDesktopConfig({
    futureSetting: { kept: true },
    agentRuntimes: [{ id: "existing" }],
  });
});

afterEach(() => {
  if (previous === undefined) delete process.env.AGENTS_ONE_USER_DATA_DIR;
  else process.env.AGENTS_ONE_USER_DATA_DIR = previous;
  rmSync(root, { recursive: true, force: true });
});

describe("connect device registry", () => {
  it("persists non-secret device identity without replacing unknown keys", () => {
    rememberConnectDevice({
      deviceId: "device_1",
      endpoint: "https://connect.example.test",
      displayName: "WinPC",
      deviceFingerprint: "sha256:0123456789abcdef",
      runtimeIds: ["pi-main"],
    });
    rememberConnectDevice({
      deviceId: "device_1",
      endpoint: "https://connect.example.test",
      runtimeIds: ["codex-main"],
    });

    const config = readDesktopConfig();
    expect(config.futureSetting).toEqual({ kept: true });
    expect(config.agentRuntimes).toEqual([{ id: "existing" }]);
    expect(JSON.stringify(config)).not.toMatch(/token|secret|password/i);
    expect(listConnectDeviceRegistry()).toEqual([
      expect.objectContaining({
        deviceId: "device_1",
        displayName: "WinPC",
        deviceFingerprint: "sha256:0123456789abcdef",
        runtimeIds: ["pi-main", "codex-main"],
      }),
    ]);
  });

  it("renames a device without touching pairing identity or other config", () => {
    rememberConnectDevice({
      deviceId: "device_3",
      endpoint: "https://connect.example.test",
      displayName: "WinPC Pi",
      deviceFingerprint: "sha256:0123456789abcdef",
      runtimeIds: ["pi-main", "codex-main"],
    });
    renameConnectDevice("device_3", "家中 WinPC");
    expect(listConnectDeviceRegistry()[0]).toEqual(
      expect.objectContaining({
        deviceId: "device_3",
        displayName: "家中 WinPC",
        deviceFingerprint: "sha256:0123456789abcdef",
        runtimeIds: ["pi-main", "codex-main"],
      }),
    );
    expect(readDesktopConfig().futureSetting).toEqual({ kept: true });
  });

  it("marks a device revoked while retaining its identity", () => {
    rememberConnectDevice({
      deviceId: "device_2",
      endpoint: "https://connect.example.test",
      runtimeIds: ["pi-main"],
    });
    markConnectDeviceRevoked("device_2");
    expect(listConnectDeviceRegistry()[0]).toEqual(
      expect.objectContaining({
        deviceId: "device_2",
        runtimeIds: ["pi-main"],
        revokedAt: expect.any(Number),
      }),
    );
  });
});
