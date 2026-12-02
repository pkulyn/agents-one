import {
  closeSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "fs";
import { randomUUID } from "crypto";
import { basename, dirname, join } from "path";

/**
 * Replace a file atomically on the same volume. The temporary file is private,
 * flushed before rename, and removed if the replacement fails.
 */
export function atomicReplaceWorkspaceFile(
  targetPath: string,
  bytes: Buffer,
): void {
  const tempPath = join(
    dirname(targetPath),
    `.${basename(targetPath)}.agents-one-${randomUUID()}.tmp`,
  );
  let descriptor: number | undefined;
  try {
    descriptor = openSync(tempPath, "wx", 0o600);
    writeSync(descriptor, bytes);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(tempPath, targetPath);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        /* preserve the original error */
      }
    }
    try {
      unlinkSync(tempPath);
    } catch {
      /* the temp file may not have been created */
    }
    throw error;
  }
}
