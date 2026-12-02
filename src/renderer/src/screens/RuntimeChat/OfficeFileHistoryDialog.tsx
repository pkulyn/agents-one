import { RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { OfficeWorkspaceFileSnapshot } from "../../../../shared/office-workspace";
import { useI18n } from "../../components/useI18n";

interface OfficeFileHistoryDialogProps {
  workspace: string;
  onClose: () => void;
}

/**
 * Local file-history entry for the Office project. It only lists snapshots the
 * Office file service captured before a remote write/delete and asks for an
 * explicit confirmation before restoring one.
 */
export function OfficeFileHistoryDialog({
  workspace,
  onClose,
}: OfficeFileHistoryDialogProps): React.JSX.Element {
  const { t } = useI18n();
  const [snapshots, setSnapshots] = useState<OfficeWorkspaceFileSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string>();
  const [message, setMessage] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshots(
        await window.agentsOneAPI.listOfficeWorkspaceSnapshots(workspace, 50),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const rollback = async (
    snapshot: OfficeWorkspaceFileSnapshot,
  ): Promise<void> => {
    if (
      !window.confirm(
        t("runtimeChat.executionTarget.fileHistoryConfirm", {
          path: snapshot.path,
        }),
      )
    )
      return;
    setBusyId(snapshot.id);
    setMessage(undefined);
    try {
      await window.agentsOneAPI.rollbackOfficeWorkspaceSnapshot(
        workspace,
        snapshot.id,
        snapshot.afterSha256,
      );
      setMessage(
        t("runtimeChat.executionTarget.fileHistoryRestored", {
          path: snapshot.path,
        }),
      );
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <div className="runtime-file-history-backdrop">
      <div
        className="runtime-file-history"
        role="dialog"
        aria-modal="true"
        aria-label={t("runtimeChat.executionTarget.fileHistoryTitle")}
      >
        <header>
          <div>
            <strong>{t("runtimeChat.executionTarget.fileHistoryTitle")}</strong>
            <small>{t("runtimeChat.executionTarget.fileHistoryHint")}</small>
          </div>
          <button
            type="button"
            aria-label={t("runtimeChat.executionTarget.fileHistoryClose")}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        {loading ? (
          <p>{t("runtimeChat.executionTarget.fileHistoryLoading")}</p>
        ) : snapshots.length === 0 ? (
          <p>{t("runtimeChat.executionTarget.fileHistoryEmpty")}</p>
        ) : (
          <ul>
            {snapshots.map((snapshot) => (
              <li key={snapshot.id}>
                <div>
                  <strong>{snapshot.path}</strong>
                  <small>
                    {t(
                      `runtimeChat.executionTarget.fileHistoryOperation.${snapshot.operation}`,
                    )}{" "}
                    · {new Date(snapshot.createdAt).toLocaleString()} ·{" "}
                    {snapshot.afterSha256
                      ? `sha ${snapshot.afterSha256.slice(0, 8)}`
                      : t("runtimeChat.executionTarget.fileHistoryDeleted")}
                  </small>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void rollback(snapshot)}
                >
                  <RotateCcw size={14} />
                  {busyId === snapshot.id
                    ? t("runtimeChat.executionTarget.fileHistoryRestoring")
                    : t("runtimeChat.executionTarget.fileHistoryRestore")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {message ? (
          <p className="runtime-file-history-message">{message}</p>
        ) : null}
      </div>
    </div>
  );
}
