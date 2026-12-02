import { afterEach, describe, expect, it } from "vitest";
import {
  connectRuntimeAdapterId,
  getAgentsOneConnectEndpoint,
} from "../src/main/agents-one-connect";

const original = {
  endpoint: process.env.AGENTS_ONE_CONNECT_ENDPOINT,
  url: process.env.AGENTS_ONE_CONNECT_URL,
  allowLoopback: process.env.AGENTS_ONE_CONNECT_ALLOW_LOOPBACK,
  nodeEnv: process.env.NODE_ENV,
};

afterEach(() => {
  for (const [key, value] of [
    ["AGENTS_ONE_CONNECT_ENDPOINT", original.endpoint],
    ["AGENTS_ONE_CONNECT_URL", original.url],
    ["AGENTS_ONE_CONNECT_ALLOW_LOOPBACK", original.allowLoopback],
    ["NODE_ENV", original.nodeEnv],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Agents One Connect endpoint", () => {
  it("uses the product Connect service without environment setup", () => {
    delete process.env.AGENTS_ONE_CONNECT_ENDPOINT;
    delete process.env.AGENTS_ONE_CONNECT_URL;
    delete process.env.AGENTS_ONE_CONNECT_ALLOW_LOOPBACK;
    process.env.NODE_ENV = "production";
    expect(getAgentsOneConnectEndpoint()).toBe("https://connect.agentsone.cn");
  });

  it("keeps an explicit endpoint as the self-hosted override", () => {
    process.env.AGENTS_ONE_CONNECT_ENDPOINT = "https://relay.example.test";
    process.env.NODE_ENV = "production";
    expect(getAgentsOneConnectEndpoint()).toBe("https://relay.example.test");
  });
});

describe("Connect pairing adapter mapping", () => {
  it("uses the remote pilot table instead of a draft's adapter", () => {
    expect(connectRuntimeAdapterId("codex", undefined, "pi-rpc")).toBe(
      "codex-app-server",
    );
    expect(connectRuntimeAdapterId("claude-code", undefined, "pi-rpc")).toBe(
      "claude-agent-sdk",
    );
    expect(connectRuntimeAdapterId("antigravity", undefined, "pi-rpc")).toBe(
      "antigravity-acp",
    );
    expect(connectRuntimeAdapterId("pi", undefined, "opencode")).toBe("pi-rpc");
  });

  it("keeps the desktop routing id for remote OpenCode", () => {
    expect(connectRuntimeAdapterId("opencode", "opencode-acp", "pi-rpc")).toBe(
      "opencode",
    );
  });
});
