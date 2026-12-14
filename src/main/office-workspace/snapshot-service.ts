import { createHash, randomUUID } from "crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { dirname, isAbsolute, join, normalize, relative, resolve } from "path";
import { atomicReplaceWorkspaceFile } from "./atomic-write";
import type {
  OfficeWorkspaceFileSnapshot,
  OfficeWorkspaceRollbackResult,
} from "../../shared/office-workspace";

const MAX_SNAPSHOTS_PER_WORKSPACE = 100;
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_SNAPSHOT_BYTES = 64 * 1024 * 1024;
const VALID_SHA256 = /^[a-f0-9]{64}$/i;

interface StoredSnapshot extends OfficeWorkspaceFileSnapshot {
  blob: string;
}

interface SnapshotIndex {
  version: 1;
  snapshots: StoredSnapshot[];
}

export interface OfficeWorkspaceSnapshotStoreOptions {
  storageRoot?: string;
  maxSnapshots?: number;
  maxSnapshotBytes?: number;
  maxTotalBytes?: number;
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function workspaceKey(rootPath: string): string {
  return sha256(Buffer.from(resolve(rootPath).toLowerCase(), "utf8"));
}

function safeRelativePath(value: string): string {
  const normalized = normalize(value).replaceAll("\\", "/");
  if (
    !normalized ||
    normalized === "." ||
    isAbsolute(normalized) ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  )
    throw new Error("Workspace snapshot path is invalid.");
  return normalized;
}

function atomicWritePrivate(path: string, value: Buffer | string): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, value, { mode: 0o600 });
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      /* the temp file may not exist */
    }
    throw error;
  }
}

/**
 * Stores private pre-change copies of Office project files. The index never
 * leaves this machine and the renderer only receives relative metadata.
 */
export class OfficeWorkspaceSnapshotStore {
  private readonly storageRoot: string;
  private readonly maxSnapshots: number;
  private readonly maxSnapshotBytes: number;
  private readonly maxTotalBytes: number;

  constructor(options: OfficeWorkspaceSnapshotStoreOptions = {}) {
    this.storageRoot =
      options.storageRoot ||
      process.env.AGENTS_ONE_OFFICE_SNAPSHOT_DIR ||
      join(homedir(), ".agents-one", "office-snapshots");
    this.maxSnapshots = options.maxSnapshots || MAX_SNAPSHOTS_PER_WORKSPACE;
    this.maxSnapshotBytes = options.maxSnapshotBytes || MAX_SNAPSHOT_BYTES;
    this.maxTotalBytes = options.maxTotalBytes || MAX_TOTAL_SNAPSHOT_BYTES;
  }

  private directory(rootPath: string): string {
    return join(this.storageRoot, workspaceKey(rootPath));
  }

  // Explicit delivery is a read receipt, not a reversible write.
  recordDelivery(
    root: string,
    runId: string,
    file: { relativePath: string; label: string; size: number; sha256: string },
  ): void {
    const directory = this.directory(root);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const receipt = {
      runId,
      path: safeRelativePath(file.relativePath),
      label: file.label,
      size: file.size,
      sha256: file.sha256,
    };
    atomicWritePrivate(
      join(directory, "deliveries.json"),
      JSON.stringify([receipt, ...this.deliveryReceipts(root)].slice(0, 500)),
    );
  }

  deliveryReceipts(root: string): Array<{
    runId: string;
    path: string;
    label: string;
    size: number;
    sha256: string;
  }> {
    try {
      const rows = JSON.parse(
        readFileSync(join(this.directory(root), "deliveries.json"), "utf8"),
      );
      return Array.isArray(rows)
        ? rows
            .slice(0, 500)
            .filter(
              (row) =>
                row &&
                typeof row.runId === "string" &&
                typeof row.path === "string" &&
                typeof row.label === "string" &&
                Number.isSafeInteger(row.size) &&
                VALID_SHA256.test(row.sha256),
            )
        : [];
    } catch {
      return [];
    }
  }

  private load(rootPath: string): SnapshotIndex {
    const path = join(this.directory(rootPath), "index.json");
    if (!existsSync(path)) return { version: 1, snapshots: [] };
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (!parsed || !Array.isArray(parsed.snapshots))
        return { version: 1, snapshots: [] };
      return {
        version: 1,
        snapshots: parsed.snapshots
          .filter((item: unknown) => this.validStored(item))
          .slice(0, this.maxSnapshots),
      };
    } catch {
      return { version: 1, snapshots: [] };
    }
  }

  private validStored(value: unknown): value is StoredSnapshot {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    const item = value as Record<string, unknown>;
    return (
      typeof item.id === "string" &&
      item.id.length <= 80 &&
      typeof item.path === "string" &&
      item.path.length > 0 &&
      item.path.length <= 512 &&
      (item.operation === "write" ||
        item.operation === "delete" ||
        item.operation === "rollback") &&
      typeof item.bytes === "number" &&
      Number.isSafeInteger(item.bytes) &&
      item.bytes >= 0 &&
      typeof item.createdAt === "number" &&
      Number.isFinite(item.createdAt) &&
      typeof item.blob === "string" &&
      !item.blob.includes("/") &&
      !item.blob.includes("\\")
    );
  }

  private save(rootPath: string, index: SnapshotIndex): void {
    const directory = this.directory(rootPath);
    mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
    atomicWritePrivate(
      join(directory, "index.json"),
      JSON.stringify({ version: 1, snapshots: index.snapshots }),
    );
  }

  private prune(rootPath: string, index: SnapshotIndex): void {
    const directory = this.directory(rootPath);
    let total = index.snapshots.reduce((sum, item) => sum + item.bytes, 0);
    while (
      index.snapshots.length > this.maxSnapshots ||
      total > this.maxTotalBytes
    ) {
      const removed = index.snapshots.pop();
      if (!removed) break;
      total -= removed.bytes;
      try {
        unlinkSync(join(directory, "blobs", removed.blob));
      } catch {
        /* a missing blob is already unrecoverable */
      }
    }
  }

  private append(
    rootPath: string,
    snapshot: OfficeWorkspaceFileSnapshot,
    before: Buffer | null,
  ): OfficeWorkspaceFileSnapshot {
    const directory = this.directory(rootPath);
    mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
    const blob = `${snapshot.id}.bin`;
    if (before) {
      if (before.length > this.maxSnapshotBytes)
        throw new Error("Workspace file is too large to snapshot.");
      atomicWritePrivate(join(directory, "blobs", blob), before);
    }
    const index = this.load(rootPath);
    index.snapshots.unshift({ ...snapshot, blob });
    this.prune(rootPath, index);
    this.save(rootPath, index);
    return snapshot;
  }

  recordChange(input: {
    rootPath: string;
    path: string;
    operation: "write" | "delete" | "rollback";
    before: Buffer | null;
    after: Buffer | null;
    grantId?: string;
    taskId?: string;
    now?: number;
  }): OfficeWorkspaceFileSnapshot | undefined {
    const path = safeRelativePath(input.path);
    const beforeSha = input.before ? sha256(input.before) : undefined;
    const afterSha = input.after ? sha256(input.after) : undefined;
    if (beforeSha && afterSha && beforeSha === afterSha) return undefined;
    if (!beforeSha && !afterSha) return undefined;
    if (input.before && input.before.length > this.maxSnapshotBytes)
      throw new Error("Workspace file is too large to snapshot.");
    const snapshot: OfficeWorkspaceFileSnapshot = {
      id: `${Date.now().toString(36)}_${randomUUID()}`,
      path,
      operation: input.operation,
      bytes: input.before?.length || 0,
      createdAt: input.now || Date.now(),
      ...(beforeSha ? { beforeSha256: beforeSha } : {}),
      ...(afterSha ? { afterSha256: afterSha } : {}),
      ...(input.grantId ? { grantId: input.grantId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
    };
    return this.append(input.rootPath, snapshot, input.before || null);
  }

  list(rootPath: string, limit = 50): OfficeWorkspaceFileSnapshot[] {
    if (!rootPath || !isAbsolute(rootPath)) return [];
    return this.load(rootPath)
      .snapshots.slice(0, Math.max(1, Math.min(100, limit)))
      .map(({ blob: _blob, ...snapshot }) => snapshot);
  }

  rollback(
    rootPath: string,
    snapshotId: string,
    expectedCurrentSha256?: string,
  ): OfficeWorkspaceRollbackResult {
    if (!rootPath || !isAbsolute(rootPath))
      throw new Error("Office workspace path is invalid.");
    const index = this.load(rootPath);
    const snapshot = index.snapshots.find((item) => item.id === snapshotId);
    if (!snapshot) throw new Error("Workspace snapshot was not found.");
    const target = resolve(rootPath, snapshot.path);
    const boundary = resolve(rootPath);
    const rel = relative(boundary, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel))
      throw new Error("Workspace snapshot path escapes its project.");
    const current = lstatSync(target, { throwIfNoEntry: false })?.isFile()
      ? readFileSync(target)
      : null;
    const currentSha = current ? sha256(current) : undefined;
    if (
      expectedCurrentSha256 !== undefined &&
      !VALID_SHA256.test(expectedCurrentSha256)
    )
      throw new Error("Workspace rollback checksum is invalid.");
    if (
      expectedCurrentSha256 &&
      currentSha !== expectedCurrentSha256.toLowerCase()
    )
      throw new Error(
        "Workspace file changed since the rollback was prepared.",
      );
    if (snapshot.afterSha256) {
      if (!currentSha || currentSha !== snapshot.afterSha256)
        throw new Error(
          "Workspace file changed after this snapshot and cannot be rolled back.",
        );
    } else if (current && currentSha !== expectedCurrentSha256?.toLowerCase()) {
      throw new Error(
        "Workspace file was recreated after this snapshot and cannot be rolled back.",
      );
    }

    const before = snapshot.beforeSha256
      ? readFileSync(join(this.directory(rootPath), "blobs", snapshot.blob))
      : null;
    if (
      snapshot.beforeSha256 &&
      (!before || sha256(before) !== snapshot.beforeSha256)
    )
      throw new Error("Workspace snapshot content is missing or damaged.");

    this.recordChange({
      rootPath,
      path: snapshot.path,
      operation: "rollback",
      before: current,
      after: before,
    });
    if (before) {
      mkdirSync(dirname(target), { recursive: true });
      atomicReplaceWorkspaceFile(target, before);
    } else if (current) {
      unlinkSync(target);
    }
    return {
      snapshotId: snapshot.id,
      path: snapshot.path,
      ...(before ? { sha256: snapshot.beforeSha256 } : {}),
      bytes: before?.length || 0,
      rolledBackAt: Date.now(),
    };
  }
}

let sharedStore: OfficeWorkspaceSnapshotStore | undefined;

export function officeWorkspaceSnapshots(): OfficeWorkspaceSnapshotStore {
  sharedStore ||= new OfficeWorkspaceSnapshotStore();
  return sharedStore;
}
