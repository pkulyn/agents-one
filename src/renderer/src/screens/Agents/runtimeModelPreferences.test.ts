import { beforeEach, describe, expect, it } from "vitest";
import {
  applyRuntimeModelPreferences,
  orderRuntimeModels,
  readRuntimeModelPreferences,
  runtimeModelPreferenceScope,
  saveRuntimeModelPreferences,
} from "./runtimeModelPreferences";

const remoteRuntime = {
  id: "winpc-pi",
  location: "remote",
  config: {
    endpoint: "https://connect.agentsone.cn",
    connect: {
      deviceId: "device_winpc",
      runtimeId: "winpc-pi",
    },
  },
};

const models = [
  { id: "prov/alpha", displayName: "Alpha" },
  { id: "prov/beta", displayName: "Beta" },
  { id: "prov/gamma", displayName: "Gamma" },
];

describe("runtimeModelPreferences", () => {
  beforeEach(() => localStorage.clear());

  it("orders models by the saved preference and appends new models", () => {
    expect(
      orderRuntimeModels(models, {
        order: ["prov/gamma", "prov/alpha"],
        disabled: [],
      }).map((model) => model.id),
    ).toEqual(["prov/gamma", "prov/alpha", "prov/beta"]);
  });

  it("filters disabled models while keeping the active model visible", () => {
    saveRuntimeModelPreferences(remoteRuntime, {
      order: ["prov/beta", "prov/alpha", "prov/gamma"],
      disabled: ["prov/beta"],
    });

    expect(
      applyRuntimeModelPreferences(models, remoteRuntime).map(
        (model) => model.id,
      ),
    ).toEqual(["prov/alpha", "prov/gamma"]);
    expect(
      applyRuntimeModelPreferences(models, remoteRuntime, "prov/beta").map(
        (model) => model.id,
      ),
    ).toEqual(["prov/beta", "prov/alpha", "prov/gamma"]);
  });

  it("isolates preferences by paired device", () => {
    const otherDevice = {
      ...remoteRuntime,
      config: {
        ...remoteRuntime.config,
        connect: {
          deviceId: "device_other",
          runtimeId: "winpc-pi",
        },
      },
    };
    saveRuntimeModelPreferences(remoteRuntime, {
      order: ["prov/beta"],
      disabled: ["prov/alpha"],
    });

    expect(readRuntimeModelPreferences(otherDevice)).toEqual({
      order: [],
      disabled: [],
    });
    expect(runtimeModelPreferenceScope(remoteRuntime)).not.toBe(
      runtimeModelPreferenceScope(otherDevice),
    );
  });

  it("ignores malformed storage values", () => {
    localStorage.setItem(
      "agents-one:models:" +
        JSON.stringify([
          runtimeModelPreferenceScope(remoteRuntime),
          remoteRuntime.id,
        ]),
      "{not-json",
    );
    expect(readRuntimeModelPreferences(remoteRuntime)).toEqual({
      order: [],
      disabled: [],
    });
  });
});
