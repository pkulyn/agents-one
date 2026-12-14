import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { readWorkspaceArtifact } from "./remote-workspace.mjs";

const DEFAULT_VIRTUAL_CWD = "/office-workspace";
const MAX_REQUEST_BYTES = 64 * 1024;
const DEFAULT_MAX_DELIVERY_BYTES = 10 * 1024 * 1024;
const DEFAULT_HOST_FILE_BYTES = 64 * 1024 * 1024;

const MIME_BY_EXTENSION = new Map([
  ["md", "text/markdown"],
  ["markdown", "text/markdown"],
  ["txt", "text/plain"],
  ["log", "text/plain"],
  ["csv", "text/csv"],
  ["json", "application/json"],
  ["html", "text/html"],
  ["htm", "text/html"],
  ["css", "text/css"],
  ["js", "text/javascript"],
  ["mjs", "text/javascript"],
  ["cjs", "text/javascript"],
  ["ts", "text/typescript"],
  ["tsx", "text/typescript"],
  ["jsx", "text/javascript"],
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["pdf", "application/pdf"],
  [
    "docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [
    "pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
  ["zip", "application/zip"],
]);

export function artifactMimeForPath(path) {
  const extension = String(path || "")
    .split(".")
    .at(-1)
    ?.toLowerCase();
  return MIME_BY_EXTENSION.get(extension) || "application/octet-stream";
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}

function json(response, status, value) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

function slash(value) {
  return String(value).replace(/\\/g, "/");
}

function comparable(value) {
  const normalized = slash(value).replace(/\/+$/, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function withinRoot(root, candidate) {
  const relation = relative(resolve(root), resolve(candidate));
  if (!relation) return true;
  return (
    relation !== ".." &&
    !relation.startsWith(`..${sep}`) &&
    !isAbsolute(relation)
  );
}

/** Resolve a project-relative, virtual or real Office path to a relative one. */
export function officeRelativePath(input, office) {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return undefined;
  const value = slash(raw);
  const virtual = comparable(office.virtualCwd || DEFAULT_VIRTUAL_CWD);
  const normalized = comparable(value);
  if (normalized === virtual) return ".";
  if (normalized.startsWith(`${virtual}/`))
    return stripTrailingSlash(
      value.slice(virtual.length).replace(/^\/+/, "") || ".",
    );
  if (
    office.rootPath &&
    isAbsolute(value) &&
    withinRoot(office.rootPath, value)
  ) {
    const relation = slash(relative(resolve(office.rootPath), resolve(value)));
    return stripTrailingSlash(relation || ".");
  }
  if (isAbsolute(value)) return undefined;
  return stripTrailingSlash(value.replace(/^\/+/, "") || ".");
}

function stripTrailingSlash(value) {
  const trimmed = value.replace(/\/+$/, "");
  return trimmed || ".";
}

/** A path that may also name an execution-host workspace file. */
function isPlainRelative(raw, office) {
  if (!raw) return false;
  const value = slash(raw);
  if (isAbsolute(value)) return false;
  const virtual = comparable(office?.virtualCwd || DEFAULT_VIRTUAL_CWD);
  const normalized = comparable(value);
  return normalized !== virtual && !normalized.startsWith(`${virtual}/`);
}

function classifyDeliveryPath(input, { office, hostWorkspace }) {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return undefined;
  if (office) {
    const officePath = officeRelativePath(raw, office);
    if (officePath !== undefined) return { route: "office", path: officePath };
  }
  const absolutePath = isAbsolute(raw)
    ? resolve(raw)
    : resolve(hostWorkspace || process.cwd(), slash(raw).replace(/^\/+/, ""));
  return { route: "host", path: absolutePath };
}

async function readHostBytes(path, maxBytes) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || info.isSymbolicLink() || !info.isFile())
    throw new Error(`File was not found on the execution host: ${path}`);
  if (!info.size) throw new Error(`File is empty: ${path}`);
  if (info.size > maxBytes)
    throw new Error(
      `File exceeds the delivery limit (${info.size} > ${maxBytes} bytes): ${path}`,
    );
  const real = realpathSync(path);
  const bytes = readFileSync(real);
  return { bytes, real };
}

async function officeCall(office, action, args) {
  const response = await fetch(`${office.url}/call`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agents-one-office-token": office.token,
    },
    body: JSON.stringify({ action, args }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Office workspace call failed.",
    );
  return body?.data;
}

/**
 * Loopback delivery endpoint for Host-managed CLI agents. It is deliberately
 * separate from the Office queue: Office files become desktop-side artifacts
 * with their real project path, while files owned by the execution host are
 * published as ordinary Host artifacts.
 */
export function createDeliveryBridge({
  publishArtifact,
  hostWorkspace,
  office = null,
  restrictHostWorkspace = false,
  maxDeliveryBytes = DEFAULT_MAX_DELIVERY_BYTES,
  maxHostFileBytes = DEFAULT_HOST_FILE_BYTES,
  token = randomUUID(),
} = {}) {
  if (typeof publishArtifact !== "function")
    throw new Error("Delivery bridge requires an artifact publisher.");
  // The endpoint and token stay stable so a warm native process keeps its
  // environment; publisher, workspace and Office route are per Run.
  let binding = {
    publishArtifact,
    hostWorkspace,
    office,
    restrictHostWorkspace,
  };
  const delivered = new Map();
  let closed = false;
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/deliver") {
      json(response, 404, { error: "Not found." });
      return;
    }
    if (request.headers["x-agents-one-delivery-token"] !== token) {
      json(response, 401, { error: "Delivery token is invalid." });
      return;
    }
    const turn = binding;
    if (!turn) {
      json(response, 409, { error: "No active delivery turn." });
      return;
    }
    let raw = "";
    let tooLarge = false;
    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > MAX_REQUEST_BYTES && !tooLarge) {
        tooLarge = true;
        json(response, 413, { error: "Delivery request body is too large." });
        request.destroy();
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      void (async () => {
        let body;
        try {
          body = JSON.parse(raw || "{}");
        } catch {
          json(response, 400, { error: "Delivery body is invalid." });
          return;
        }
        const input = object(body) || {};
        try {
          if (closed || binding !== turn)
            throw new Error("Delivery turn ended.");
          const rawPath =
            typeof input.path === "string" ? input.path.trim() : "";
          const target = classifyDeliveryPath(rawPath, {
            office: turn.office,
            hostWorkspace: turn.hostWorkspace,
          });
          if (!target) throw new Error("Delivery path is required.");
          const label =
            typeof input.label === "string" && input.label.trim()
              ? basename(input.label.trim())
              : undefined;
          const summary =
            typeof input.summary === "string" && input.summary.trim()
              ? input.summary.trim().slice(0, 2_000)
              : undefined;
          let hostPath = target.route === "host" ? target.path : undefined;
          if (target.route === "office") {
            try {
              const data = await officeCall(turn.office, "deliver", {
                path: target.path,
                ...(label ? { label } : {}),
                ...(summary ? { summary } : {}),
              });
              json(response, 200, {
                delivered: true,
                route: "office",
                name: typeof data?.name === "string" ? data.name : target.path,
                path:
                  typeof data?.absolutePath === "string"
                    ? data.absolutePath
                    : target.path,
                size: Number.isFinite(data?.size)
                  ? Math.floor(data.size)
                  : undefined,
                sha256:
                  typeof data?.sha256 === "string" ? data.sha256 : undefined,
              });
              return;
            } catch (officeError) {
              // A plain relative path can also name a file the agent just
              // created in the execution host workspace. Virtual aliases and
              // real Office paths must never silently resolve on the host.
              if (!isPlainRelative(rawPath, turn.office)) throw officeError;
              hostPath = resolve(
                turn.hostWorkspace || process.cwd(),
                slash(rawPath).replace(/^\/+/, ""),
              );
            }
          }
          if (closed || binding !== turn)
            throw new Error("Delivery turn ended.");
          const restricted = turn.restrictHostWorkspace;
          const scopedBytes =
            restricted && turn.hostWorkspace
              ? readWorkspaceArtifact(
                  turn.hostWorkspace,
                  hostPath,
                  Math.min(maxHostFileBytes, maxDeliveryBytes),
                )
              : undefined;
          if (restricted && !scopedBytes) {
            throw new Error(
              "File cannot be delivered within the Host workspace authority.",
            );
          }
          // hostPath is absolute; the scoped reader verifies the opened file
          // and rejects aliases that would leave the allowed workspace.
          const { bytes, real } = scopedBytes
            ? { bytes: scopedBytes, real: hostPath }
            : await readHostBytes(hostPath, maxHostFileBytes);
          if (bytes.length > maxDeliveryBytes)
            throw new Error(
              `File exceeds the delivery limit (${bytes.length} > ${maxDeliveryBytes} bytes): ${real}`,
            );
          if (closed || binding !== turn)
            throw new Error("Delivery turn ended.");
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          const name = label || basename(real);
          // The label is part of the identity: the same bytes under a different
          // display name must produce its own card.
          const key = `${real}:${sha256}:${name}`;
          let artifact = delivered.get(key);
          if (!artifact) {
            artifact = await turn.publishArtifact({
              name,
              mime: artifactMimeForPath(name),
              bytes,
              sha256,
              sourcePath: real,
              ...(summary ? { summary } : {}),
            });
            if (binding === turn && !closed) delivered.set(key, artifact);
          }
          json(response, 200, {
            delivered: true,
            route: "host",
            id: artifact?.id,
            name,
            path: real,
            size: bytes.length,
            sha256,
          });
        } catch (error) {
          json(response, 500, {
            error: error instanceof Error ? error.message : "Delivery failed.",
          });
        }
      })();
    });
  });

  return {
    token,
    /** Point a warm bridge at the next Run and clear per-Run dedupe state. */
    bind(next) {
      if (typeof next?.publishArtifact !== "function")
        throw new Error("Delivery bridge requires an artifact publisher.");
      binding = {
        publishArtifact: next.publishArtifact,
        hostWorkspace: next.hostWorkspace,
        office: next.office ?? null,
        restrictHostWorkspace: next.restrictHostWorkspace === true,
      };
      delivered.clear();
    },
    unbind() {
      binding = null;
      delivered.clear();
    },
    listen: () =>
      new Promise((resolvePromise) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          resolvePromise(
            typeof address === "object" && address
              ? `http://127.0.0.1:${address.port}`
              : "",
          );
        });
      }),
    close: () =>
      new Promise((resolvePromise) => {
        closed = true;
        server.close(() => resolvePromise());
        // Delivery clients use keep-alive; do not let an idle socket keep the
        // Host process alive after the Run reaches a terminal state.
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
      }),
  };
}
