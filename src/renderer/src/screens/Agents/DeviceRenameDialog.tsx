import { LoaderCircle, Save, X } from "lucide-react";
import { useState } from "react";
import { AppModal, AppModalTitle } from "../../components/modal/AppModal";
import { useI18n } from "../../components/useI18n";

interface DeviceRenameDialogProps {
  deviceId: string;
  displayName: string;
  onClose: () => void;
  onSaved: (displayName: string) => void;
}

/** Rename a paired device without touching pairing, tokens or Runtimes. */
export function DeviceRenameDialog({
  deviceId,
  displayName,
  onClose,
  onSaved,
}: DeviceRenameDialogProps): React.JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState(displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const save = async (): Promise<void> => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t("agents.agentWorkspace.deviceNameRequired"));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await window.agentsOneAPI.renameConnectDevice(deviceId, trimmed);
      onSaved(trimmed);
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : t("agents.agentWorkspace.deviceRenameFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="agent-device-rename-modal"
      labelledBy="agent-device-rename-title"
    >
      <div className="agent-device-rename-heading">
        <AppModalTitle id="agent-device-rename-title">
          {t("agents.agentWorkspace.renameDevice")}
        </AppModalTitle>
        <button
          type="button"
          className="profile-modal-close"
          aria-label={t("agents.close")}
          onClick={onClose}
          disabled={busy}
        >
          <X size={18} />
        </button>
      </div>
      <p>{t("agents.agentWorkspace.renameDeviceHint")}</p>
      <label className="agent-device-rename-field">
        <span>{t("agents.agentWorkspace.deviceName")}</span>
        <input
          autoFocus
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={busy}
        />
      </label>
      {error ? (
        <p className="agent-device-rename-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="agent-device-rename-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onClose}
          disabled={busy}
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void save()}
          disabled={busy || !name.trim()}
        >
          {busy ? (
            <LoaderCircle size={14} className="settings-spin" />
          ) : (
            <Save size={14} />
          )}
          {t("agents.agentWorkspace.saveDeviceName")}
        </button>
      </div>
    </AppModal>
  );
}
