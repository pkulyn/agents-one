import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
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

let root = "";
let service: OfficeWorkspaceFileService;

function grant(
  overrides: Partial<OfficeWorkspaceGrant> = {},
): OfficeWorkspaceGrant {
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
    ...overrides,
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

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "office-workspace-files-"));
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "note.md"), "original\n", "utf8");
  service = new OfficeWorkspaceFileService({
    rootPath: root,
    maxOperationBytes: 1024 * 1024,
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("OfficeWorkspaceFileService", () => {
  it("reads and atomically writes project files with receipts", () => {
    const read = service.execute(grant(), request("workspace.read"));
    expect(read.status).toBe("succeeded");
    expect(read.data?.content).toBe("original\n");

    const write = service.execute(
      grant(),
      request("workspace.write", {
        content: "updated 中文\n",
        expectedSha256: read.data?.sha256,
      }),
    );
    expect(write.status).toBe("succeeded");
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "updated 中文\n",
    );
    expect(write.data?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(
      readdirSync(join(root, "docs")).some((name) => name.endsWith(".tmp")),
    ).toBe(false);
  });

  it("rejects stale writes without overwriting the current file", () => {
    const read = service.execute(grant(), request("workspace.read"));
    writeFileSync(join(root, "docs", "note.md"), "changed elsewhere\n", "utf8");
    const write = service.execute(
      grant(),
      request("workspace.write", {
        content: "unsafe replacement",
        expectedSha256: read.data?.sha256,
      }),
    );
    expect(write.status).toBe("denied");
    expect(write.summary).toMatch(/changed since/);
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "changed elsewhere\n",
    );
  });

  it("requires expected checksum before replacing an existing file", () => {
    const write = service.execute(
      grant(),
      request("workspace.write", { content: "replacement" }),
    );
    expect(write.status).toBe("denied");
    expect(write.summary).toMatch(/Read the existing file/);
  });

  it("blocks traversal and scope escalation", () => {
    const outside = service.execute(
      grant(),
      request("workspace.read", { path: "../outside.txt" }),
    );
    expect(outside.status).toBe("denied");

    const analysis = service.execute(
      grant({
        permissionMode: "analysis",
        scopes: officeWorkspaceScopesForPermission("analysis"),
      }),
      request("workspace.write", { path: "new.md", content: "no" }),
    );
    expect(analysis.status).toBe("denied");
    expect(analysis.summary).toMatch(/scope workspace.write/);
  });

  it("requires confirmation for deletion and refuses only after explicit confirmation", () => {
    const pending = service.execute(grant(), request("workspace.delete"));
    expect(pending.status).toBe("confirmation_required");
    expect(readFileSync(join(root, "docs", "note.md"), "utf8")).toBe(
      "original\n",
    );

    const confirmed = service.execute(
      grant(),
      request("workspace.delete", { confirmed: true }),
    );
    expect(confirmed.status).toBe("succeeded");
    expect(() => readFileSync(join(root, "docs", "note.md"))).toThrow();
  });

  it("finds text in project files and skips .git", () => {
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "secret"), "remote-needle", "utf8");
    writeFileSync(join(root, "docs", "other.md"), "remote-needle\n", "utf8");
    const search = service.execute(
      grant(),
      request("workspace.search", { path: ".", query: "remote-needle" }),
    );
    expect(search.status).toBe("succeeded");
    expect(search.data?.entries?.map((entry) => entry.path)).toEqual([
      "docs/other.md",
    ]);
  });

  it("returns line matches and glob-filtered files for Office grep and find", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(
      join(root, "src", "agent.ts"),
      "const a = 1;\nconst NEEDLE42 = 2;\n",
      "utf8",
    );
    writeFileSync(join(root, "src", "notes.md"), "needle42\n", "utf8");
    writeFileSync(join(root, "docs", "other.md"), "other\n", "utf8");
    const grep = service.execute(
      grant(),
      request("workspace.search", {
        path: ".",
        query: "needle\\d+",
        regex: true,
        ignoreCase: true,
        contentMatches: true,
        glob: "**/*.ts",
      }),
    );
    expect(grep.status).toBe("succeeded");
    expect(grep.data?.entries?.map((entry) => entry.path)).toEqual([
      "src/agent.ts",
    ]);
    expect(grep.data?.matches).toEqual([
      { path: "src/agent.ts", line: 2, text: "const NEEDLE42 = 2;" },
    ]);

    const find = service.execute(
      grant(),
      request("workspace.search", { path: ".", glob: "*.md" }),
    );
    expect(find.status).toBe("succeeded");
    expect(find.data?.entries?.map((entry) => entry.path).sort()).toEqual([
      "docs/note.md",
      "docs/other.md",
      "src/notes.md",
    ]);
    expect(find.data?.matches).toBeUndefined();
  });

  it("fails closed for a revoked or foreign Grant", () => {
    const expired = service.execute(
      grant({ expiresAt: Date.now() - 1 }),
      request("workspace.read"),
    );
    expect(expired.status).toBe("denied");
    expect(expired.summary).toMatch(/expired|revoked/i);

    const foreign = service.execute(
      grant(),
      request("workspace.read", { grantId: "another-grant" }),
    );
    expect(foreign.status).toBe("denied");
    expect(foreign.summary).toMatch(/Grant does not match/);
  });
});
