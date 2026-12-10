import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import WebSocket from "ws";
import { createConnectService } from "../src/server.mjs";

const ORIGIN = "https://workspace.test";
const ADMIN = "/agents-one/mobile/admin/v1";
const MOBILE = "/agents-one/mobile/v1";
const WEB = "/mobile-web/api/v1";
const BINDING = "/owners/owner-1/spaces/space-1";
const ADMIN_TOKEN = "synthetic-admin-token-" + "a".repeat(32);
const OTHER_ADMIN_TOKEN = "synthetic-admin-token-" + "b".repeat(32);
const DAY = 24 * 60 * 60_000;
const FIVE_MINUTES = 5 * 60_000;
const READ = "conversation:read";
const ADVANCE = "conversation:advance";
const ASSET = "/mobile-web/assets/index-a1B_c2D-.js";
const MUTATION = "stable-mutation-key";

async function setup(
  t,
  { web = true, origin = ORIGIN, validBuild = true, secondOwner = false } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "ao-mobile-web-"));
  const distDir = join(root, "build");
  mkdirSync(join(distDir, "assets"), { recursive: true });
  writeFileSync(
    join(distDir, "index.html"),
    `<script type="module" crossorigin src="${ASSET}"></script>`,
  );
  if (validBuild)
    writeFileSync(
      join(distDir, "assets", ASSET.split("/").at(-1)),
      "export {};",
    );
  writeFileSync(
    join(distDir, "assets", "secret-ABCDEFGH.txt"),
    "not a bundled asset",
  );
  writeFileSync(join(distDir, "private.json"), "not a public path");
  let time = Date.now();
  const options = {
    mobile: {
      owners: [
        {
          ownerId: "owner-1",
          spaceId: "space-1",
          label: "Test desktop",
          adminToken: ADMIN_TOKEN,
        },
        ...(secondOwner
          ? [
              {
                ownerId: "owner-2",
                spaceId: "space-2",
                label: "Other desktop",
                adminToken: OTHER_ADMIN_TOKEN,
              },
            ]
          : []),
      ],
      storagePath: join(root, "mobile-state.json"),
      stateKey: "c".repeat(64),
      now: () => time,
      ...(web && { web: { origin, distDir } }),
    },
  };
  let service, port;
  const start = async () => {
    service = createConnectService(options);
    ({ port } = await service.listen(0, "127.0.0.1"));
  };
  await start();
  t.after(async () => {
    await service.close();
    rmSync(root, { recursive: true, force: true });
  });
  // Exercise the private loopback hop of a trusted HTTPS proxy, with raw paths
  // and the exact public Host preserved. No external listener or traffic.
  function send(path, { method = "GET", headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port, path, method, headers },
        (res) => {
          const chunks = [];
          res.on("data", (data) => chunks.push(data));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            const response = {
              status: res.statusCode,
              headers: res.headers,
              text,
            };
            if (
              text &&
              res.headers["content-type"]?.startsWith("application/json")
            ) {
              try {
                response.body = JSON.parse(text);
              } catch (error) {
                reject(error);
                return;
              }
            }
            resolve(response);
          });
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const admin = (path, method = "GET", body, token = ADMIN_TOKEN) =>
    send(ADMIN + path, {
      method,
      body,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
    });
  const old = (path, { method = "GET", bearer, body, headers } = {}) =>
    send(MOBILE + path, {
      method,
      body,
      headers: {
        "content-type": "application/json",
        ...(bearer && { authorization: `Bearer ${bearer}` }),
        ...headers,
      },
    });
  const browser = (
    path,
    { method = "GET", cookie, csrf, body, headers } = {},
  ) =>
    send(WEB + path, {
      method,
      body,
      headers: {
        host: new URL(ORIGIN).host,
        ...(method === "POST" && {
          origin: ORIGIN,
          "content-type": "application/json",
        }),
        ...(cookie && { cookie }),
        ...(csrf && { "x-mobile-web-csrf": csrf }),
        ...headers,
      },
    });
  const invitation = async () =>
    checked(await admin("/invitations", "POST", {}), 201).body.invitation;
  const webInvitation = async (token) =>
    checked(await admin("/web-invitations", "POST", {}, token), 201).body;
  const begin = async (invite, label) => {
    const response = checked(
      await browser("/pairing", {
        method: "POST",
        csrf: "bootstrap",
        body: { invitation: invite, deviceLabel: label },
      }),
      201,
    );
    return {
      cookie: response.headers["set-cookie"][0].split(";")[0],
      csrf: response.body.csrfToken,
      response,
    };
  };
  const approve = async (phrase, scopes = [READ], action = "approve") => {
    const claim = (await admin("/status")).body.claims.find(
      (claim) => claim.verificationPhrase === phrase,
    );
    assert.ok(claim);
    checked(
      await admin(`/claims/${claim.id}/${action}`, "POST", {
        verificationPhrase: phrase,
        scopes,
      }),
      200,
    );
  };
  const complete = (session, options = {}) =>
    browser("/pairing/complete", {
      ...session,
      method: "POST",
      body: {},
      ...options,
    });
  const active = async (label, scopes = [READ]) => {
    const session = await begin(await invitation(), label);
    await approve(session.response.body.verificationPhrase, scopes);
    assert.equal(checked(await complete(session), 200).body.state, "active");
    return session;
  };
  const android = async (invite) => {
    const claim = checked(
      await old("/pairing/claims", {
        method: "POST",
        body: {
          invitation: invite ?? (await invitation()),
          deviceLabel: "Old Android",
        },
      }),
      201,
    ).body;
    assert.equal(typeof claim.claimProof, "string");
    assert.equal(claim.channel, undefined);
    const pending = (await admin("/status")).body.claims.find(
      (row) => row.id === claim.id,
    );
    assert.ok(pending);
    assert.equal(pending.channel, undefined);
    await approve(claim.verificationPhrase);
    const credentials = checked(
      await old(`/pairing/claims/${claim.id}/exchange`, {
        method: "POST",
        bearer: claim.claimProof,
        body: {},
        headers: {
          "idempotency-key": "old-exchange",
          "x-client-mutation-id": "old-exchange",
        },
      }),
      200,
    ).body;
    assert.equal(typeof credentials.refreshCredential, "string");
    return credentials;
  };
  async function owner(handle) {
    const { hostCredential, protocolVersion } = checked(
      await admin("/host-credentials", "POST", {}),
      200,
    ).body;
    const ownerSpace = { ...(await admin("/status")).body.owner, online: true };
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/agents-one/mobile/owner/v1/tunnel`,
    );
    t.after(() => socket.terminate());
    const frames = [];
    const sendFrame = (value) => socket.send(JSON.stringify(value));
    socket.on("message", (raw) => {
      const frame = JSON.parse(raw);
      if (frame.type === "authorization") {
        sendFrame({
          type: "authorization_ack",
          updateId: frame.payload.updateId,
        });
        sendFrame({ type: "owner_status", owner: ownerSpace });
      }
      if (frame.type === "request") {
        frames.push(frame);
        handle(
          frame,
          (status, body) =>
            sendFrame({
              type: "response",
              requestId: frame.requestId,
              status,
              body,
            }),
          ownerSpace,
        );
      }
    });
    await once(socket, "open");
    sendFrame({
      type: "hello",
      role: "owner",
      protocolVersion,
      hostCredential,
      ownerId: ownerSpace.ownerId,
      spaceId: ownerSpace.spaceId,
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await admin("/status")).body.taskChannelReady) return frames;
      await setTimeout(10);
    }
    assert.fail("Test Owner never became ready");
  }
  const restart = async () => {
    await service.close();
    await start();
  };
  checked(await admin("/enabled", "PUT", { enabled: true }), 200);
  return {
    send,
    admin,
    old,
    browser,
    invitation,
    webInvitation,
    begin,
    approve,
    complete,
    active,
    android,
    owner,
    restart,
    now: () => time,
    advance: (ms) => {
      time += ms;
    },
  };
}

function checked(response, expected) {
  assert.equal(response.status, expected, response.text);
  return response;
}

function assertBrowserView(response, fields) {
  assert.deepEqual(Object.keys(response.body).sort(), fields.sort());
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["access-control-allow-origin"], undefined);
}

for (const [name, options] of [
  ["not configured", { web: false }],
  ["non-HTTPS origin", { origin: "http://workspace.test" }],
  ["non-origin address", { origin: `${ORIGIN}/mobile-web/` }],
  ["missing bundle", { validBuild: false }],
]) {
  test(`Web remains unavailable when ${name}; mobile v1 and Gateway stay available`, async (t) => {
    const { admin, browser, send, android, old } = await setup(t, options);
    const status = (await admin("/status")).body;
    assert.equal(status.webRemoteUrl, undefined);
    assert.equal(status.webInvitationVersion, undefined);
    checked(await admin("/web-invitations", "POST", {}), 404);
    checked(await browser("/session"), 404);
    checked(
      await send("/mobile-web/", { headers: { host: "workspace.test" } }),
      404,
    );
    checked(await send("/connect/v1/health"), 200);
    const { accessToken } = await android();
    checked(await old("/devices/self", { bearer: accessToken }), 200);
  });
}

test("serves only the configured same-origin build with browser security headers", async (t) => {
  const { admin, send, browser } = await setup(t);
  const headers = { host: "workspace.test" };
  const status = (await admin("/status")).body;
  assert.equal(status.webRemoteUrl, `${ORIGIN}/mobile-web/`);
  assert.equal(status.webInvitationVersion, 1);
  const index = checked(await send("/mobile-web/", { headers }), 200);
  assert.match(
    index.headers["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  assert.match(index.headers["content-security-policy"], /connect-src 'self'/);
  assert.equal(index.headers["referrer-policy"], "no-referrer");
  assert.equal(index.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(index.headers["x-content-type-options"], "nosniff");
  assert.equal(index.headers["cache-control"], "no-store");
  assert.equal(checked(await send(ASSET, { headers }), 200).text, "export {};");
  assert.equal(
    checked(await send(ASSET, { headers, method: "HEAD" }), 200).text,
    "",
  );
  for (const path of [
    "/mobile-web/private.json",
    "/mobile-web/assets/secret-ABCDEFGH.txt",
    "/mobile-web/assets/index-a1B_c2D-.js.map",
    "/mobile-web/../connect/v1/health",
    "/mobile-web/assets/%2e%2e/",
    "https://workspace.test/mobile-web/",
  ])
    checked(await send(path, { headers }), 404);
  checked(
    await send("/mobile-web/", {
      headers: {
        "x-forwarded-host": "workspace.test",
        "x-forwarded-proto": "https",
      },
    }),
    404,
  );
  checked(
    await browser("/session", { headers: { origin: "https://another.test" } }),
    403,
  );
});

test("pairs with desktop approval, never returns native credentials, and completes idempotently", async (t) => {
  const { browser, admin, invitation, begin, approve, complete, old } =
    await setup(t);
  assertBrowserView(checked(await browser("/session"), 200), ["state"]);
  const invite = await invitation();
  const pairing = {
    method: "POST",
    csrf: "bootstrap",
    body: { invitation: invite, deviceLabel: "Test Web" },
  };
  checked(
    await browser("/pairing", {
      ...pairing,
      headers: {
        origin: "https://another.test",
        "x-forwarded-host": "workspace.test",
        "x-forwarded-proto": "https",
      },
    }),
    403,
  );
  checked(
    await browser("/pairing", {
      ...pairing,
      headers: { "content-type": "application/x-www-form-urlencoded" },
    }),
    415,
  );
  checked(await browser("/pairing", { ...pairing, csrf: "incorrect" }), 403);
  const session = await begin(invite, "Test Web");
  const pending = session.response;
  assertBrowserView(pending, [
    "state",
    "csrfToken",
    "expiresAt",
    "verificationPhrase",
    "owner",
  ]);
  assert.equal(pending.body.state, "pending");
  assert.equal((await admin("/status")).body.claims[0].channel, "web");
  assert.match(
    pending.headers["set-cookie"][0],
    /^__Host-AgentsOne-MobileWeb=[\w-]{43}; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/,
  );
  assert.doesNotMatch(
    pending.text,
    /claimProof|accessToken|refreshCredential|adminToken|hostCredential/,
  );
  checked(await browser(BINDING + "/bootstrap", session), 401);
  checked(await complete(session), 403);
  checked(await browser("/pairing", pairing), 401);
  checked(
    await old("/pairing/claims", { method: "POST", body: pairing.body }),
    401,
  );
  await approve(pending.body.verificationPhrase);
  assert.equal((await browser("/session", session)).body.state, "approved");
  checked(await complete(session, { csrf: "bootstrap" }), 403);
  checked(await complete(session, { headers: { origin: "null" } }), 403);
  const results = await Promise.all([complete(session), complete(session)]);
  for (const result of results)
    assertBrowserView(checked(result, 200), [
      "state",
      "owner",
      "csrfToken",
      "receiptScope",
      "expiresAt",
      "scopes",
    ]);
  assert.equal(results[0].body.state, "active");
  assert.match(results[0].body.receiptScope, /^[a-f\d-]{36}$/);
  assert.notEqual(results[0].body.receiptScope, results[0].body.csrfToken);
  assert.deepEqual(results[0].body, results[1].body);
  assert.deepEqual(
    (await browser("/session", { cookie: session.cookie })).body,
    results[0].body,
  );
  assert.deepEqual(
    (await admin("/status")).body.devices.map((device) => device.deviceLabel),
    ["Test Web"],
  );
  checked(
    await browser("/pairing", { ...pairing, cookie: session.cookie }),
    403,
  );
});

test("web-invitations require Owner admin, replace only that binding, and do not consume native capacity", async (t) => {
  const {
    admin,
    android,
    begin,
    browser,
    now,
    old,
    restart,
    send,
    webInvitation,
  } = await setup(t, { secondOwner: true });
  checked(
    await send(ADMIN + "/web-invitations", { method: "POST", body: {} }),
    403,
  );
  checked(await admin("/web-invitations", "POST", { ownerId: "owner-2" }), 422);
  checked(await admin("/web-invitations", "POST", {}, OTHER_ADMIN_TOKEN), 503);
  checked(
    await admin("/enabled", "PUT", { enabled: true }, OTHER_ADMIN_TOKEN),
    200,
  );

  const first = await webInvitation();
  assert.deepEqual(Object.keys(first).sort(), [
    "expiresAt",
    "invitation",
    "owner",
  ]);
  assert.equal(Date.parse(first.expiresAt), now() + DAY);
  assert.equal(first.owner.ownerId, "owner-1");
  assert.equal(first.owner.spaceId, "space-1");
  const other = await webInvitation(OTHER_ADMIN_TOKEN);
  assert.equal(other.owner.ownerId, "owner-2");
  assert.equal(other.owner.spaceId, "space-2");
  const legacy = [];
  for (let index = 0; index < 5; index++) {
    const { invitation, expiresAt } = checked(
      await admin("/invitations", "POST", {}),
      201,
    ).body;
    assert.equal(Date.parse(expiresAt), now() + FIVE_MINUTES);
    legacy.push(invitation);
  }
  checked(await admin("/invitations", "POST", {}), 429);
  const replacement = await webInvitation();
  assert.notEqual(first.invitation, replacement.invitation);
  await restart();

  const pairing = (invitation) => ({
    method: "POST",
    csrf: "bootstrap",
    body: { invitation, deviceLabel: "Replacement test" },
  });
  checked(await browser("/pairing", pairing(first.invitation)), 401);
  checked(await old("/pairing/claims", pairing(replacement.invitation)), 401);
  const session = await begin(replacement.invitation, "Replacement Web");
  assert.equal(session.response.body.owner.spaceId, "space-1");
  checked(await browser("/pairing", pairing(replacement.invitation)), 401);
  const otherSession = await begin(other.invitation, "Other Web");
  assert.equal(otherSession.response.body.owner.spaceId, "space-2");
  const otherClaim = (
    await admin("/status", "GET", undefined, OTHER_ADMIN_TOKEN)
  ).body.claims[0];
  assert.equal(otherClaim.channel, "web");
  checked(await admin(`/claims/${otherClaim.id}/reject`, "POST", {}), 404);
  const stopped = await webInvitation();
  checked(await admin("/enabled", "PUT", { enabled: false }), 200);
  checked(await admin("/web-invitations", "POST", {}), 503);
  checked(await admin("/enabled", "PUT", { enabled: true }), 200);
  checked(await browser("/pairing", pairing(stopped.invitation)), 401);
  assert.equal((await browser("/session", otherSession)).body.state, "pending");
});

test("old Android invitations still exchange after Web replacement and expire at five minutes", async (t) => {
  const { admin, android, advance, invitation, old, webInvitation } =
    await setup(t);
  const native = await invitation();
  const expires = await invitation();
  await webInvitation();
  await webInvitation();
  const { accessToken } = await android(native);
  checked(await old("/devices/self", { bearer: accessToken }), 200);
  advance(FIVE_MINUTES);
  checked(
    await old("/pairing/claims", {
      method: "POST",
      body: { invitation: expires, deviceLabel: "Late Android" },
    }),
    401,
  );
  assert.equal((await admin("/status")).body.devices.length, 1);
});

test("Web QR and approval use independent 24-hour and five-minute deadlines", async (t) => {
  const {
    admin,
    advance,
    approve,
    begin,
    browser,
    complete,
    now,
    webInvitation,
  } = await setup(t);
  const nearEnd = await webInvitation();
  advance(DAY - 1);
  const late = await begin(nearEnd.invitation, "Just in time");
  assert.equal(late.response.body.expiresAt, nearEnd.expiresAt);
  await approve(late.response.body.verificationPhrase);
  advance(1);
  checked(await complete(late), 401);
  assert.equal((await browser("/session", late)).body.state, "expired");

  const unclaimed = await webInvitation();
  advance(DAY);
  checked(
    await browser("/pairing", {
      method: "POST",
      csrf: "bootstrap",
      body: { invitation: unclaimed.invitation, deviceLabel: "Expired Web" },
    }),
    401,
  );

  const fresh = await webInvitation();
  const pending = await begin(fresh.invitation, "Still pending on replace");
  assert.equal(
    Date.parse(pending.response.body.expiresAt),
    now() + FIVE_MINUTES,
  );
  await webInvitation();
  const claim = (await admin("/status")).body.claims[0];
  assert.equal(claim.channel, "web");
  assert.equal(claim.state, "pending");
  assert.equal(claim.expiresAt, pending.response.body.expiresAt);
  advance(FIVE_MINUTES - 1);
  assert.equal((await browser("/session", pending)).body.state, "pending");
  advance(1);
  assert.equal((await browser("/session", pending)).body.state, "expired");
  checked(
    await admin(`/claims/${claim.id}/approve`, "POST", {
      verificationPhrase: claim.verificationPhrase,
      scopes: [READ],
    }),
    409,
  );
});

test("Web QR mint, replacement and expiry leave a signed-in browser intact until device revocation", async (t) => {
  const {
    admin,
    advance,
    approve,
    begin,
    browser,
    complete,
    owner,
    webInvitation,
  } = await setup(t);
  const { invitation } = await webInvitation();
  const session = await begin(invitation, "Persistent Web");
  await approve(session.response.body.verificationPhrase);
  const signedIn = checked(await complete(session), 200).body;
  assert.equal(signedIn.state, "active");
  const { devices } = (await admin("/status")).body;
  const respondBootstrap = (frame, respond, ownerSpace) =>
    respond(200, {
      protocolVersion: "mobile-control/1.0",
      ownerSpace,
      grantRevision: "1",
      serverTime: "2026-12-05T00:00:00Z",
      dataEpoch: ownerSpace.dataEpoch,
      capabilities: [READ],
      limits: ownerSpace.limits,
      snapshotCursor: "cursor-test",
    });
  const bootstrap = BINDING + "/bootstrap";
  const frames = await owner(respondBootstrap);
  checked(await browser(bootstrap, session), 200);
  await webInvitation();
  const replacement = await webInvitation();
  checked(await browser(bootstrap, session), 200);
  assert.equal(
    frames[0].payload.authorizationId,
    frames[1].payload.authorizationId,
  );
  assert.deepEqual((await admin("/status")).body.devices, devices);

  advance(DAY);
  // Reconnect only the fixture Owner; the fake date jump also expires its short lease.
  await owner(respondBootstrap);
  const afterExpiry = checked(await browser("/session", session), 200);
  assert.deepEqual(afterExpiry.body, signedIn);
  assert.equal(afterExpiry.headers["set-cookie"], undefined);
  checked(await browser(bootstrap, session), 200);
  checked(
    await browser("/pairing", {
      method: "POST",
      csrf: "bootstrap",
      body: { invitation: replacement.invitation, deviceLabel: "Expired QR" },
    }),
    401,
  );
  assert.deepEqual((await admin("/status")).body.devices, devices);
  const revoked = checked(
    await admin(`/devices/${devices[0].deviceId}`, "DELETE"),
    200,
  );
  assert.equal(revoked.body.devices[0].revoked, true);
  assert.equal(revoked.body.devices[0].grantRevision, "2");
  assert.equal(
    checked(await browser(bootstrap, session), 401).body.error.code,
    "revoked",
  );
  assert.equal((await browser("/session", session)).body.state, "expired");
});

test("Web pairing grants expire after thirty days and are not extended by replacing the QR", async (t) => {
  const { admin, advance, approve, begin, browser, complete, webInvitation } =
    await setup(t);
  const invite = await webInvitation();
  const session = await begin(invite.invitation, "Thirty day browser");
  await approve(session.response.body.verificationPhrase);
  checked(await complete(session), 200);
  const device = (await admin("/status")).body.devices[0];
  advance(30 * DAY - 1);
  await webInvitation();
  const current = (await admin("/status")).body.devices[0];
  assert.equal(current.expiresAt, device.expiresAt);
  assert.equal((await browser("/session", session)).body.state, "active");
  advance(1);
  assert.notEqual((await browser("/session", session)).body.state, "active");
});

test("checks browser session, route, Owner binding, scopes and receipt headers before forwarding", async (t) => {
  const { browser, active, owner } = await setup(t);
  const reader = await active("Reader", [READ]);
  const writer = await active("Writer", [READ, ADVANCE]);
  const receipt = {
    operationId: "operation-test",
    clientMutationId: MUTATION,
    deviceId: "device-test",
    action: "createTurn",
    status: "accepted",
    createdAt: "2026-12-05T00:00:00Z",
    updatedAt: "2026-12-05T00:00:00Z",
  };
  const frames = await owner((frame, respond, ownerSpace) => {
    if (frame.payload.path.endsWith("/turns")) respond(202, receipt);
    else if (frame.payload.path.endsWith("/access-mode"))
      respond(202, {
        ...receipt,
        action: "setConversationAccessMode",
        resourceRef: { type: "conversation", id: "conversation:one" },
      });
    else if (frame.payload.path.endsWith("/operations"))
      respond(200, {
        items: [receipt],
        nextCursor: null,
        snapshotRevision: "1",
      });
    else
      respond(200, {
        protocolVersion: "mobile-control/1.0",
        ownerSpace,
        grantRevision: "1",
        serverTime: receipt.createdAt,
        dataEpoch: ownerSpace.dataEpoch,
        capabilities: [READ],
        limits: ownerSpace.limits,
        snapshotCursor: "cursor-test",
      });
  });
  const bootstrap = checked(
    await browser(BINDING + "/bootstrap?web=true", reader),
    200,
  );
  assert.equal(bootstrap.body.ownerSpace.ownerId, "owner-1");
  assert.equal(frames[0].payload.query.web, "true");
  assert.equal(bootstrap.headers["cache-control"], "no-store");
  for (const path of [
    "/owners/owner-2/spaces/space-1/bootstrap",
    "/owners/owner-1/spaces/space-2/bootstrap",
    ...[
      "events",
      "schedules",
      "artifacts/test/content",
      "operations/test",
      "conversations/test%2Fother/messages",
    ].map((path) => `${BINDING}/${path}`),
  ])
    checked(await browser(path, reader), 404);
  checked(await browser(BINDING + "/bootstrap?limit=1&limit=2", reader), 422);
  const write = {
    ...writer,
    method: "POST",
    body: {
      text: "Synthetic turn",
      executionPolicyId: "test-policy",
      clientMutationId: MUTATION,
    },
    headers: {
      authorization: `Bearer ${ADMIN_TOKEN}`,
      "last-event-id": "ignore-me",
      "idempotency-key": MUTATION,
      "x-client-mutation-id": MUTATION,
      "if-match": '"1"',
    },
  };
  const turns = BINDING + "/conversations/conversation%3Aone/turns";
  checked(await browser(turns, { ...write, ...reader }), 403);
  checked(await browser(turns, { ...write, csrf: reader.csrf }), 403);
  assert.equal(frames.length, 1);
  assert.deepEqual(checked(await browser(turns, write), 202).body, receipt);
  assert.deepEqual(frames[1].payload.headers, {
    "if-match": '"1"',
    "idempotency-key": MUTATION,
    "x-client-mutation-id": MUTATION,
  });
  assert.equal(
    frames[1].payload.path,
    MOBILE + BINDING + "/conversations/conversation:one/turns",
  );
  assert.equal(frames[1].payload.audience, "owner-1");
  assert.deepEqual(frames[1].body, write.body);
  assert.deepEqual(
    checked(
      await browser(
        `${BINDING}/operations?clientMutationId=${MUTATION}&limit=2`,
        writer,
      ),
      200,
    ).body.items,
    [receipt],
  );
  assert.equal(frames[2].payload.query.clientMutationId, MUTATION);
  const mode = BINDING + "/conversations/conversation%3Aone/access-mode";
  const change = {
    ...write,
    body: { executionPolicyId: "test-policy", clientMutationId: MUTATION },
  };
  checked(await browser(mode, { ...change, ...reader }), 403);
  checked(await browser(mode, { ...change, csrf: reader.csrf }), 403);
  assert.equal(frames.length, 3);
  assert.equal(
    checked(await browser(mode, change), 202).body.action,
    "setConversationAccessMode",
  );
  assert.deepEqual(frames[3].body, change.body);
  assert.equal(frames[3].payload.headers["if-match"], '"1"');
});

test("task-list, original receipt, bootstrap and detail reads keep separate Web headroom", async (t) => {
  const { browser, active, owner } = await setup(t);
  const reader = await active("Recovery browser", [READ]);
  const frames = await owner((frame, respond, ownerSpace) => {
    const path = frame.payload.path;
    if (path.endsWith("/bootstrap"))
      return respond(200, {
        protocolVersion: "mobile-control/1.0",
        ownerSpace,
        grantRevision: "1",
        serverTime: "2026-12-05T00:00:00Z",
        dataEpoch: ownerSpace.dataEpoch,
        capabilities: [READ],
        limits: ownerSpace.limits,
        snapshotCursor: "cursor-test",
      });
    if (path.endsWith("/conversations/example"))
      return respond(404, {
        error: {
          code: "resource_not_found",
          message: "resource_not_found",
          retryable: false,
          requestId: "synthetic-response",
        },
      });
    return respond(200, { items: [], nextCursor: null, snapshotRevision: "1" });
  });
  for (let n = 0; n < 44; n++)
    checked(await browser(BINDING + "/runtimes", reader), 200);
  const limited = checked(await browser(BINDING + "/runtimes", reader), 429);
  assert.match(limited.headers["retry-after"], /^[1-9][0-9]?$/);
  checked(
    await browser(BINDING + "/conversations?cursor=old-page", reader),
    429,
  );
  checked(await browser(BINDING + "/operations", reader), 429);
  for (let n = 0; n < 4; n++)
    checked(await browser(BINDING + "/bootstrap", reader), 200);
  checked(await browser(BINDING + "/bootstrap", reader), 429);
  for (const [path, code] of [
    ["/conversations", 200],
    [`/operations?clientMutationId=${MUTATION}`, 200],
    ["/conversations/example", 404],
  ]) {
    for (let n = 0; n < 4; n++)
      checked(await browser(BINDING + path, reader), code);
    checked(await browser(BINDING + path, reader), 429);
  }
  assert.equal(frames.length, 60);
});

const AVATAR_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aKkAAAAASUVORK5CYII=";
const AVATAR_BYTES = Buffer.from(AVATAR_BASE64, "base64");
const AVATAR = {
  id: `ava-${createHash("sha256").update("image/png\0").update(AVATAR_BYTES).digest("hex")}`,
  runtimeId: "runtime:one",
  mime: "image/png",
  sizeBytes: AVATAR_BYTES.length,
  sha256: createHash("sha256").update(AVATAR_BYTES).digest("hex"),
  base64: AVATAR_BASE64,
};
const AVATAR_PATH = `${BINDING}/runtimes/runtime%3Aone/avatars/${AVATAR.id}`;

test("getRuntimeAvatar forwards only a same-origin scoped GET and returns bound JSON", async (t) => {
  const { browser, active, owner } = await setup(t);
  const reader = await active("Avatar reader");
  const writer = await active("No avatar scope", [ADVANCE]);
  const frames = await owner((frame, respond) => respond(200, AVATAR));
  checked(await browser(AVATAR_PATH), 401);
  checked(await browser(AVATAR_PATH, writer), 403);
  checked(
    await browser(AVATAR_PATH, {
      ...reader,
      headers: { origin: "https://other.test" },
    }),
    403,
  );
  checked(
    await browser(AVATAR_PATH, { ...reader, method: "POST", body: {} }),
    404,
  );
  checked(
    await browser(AVATAR_PATH.replace("/owner-1/", "/owner-2/"), reader),
    404,
  );
  checked(
    await browser(AVATAR_PATH.replace("/space-1/", "/space-2/"), reader),
    404,
  );
  checked(
    await browser(
      AVATAR_PATH.replace("runtime%3Aone", "runtime%2Fone"),
      reader,
    ),
    404,
  );
  checked(
    await browser(`${AVATAR_PATH}?source=https://other.test`, reader),
    422,
  );
  assert.equal(frames.length, 0);
  const response = checked(await browser(AVATAR_PATH, reader), 200);
  assert.equal(response.headers["content-type"], "application/json");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.body, AVATAR);
  assert.equal(frames.length, 1);
  assert.equal(
    frames[0].payload.path,
    MOBILE + AVATAR_PATH.replace("%3A", ":"),
  );
  assert.equal(frames[0].payload.method, "GET");
  assert.equal(frames[0].payload.audience, "owner-1");
  assert.equal(frames[0].payload.spaceId, "space-1");
});

for (const [name, invalid] of [
  ["runtime ID", { runtimeId: "other-runtime" }],
  ["avatar ID", { id: "other-avatar" }],
  ["MIME", { mime: "image/svg+xml" }],
]) {
  test(`getRuntimeAvatar fails closed for an Owner response with incorrect ${name}`, async (t) => {
    const { browser, active, owner } = await setup(t);
    const reader = await active("Avatar reader");
    await owner((frame, respond) => respond(200, { ...AVATAR, ...invalid }));
    const response = checked(await browser(AVATAR_PATH, reader), 503);
    assert.equal(response.body.error.code, "owner_offline");
    assert.equal(response.body.base64, undefined);
  });
}

test("logout, desktop revoke and sharing stop isolate sessions and deny in-flight results", async (t) => {
  const { admin, android, old, browser, active, owner } = await setup(t);
  const native = await android();
  const a = await active("Browser A");
  const b = await active("Browser B");
  const c = await active("Browser C");
  let arrived, respond;
  const forwarded = new Promise((resolve) => {
    arrived = resolve;
  });
  await owner((frame, reply) => {
    respond = reply;
    arrived();
  });
  const inFlight = browser(BINDING + "/bootstrap", a);
  await forwarded;
  const logout = await browser("/logout", { ...a, method: "POST", body: {} });
  assert.equal(checked(logout, 200).body.state, "unpaired");
  assert.match(logout.headers["set-cookie"][0], /Max-Age=0/);
  respond(200, {});
  checked(await inFlight, 401);
  checked(await browser(BINDING + "/bootstrap", a), 401);
  assert.equal((await browser("/session", b)).body.state, "active");
  const { devices } = (await admin("/status")).body;
  assert.equal(
    devices.find((device) => device.deviceLabel === "Browser A").revoked,
    false,
  );
  const bId = devices.find(
    (device) => device.deviceLabel === "Browser B",
  ).deviceId;
  checked(await admin(`/devices/${bId}`, "DELETE"), 200);
  checked(await browser(BINDING + "/bootstrap", b), 401);
  assert.equal((await browser("/session", b)).body.state, "expired");
  assert.equal((await browser("/session", c)).body.state, "active");
  checked(await old("/devices/self", { bearer: native.accessToken }), 200);
  checked(await admin("/enabled", "PUT", { enabled: false }), 200);
  checked(await browser(BINDING + "/bootstrap", c), 401);
  checked(await old("/devices/self", { bearer: native.accessToken }), 503);
  checked(await admin("/enabled", "PUT", { enabled: true }), 200);
  checked(await browser(BINDING + "/bootstrap", c), 401);
  checked(await old("/devices/self", { bearer: native.accessToken }), 200);
});

test("rejects expired and denied claims, expires active sessions, and requires re-pairing after restart", async (t) => {
  const {
    invitation,
    begin,
    admin,
    browser,
    approve,
    complete,
    advance,
    active,
    restart,
  } = await setup(t);
  const invite = await invitation();
  const expired = await begin(await invitation(), "Expired");
  const rejected = await begin(await invitation(), "Rejected");
  await approve(rejected.response.body.verificationPhrase, [READ], "reject");
  assert.equal((await browser("/session", rejected)).body.state, "rejected");
  checked(await complete(rejected), 403);
  advance(300_001);
  assert.equal((await browser("/session", expired)).body.state, "expired");
  checked(await complete(expired), 401);
  checked(
    await browser("/pairing", {
      method: "POST",
      csrf: "bootstrap",
      body: { invitation: invite, deviceLabel: "Late browser" },
    }),
    401,
  );
  const live = await active("Bounded session");
  advance(30 * 86_400_000 + 1);
  assert.equal((await browser("/session", live)).body.state, "expired");
  const final = await active("Reopened browser");
  await restart();
  assert.equal((await browser("/session", final)).body.state, "unpaired");
  checked(await browser(BINDING + "/bootstrap", final), 401);
  assert.ok(
    (await admin("/status")).body.devices.some(
      (device) => device.deviceLabel === "Reopened browser",
    ),
  );
});
