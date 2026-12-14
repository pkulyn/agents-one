import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import type { OfficeWorkspaceFileSnapshot } from "../../shared/office-workspace";
import { resolveRemoteWorkspacePath } from "../remote-workspace-gateway";
import { hashFileSync } from "./file-service";

const MAX_DELIVERY_BYTES = 64 * 1024 * 1024;

export interface OfficeDeliveryEvidence {
  absolutePath: string;
  relativePath: string;
  label: string;
  sha256: string;
  size: number;
  /** Present when the Runtime named the delivery (explicit delivery tool). */
  mime?: string;
}

/** A write receipt is evidence only while the same bytes are in the project. */
export function verifiedOfficeDeliveries(
  root: string,
  snapshots: OfficeWorkspaceFileSnapshot[],
  runId: string,
  grantId?: string,
): OfficeDeliveryEvidence[] {
  const seen = new Set<string>();
  const verified: OfficeDeliveryEvidence[] = [];
  for (const receipt of snapshots) {
    if (receipt.taskId !== runId || (grantId && receipt.grantId !== grantId))
      continue;
    const key = receipt.path.replace(/\\/g, "/").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (
      receipt.operation !== "write" ||
      !receipt.afterSha256 ||
      verified.length >= 32
    )
      continue;
    try {
      const file = resolveRemoteWorkspacePath(
        root,
        receipt.path,
        "Office delivery",
      );
      const fd = openSync(file.absolutePath, "r");
      try {
        const before = fstatSync(fd);
        if (!before.isFile() || before.size > 256 * 1024) continue;
        const bytes = Buffer.alloc(before.size + 1);
        const size = readSync(fd, bytes, 0, bytes.length, 0);
        if (size !== before.size || fstatSync(fd).mtimeMs !== before.mtimeMs)
          continue;
        const sha256 = createHash("sha256")
          .update(bytes.subarray(0, size))
          .digest("hex");
        if (sha256 !== receipt.afterSha256.toLowerCase()) continue;
        verified.push({
          ...file,
          label: basename(file.absolutePath),
          size,
          sha256,
        });
      } finally {
        closeSync(fd);
      }
    } catch {
      // Deleted, replaced, escaped or unreadable files are not delivery proof.
    }
  }
  return verified;
}

/**
 * Re-read explicit Runtime deliveries before they become chat cards. A file
 * that changed after the delivery call must not be presented with a stale
 * digest, so it is reported instead of silently shown as verified evidence.
 */
export function reverifyOfficeDeliveries(
  root: string,
  deliveries: OfficeDeliveryEvidence[],
): {
  verified: OfficeDeliveryEvidence[];
  changed: OfficeDeliveryEvidence[];
} {
  const verified: OfficeDeliveryEvidence[] = [];
  const changed: OfficeDeliveryEvidence[] = [];
  for (const delivery of deliveries) {
    try {
      const file = resolveRemoteWorkspacePath(
        root,
        delivery.relativePath,
        "Office delivery",
      );
      const digest = hashFileSync(file.absolutePath, MAX_DELIVERY_BYTES);
      if (
        digest.sha256 !== delivery.sha256.toLowerCase() ||
        digest.size !== delivery.size
      ) {
        changed.push(delivery);
        continue;
      }
      verified.push({ ...delivery, absolutePath: file.absolutePath });
    } catch {
      changed.push(delivery);
    }
  }
  return { verified, changed };
}

export function matchOfficeDelivery(
  files: OfficeDeliveryEvidence[],
  artifact: {
    label: string;
    sha256?: string;
    size?: number;
    relativePath?: string;
  },
): OfficeDeliveryEvidence | undefined {
  const matches = files.filter(
    (file) =>
      file.sha256 === artifact.sha256?.toLowerCase() &&
      (artifact.size === undefined || file.size === artifact.size) &&
      file.label === artifact.label &&
      (!artifact.relativePath || file.relativePath === artifact.relativePath),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
