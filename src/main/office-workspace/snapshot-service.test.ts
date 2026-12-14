import { createHash } from "crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  officeWorkspaceScopesForPermission,
  type OfficeWorkspaceFileRequest,
  type OfficeWorkspaceGrant,
} from "../../shared/office-workspace";
import { OfficeWorkspaceFileService } from "./file-service";
import { OfficeWorkspaceSnapshotStore } from "./snapshot-service";

let root = "";
let snapshotsRoot = "";
let store: OfficeWorkspaceSnapshotStore;
let service: OfficeWorkspaceFileService;

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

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

function request(
  operation: OfficeWorkspaceFileRequest["operation"],
  overrides: Partial<OfficeWorkspaceFileRequest> = {},
): OfficeWorkspaceFileRequest {
  return {
    protocolVersion: 1,
    sessionId: "session-1",
    grantId: "grant-1",
    requestId: `request-${Math.random()}`,
    idempotencyKey: `idem-${Math.random()}`,
    sequence: 1,
    operation,
    path: "docs/note.md",
    ...overrides,
  };
}

function write(content: string, path = "docs/note.md"): void {
  const target = join(root, path);
  const existing = existsSync(target) ? readFileSync(target) : undefined;
  const result = service.execute(
    grant(),
    request("workspace.write", {
      path,
      content,
      ...(existing ? { expectedSha256: sha256(existing) } : {}),
    }),
  );
  expect(result.status).toBe("succeeded");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "office-workspace-snapshots-"));
  snapshotsRoot = mkdtempSync(join(tmpdir(), "office-snapshots-store-"));
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "note.md"), "original\n", "utf8");
  store = new OfficeWorkspaceSnapshotStore({
    storageRoot: snapshotsRoot,
    maxSnapshots: 2,
  });
  service = new OfficeWorkspaceFileService({
    rootPath: root,
    maxOperationBytes: 1024 * 1024,
    snapshots: store,
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(snapshotsRoot, { recursive: true, force: true });
});

describe("OfficeWorkspaceSnapshotStore", () => {
  it("captures a write and restores the previous bytes", () => {
    write("changed\n");
    const [snapshot] = store.list(root);
    expect(snapshot).toMatchObject({
      path: "docs/note.md",
      operation: "write",
      beforeSha256: sha256("original\n"),
      afterSha256: sha256("changed\n"),
      grantId: "grant-1",
      taskId: "task-1",
    });
    const result = store.rollback(root, snapshot.id);
    expect(result.path).toBe("docs/note.md");
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "original\n",
    );
    expect(store.list(root).map((item) => item.operation)).toEqual([
      "rollback",
      "write",
    ]);
  });

  it("rejects rollback after the file changed again", () => {
    write("changed\n");
    const [snapshot] = store.list(root);
    writeFileSync(join(root, "docs", "note.md"), "external\n", "utf8");
    expect(() => store.rollback(root, snapshot.id)).toThrow(/changed/);
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "external\n",
    );
  });

  it("restores a deleted file", () => {
    service.execute(
      grant(),
      request("workspace.delete", {
        path: "docs/note.md",
        confirmed: true,
        expectedSha256: sha256("original\n"),
      }),
    );
    const [snapshot] = store.list(root);
    expect(snapshot.operation).toBe("delete");
    store.rollback(root, snapshot.id);
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "original\n",
    );
  });

  it("rejects restoring a deleted file that was recreated externally", () => {
    service.execute(
      grant(),
      request("workspace.delete", {
        path: "docs/note.md",
        confirmed: true,
        expectedSha256: sha256("original\n"),
      }),
    );
    const [snapshot] = store.list(root);
    writeFileSync(join(root, "docs", "note.md"), "recreated\n", "utf8");
    expect(() => store.rollback(root, snapshot.id)).toThrow(/recreated/);
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "recreated\n",
    );
  });

  it("removes a file that the snapshot records as newly created", () => {
    write("new file\n", "docs/new.md");
    const [snapshot] = store.list(root);
    expect(snapshot.beforeSha256).toBeUndefined();
    store.rollback(root, snapshot.id);
    expect(existsSync(join(root, "docs", "new.md"))).toBe(false);
  });

  it("bounds retained snapshots per workspace", () => {
    write("one\n");
    write("two\n");
    write("three\n");
    expect(store.list(root)).toHaveLength(2);
    expect(store.list(root)[0].afterSha256).toBe(sha256("three\n"));
  });

  it("recovers snapshots and blobs after a store restart", () => {
    write("changed\n");
    const [snapshot] = store.list(root);
    const reopened = new OfficeWorkspaceSnapshotStore({
      storageRoot: snapshotsRoot,
    });
    expect(reopened.list(root)).toEqual([snapshot]);
    reopened.rollback(root, snapshot.id);
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "original\n",
    );
  });
});

it("retains project delivery evidence across restarts without adding rollback entries", () => {
  store.recordDelivery(root, "run-1", {
    relativePath: "docs/report.xlsx",
    label: "report.xlsx",
    size: 4,
    sha256: sha256("demo"),
  });
  const reopened = new OfficeWorkspaceSnapshotStore({
    storageRoot: snapshotsRoot,
  });
  expect(reopened.list(root)).toEqual([]);
  expect(reopened.deliveryReceipts(root)).toEqual([
    {
      path: "docs/report.xlsx",
      label: "report.xlsx",
      runId: "run-1",
      size: 4,
      sha256: sha256("demo"),
    },
  ]);
  expect(reopened.deliveryReceipts(join(root, "docs"))).toEqual([]);
});
