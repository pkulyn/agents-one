import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OfficeWorkspaceFileSnapshot } from "../../shared/office-workspace";
import {
  matchOfficeDelivery,
  reverifyOfficeDeliveries,
  verifiedOfficeDeliveries,
} from "./delivery-evidence";

let root: string;
const content = "真实项目文件";
const sha = createHash("sha256").update(content).digest("hex");
const receipt: OfficeWorkspaceFileSnapshot = {
  id: "proof",
  path: "report.txt",
  operation: "write",
  bytes: 0,
  createdAt: 1,
  afterSha256: sha,
  taskId: "run-1",
  grantId: "grant-1",
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "office-delivery-test-"));
  writeFileSync(join(root, "report.txt"), content);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("Office delivery evidence", () => {
  it("recognizes a real write only for its producing run and grant", () => {
    const files = verifiedOfficeDeliveries(root, [receipt], "run-1", "grant-1");
    expect(files).toEqual([
      {
        absolutePath: join(root, "report.txt"),
        relativePath: "report.txt",
        label: "report.txt",
        sha256: sha,
        size: Buffer.byteLength(content),
      },
    ]);
    expect(
      matchOfficeDelivery(files, { label: "report.txt", sha256: sha }),
    ).toBe(files[0]);
    expect(verifiedOfficeDeliveries(root, [receipt], "wrong-run")).toEqual([]);
    expect(
      verifiedOfficeDeliveries(root, [receipt], "run-1", "wrong-grant"),
    ).toEqual([]);
  });
  it("rejects changed, deleted, escaping or ambiguous local files", () => {
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "nested", "report.txt"), content);
    const files = verifiedOfficeDeliveries(
      root,
      [
        { ...receipt, path: "nested/report.txt" },
        receipt,
        { ...receipt, path: "../report.txt" },
      ],
      "run-1",
    );
    expect(files).toHaveLength(2);
    expect(
      matchOfficeDelivery(files, { label: "report.txt", sha256: sha }),
    ).toBeUndefined();
    expect(
      matchOfficeDelivery(files, {
        label: "report.txt",
        sha256: sha,
        relativePath: "report.txt",
      })?.relativePath,
    ).toBe("report.txt");
    writeFileSync(join(root, "report.txt"), "new contents");
    expect(verifiedOfficeDeliveries(root, [receipt], "run-1")).toEqual([]);
    expect(
      verifiedOfficeDeliveries(
        root,
        [{ ...receipt, operation: "delete" }, receipt],
        "run-1",
      ),
    ).toEqual([]);
  });

  it("re-verifies an explicit delivery and reports a file edited afterwards", () => {
    const delivery = {
      absolutePath: join(root, "report.txt"),
      relativePath: "report.txt",
      label: "report.txt",
      sha256: sha,
      size: Buffer.byteLength(content),
    };
    expect(reverifyOfficeDeliveries(root, [delivery])).toEqual({
      verified: [delivery],
      changed: [],
    });

    writeFileSync(join(root, "report.txt"), "交付后被修改");
    const afterEdit = reverifyOfficeDeliveries(root, [delivery]);
    expect(afterEdit.verified).toEqual([]);
    expect(afterEdit.changed).toEqual([delivery]);

    rmSync(join(root, "report.txt"));
    expect(reverifyOfficeDeliveries(root, [delivery]).changed).toEqual([
      delivery,
    ]);
  });
});
