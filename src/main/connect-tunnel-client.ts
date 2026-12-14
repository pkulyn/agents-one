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

export interface TunnelSubscriptionHandlers {
  onEvent: (event: unknown, sequence: number) => void;
  onEnd: (reason: "completed" | "closed" | "error") => void;
}

interface TunnelSubscription extends TunnelSubscriptionHandlers {
  runId: string;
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
  private readonly subscriptions = new Map<string, TunnelSubscription>();
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  /** Advertised by Connect; older deployments reject subscribe frames. */
  private supportsSubscriptions = false;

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

  /**
   * Follow a Run's live event stream. The Gateway pushes each event as it
   * happens, so the desktop no longer has to poll for progress.
   */
  subscribe(
    runId: string,
    afterSequence: number,
    handlers: TunnelSubscriptionHandlers,
  ): { unsubscribe: () => void } {
    const subscriptionId = `sub_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    this.subscriptions.set(subscriptionId, { ...handlers, runId });
    const unsubscribe = (): void => {
      if (!this.subscriptions.delete(subscriptionId)) return;
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      try {
        this.socket.send(
          JSON.stringify({
            type: "unsubscribe",
            subscriptionId,
            runtimeId: this.options.runtimeId,
          }),
        );
      } catch {
        // The socket is closing; the Connector drops the stream on close.
      }
    };
    void this.ensureConnected()
      .then(() => {
        if (!this.supportsSubscriptions) {
          if (this.subscriptions.delete(subscriptionId))
            handlers.onEnd("error");
          return;
        }
        if (!this.subscriptions.has(subscriptionId)) return;
        this.socket?.send(
          JSON.stringify({
            type: "subscribe",
            subscriptionId,
            runtimeId: this.options.runtimeId,
            runId,
            ...(Number.isSafeInteger(afterSequence) && afterSequence > 0
              ? { afterSequence }
              : {}),
          }),
        );
      })
      .catch(() => {
        if (this.subscriptions.delete(subscriptionId)) handlers.onEnd("error");
      });
    return { unsubscribe };
  }

  close(): void {
    this.closed = true;
    for (const subscription of this.subscriptions.values())
      subscription.onEnd("closed");
    this.subscriptions.clear();
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.socket?.close();
    this.socket = undefined;
    this.connectPromise = undefined;
    this.failPending(new Error("Agents One Connect tunnel closed."));
    this.options.onClosed?.();
  }

  private ensureConnected(): Promise<void> {
    if (this.closed)
      return Promise.reject(new Error("Agents One Connect tunnel closed."));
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
          const capabilities = frame.capabilities as
            | { subscriptions?: boolean }
            | undefined;
          this.supportsSubscriptions = capabilities?.subscriptions === true;
          if (ready) return;
          ready = true;
          clearTimeout(connectTimeout);
          this.connectPromise = undefined;
          this.startHeartbeat();
          resolve();
          return;
        }
        if (
          frame.type === "event" ||
          frame.type === "event_end" ||
          frame.type === "subscribe_error"
        ) {
          const subscriptionId = String(frame.subscriptionId || "");
          const subscription = this.subscriptions.get(subscriptionId);
          if (!subscription) return;
          if (frame.type === "event") {
            subscription.onEvent(
              frame.event,
              typeof frame.sequence === "number" &&
                Number.isSafeInteger(frame.sequence)
                ? frame.sequence
                : 0,
            );
            return;
          }
          this.subscriptions.delete(subscriptionId);
          subscription.onEnd(
            frame.type === "event_end" && frame.reason !== "error"
              ? "completed"
              : "error",
          );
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
    for (const subscription of this.subscriptions.values())
      subscription.onEnd("closed");
    this.subscriptions.clear();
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

/** Subscribe to a Run's live events on the shared socket for this route. */
export function subscribeConnectTunnelEvents(
  input: {
    endpoint: string;
    runtimeId: string;
    gatewayToken: string;
    timeoutMs?: number;
  },
  runId: string,
  afterSequence: number,
  handlers: TunnelSubscriptionHandlers,
): { unsubscribe: () => void } {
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
  return client.subscribe(runId, afterSequence, handlers);
}

export function closeAllConnectTunnels(): void {
  for (const client of clients.values()) client.close();
  clients.clear();
}
