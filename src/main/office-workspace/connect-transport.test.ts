import { afterEach, describe, expect, it, vi } from "vitest";
import {
  officeWorkspaceScopesForPermission,
  type OfficeWorkspaceGrant,
} from "../../shared/office-workspace";
import {
  ConnectOfficeWorkspacePullTransport,
  parseOfficeWorkspacePullBody,
} from "./connect-transport";

function grant(): OfficeWorkspaceGrant {
  return {
    schema: 1,
    grantId: "grant-1",
    providerDeviceId: "office-device",
    consumerDeviceId: "home-device",
    runtimeId: "winpc-pi",
    taskId: "task-1",
    runId: "run-1",
    workspaceId: "workspace-1",
    permissionMode: "full_access",
    scopes: officeWorkspaceScopesForPermission("full_access"),
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    maxOperationBytes: 1024 * 1024,
    maxConcurrentExecutions: 1,
    approvalPolicy: "run",
  };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("parseOfficeWorkspacePullBody", () => {
  it("normalizes a bounded Host request and preserves retry delay", () => {
    const parsed = parseOfficeWorkspacePullBody(
      {
        retryAfterMs: 900,
        request: {
          requestId: "request-1",
          idempotencyKey: "request-1",
          sequence: 1,
          operation: "workspace.read",
          path: "docs/note.md",
        },
      },
      grant(),
    );
    expect(parsed.retryAfterMs).toBe(900);
    expect(parsed.request).toMatchObject({
      protocolVersion: 1,
      grantId: "grant-1",
      sessionId: "grant-1",
      operation: "workspace.read",
      path: "docs/note.md",
    });
  });

  it("returns no request for an empty or 202 pull body", () => {
    expect(
      parseOfficeWorkspacePullBody(
        { request: null, retryAfterMs: 1_500 },
        grant(),
      ),
    ).toEqual({ request: null, retryAfterMs: 1_500 });
  });

  it("rejects foreign Grants, unsupported operations and invalid envelopes", () => {
    expect(() =>
      parseOfficeWorkspacePullBody(
        {
          request: {
            grantId: "other-grant",
            requestId: "request-1",
            idempotencyKey: "request-1",
            sequence: 1,
            operation: "workspace.read",
            path: "docs/note.md",
          },
        },
        grant(),
      ),
    ).toThrow(/Grant does not match/);
    expect(() =>
      parseOfficeWorkspacePullBody(
        {
          request: {
            requestId: "request-1",
            idempotencyKey: "request-1",
            sequence: 1,
            operation: "workspace.escape",
            path: "docs/note.md",
          },
        },
        grant(),
      ),
    ).toThrow(/envelope is invalid/);
    expect(() =>
      parseOfficeWorkspacePullBody(
        {
          request: {
            requestId: "request-1",
            idempotencyKey: "request-1",
            sequence: -1,
            operation: "workspace.read",
            path: "docs/note.md",
          },
        },
        grant(),
      ),
    ).toThrow(/envelope is invalid/);
  });
});

describe("ConnectOfficeWorkspacePullTransport result delivery", () => {
  it("verifies a committed result after a lost 503 response", async () => {
    const calls: Array<{ method: string; url: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = String(init?.method || "GET");
      calls.push({ method, url });
      if (method === "POST" && url.endsWith("/results")) {
        return new Response(
          JSON.stringify({ error: { message: "relay unavailable" } }),
          { status: 503, headers: { "content-type": "application/json" } },
        );
      }
      if (method === "GET" && url.includes("/results/request-1")) {
        return new Response(JSON.stringify({ requestId: "request-1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const transport = new ConnectOfficeWorkspacePullTransport(
      {
        endpoint: "https://connect.example.test",
        runtimeId: "winpc-pi",
        timeoutMs: 2_000,
      },
      { bearerToken: "fixture-token" },
    );
    await transport.submitResult(grant(), {
      protocolVersion: 1,
      requestId: "request-1",
      status: "succeeded",
      summary: "ok",
    });

    expect(calls[0]).toMatchObject({
      method: "POST",
      url: expect.stringContaining("/workspace-grants/grant-1/results"),
    });
    expect(calls[1]).toMatchObject({
      method: "GET",
      url: expect.stringContaining("/results/request-1"),
    });
  });
});
