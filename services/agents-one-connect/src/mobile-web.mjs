import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "/mobile-web/";
const API = `${ROOT}api/v1`;
const MOBILE_V1 = "/agents-one/mobile/v1";
const COOKIE = "__Host-AgentsOne-MobileWeb";
const SESSION_LIMIT = 1024;
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
const TERMINAL_GRACE_MS = 60_000;
const OPERATIONS = new Set([
  "getBootstrap",
  "listRuntimes",
  "getRuntimeAvatar",
  "listProjects",
  "listExecutionPolicies",
  "listConversations",
  "getConversation",
  "listMessages",
  "getRun",
  "listOperations",
  "createConversation",
  "setConversationAccessMode",
  "listConversationModels",
  "setConversationModel",
  "createTurn",
  "cancelRun",
]);
const ASSET_TYPES = {
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  woff2: "font/woff2",
};
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");
const secret = () => randomBytes(32).toString("base64url");
const token = /^[A-Za-z0-9_-]{43}$/;
const fail = (code, status = 422) => {
  throw Object.assign(new Error(code), { code, status });
};
const iso = (value) => new Date(value).toISOString();

// Load a trusted, dedicated build once. No request ever resolves a filesystem path.
function loadBuild(origin, distDir) {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin || !distDir)
      return null;
    const files = new Map();
    let total = 0;
    function load(path, name, type, limit) {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size === 0 || stat.size > limit)
        throw Error("Invalid mobile web build file");
      const body = readFileSync(path);
      total += body.length;
      if (body.length !== stat.size || total > 16 * 1024 * 1024)
        throw Error("Invalid mobile web build size");
      files.set(name, { body, type });
    }
    load(
      join(distDir, "index.html"),
      ROOT,
      "text/html; charset=utf-8",
      128 * 1024,
    );
    const assets = join(distDir, "assets");
    if (!lstatSync(assets).isDirectory()) return null;
    for (const name of readdirSync(assets)) {
      const match = name.match(
        /^[\w-]{1,120}-[\w-]{8}\.(js|css|svg|png|webp|woff2)$/,
      );
      if (match)
        load(
          join(assets, name),
          `${ROOT}assets/${name}`,
          ASSET_TYPES[match[1]],
          4 * 1024 * 1024,
        );
    }
    const index = files.get(ROOT).body.toString("utf8");
    const scripts = [...index.matchAll(/<script\b([^>]*)>/gi)];
    if (
      !scripts.length ||
      scripts.some(([, attrs]) => {
        const src = attrs.match(/\ssrc=["']([^"']+)["']/i)?.[1];
        return (
          !/\stype=["']module["']/i.test(attrs) ||
          !src?.endsWith(".js") ||
          !files.has(src)
        );
      })
    )
      return null;
    for (const [, attrs] of index.matchAll(/<link\b([^>]*)>/gi)) {
      if (!/\srel=["'](?:stylesheet|modulepreload)["']/i.test(attrs)) continue;
      if (!files.has(attrs.match(/\shref=["']([^"']+)["']/i)?.[1])) return null;
    }
    return { files, host: url.host, url: origin + ROOT };
  } catch {
    return null;
  }
}

function trustedTransport(req) {
  // HTTP is only the local hop from an operator-controlled HTTPS proxy.
  return (
    req.socket.encrypted ||
    ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
  );
}

function cookieId(req) {
  const matches = (req.headers.cookie || "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${COOKIE}=`));
  if (matches.length > 1) fail("invalid_input");
  const value = matches[0]?.slice(COOKIE.length + 1);
  return token.test(value) ? value : undefined;
}
function setCookie(res, id, maxAge) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE}=${id}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`,
  );
}
function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}
async function readJson(req, fields = []) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 16_384) fail("payload_too_large", 413);
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    fail("invalid_input");
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((field) => !fields.includes(field))
  )
    fail("invalid_input");
  return value;
}
function checkCsrf(req, csrfToken) {
  const value = req.headers["x-mobile-web-csrf"];
  if (csrfToken === "bootstrap" && value === "bootstrap") return;
  if (
    !csrfToken ||
    typeof value !== "string" ||
    !token.test(value) ||
    !timingSafeEqual(Buffer.from(value), Buffer.from(csrfToken))
  )
    fail("scope_denied", 403);
}

export function createMobileWebService(config, authority) {
  const { origin, distDir } = config ?? {};
  const build = loadBuild(origin, distDir);
  if (!build)
    return { handle: async () => false, expireOwner: () => undefined };
  const { now } = authority;
  const sessions = new Map();
  function prune() {
    for (const [id, session] of sessions)
      if (now() >= session.expiresAt + TERMINAL_GRACE_MS) sessions.delete(id);
  }
  function checkActive(id, session) {
    if (!session?.device || sessions.get(id) !== session)
      fail("scope_denied", 401);
    if (now() >= session.expiresAt) fail("credential_expired", 401);
    return authority.authorize(session.binding, session.device);
  }
  function view(id, session) {
    if (!session) return { state: "unpaired" };
    if (session.device) {
      try {
        const device = checkActive(id, session);
        return {
          state: "active",
          csrfToken: session.csrfToken,
          receiptScope: session.receiptScope,
          expiresAt: iso(session.expiresAt),
          owner: authority.owner(session.binding),
          scopes: device.scopes,
        };
      } catch {
        return { state: "expired" };
      }
    }
    const { state, expiresAt, verificationPhrase } = authority.claimStatus(
      session.binding,
    );
    if (state !== "pending" && state !== "approved")
      return { state: state === "rejected" ? state : "expired" };
    return {
      state,
      csrfToken: session.csrfToken,
      expiresAt,
      verificationPhrase,
      owner: authority.owner(session.binding),
    };
  }
  function writeCookie(res, id, session) {
    setCookie(
      res,
      id,
      Math.max(
        0,
        Math.ceil((session.expiresAt + TERMINAL_GRACE_MS - now()) / 1000),
      ),
    );
  }
  return {
    url: build.url,
    expireOwner(ownerId) {
      // Existing Android grants are not changed by a temporary sharing stop.
      // Browser sessions must not silently resume across it.
      for (const session of sessions.values())
        if (session.device && session.binding.ownerId === ownerId)
          session.expiresAt = Math.min(session.expiresAt, now());
    },
    async handle(req, res, url) {
      const path = url.pathname;
      const rawPath = req.url?.split("?", 1)[0];
      if (
        ![path, rawPath].some(
          (part) => part === ROOT.slice(0, -1) || part?.startsWith(ROOT),
        )
      )
        return false;
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", CSP);
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
      try {
        if (
          !trustedTransport(req) ||
          req.headers.host !== build.host ||
          rawPath !== path ||
          path.includes("..")
        )
          fail("resource_not_found", 404);
        const method = req.method;
        if ((method === "GET" || method === "HEAD") && build.files.has(path)) {
          const { body, type } = build.files.get(path);
          res.writeHead(200, {
            "Content-Type": type,
            "Content-Length": body.length,
          });
          res.end(method === "HEAD" ? undefined : body);
          return true;
        }
        if (
          !path.startsWith(`${API}/`) ||
          (method !== "GET" && method !== "POST")
        )
          fail("resource_not_found", 404);
        if (
          (method === "POST" || req.headers.origin !== undefined) &&
          req.headers.origin !== origin
        )
          fail("scope_denied", 403);
        if (
          method === "POST" &&
          !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
            req.headers["content-type"] || "",
          )
        )
          fail("invalid_input", 415);
        // Colons are the only valid mobile ID characters escaped by encodeURIComponent.
        const suffix = path.slice(API.length).replace(/%3a/gi, ":");
        if (suffix.includes("%")) fail("resource_not_found", 404);
        if (url.search && !suffix.startsWith("/owners/")) fail("invalid_input");
        prune();
        let id = cookieId(req);
        let session = sessions.get(id);
        if (method === "GET" && suffix === "/session") {
          json(res, 200, view(id, session));
        } else if (method === "POST" && suffix === "/pairing") {
          function checkStart() {
            const current = view(id, sessions.get(id));
            checkCsrf(req, current.csrfToken ?? "bootstrap");
            if (current.csrfToken) fail("idempotency_conflict", 409);
          }
          checkStart();
          authority.admitPairing(req);
          const input = await readJson(req, ["invitation", "deviceLabel"]);
          checkStart();
          if (!sessions.has(id) && sessions.size >= SESSION_LIMIT)
            fail("rate_limited", 429);
          const binding = authority.start(input);
          const expiresAt = Date.parse(
            authority.claimStatus(binding).expiresAt,
          );
          sessions.delete(id);
          id = secret();
          session = {
            binding,
            expiresAt,
            csrfToken: secret(),
            // Public cache partition only; never accepted as authorization.
            receiptScope: randomUUID(),
            exchangeKey: randomUUID(),
          };
          sessions.set(id, session);
          writeCookie(res, id, session);
          json(res, 201, view(id, session));
        } else if (method === "POST" && suffix === "/pairing/complete") {
          checkCsrf(req, session?.csrfToken);
          await readJson(req);
          if (sessions.get(id) !== session) fail("scope_denied", 401);
          if (!session.device) {
            const { deviceId, grantRevision, expiresAt } = authority.complete(
              session.binding,
              session.exchangeKey,
            );
            session.device = { deviceId, grantRevision };
            session.expiresAt = Math.min(
              Date.parse(expiresAt),
              now() + SESSION_TTL_MS,
            );
            delete session.exchangeKey;
          }
          const current = view(id, session);
          if (current.state === "active") writeCookie(res, id, session);
          json(res, 200, current);
        } else if (method === "POST" && suffix === "/logout") {
          checkCsrf(req, session?.csrfToken);
          await readJson(req);
          sessions.delete(id);
          setCookie(res, "", 0);
          json(res, 200, { state: "unpaired" });
        } else if (suffix.startsWith("/owners/")) {
          const device = checkActive(id, session);
          if (method === "POST") checkCsrf(req, session.csrfToken);
          const target = new URL(
            `${MOBILE_V1}${suffix}${url.search}`,
            "http://connect.local",
          );
          await authority.forward(req, res, target, device, {
            operations: OPERATIONS,
            expiresAt: session.expiresAt,
            check: () => checkActive(id, session),
          });
        } else {
          fail("resource_not_found", 404);
        }
      } catch (error) {
        req.resume();
        if (!res.destroyed && !res.headersSent) {
          const status = error.status || 503;
          json(res, status, {
            error: { code: error.status ? error.code : "owner_offline" },
          });
        }
      }
      return true;
    },
  };
}
