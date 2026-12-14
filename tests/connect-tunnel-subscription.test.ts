import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createConnectService } from "../services/agents-one-connect/src/server.mjs";
import {
  openConnectorTunnel,
  pairConnector,
} from "../plugins/agents-one-connector/src/connector-client.mjs";
import { createLoopbackGatewayAdapter } from "../plugins/agents-one-connector/adapters/gateway-v1-loopback.mjs";
import { createCredentialStore } from "../plugins/agents-one-connector/src/credential-store.mjs";
import { ConnectTunnelClient } from "../src/main/connect-tunnel-client";

function streamingGateway(): Promise<{
  endpoint: string;
  close: () => Promise<void>;
  hangingClosed: Promise<void>;
}> {
  let closeHanging!: () => void;
  const hangingClosed = new Promise<void>((resolve) => {
    closeHanging = resolve;
  });
  const server = createServer((request, response) => {
    if (request.url === "/runs/hanging/events?live=1") {
      response.once("close", closeHanging);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write('data: {"id":"waiting","sequence":1}\n\n');
      return;
    }
    if (request.url === "/runs/run_1") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: "run_1", lastSequence: 2 }));
      return;
    }
    if (request.url !== "/runs/run_1/events?live=1") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
    });
    response.write(
      `id: evt_1\nevent: tool.started\ndata: ${JSON.stringify({
        id: "evt_1",
        type: "tool.started",
        sequence: 1,
        data: { tool: { name: "read", kind: "tool" } },
      })}\n\n`,
    );
    setTimeout(() => {
      response.write(
        `id: evt_2\nevent: run.completed\ndata: ${JSON.stringify({
          id: "evt_2",
          type: "run.completed",
          sequence: 2,
          data: {},
        })}\n\n`,
      );
      response.end();
    }, 40);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        endpoint: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
        hangingClosed,
      });
    });
  });
}

// @lat: [[remote-cli-host#Remote CLI Host#Explicit output delivery]]
describe("Connect tunnel live event subscription", () => {
  it("delivers pushed Gateway events to a desktop subscriber", async () => {
    const service = createConnectService();
    const address = await service.listen(0);
    const connectEndpoint = `http://127.0.0.1:${address.port}`;
    const store = createCredentialStore(
      mkdtempSync(join(tmpdir(), "agents-one-tunnel-sub-")),
    );
    const pairing = await (
      await fetch(`${connectEndpoint}/connect/v1/pair/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          runtimeId: "winpc-pi",
          displayName: "WinPC Pi",
        }),
      })
    ).json();
    await pairConnector({
      connectEndpoint,
      pairingCode: pairing.pairingCode,
      runtimeId: "winpc-pi",
      displayName: "WinPC Pi",
      store,
      fetchImpl: fetch,
    });

    const gateway = await streamingGateway();
    const tunnel = openConnectorTunnel({
      store,
      WebSocketImpl: WebSocket,
      runtimeAdapters: {
        "winpc-pi": createLoopbackGatewayAdapter({
          endpoint: gateway.endpoint,
          token: "gateway-token",
        }),
      },
    });
    await tunnel.ready;

    const client = new ConnectTunnelClient({
      wsUrl: `ws://127.0.0.1:${address.port}/connect/v1/tunnel`,
      runtimeId: "winpc-pi",
      gatewayToken: pairing.gatewayToken,
    });
    const seen: Array<{ id: string; sequence: number }> = [];
    let snapshot: ReturnType<ConnectTunnelClient["request"]> | undefined;
    const ended = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("subscription did not finish")),
        8_000,
      );
      client.subscribe("run_1", 0, {
        onEvent: (event, sequence) => {
          seen.push({
            id: String((event as { id?: string }).id),
            sequence,
          });
          if (sequence === 1) {
            snapshot = client.request("/runs/run_1?afterSequence=1");
            void snapshot.catch(() => undefined);
          }
        },
        onEnd: (reason) => {
          clearTimeout(timer);
          resolve(reason);
        },
      });
    });

    try {
      await expect(ended).resolves.toBe("completed");
      expect(seen).toEqual([
        { id: "evt_1", sequence: 1 },
        { id: "evt_2", sequence: 2 },
      ]);
      await expect(snapshot).resolves.toMatchObject({
        status: 200,
        body: { id: "run_1", lastSequence: 2 },
      });
      await new Promise<void>((resolve) =>
        client.subscribe("hanging", 0, {
          onEvent: () => resolve(),
          onEnd: () => undefined,
        }),
      );
      client.close();
      await gateway.hangingClosed;
    } finally {
      client.close();
      tunnel.close();
      await gateway.close();
      await service.close();
    }
  });
});
