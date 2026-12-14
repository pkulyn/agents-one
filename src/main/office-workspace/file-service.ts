import { createHash } from "crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
} from "fs";
import { basename, dirname, extname, join, relative } from "path";
import { atomicReplaceWorkspaceFile } from "./atomic-write";

export { atomicReplaceWorkspaceFile } from "./atomic-write";
import {
  hasOfficeWorkspaceScope,
  isOfficeWorkspaceGrantActive,
  OFFICE_WORKSPACE_PROTOCOL_VERSION,
  type OfficeWorkspaceFileRequest,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceResult,
  type OfficeWorkspaceScope,
} from "../../shared/office-workspace";
import { resolveRemoteWorkspacePath } from "../remote-workspace-gateway";

const VALID_SHA256 = /^[a-f0-9]{64}$/i;
const DEFAULT_MAX_SEARCH_FILES = 500;
const DEFAULT_MAX_SEARCH_RESULTS = 100;
const DEFAULT_MAX_DELIVERY_BYTES = 64 * 1024 * 1024;

export interface OfficeWorkspaceDelivery {
  absolutePath: string;
  relativePath: string;
  label: string;
  mime: string;
  sha256: string;
  size: number;
}

interface FileIdentity {
  size: number;
  mtimeMs: number;
  birthtimeMs?: number;
}

export interface OfficeWorkspaceFileServiceOptions {
  rootPath: string;
  maxOperationBytes: number;
  maxSearchFiles?: number;
  maxSearchResults?: number;
  maxDeliveryBytes?: number;
  now?: () => number;
  /** Records an explicit Runtime delivery so the desktop can show a card. */
  onDeliver?: (delivery: OfficeWorkspaceDelivery) => void;
  snapshots?: {
    recordChange(input: {
      rootPath: string;
      path: string;
      operation: "write" | "delete" | "rollback";
      before: Buffer | null;
      after: Buffer | null;
      grantId?: string;
      taskId?: string;
    }): unknown;
  };
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Hash a file in bounded chunks without holding the whole document. */
export function hashFileSync(
  path: string,
  maxBytes: number,
): { sha256: string; size: number } {
  const fd = openSync(path, "r");
  try {
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    let size = 0;
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, size);
      if (!read) break;
      size += read;
      if (size > maxBytes)
        throw new Error("Workspace file exceeds its approved delivery limit.");
      hash.update(chunk.subarray(0, read));
    }
    return { sha256: hash.digest("hex"), size };
  } finally {
    closeSync(fd);
  }
}

const DELIVERY_MIME: Record<string, string> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

function deliveryMime(path: string): string {
  return (
    DELIVERY_MIME[extname(path).toLowerCase()] || "application/octet-stream"
  );
}

function fileIdentity(path: string): FileIdentity | null {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || !info.isFile()) return null;
  return {
    size: info.size,
    mtimeMs: info.mtimeMs,
    ...(Number.isFinite(info.birthtimeMs)
      ? { birthtimeMs: info.birthtimeMs }
      : {}),
  };
}

function operationScope(
  operation: OfficeWorkspaceFileRequest["operation"],
): OfficeWorkspaceScope {
  switch (operation) {
    case "workspace.list":
    case "workspace.read":
    case "workspace.search":
      return "workspace.read";
    case "workspace.write":
    case "workspace.move":
      return "workspace.write";
    case "workspace.delete":
      return "workspace.delete";
    case "workspace.deliver":
      return "workspace.read";
    default:
      throw new Error("Operation is not a file operation.");
  }
}

function result(
  requestId: string,
  status: OfficeWorkspaceResult["status"],
  summary: string,
  data?: OfficeWorkspaceResult["data"],
): OfficeWorkspaceResult {
  return {
    protocolVersion: OFFICE_WORKSPACE_PROTOCOL_VERSION,
    requestId,
    status,
    summary,
    ...(data ? { data } : {}),
  };
}

/** Convert a project-relative glob into a bounded regular expression. */
function compileWorkspaceGlob(glob: string): RegExp {
  const pattern = glob.replace(/\\/g, "/").replace(/^\.?\//, "");
  let source = "^";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else if (char === "[") {
      const close = pattern.indexOf("]", index + 1);
      if (close === -1) {
        source += "\\[";
      } else {
        let characterClass = pattern.slice(index + 1, close);
        if (characterClass.startsWith("!"))
          characterClass = `^${characterClass.slice(1)}`;
        source += `[${characterClass.replace(/\\/g, "\\\\")}]`;
        index = close;
      }
    } else {
      source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, process.platform === "win32" ? "i" : "");
}

/**
 * Executes one file operation after checking the live Grant, scope, project
 * containment, size and optimistic concurrency.
 */
export class OfficeWorkspaceFileService {
  private readonly now: () => number;
  private readonly maxSearchFiles: number;
  private readonly maxSearchResults: number;

  constructor(private readonly options: OfficeWorkspaceFileServiceOptions) {
    if (
      !Number.isInteger(options.maxOperationBytes) ||
      options.maxOperationBytes <= 0
    )
      throw new Error("Workspace operation byte limit is invalid.");
    this.now = options.now || Date.now;
    this.maxSearchFiles = options.maxSearchFiles || DEFAULT_MAX_SEARCH_FILES;
    this.maxSearchResults =
      options.maxSearchResults || DEFAULT_MAX_SEARCH_RESULTS;
  }

  execute(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    try {
      if (!isOfficeWorkspaceGrantActive(grant, this.now()))
        throw new Error("Workspace Grant has expired or was revoked.");
      if (request.grantId !== grant.grantId)
        throw new Error("Workspace request Grant does not match.");
      const scope = operationScope(request.operation);
      if (!hasOfficeWorkspaceScope(grant, scope))
        throw new Error(`Workspace scope ${scope} is not granted.`);

      switch (request.operation) {
        case "workspace.list":
          return this.list(grant, request);
        case "workspace.read":
          return this.read(grant, request);
        case "workspace.search":
          return this.search(grant, request);
        case "workspace.deliver":
          return this.deliver(grant, request);
        case "workspace.write":
          return this.write(grant, request);
        case "workspace.move":
          return this.move(grant, request);
        case "workspace.delete":
          return this.remove(grant, request);
      }
      return result(
        request.requestId,
        "denied",
        "Unsupported workspace operation.",
      );
    } catch (error) {
      return result(
        request.requestId,
        "denied",
        error instanceof Error ? error.message : "Workspace operation failed.",
      );
    }
  }

  private resolve(
    requestPath: string,
    label = "Workspace path",
  ): { relativePath: string; absolutePath: string } {
    return resolveRemoteWorkspacePath(
      this.options.rootPath,
      requestPath,
      label,
    );
  }

  private readLimit(): number {
    return this.options.maxOperationBytes;
  }

  private get maxDeliveryBytes(): number {
    return this.options.maxDeliveryBytes || DEFAULT_MAX_DELIVERY_BYTES;
  }

  private list(
    _grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    const target = this.resolve(request.path);
    const entries = readdirSync(target.absolutePath, { withFileTypes: true })
      .filter((entry) => !entry.isSymbolicLink())
      .slice(0, 200)
      .map((entry) => ({
        path: `${target.relativePath}/${entry.name}`.replace(/^\.\//, ""),
        type: entry.isDirectory() ? ("directory" as const) : ("file" as const),
        ...(entry.isFile()
          ? { size: statSync(join(target.absolutePath, entry.name)).size }
          : {}),
      }));
    return result(
      request.requestId,
      "succeeded",
      `Listed ${entries.length} entries.`,
      {
        path: target.relativePath,
        entries,
      },
    );
  }

  private read(
    _grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    const target = this.resolve(request.path);
    const identity = fileIdentity(target.absolutePath);
    if (!identity) throw new Error("Workspace path is not a file.");
    const binary = request.encoding === "base64";
    // A binary read exists only to verify or hand over a delivery, so it uses
    // the delivery budget instead of the much smaller tool read limit.
    const limit = binary ? this.maxDeliveryBytes : this.readLimit();
    if (identity.size > limit)
      throw new Error("Workspace file exceeds its approved read limit.");
    const bytes = readFileSync(target.absolutePath);
    if (bytes.length > limit)
      throw new Error("Workspace file exceeds its approved read limit.");
    return result(
      request.requestId,
      "succeeded",
      `Read ${target.absolutePath}.`,
      {
        path: target.relativePath,
        absolutePath: target.absolutePath,
        ...(binary
          ? { content: bytes.toString("base64"), encoding: "base64" }
          : { content: bytes.toString("utf8") }),
        sha256: sha256(bytes),
        bytes: bytes.length,
      },
    );
  }

  /** Verify a project file and hand it to the desktop as a chat delivery. */
  private deliver(
    _grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    const target = this.resolve(request.path);
    const identity = fileIdentity(target.absolutePath);
    if (!identity) throw new Error("Workspace path is not a file.");
    if (identity.size > this.maxDeliveryBytes)
      throw new Error("Workspace file exceeds its approved delivery limit.");
    // Hash in bounded chunks: a delivery must not load a large document into
    // the desktop process just to prove what it is.
    const digest = hashFileSync(target.absolutePath, this.maxDeliveryBytes);
    const label = request.label?.trim()
      ? basename(request.label.trim())
      : basename(target.absolutePath);
    const delivery: OfficeWorkspaceDelivery = {
      absolutePath: target.absolutePath,
      relativePath: target.relativePath,
      label,
      mime: deliveryMime(target.absolutePath),
      sha256: digest.sha256,
      size: digest.size,
    };
    this.options.onDeliver?.(delivery);
    return result(
      request.requestId,
      "succeeded",
      `Delivered ${target.absolutePath}.`,
      {
        path: delivery.relativePath,
        absolutePath: delivery.absolutePath,
        name: delivery.label,
        sha256: delivery.sha256,
        bytes: delivery.size,
      },
    );
  }

  private search(
    _grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    const query = request.query?.trim();
    const glob = request.glob?.trim();
    if (!query && !glob)
      throw new Error("Workspace search query or glob is required.");
    if ((query?.length ?? 0) > 400 || (glob?.length ?? 0) > 400)
      throw new Error("Workspace search pattern is too long.");
    const root = this.resolve(request.path || ".");
    const limit = Math.min(
      Math.max(1, request.limit ?? this.maxSearchResults),
      this.maxSearchResults,
    );
    let globPattern: RegExp | undefined;
    if (glob) {
      try {
        globPattern = compileWorkspaceGlob(glob);
      } catch {
        throw new Error("Workspace search glob is invalid.");
      }
    }
    let expression: RegExp | undefined;
    if (query && request.regex) {
      try {
        expression = new RegExp(query, request.ignoreCase ? "i" : "");
      } catch {
        throw new Error("Workspace search regular expression is invalid.");
      }
    }
    const literal = query && !expression ? query : undefined;
    const literalFolded =
      literal && request.ignoreCase !== false
        ? literal.toLocaleLowerCase()
        : undefined;
    const literalExact = literal && !literalFolded ? literal : undefined;
    const entries: Array<{
      path: string;
      type: "file";
      size?: number;
    }> = [];
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let scanned = 0;
    const pathMatches = (projectPath: string): boolean =>
      !globPattern ||
      globPattern.test(projectPath) ||
      globPattern.test(basename(projectPath));
    const textMatches = (text: string): boolean => {
      if (expression) return expression.test(text);
      if (literalFolded !== undefined)
        return text.toLocaleLowerCase().includes(literalFolded);
      if (literalExact !== undefined) return text.includes(literalExact);
      return false;
    };
    const visit = (directory: string): void => {
      if (
        scanned >= this.maxSearchFiles ||
        (!request.contentMatches && entries.length >= limit) ||
        (entries.length >= limit && matches.length >= limit)
      )
        return;
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (
          scanned >= this.maxSearchFiles ||
          (!request.contentMatches && entries.length >= limit) ||
          (entries.length >= limit && matches.length >= limit)
        )
          return;
        if (entry.name === ".git" || entry.isSymbolicLink()) continue;
        const absolutePath = join(directory, entry.name);
        if (entry.isDirectory()) {
          visit(absolutePath);
          continue;
        }
        if (!entry.isFile()) continue;
        const projectPath = relative(
          this.options.rootPath,
          absolutePath,
        ).replace(/\\/g, "/");
        if (!pathMatches(projectPath)) {
          scanned += 1;
          continue;
        }
        scanned += 1;
        const info = statSync(absolutePath);
        if (info.size > this.readLimit()) continue;
        let content: string | undefined;
        if (query) {
          try {
            content = readFileSync(absolutePath, "utf8");
          } catch {
            continue;
          }
          if (content.includes("\0")) continue;
        }
        const nameMatches =
          literalFolded !== undefined
            ? entry.name.toLocaleLowerCase().includes(literalFolded)
            : literalExact !== undefined
              ? entry.name.includes(literalExact)
              : false;
        let contentMatched = false;
        if (query && content !== undefined) {
          if (request.contentMatches || !nameMatches) {
            const lines = content.split(/\r?\n/);
            for (let index = 0; index < lines.length; index++) {
              if (!textMatches(lines[index])) continue;
              contentMatched = true;
              if (request.contentMatches && matches.length < limit) {
                matches.push({
                  path: projectPath,
                  line: index + 1,
                  text: lines[index].slice(0, 500),
                });
              }
              if (!request.contentMatches) break;
            }
          }
        }
        const matchesQuery =
          query === undefined || nameMatches || contentMatched;
        if (matchesQuery && entries.length < limit) {
          entries.push({
            path: projectPath,
            type: "file",
            size: info.size,
          });
        }
      }
    };
    visit(root.absolutePath);
    return result(
      request.requestId,
      "succeeded",
      `Search found ${matches.length > 0 ? `${matches.length} match${matches.length === 1 ? "" : "es"} in ` : ""}${entries.length} file${entries.length === 1 ? "" : "s"}.`,
      {
        entries,
        ...(request.contentMatches ? { matches } : {}),
      },
    );
  }

  private write(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    if (typeof request.content !== "string")
      throw new Error("Workspace file content is invalid.");
    const bytes =
      request.encoding === "base64"
        ? Buffer.from(request.content, "base64")
        : Buffer.from(request.content, "utf8");
    if (bytes.length > this.options.maxOperationBytes)
      throw new Error("Workspace operation exceeds its approved size limit.");
    const target = this.resolve(request.path);
    const current = fileIdentity(target.absolutePath)
      ? readFileSync(target.absolutePath)
      : null;
    const expected = request.expectedSha256;
    if (expected !== undefined) {
      if (!VALID_SHA256.test(expected))
        throw new Error("Workspace expected checksum is invalid.");
      if (!current || sha256(current) !== expected.toLowerCase())
        throw new Error(
          "Workspace file changed since the request was prepared.",
        );
    }
    if (current && !expected)
      throw new Error(
        "Read the existing file and provide its checksum before replacement.",
      );
    mkdirSync(dirname(target.absolutePath), { recursive: true });
    this.options.snapshots?.recordChange({
      rootPath: this.options.rootPath,
      path: target.relativePath,
      operation: "write",
      before: current,
      after: bytes,
      grantId: grant.grantId,
      taskId: grant.taskId,
    });
    atomicReplaceWorkspaceFile(target.absolutePath, bytes);
    return result(
      request.requestId,
      "succeeded",
      `Wrote ${target.relativePath}.`,
      {
        path: target.relativePath,
        sha256: sha256(bytes),
        bytes: bytes.length,
      },
    );
  }

  private move(
    _grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    if (!request.destinationPath)
      throw new Error("Workspace destination path is required.");
    const source = this.resolve(request.path);
    const destination = this.resolve(
      request.destinationPath,
      "Workspace destination path",
    );
    if (!fileIdentity(source.absolutePath))
      throw new Error("Workspace source is not a file.");
    if (lstatSync(destination.absolutePath, { throwIfNoEntry: false }))
      throw new Error("Workspace move destination already exists.");
    const current = readFileSync(source.absolutePath);
    const expected = request.expectedSha256;
    if (expected) {
      if (
        !VALID_SHA256.test(expected) ||
        sha256(current) !== expected.toLowerCase()
      )
        throw new Error(
          "Workspace file changed since the request was prepared.",
        );
    }
    mkdirSync(dirname(destination.absolutePath), { recursive: true });
    renameSync(source.absolutePath, destination.absolutePath);
    return result(request.requestId, "succeeded", "Workspace file moved.", {
      path: destination.relativePath,
      sha256: sha256(current),
      bytes: current.length,
    });
  }

  private remove(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceFileRequest,
  ): OfficeWorkspaceResult {
    if (!request.confirmed)
      return result(
        request.requestId,
        "confirmation_required",
        "Delete requires local user confirmation.",
      );
    const target = this.resolve(request.path);
    if (!fileIdentity(target.absolutePath))
      throw new Error("Workspace path is not a file.");
    const current = readFileSync(target.absolutePath);
    const expected = request.expectedSha256;
    if (
      expected &&
      (!VALID_SHA256.test(expected) ||
        sha256(current) !== expected.toLowerCase())
    )
      throw new Error("Workspace file changed since the request was prepared.");
    this.options.snapshots?.recordChange({
      rootPath: this.options.rootPath,
      path: target.relativePath,
      operation: "delete",
      before: current,
      after: null,
      grantId: grant.grantId,
      taskId: grant.taskId,
    });
    unlinkSync(target.absolutePath);
    return result(request.requestId, "succeeded", "Workspace file deleted.", {
      path: target.relativePath,
      sha256: sha256(current),
      bytes: current.length,
    });
  }
}
