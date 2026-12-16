import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { findUnapprovedDocuments } from "./check-public-documents.mjs";
import { inspectFiles, inspectText } from "./check-public-privacy.mjs";

const policy = (name) =>
  JSON.parse(
    readFileSync(new URL(`../.github/${name}.json`, import.meta.url), "utf8"),
  );
const media = policy("public-media");
const fixtures = policy("privacy-fixtures");
const sha = /^[a-f0-9]{40}$/i;
const zero = /^0{40}$/;

// Never print Git stderr, paths, identities, commit subjects or matched values.
function git(cwd, ...args) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function metadata(bytes) {
  const rules = new Set();
  for (const line of bytes.toString("utf8").split(/\r?\n/)) {
    for (const rule of inspectText(line)) rules.add(rule);
  }
  return [...rules];
}

// Use Git objects, not the working tree. Include intermediate commits even when
// a later commit reverted the leak. Diff merges against their first parent;
// rev-list also visits new side-branch commits and their metadata.
export function checkRange(base, head, cwd = process.cwd()) {
  if (![base, head].every((id) => sha.test(id) && !zero.test(id)))
    throw Error("Missing comparison");
  if (
    git(cwd, "rev-parse", "--is-shallow-repository").toString().trim() !==
    "false"
  )
    throw Error("Incomplete history");
  git(cwd, "merge-base", base, head);
  const commits = git(cwd, "rev-list", "--parents", `${base}..${head}`)
    .toString()
    .trim()
    .split("\n")
    .filter(Boolean);
  const findings = [];
  for (const entry of commits) {
    const [id, parent] = entry.split(" ");
    const rules = new Set(metadata(git(cwd, "cat-file", "commit", id)));
    const diff = git(
      cwd,
      "diff-tree",
      "--raw",
      "--no-renames",
      "--no-abbrev",
      "--no-commit-id",
      "--diff-filter=ACMT",
      "-r",
      "-z",
      parent || "--root",
      id,
    )
      .toString()
      .split("\0");
    for (let i = 0; i < diff.length - 1; i += 2) {
      const [, mode, , oid] = diff[i].split(" ");
      const path = diff[i + 1];
      if (!path || !sha.test(oid) || !["100644", "100755"].includes(mode))
        throw Error("Unsupported entry");
      if (findUnapprovedDocuments([path]).length) rules.add("private-document");
      const review = Object.hasOwn(media, path) ? { [path]: media[path] } : {};
      for (const { rule } of inspectFiles(
        [path],
        review,
        () => git(cwd, "cat-file", "blob", oid),
        fixtures,
      ))
        rules.add(rule);
    }
    for (const rule of rules) findings.push({ commit: id.slice(0, 12), rule });
  }
  return findings;
}

export function checkPush(input, cwd = process.cwd()) {
  const findings = [];
  for (const line of input.split(/\r?\n/).filter(Boolean)) {
    const parts = line.split(" ");
    const [, tip, ref, previous] = parts;
    if (
      parts.length !== 4 ||
      !ref.startsWith("refs/") ||
      !sha.test(tip) ||
      !sha.test(previous)
    )
      throw Error("Malformed push input");
    if (zero.test(tip)) continue; // deletion carries no new objects
    if (inspectText(ref).length) findings.push({ rule: "private-ref-name" });
    if (!/^refs\/(heads|tags)\//.test(ref)) throw Error("Unsupported ref");
    const head = git(cwd, "rev-parse", "--verify", `${tip}^{commit}`)
      .toString()
      .trim();
    if (tip !== head) {
      const tag = git(cwd, "cat-file", "tag", tip);
      if (!tag.toString().startsWith(`object ${head}\n`))
        throw Error("Nested tag needs review");
      for (const rule of metadata(tag)) findings.push({ rule });
    }
    const base = zero.test(previous)
      ? git(cwd, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}")
          .toString()
          .trim()
      : previous;
    findings.push(...checkRange(base, head, cwd));
  }
  return findings;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const [, , mode, head] = process.argv;
    const findings =
      mode === "--pre-push"
        ? checkPush(readFileSync(0, "utf8"))
        : checkRange(mode, head);
    for (const { commit, rule } of findings)
      console.error(`Publication blocked: ${commit ?? "reference"} (${rule})`);
    if (findings.length) process.exitCode = 1;
    else console.log("Outgoing privacy check passed.");
  } catch {
    console.error(
      "Cannot verify outgoing Git objects. Fetch full public history and check the comparison SHAs and file types.",
    );
    process.exitCode = 1;
  }
}
