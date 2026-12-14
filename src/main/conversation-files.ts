import { piWrittenDocument } from "./pi-delivery";
import { resolveStagedCollaborationArtifact } from "./remote-collaboration-artifact";
import {
  matchOfficeDelivery,
  reverifyOfficeDeliveries,
  verifiedOfficeDeliveries,
} from "./office-workspace/delivery-evidence";
import { officeWorkspaceSnapshots } from "./office-workspace/snapshot-service";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { homedir } from "node:os";
import type {
  ConversationFileInfo,
  ConversationFileRef,
} from "../shared/conversation-files";
import {
  documentPath,
  findDocumentReferences,
} from "../shared/conversation-files";
import { getRuntimeConversation } from "./runtime-conversation-store";
import {
  listAgentRuntimes,
  resolveAgentRuntimeArtifactPath,
  restoreConversationArtifactFile,
} from "./agent-runtimes";
import { isAuthorizedMediaPath } from "./media";
import { getActiveProfileNameSync } from "./utils";
import { agentsOneProfileHome } from "./agents-one-data-root";
import { findOneConversationWorkspace } from "./one-runtime/workspace-binding";
import {
  isAuthorizedWorkspaceRoot,
  resolveAuthorizedWorkspaceId,
} from "./workspace-authority";

const remoteDownloads = new Map<string, Promise<string | null>>();
/** Read-only authority is tied to one saved assistant reply, never a directory grant. */
export async function resolveConversationFile(
  ref: ConversationFileRef,
  verifiedOnly = false,
): Promise<ConversationFileInfo | null> {
  const profile = getActiveProfileNameSync();
  if (
    !ref ||
    typeof ref.conversationId !== "string" ||
    typeof ref.messageId !== "string" ||
    ref.conversationId.length > 256 ||
    ref.messageId.length > 256
  )
    return null;
  const conversation = getRuntimeConversation(ref.conversationId);
  const message = conversation?.messages.find(
    (item) =>
      item.id === ref.messageId && item.role === "agent" && !item.controlAudit,
  );
  if (!conversation || !message) return null;
  let candidate: string | undefined;
  let name: string | undefined;
  let privateWorkspaceRoot: string | undefined;
  let deliveryOrigin: ConversationFileInfo["deliveryOrigin"];
  const workspace = conversation.workspaceId
    ? resolveAuthorizedWorkspaceId(conversation.workspaceId)
    : conversation.workspace;
  const projectBound = Boolean(
    conversation.workspaceId || conversation.workspace,
  );
  const projectRoot =
    workspace && isAuthorizedWorkspaceRoot(workspace)
      ? await realpath(workspace).catch(() => undefined)
      : undefined;
  if (projectBound && !projectRoot) return null;
  if (ref.artifactId) {
    // Remote runs saved before artifact kinds were normalized used "final" for
    // the same delivered file. Keep resolving those durable replies.
    const artifact = message.execution?.artifacts?.find(
      (item) =>
        item.id === ref.artifactId &&
        (item.kind === "file" || item.kind === "final"),
    );
    if (!artifact) return null;
    name = artifact.label;
    const runtimeId = message.agentRuntimeId || conversation.runtimeId;
    const runtime = listAgentRuntimes().find((item) => item.id === runtimeId);
    const remote =
      (runtime?.location ?? conversation.runtimeLocation) === "remote";
    const runId = message.execution!.runId;
    if (
      !projectBound &&
      !remote &&
      (runtime?.kind ?? conversation.runtimeKind) === "pi" &&
      artifact.id?.startsWith(`local-${runId}-`) &&
      artifact.relativePath
    ) {
      privateWorkspaceRoot = resolve(
        agentsOneProfileHome(profile),
        "desktop",
        "runtime-chat",
        "pi",
      );
      const verified = piWrittenDocument(
        privateWorkspaceRoot,
        artifact.relativePath,
      );
      if (
        !verified?.path ||
        verified.label !== artifact.label ||
        verified.size !== artifact.size ||
        verified.sha256 !== artifact.sha256
      )
        return null;
      candidate = verified.path;
    }
    if (
      remote &&
      workspace &&
      isAuthorizedWorkspaceRoot(workspace) &&
      artifact.sha256
    ) {
      const receipts = officeWorkspaceSnapshots().list(workspace, 100);
      const original = matchOfficeDelivery(
        verifiedOfficeDeliveries(workspace, receipts, runId),
        artifact,
      );
      if (original) candidate = original.absolutePath;
      if (!candidate && artifact.relativePath) {
        const receipt = officeWorkspaceSnapshots()
          .deliveryReceipts(workspace)
          .find(
            (row) =>
              row.runId === runId &&
              row.path === artifact.relativePath &&
              row.label === artifact.label &&
              row.sha256 === artifact.sha256 &&
              row.size === artifact.size,
          );
        if (receipt) {
          candidate = reverifyOfficeDeliveries(workspace, [
            { ...receipt, relativePath: receipt.path, absolutePath: "" },
          ]).verified[0]?.absolutePath;
        }
      }
    }
    if (!candidate && projectRoot && remote)
      candidate = resolveStagedCollaborationArtifact(
        projectRoot,
        runId,
        artifact,
      );
    if (
      !candidate &&
      (artifact.id?.startsWith("office-delivery-") || (projectBound && remote))
    )
      return null;
    if (!candidate) {
      const live = resolveAgentRuntimeArtifactPath(runId, ref.artifactId)?.path;
      if (live && (!projectBound || !isAuthorizedMediaPath(live)))
        candidate = live;
    }
    if (
      !candidate &&
      !projectBound &&
      artifact.path &&
      isAuthorizedMediaPath(artifact.path)
    )
      candidate = artifact.path;
    if (!candidate) {
      const runtimeId = message.agentRuntimeId || conversation.runtimeId;
      const runtime = listAgentRuntimes().find((item) => item.id === runtimeId);
      if (
        runtime?.location === "local" ||
        (!runtime && conversation.runtimeLocation === "local")
      ) {
        const paths = (
          verifiedOnly ? [] : findDocumentReferences(message.content)
        )
          .map((item) => item.path)
          .filter((path) => path.split(/[\\/]/).pop() === artifact.label);
        const unique = [...new Set(paths)];
        if (unique.length === 1) candidate = unique[0];
        // Renderer snapshots omit transient artifact paths. A saved local
        // delivery label can be resolved against its still-authorized project
        // after restart, never against the process cwd or an unrelated folder.
        const relativeFile = artifact.relativePath || artifact.label;
        if (
          !candidate &&
          !isAbsolute(relativeFile) &&
          !/[:\0\r\n]/.test(relativeFile)
        ) {
          if (
            !conversation.workspaceId &&
            !conversation.workspace &&
            runtime?.kind === "one"
          )
            privateWorkspaceRoot = findOneConversationWorkspace(
              agentsOneProfileHome(profile),
              runtime.id,
              conversation.id,
            );
          const root = projectRoot || privateWorkspaceRoot;
          if (root) {
            const file = resolve(root, relativeFile);
            const rel = relative(root, file);
            if (
              rel &&
              rel !== ".." &&
              !rel.startsWith("..\\") &&
              !rel.startsWith("../") &&
              !isAbsolute(rel)
            )
              candidate = file;
          }
        }
        if (!candidate) return null;
      }
    }
    if (!candidate && projectBound) return null;
    if (!candidate) {
      const runtimeId = message.agentRuntimeId || conversation.runtimeId;
      const expected = { sha256: artifact.sha256, size: artifact.size };
      const key = JSON.stringify([
        profile,
        runtimeId,
        ref.artifactId,
        expected.sha256,
        expected.size,
      ]);
      let pending = remoteDownloads.get(key);
      if (!pending) {
        pending = restoreConversationArtifactFile(
          runtimeId,
          ref.artifactId,
          expected,
        );
        remoteDownloads.set(key, pending);
        if (remoteDownloads.size > 100)
          remoteDownloads.delete(remoteDownloads.keys().next().value!);
      }
      candidate = (await pending) || undefined;
      if (!candidate) remoteDownloads.delete(key);
      else if (!(await stat(candidate).catch(() => null))?.isFile()) {
        remoteDownloads.delete(key);
        candidate =
          (await restoreConversationArtifactFile(
            runtimeId,
            ref.artifactId,
            expected,
          )) || undefined;
      }
    }
  } else if (
    !verifiedOnly &&
    typeof ref.path === "string" &&
    ref.path.length <= 32768
  ) {
    const requested = documentPath(ref.path);
    if (
      !requested ||
      !findDocumentReferences(message.content).some(
        (item) => item.path === requested,
      )
    )
      return null;
    // A remote machine can use the same username/drive letters. Its prose is not local authority.
    const runtime = listAgentRuntimes().find(
      (item) => item.id === (message.agentRuntimeId || conversation.runtimeId),
    );
    if (
      runtime
        ? runtime.location !== "local"
        : conversation.runtimeLocation !== "local"
    )
      return null;
    candidate =
      requested.startsWith("~/") || requested.startsWith("~\\")
        ? resolve(homedir(), requested.slice(2))
        : requested;
  }
  if (
    !candidate ||
    !isAbsolute(candidate) ||
    profile !== getActiveProfileNameSync()
  )
    return null;
  try {
    const path = await realpath(candidate);
    const root = projectRoot || privateWorkspaceRoot;
    if (root) {
      const rel = relative(root, path);
      if (
        !rel ||
        rel === ".." ||
        rel.startsWith("..\\") ||
        rel.startsWith("../") ||
        isAbsolute(rel)
      )
        return null;
    }
    if (projectRoot) deliveryOrigin = "project";
    const info = await stat(path);
    if (
      !info.isFile() ||
      profile !== getActiveProfileNameSync() ||
      (projectRoot && (!workspace || !isAuthorizedWorkspaceRoot(workspace)))
    )
      return null;
    return {
      name: name || basename(path),
      path,
      ...(deliveryOrigin
        ? { deliveryOrigin }
        : isAuthorizedMediaPath(path)
          ? { deliveryOrigin: "snapshot" as const }
          : {}),
      relativePath:
        relative(
          (isAuthorizedMediaPath(path) ? undefined : workspace) ||
            privateWorkspaceRoot ||
            dirname(path),
          path,
        ) || basename(path),
      size: info.size,
      image: /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path),
    };
  } catch {
    return null;
  }
}
