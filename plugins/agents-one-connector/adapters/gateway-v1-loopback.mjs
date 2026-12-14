const defaultEndpoint =
  process.env.AGENTS_ONE_LOOPBACK_GATEWAY ||
  process.env.HERMES_GATEWAY_ENDPOINT ||
  "http://127.0.0.1:8642";
const defaultToken =
  process.env.AGENTS_ONE_GATEWAY_TOKEN ||
  process.env.HERMES_GATEWAY_TOKEN ||
  "";

const allowedPath = (path) => {
  if (typeof path !== "string" || path.length > 2048 || !path.startsWith("/"))
    return false;
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  if (
    decoded.includes("..") ||
    decoded.includes("\\") ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(decoded)
  )
    return false;
  return /^\/(capabilities|probe|models|commands\/(?:catalog|execute)|runs(?:\/[A-Za-z0-9._:-]+(?:\/events|\/cancel|\/permissions\/[A-Za-z0-9_-]+)?)?|artifacts(?:\/(?:[A-Za-z0-9._:-]|%[A-Fa-f0-9]{2})+)?|workspace-grants(?:\/[A-Za-z0-9._:-]+(?:\/pull|\/requests|\/results(?:\/[A-Za-z0-9._:-]+)?|\/revoke)?)?)$/.test(
    path,
  );
};

/** Bind a Runtime to its locally configured Gateway endpoint and credentials. */
export function createLoopbackGatewayAdapter({
  endpoint = defaultEndpoint,
  token = defaultToken,
} = {}) {
  const base = endpoint.replace(/\/+$/, "");
  const bearer = token.trim();
  const headersFor = (frame, eventSnapshot) => ({
    accept: eventSnapshot ? "text/event-stream" : "application/json",
    ...(eventSnapshot &&
    Number.isSafeInteger(frame.afterSequence) &&
    frame.afterSequence >= 0
      ? { "last-event-id": String(frame.afterSequence) }
      : {}),
    ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    ...(typeof frame.runtimeId === "string" && frame.runtimeId.trim()
      ? { "x-agents-one-runtime-id": frame.runtimeId.trim() }
      : {}),
    ...(frame.body === undefined ? {} : { "content-type": "application/json" }),
  });

  async function onRequest(frame) {
    if (!allowedPath(frame.path))
      return { status: 400, body: { error: "Gateway path is not allowed." } };
    const eventSnapshot = frame.path.endsWith("/events");
    const response = await fetch(`${base}${frame.path}`, {
      method: frame.method || "GET",
      redirect: "error",
      headers: headersFor(frame, eventSnapshot),
      ...(frame.body === undefined ? {} : { body: JSON.stringify(frame.body) }),
    });
    const contentType = response.headers.get("content-type") || "";
    return {
      status: response.status,
      body:
        eventSnapshot && contentType.startsWith("text/event-stream")
          ? await response.text()
          : await response.json().catch(() => undefined),
    };
  }

  /**
   * Follow a live Gateway event stream and forward each event as it arrives.
   * The buffered snapshot above stays the compatibility path for old clients.
   */
  onRequest.subscribe = async function subscribe({
    runId,
    runtimeId,
    afterSequence,
    signal,
    onEvent,
    onEnd,
  }) {
    const path = `/runs/${encodeURIComponent(runId)}/events`;
    if (!allowedPath(path)) throw new Error("Gateway path is not allowed.");
    const response = await fetch(`${base}${path}?live=1`, {
      method: "GET",
      redirect: "error",
      headers: headersFor({ runtimeId, afterSequence }, true),
      signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Gateway event stream failed (HTTP ${response.status}).`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const drain = (chunk) => {
      buffer += chunk;
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (!data) continue;
        try {
          onEvent(JSON.parse(data));
        } catch {
          // A malformed frame must not end the stream.
        }
      }
      if (buffer.length > 1024 * 1024)
        throw new Error("Gateway event frame is too large.");
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        drain(decoder.decode(value, { stream: true }));
      }
      drain(decoder.decode());
    } finally {
      try {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      } catch {
        // The stream may already be closed.
      }
      onEnd?.();
    }
  };

  return onRequest;
}

export default createLoopbackGatewayAdapter();
