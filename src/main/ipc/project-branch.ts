import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { resolveAuthorizedChatWorkspace } from "../workspace-authority";

type Branch = { name: string; dirty: boolean; detached: boolean };
const running = new Map<string, Promise<Branch | null>>();
const run = promisify(execFile);

/** Never search the workspace, shell or caller-supplied PATH for Git. */
function installedGit(): string | undefined {
  const paths =
    process.platform === "win32"
      ? [
          process.env.ProgramFiles || process.env.PROGRAMFILES,
          process.env.LOCALAPPDATA &&
            join(process.env.LOCALAPPDATA, "Programs"),
        ]
          .filter((base): base is string => !!base && isAbsolute(base))
          // Git for Windows 2.56 moved the internal binary from mingw64 to ucrt64.
          .map((base) => join(base, "Git", "cmd", "git.exe"))
      : ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"];
  return paths.find((path) => existsSync(path));
}

async function metadata(
  directory: string,
  file: string,
  limit = 2048,
): Promise<string | null> {
  const path = join(directory, file);
  try {
    const actual = await realpath(path);
    if (relative(path, actual) || !(await lstat(path)).isFile())
      throw Error("Invalid metadata");
    const handle = await open(actual, "r");
    try {
      const size = (await handle.stat()).size;
      if (size > limit) throw Error("Oversized metadata");
      const data = Buffer.alloc(size);
      if ((await handle.read(data)).bytesRead !== size)
        throw Error("Incomplete metadata");
      return data.toString("utf8").trim();
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function inspect(root: string): Promise<Branch | null> {
  const directory = join(root, ".git");
  // Do not discover parents or follow a gitfile into another project's metadata.
  if (!(await lstat(directory)).isDirectory()) return null;
  const head = await metadata(directory, "HEAD");
  const git = installedGit();
  if (!head || !git) return null;
  const prefix = "ref: refs/heads/";
  const detached = !head.startsWith(prefix);
  const name = detached ? head.slice(0, 7) : head.slice(prefix.length);
  if (!name || /[\s:\\]|\p{C}|\.\./u.test(name) || name.startsWith("/"))
    return null;
  let oid: string | null = head;
  if (!detached) {
    const ref = `refs/heads/${name}`;
    oid = await metadata(directory, ref);
    if (oid === null) {
      const packed = await metadata(directory, "packed-refs", 4 * 1024 * 1024);
      oid =
        packed
          ?.split(/\r?\n/)
          .find((line) => line.endsWith(` ${ref}`))
          ?.split(" ")[0] ?? null;
    }
  }
  if (oid !== null && !/^[\da-f]{40}$/.test(oid)) return null;
  const objects = join(directory, "objects");
  const index = join(directory, "index");
  if (
    !(await lstat(join(directory, "refs"))).isDirectory() ||
    !(await lstat(objects)).isDirectory() ||
    existsSync(join(objects, "info", "alternates")) ||
    (existsSync(index) && !(await lstat(index)).isFile())
  )
    return null;
  // An actual `git status` in the repository could execute arbitrary clean filters.
  // Give Git only the snapshot commit, object store and read-only index, never
  // the project's config, hooks, fsmonitor, includes or filter definitions.
  const shadow = await mkdtemp(join(tmpdir(), "ao-branch-"));
  try {
    await mkdir(join(shadow, "refs"));
    await writeFile(
      join(shadow, "HEAD"),
      `${oid ?? "ref: refs/heads/unborn"}\n`,
    );
    const { stdout } = await run(
      git,
      [
        "--no-optional-locks",
        `--git-dir=${shadow}`,
        `--work-tree=${root}`,
        ...(process.platform === "win32"
          ? ["-c", "core.filemode=false", "-c", "core.autocrlf=true"]
          : []),
        "status",
        "--porcelain=v1",
        "--ignore-submodules=all",
        "--no-renames",
        "-z",
      ],
      {
        cwd: shadow,
        windowsHide: true,
        timeout: 2500,
        maxBuffer: 1024 * 1024,
        env: {
          SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: join(shadow, "config"),
          GIT_ATTR_NOSYSTEM: "1",
          GIT_NO_LAZY_FETCH: "1",
          GIT_INDEX_FILE: index,
          GIT_OBJECT_DIRECTORY: objects,
        },
      },
    );
    return { name, detached, dirty: stdout.length > 0 };
  } finally {
    await rm(shadow, { recursive: true, force: true });
  }
}

export async function readProjectBranch(
  workspaceId: string,
  folderPath: string,
): Promise<Branch | null> {
  try {
    if (typeof workspaceId !== "string") return null;
    const root = resolveAuthorizedChatWorkspace(
      folderPath,
      workspaceId === "" ? undefined : workspaceId,
    );
    if (!root) return null;
    const pending = running.get(root);
    if (pending) return pending;
    if (running.size >= 2) return null;
    const request = inspect(root)
      .catch(() => null)
      .finally(() => running.delete(root));
    running.set(root, request);
    return request;
  } catch {
    return null;
  }
}
