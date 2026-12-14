import { Download, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { Attachment } from "../../../shared/attachments";
import { useLightboxClose } from "../hooks/useLightboxClose";
import { FileTypeIcon } from "./FileTypeIcon";
import { useI18n } from "./useI18n";

interface AttachmentChipProps {
  attachment: Attachment;
  // When provided, renders a remove button.  Used in the composer strip.
  onRemove?: () => void;
  // When provided, the image is clickable to preview at full size.
  onPreview?: (att: Attachment) => void;
}

export function AttachmentChip({
  attachment,
  onRemove,
  onPreview,
}: AttachmentChipProps): React.JSX.Element {
  const { t } = useI18n();
  const [zoomed, setZoomed] = useState(false);
  useLightboxClose(zoomed, () => setZoomed(false));
  const isImage = attachment.kind === "image";
  const localFilePath =
    attachment.kind === "path-ref" ? attachment.path : undefined;
  const runtimeArtifact = attachment.runtimeArtifact;
  const showImageMenu = (event: React.MouseEvent): void => {
    if (!isImage || !attachment.dataUrl) return;
    event.preventDefault();
    window.agentsOneAPI.showMediaMenu(attachment.dataUrl, attachment.name, {
      open: t("chat.media.open"),
      saveAs: t("chat.media.saveAs"),
    });
  };
  const previewImage = (): void => {
    if (!isImage || !attachment.dataUrl) return;
    onPreview?.(attachment);
    setZoomed(true);
  };
  const showFileMenu = (event: React.MouseEvent): void => {
    if (!localFilePath) return;
    event.preventDefault();
    window.agentsOneAPI.showFileMenu(localFilePath, {
      open: t("chat.fileMenu.open"),
      copyPath: t("chat.fileMenu.copyPath"),
      copyContent: t("chat.fileMenu.copyContent"),
      reveal: t("chat.fileMenu.reveal"),
    });
  };

  // When the renderer compressed the image down to fit the gateway's
  // request-body cap (#405), surface the size delta in the tooltip so the
  // user knows quality changed and isn't surprised by a "compressed"
  // version appearing in the chat transcript.
  const sizeTooltip =
    localFilePath ||
    (attachment.originalSize && attachment.originalSize > attachment.size
      ? `${attachment.name} (${formatSize(attachment.originalSize)} -> ${formatSize(attachment.size)}, ${t("chat.attachmentCompressed")})`
      : `${attachment.name} (${formatSize(attachment.size)})`);

  const tooltip = [
    sizeTooltip,
    runtimeArtifact?.sourceMachine,
    runtimeArtifact?.sourcePath,
    runtimeArtifact?.sha256 ? `SHA-256: ${runtimeArtifact.sha256}` : undefined,
  ]
    .filter(Boolean)
    .join("\n");

  const media =
    isImage && attachment.dataUrl ? (
      <img className="attachment-chip-thumb" src={attachment.dataUrl} alt="" />
    ) : (
      <span className="attachment-chip-icon" aria-hidden="true">
        <FileTypeIcon name={attachment.name} mime={attachment.mime} size={24} />
      </span>
    );
  const name = <span className="attachment-chip-name">{attachment.name}</span>;
  const body =
    isImage && attachment.dataUrl ? (
      <button
        type="button"
        className="attachment-chip-body attachment-chip-body--action"
        onClick={previewImage}
        onContextMenu={showImageMenu}
        aria-label={attachment.name}
      >
        {media}
        {name}
      </button>
    ) : localFilePath || runtimeArtifact ? (
      <button
        type="button"
        className="attachment-chip-body attachment-chip-body--action"
        onClick={() =>
          runtimeArtifact
            ? window.agentsOneAPI.openAgentRuntimeArtifact(
                runtimeArtifact.runId,
                runtimeArtifact.artifactId,
              )
            : window.agentsOneAPI.openFileInEditor(localFilePath!)
        }
        {...(localFilePath ? { onContextMenu: showFileMenu } : {})}
      >
        {media}
        {name}
      </button>
    ) : (
      <div className="attachment-chip-body">
        {media}
        {name}
      </div>
    );

  return (
    <>
      <div
        className={`attachment-chip attachment-chip-${attachment.kind}`}
        title={tooltip}
      >
        {body}
        {onRemove && (
          <button
            type="button"
            className="attachment-chip-remove"
            onClick={onRemove}
            aria-label={`${t("chat.removeAttachment")}：${attachment.name}`}
          >
            <X size={12} />
          </button>
        )}
      </div>
      {/* Portal to <body> — same containment escape as MediaImage: chat
          rows' `content-visibility: auto` traps an inline fixed backdrop. */}
      {zoomed &&
        isImage &&
        attachment.dataUrl &&
        createPortal(
          <div
            className="chat-image-preview-backdrop"
            role="dialog"
            aria-modal="true"
            onClick={() => setZoomed(false)}
          >
            <img
              className="chat-image-preview-image"
              src={attachment.dataUrl}
              alt={attachment.name}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={showImageMenu}
            />
            <div
              className="chat-image-preview-actions"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                className="chat-image-preview-btn"
                onClick={() =>
                  window.agentsOneAPI.saveMediaFile(
                    attachment.dataUrl!,
                    attachment.name,
                  )
                }
              >
                <Download size={14} />
                {t("chat.media.saveImage")}
              </button>
              <button
                className="chat-image-preview-btn"
                onClick={() => setZoomed(false)}
                aria-label={t("chat.media.close")}
              >
                <X size={14} />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
