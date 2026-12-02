import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceRequest,
} from "../../shared/office-workspace";
import { ConnectOfficeWorkspacePullTransport } from "./connect-transport";
import { OfficeWorkspaceExecutor } from "./executor";
import { OfficeWorkspaceFileService } from "./file-service";
import { OfficeWorkspaceGrantService } from "./grant-service";
import { OfficeWorkspaceProcessService } from "./process-service";
import { OfficeWorkspacePullScheduler } from "./pull-scheduler";

let root = "";
let plugin:
  | {
      server: { listen(port: number, host: string): void };
      close(): Promise<void>;
      workspaceBridge: {
        enqueue(grantId: string, request: unknown): unknown;
        getResult(grantId: string, requestId: string): unknown;
      };
    }
  | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "office-workspace-e2e-"));
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "note.md"), "before\n", "utf8");
});

afterEach(async () => {
  if (plugin) await plugin.close();
  plugin = undefined;
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("Office workspace pull integration", () => {
  it("pulls a Host write request, modifies Office bytes and stores the result", async () => {
    vi.stubEnv("AGENTS_ONE_ALLOW_INSECURE_LOOPBACK", "1");
    const pluginModule =
      (await import("../../../plugins/agents-one-plugin/src/remote-gateway-plugin.mjs")) as {
        createRemoteGatewayPlugin(options: unknown): NonNullable<typeof plugin>;
      };
    plugin = pluginModule.createRemoteGatewayPlugin({
      agent: { id: "host", kind: "test" },
      token: "fixture-token",
      adapter: {
        capabilities: {},
        startRun: async () => ({}),
        cancelRun: async () => true,
      },
      runtimes: [{ runtimeId: "winpc-pi", displayName: "WinPC Pi" }],
    });
    plugin.server.listen(0, "127.0.0.1");
    await once(plugin.server as unknown as NodeJS.EventEmitter, "listening");
    const port = (
      plugin.server as unknown as { address(): { port: number } }
    ).address().port;
    const endpoint = `http://127.0.0.1:${port}`;

    const grantService = new OfficeWorkspaceGrantService();
    const created = grantService.create({
      providerDeviceId: "office-device",
      consumerDeviceId: "home-device",
      runtimeId: "winpc-pi",
      taskId: "task-1",
      runId: "run-1",
      workspaceId: "workspace-1",
      permissionMode: "safe_write",
      expiresAt: Date.now() + 60_000,
    });
    const transport = new ConnectOfficeWorkspacePullTransport(
      { endpoint, runtimeId: "winpc-pi", timeoutMs: 5_000 },
      { bearerToken: "fixture-token" },
    );
    await transport.register(created);

    const request: OfficeWorkspaceRequest = {
      protocolVersion: 1,
      sessionId: "session-1",
      grantId: created.grantId,
      requestId: "request-1",
      idempotencyKey: "request-1",
      sequence: 1,
      operation: "workspace.write",
      path: "docs/note.md",
      content: "after\n",
      expectedSha256: expectedHash("before\n"),
    };
    plugin.workspaceBridge.enqueue(created.grantId, request);

    const fileService = new OfficeWorkspaceFileService({
      rootPath: root,
      maxOperationBytes: 1024 * 1024,
    });
    const processService = new OfficeWorkspaceProcessService({
      rootPath: root,
      providerDeviceId: "office-device",
    });
    const executor = new OfficeWorkspaceExecutor({
      files: fileService,
      processes: processService,
    });
    let resolveResult: (status: string) => void = () => {};
    const resultObserved = new Promise<string>((resolve) => {
      resolveResult = resolve;
    });
    const scheduler = new OfficeWorkspacePullScheduler({
      minRetryMs: 10,
      onResult: (grant: OfficeWorkspaceGrant, result) => {
        resolveResult(result.status);
        scheduler.stop(grant.grantId);
      },
    });
    await scheduler.start(created, executor, transport);
    await processService.dispose();
    expect(await resultObserved).toBe("succeeded");
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe("after\n");

    const stored = plugin.workspaceBridge.getResult(
      created.grantId,
      "request-1",
    ) as { status?: string; requestId?: string } | null;
    expect(stored).toMatchObject({
      requestId: "request-1",
      status: "succeeded",
    });
  });
});

function expectedHash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}
