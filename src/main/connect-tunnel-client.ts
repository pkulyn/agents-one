import WebSocket from "ws";
import { AGENTS_ONE_CONNECT_PROTOCOL_VERSION } from "../shared/agents-one-connect";

export interface ConnectTunnelJsonResponse {
  ok: boolean;
  status: number;
  body: unknown;
}

interface PendingRequest {
  resolve: (value: ConnectTunnelJsonResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_PENDING_REQUESTS = 64;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_HEARTBEAT_MS = 20_000;

/**
 * One persistent multiplexed Connect socket per Desktop/Connect/Runtime/token.
 * Requests are correlated by requestId and may be in flight concurrently;
 * long Workspace pulls therefore no longer replace or block Run requests.
 */
export class ConnectTunnelClient {
  private socket: WebSocket | undefined;
  private connectPromise: Promise<void> | undefined;
  private readonly pending = new Map<string, PendingRequest>();
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private closed = false;

  constructor(
    private readonly options: {
      wsUrl: string;
      runtimeId: string;
      gatewayToken: string;
      connectTimeoutMs?: number;
      heartbeatMs?: number;
      onClosed?: () => void;
    },
  ) {}

  async request(
    path: string,
    init?: { method?: "POST"; body?: unknown },
    timeoutMs = 10_000,
  ): Promise<ConnectTunnelJsonResponse> {
    if (this.closed) throw new Error("Agents One Connect tunnel closed.");
    if (this.pending.size >= MAX_PENDING_REQUESTS)
      throw new Error(
        "Agents One Connect tunnel has too many pending requests.",
      );
    await this.ensureConnected();
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN)
      throw new Error("Agents One Connect tunnel closed.");
    const requestId = `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(requestId);
          reject(new Error("Agents One Connect tunnel timed out."));
        },
        Math.max(1_000, timeoutMs),
      );
      this.pending.set(requestId, { resolve, reject, timer });
      try {
        socket.send(
          JSON.stringify({
            type: "request",
            requestId,
            method: init?.method || "GET",
            path,
            ...(init?.body === undefined ? {} : { body: init.body }),
          }),
        );
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.socket?.close();
    this.socket = undefined;
    this.connectPromise = undefined;
    this.failPending(new Error("Agents One Connect tunnel closed."));
    this.options.onClosed?.();
  }

  private ensureConnected(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN && !this.connectPromise)
      return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.options.wsUrl);
      this.socket = socket;
      let ready = false;
      const connectTimeout = setTimeout(() => {
        reject(new Error("Agents One Connect tunnel timed out."));
        socket.close();
      }, this.options.connectTimeoutMs || DEFAULT_CONNECT_TIMEOUT_MS);
      const fail = (error: Error): void => {
        clearTimeout(connectTimeout);
        if (!ready) reject(error);
        this.connectPromise = undefined;
      };
      socket.on("error", (error) =>
        fail(error instanceof Error ? error : new Error(String(error))),
      );
      socket.on("close", (code) => {
        const wasReady = ready;
        ready = false;
        clearTimeout(connectTimeout);
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = undefined;
        this.socket = undefined;
        this.connectPromise = undefined;
        const error = new Error(
          code === 4001
            ? "此 Runtime 的 Connect 授权无效或已撤销（connect_authorization_failed）。"
            : "Agents One Connect tunnel closed.",
        );
        if (!wasReady) fail(error);
        this.failPending(error);
        this.closed = true;
        this.options.onClosed?.();
      });
      socket.on("message", (raw) => {
        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        } catch {
          return;
        }
        if (frame.type === "hello_ack") {
          const handshakeError =
            frame.error &&
            typeof frame.error === "object" &&
            !Array.isArray(frame.error)
              ? (frame.error as Record<string, unknown>)
              : undefined;
          if (frame.state === "incompatible" || frame.state === "disabled") {
            const message =
              typeof handshakeError?.message === "string"
                ? handshakeError.message
                : frame.state === "disabled"
                  ? "远程 Runtime 已停用。"
                  : "Agents One Connect 协议版本不兼容。";
            const error = new Error(message);
            Object.assign(error, {
              code:
                typeof handshakeError?.code === "string"
                  ? handshakeError.code
                  : frame.state === "disabled"
                    ? "runtime_disabled"
                    : "incompatible_version",
            });
            fail(error);
            socket.close();
            return;
          }
          if (ready) return;
          ready = true;
          clearTimeout(connectTimeout);
          this.connectPromise = undefined;
          this.startHeartbeat();
          resolve();
          return;
        }
        if (frame.type !== "response" || typeof frame.requestId !== "string")
          return;
        const pending = this.pending.get(frame.requestId);
        if (!pending) return;
        this.pending.delete(frame.requestId);
        clearTimeout(pending.timer);
        pending.resolve({
          ok:
            frame.status === 200 ||
            frame.status === 201 ||
            frame.status === 202,
          status: typeof frame.status === "number" ? frame.status : 500,
          body: frame.body,
        });
      });
      socket.on("open", () => {
        socket.send(
          JSON.stringify({
            type: "hello",
            role: "desktop",
            protocolVersion: AGENTS_ONE_CONNECT_PROTOCOL_VERSION,
            runtimeId: this.options.runtimeId,
            gatewayToken: this.options.gatewayToken,
          }),
        );
      });
    });
    return this.connectPromise;
  }

  private startHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      try {
        this.socket.send(JSON.stringify({ type: "heartbeat" }));
      } catch {
        this.socket?.close();
      }
    }, this.options.heartbeatMs || DEFAULT_HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

const clients = new Map<string, ConnectTunnelClient>();

/** Request JSON over the shared persistent Connect socket for this route. */
export function requestConnectTunnelJson(
  input: {
    endpoint: string;
    runtimeId: string;
    gatewayToken: string;
    timeoutMs?: number;
  },
  path: string,
  init?: { method?: "POST"; body?: unknown },
): Promise<ConnectTunnelJsonResponse> {
  const key = JSON.stringify([
    input.endpoint,
    input.runtimeId,
    input.gatewayToken,
  ]);
  let client = clients.get(key);
  if (!client) {
    const url = new URL(input.endpoint);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/connect/v1/tunnel";
    client = new ConnectTunnelClient({
      wsUrl: url.toString(),
      runtimeId: input.runtimeId,
      gatewayToken: input.gatewayToken,
      onClosed: () => {
        if (clients.get(key) === client) clients.delete(key);
      },
    });
    clients.set(key, client);
  }
  return client.request(path, init, input.timeoutMs);
}

export function closeAllConnectTunnels(): void {
  for (const client of clients.values()) client.close();
  clients.clear();
}
