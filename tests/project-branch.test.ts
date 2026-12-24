import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readProjectBranch } from "../src/main/ipc/project-branch";
import { authorizeUserSelectedWorkspace } from "../src/main/workspace-authority";

const project = vi.hoisted(() => ({ root: "" }));
vi.mock("../src/main/project-folders", () => ({
  listProjectFolders: () => [{ id: "registered", path: project.root }],
  resolveProjectFolderPath: (id: string) =>
    id === "registered" ? project.root : null,
}));

let dir: string;
const git = (...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: project.root, encoding: "utf8" },
  ).trim();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ao-project-branch-"));
  project.root = join(dir, "test project");
  mkdirSync(project.root);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("desktop project branch", () => {
  it("requires an exact chooser root or valid ID, never a fallback or enclosing repository", async () => {
    expect(await readProjectBranch("registered", "")).toBeNull();
    git("init", "-q", "-b", "main");
    expect(await readProjectBranch("unknown", project.root)).toBeNull();
    expect(await readProjectBranch("registered", dir)).toEqual({
      name: "main",
      dirty: false,
      detached: false,
    });
    const child = join(project.root, "nested");
    mkdirSync(child);
    authorizeUserSelectedWorkspace(child);
    expect(await readProjectBranch("", child)).toBeNull();
    const outside = join(dir, "another");
    mkdirSync(outside);
    execFileSync("git", ["init", "-q", "-b", "independent", outside]);
    expect(await readProjectBranch("", outside)).toBeNull();
    authorizeUserSelectedWorkspace(outside);
    expect(await readProjectBranch("", outside)).toEqual({
      name: "independent",
      dirty: false,
      detached: false,
    });
  });
  it("declines gitfiles and linked metadata outside the authorized root", async () => {
    const other = join(dir, "outside");
    execFileSync("git", ["init", "-q", "-b", "private", other]);
    const gitDir = join(project.root, ".git");
    writeFileSync(gitDir, `gitdir: ${join(other, ".git")}\n`);
    expect(await readProjectBranch("registered", "")).toBeNull();
    rmSync(gitDir);
    symlinkSync(join(other, ".git"), gitDir, "junction");
    expect(await readProjectBranch("registered", "")).toBeNull();
  });
  it("includes untracked and staged files in the dirty flag", async () => {
    git("init", "-q", "-b", "main");
    writeFileSync(join(project.root, "new.txt"), "new");
    expect((await readProjectBranch("registered", ""))?.dirty).toBe(true);
    git("add", "new.txt");
    expect((await readProjectBranch("registered", ""))?.dirty).toBe(true);
  });
  it("handles packed branch names, dirty files and detached HEAD without changing the index", async () => {
    const name = "feature/long-name-branch-for-the-input-toolbar";
    git("init", "-q", "-b", name);
    const file = join(project.root, "note.txt");
    writeFileSync(file, "original\n");
    git("add", "note.txt");
    git("commit", "-qm", "initial");
    git("pack-refs", "--all");
    const index = join(project.root, ".git", "index");
    const before = readFileSync(index);
    expect(await readProjectBranch("", project.root)).toEqual({
      name,
      dirty: false,
      detached: false,
    });
    expect(readFileSync(index)).toEqual(before);
    git("checkout", "-q", "--detach");
    writeFileSync(file, "changed line\n");
    expect(await readProjectBranch("", project.root)).toEqual({
      name: git("rev-parse", "HEAD").slice(0, 7),
      dirty: true,
      detached: true,
    });
  });
  it("does not load local filters or fsmonitor even on a touched tracked file", async () => {
    git("init", "-q", "-b", "main");
    writeFileSync(join(project.root, "note.txt"), "original\n");
    writeFileSync(
      join(project.root, ".gitattributes"),
      "*.txt filter=fixture\n",
    );
    git("add", ".");
    git("commit", "-qm", "initial");
    git("config", "filter.fixture.clean", "echo filter > marker; cat");
    git("config", "core.fsmonitor", "echo monitor > marker");
    writeFileSync(join(project.root, "note.txt"), "changed\n");
    const reports = await Promise.all(
      Array.from({ length: 5 }, () => readProjectBranch("registered", "")),
    );
    for (const report of reports)
      expect(report).toEqual({ name: "main", dirty: true, detached: false });
    expect(existsSync(join(project.root, "marker"))).toBe(false);
  });
});
