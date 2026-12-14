import { lstatSync } from "node:fs";
import { basename } from "node:path";
import type { AgentRuntimeArtifact } from "../shared/agent-runtimes";
import { resolveRemoteWorkspacePath } from "./remote-workspace-gateway";
import { hashFileSync } from "./office-workspace/file-service";

// Never use the reply, bash output or an absolute path on another drive as authority.
export function piWrittenDocument(
  root: string,
  path: string,
): AgentRuntimeArtifact | undefined {
  try {
    if (!/\.(?:md|txt|pdf|rtf|docx?|xlsx?|pptx?|csv|tsv|odt)$/i.test(path))
      return;
    const file = resolveRemoteWorkspacePath(root, path, "Pi output");
    const info = lstatSync(file.absolutePath);
    if (!info.isFile() || info.nlink !== 1 || info.size > 50 * 1024 * 1024)
      return;
    const digest = hashFileSync(file.absolutePath, 50 * 1024 * 1024);
    return {
      kind: "file",
      label: basename(file.absolutePath),
      path: file.absolutePath,
      relativePath: file.relativePath,
      sourceMachine: "本机工作区",
      ...digest,
    };
  } catch {
    return;
  }
}

export class PiWrites {
  private pending = new Map<string, string>();
  private written = new Set<string>();
  observe(frame: Record<string, unknown>): void {
    const id = frame.toolCallId;
    if (typeof id !== "string" || !id) return;
    if (
      frame.type === "tool_execution_start" &&
      (frame.toolName === "write" || frame.toolName === "edit")
    ) {
      const path = (frame.args as { path?: unknown } | undefined)?.path;
      if (typeof path === "string" && this.pending.size < 100)
        this.pending.set(id, path);
    }
    if (frame.type === "tool_execution_end") {
      const path = this.pending.get(id);
      this.pending.delete(id);
      if (path && frame.isError === false && this.written.size < 50)
        this.written.add(path);
    }
  }
  artifacts(root: string): AgentRuntimeArtifact[] {
    const files = new Map<string, AgentRuntimeArtifact>();
    for (const path of this.written) {
      const file = piWrittenDocument(root, path);
      if (file?.path) files.set(file.path, file);
    }
    return [...files.values()];
  }
}
