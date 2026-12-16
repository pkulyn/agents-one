import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findUnapprovedDocuments } from "./check-public-documents.mjs";
import { checkPush, checkRange } from "./check-public-push.mjs";
import {
  inspectText,
  inspectMetadata,
  inspectFiles,
} from "./check-public-privacy.mjs";

// @lat: [[repository-presentation#Repository presentation and licensing#Public privacy gate]]
test("rejects identifying paths and credentials while preserving demo fixtures", () => {
  const name = ["private", "person"].join("-");
  for (const path of [
    "C:/Users/" + name + "/Desktop/note.md",
    "C:\\Users\\" + name + "\\note.md",
    "/Users/" + name + "/note",
    "/home/" + name + "/note",
  ])
    assert.ok(inspectText(path).includes("personal-home-directory"));
  for (const path of [
    "D:/Users/demo/Desktop/示例 周报(V1.0).md",
    "/home/me/test",
    "/home/<user>/test",
  ])
    assert.deepEqual(inspectText(path), []);
  assert.ok(
    inspectText("gh" + "p_" + "a".repeat(36)).includes("github-credential"),
  );
  assert.ok(
    inspectText("-----BEGIN " + "PRIVATE KEY-----").includes("private-key"),
  );
  assert.ok(
    inspectText("https://" + "person:password@service.invalid").includes(
      "url-password",
    ),
  );
  assert.ok(
    inspectText("https://" + [45, 67, 89, 12].join(".") + "/api").includes(
      "public-ip-endpoint",
    ),
  );
  for (const ip of [
    "127.0.0.1",
    "192.168.0.1",
    "192.0.2.5",
    "198.51.100.5",
    "203.0.113.5",
  ])
    assert.deepEqual(inspectText("http://" + ip + "/api"), []);
});

test("detects provider keys, non-demo addresses and private records without banning ordinary links", () => {
  for (const sample of [
    "sk-" + "a".repeat(35),
    "sk-proj-" + "z_".repeat(20),
    "AI" + "za" + "b".repeat(35),
    "AK" + "IA" + "A".repeat(16),
  ])
    assert.ok(inspectText(sample).includes("provider-credential"));
  assert.ok(inspectText("person" + "@mail.dev").includes("personal-email"));
  assert.ok(inspectText("# " + "内部验收记录").includes("private-record"));
  assert.ok(
    inspectText("OFFICE-BRIDGE-" + "20991231").includes("private-record"),
  );
  assert.ok(
    inspectText("c:/users/" + "synthetic-person/file").includes(
      "personal-home-directory",
    ),
  );
  for (const sample of [
    "sk-...",
    "https://api.openai.com/v1",
    "demo@example.org",
    "a@service.invalid",
    "demo@users.noreply.github.com",
  ])
    assert.deepEqual(inspectText(sample), []);
});

test("small archives and unrecognized binary objects need an exact reviewed digest", () => {
  const blob = Buffer.from([31, 139, 8, 0, 1]);
  for (const path of ["pkg.tgz", "pkg.tar.gz", "renamed.dat"]) {
    const approved = {
      [path]: { sha256: createHash("sha256").update(blob).digest("hex") },
    };
    assert.deepEqual(
      inspectFiles([path], approved, () => blob),
      [],
    );
    assert.equal(
      inspectFiles([path], {}, () => blob)[0].rule,
      "media-review-required",
    );
    assert.equal(
      inspectFiles([path], approved, () => Buffer.concat([blob, blob]))[0].rule,
      "media-review-required",
    );
  }
});

test("private records outside docs are denied without banning legitimate contracts or licenses", () => {
  const denied = [
    "audit.json",
    "internal-review.txt",
    "handoff.txt",
    "reports/session.jsonl",
    "notes/PRD-2.pdf",
    "docs/local.txt",
    "notes/new.mdx",
  ];
  assert.deepEqual(
    findUnapprovedDocuments([
      ...denied,
      "contracts/mobile-control/v1/fixtures.json",
      "assets/readme/OFL-Oxanium.txt",
      "README.md",
    ]),
    denied,
  );
});

// @lat: [[repository-presentation#Repository presentation and licensing#Outgoing commit review]]
test("checks the pushed objects, intermediate commits, identities, messages and multiple refs without printing values", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "privacy-push-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Tester",
        GIT_COMMITTER_NAME: "Tester",
        GIT_AUTHOR_EMAIL: "bot@users.noreply.github.com",
        GIT_COMMITTER_EMAIL: "bot@users.noreply.github.com",
      },
    }).trim();
  git("init", "-q");
  const commit = (value, subject, ...opts) => {
    writeFileSync(join(cwd, "demo.txt"), value);
    git("add", "demo.txt");
    git("-c", "commit.gpgsign=false", "commit", "-q", "-m", subject, ...opts);
    return git("rev-parse", "HEAD");
  };
  const base = commit("first", "baseline");
  git("update-ref", "refs/remotes/origin/main", base);
  const clean = commit("second", "safe");
  const secret = "sk-" + "Q".repeat(30),
    mail = "private" + "@mail.dev";
  const exposed = commit(secret, "temporary");
  const tip = commit("second", "notice: " + mail);
  const identity = commit(
    "third",
    "update",
    "--author",
    `${mail} <bot@users.noreply.github.com>`,
  );
  const zeros = "0".repeat(40);
  const update = (id, old = zeros) =>
    `refs/heads/local ${id} refs/heads/topic ${old}\n`;
  writeFileSync(join(cwd, "demo.txt"), secret);
  assert.deepEqual(checkPush(update(clean), cwd), []);
  assert.deepEqual(checkPush(update(zeros, clean), cwd), []);
  assert.deepEqual(checkPush(update(clean) + update(tip, clean), cwd), [
    { commit: tip.slice(0, 12), rule: "personal-email" },
    { commit: exposed.slice(0, 12), rule: "provider-credential" },
  ]);
  assert.deepEqual(checkRange(tip, identity, cwd), [
    { commit: identity.slice(0, 12), rule: "personal-email" },
  ]);
  assert.throws(() => checkPush("malformed", cwd));
  assert.throws(() => checkRange(zeros, tip, cwd));
  const cli = fileURLToPath(
    new URL("./check-public-push.mjs", import.meta.url),
  );
  const result = spawnSync(process.execPath, [cli, "--pre-push"], {
    cwd,
    encoding: "utf8",
    input: update(tip),
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /provider-credential/);
  for (const value of [mail, secret, "demo.txt"])
    assert.ok(!result.stderr.includes(value));
});

test("fails changed or new media and embedded identifying metadata", () => {
  const bytes = Buffer.from("demo media"),
    sha256 = createHash("sha256").update(bytes).digest("hex");
  assert.deepEqual(
    inspectFiles(["demo.png"], { "demo.png": { sha256 } }, () => bytes),
    [],
  );
  assert.equal(
    inspectFiles(["demo.png"], {}, () => bytes)[0].rule,
    "media-review-required",
  );
  assert.equal(
    inspectFiles(["demo.png"], { "demo.png": { sha256 } }, () =>
      Buffer.from("changed"),
    )[0].rule,
    "media-review-required",
  );
  assert.ok(
    inspectMetadata(
      Buffer.from("<dc:" + "creator>Personal</dc:creator>"),
    ).includes("identifying-media-metadata"),
  );
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = Buffer.alloc(12);
  chunk.write("tEXt", 4);
  assert.ok(
    inspectMetadata(Buffer.concat([header, chunk])).includes(
      "unreviewed-png-metadata",
    ),
  );
});

test("fixture approvals apply only to the exact reviewed line", () => {
  const line = "https://" + "test:password@example.test",
    path = "example.test.ts";
  const lineSha256 = createHash("sha256").update(line).digest("hex");
  const fixtures = [
    {
      path,
      rule: "url-password",
      lineSha256,
      reason: "Synthetic URL rejection fixture",
    },
  ];
  assert.deepEqual(
    inspectFiles([path], {}, () => Buffer.from(line), fixtures),
    [],
  );
  assert.equal(
    inspectFiles(
      [path],
      {},
      () => Buffer.from(line + "?new=value"),
      fixtures,
    )[0].rule,
    "url-password",
  );
  assert.equal(
    inspectFiles(["other.test.ts"], {}, () => Buffer.from(line), fixtures)[0]
      .rule,
    "url-password",
  );
});
