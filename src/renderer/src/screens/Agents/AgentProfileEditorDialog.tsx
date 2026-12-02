import { ImagePlus, Save, X } from "lucide-react";
import { useRef, useState } from "react";
import type {
  AgentRuntimeAppearance,
  AgentRuntimeDefinition,
} from "../../../../shared/agent-runtimes";
import {
  AGENT_IDENTITY_COLORS,
  TRANSPARENT_IDENTITY_COLOR,
} from "../../../../shared/profileColors";
import { AppModal, AppModalTitle } from "../../components/modal/AppModal";
import { useI18n } from "../../components/useI18n";
import { AgentAvatar } from "./AgentAvatar";

interface AgentProfileEditorDialogProps {
  runtime: AgentRuntimeDefinition;
  onClose: () => void;
  onSaved: (runtime: AgentRuntimeDefinition) => void;
}

/** Shared name/avatar editor for built-in One, local CLI and paired agents. */
export function AgentProfileEditorDialog({
  runtime,
  onClose,
  onSaved,
}: AgentProfileEditorDialogProps): React.JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState(runtime.name);
  const [color, setColor] = useState(
    runtime.color || TRANSPARENT_IDENTITY_COLOR,
  );
  const [avatar, setAvatar] = useState<string | null>(runtime.avatar ?? null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function selectAvatar(file: File | undefined): void {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      setAvatarError(t("agents.configProfileAvatarInvalid"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      if (!value) {
        setAvatarError(t("agents.configProfileAvatarInvalid"));
        return;
      }
      setAvatar(value);
      setAvatarError(null);
    };
    reader.onerror = () =>
      setAvatarError(t("agents.configProfileAvatarInvalid"));
    reader.readAsDataURL(file);
  }

  async function save(): Promise<void> {
    const displayName = name.trim();
    if (!displayName) {
      setError(t("agents.configProfileNameRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    const appearance: AgentRuntimeAppearance = {
      name: displayName,
      color,
      avatar,
    };
    try {
      onSaved(
        await window.agentsOneAPI.saveAgentRuntimeAppearance(
          runtime.id,
          appearance,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="agents-create-modal agents-profile-edit-modal"
      labelledBy="agent-profile-edit-title"
    >
      <div className="agents-create-modal-header">
        <AppModalTitle
          id="agent-profile-edit-title"
          className="agents-create-modal-title"
        >
          {t("agents.configEditProfile", { name: runtime.name })}
        </AppModalTitle>
        <button
          className="profile-modal-close"
          type="button"
          onClick={onClose}
          aria-label={t("agents.close")}
        >
          <X size={18} />
        </button>
      </div>
      <div className="agents-profile-edit-body">
        <div className="agents-profile-edit-avatar">
          <span className="agents-profile-edit-avatar-preview">
            {avatar ? (
              <img src={avatar} alt={t("agents.configProfileAvatarPreview")} />
            ) : (
              <AgentAvatar runtime={{ ...runtime, avatar: null }} size={26} />
            )}
          </span>
          <div className="agents-profile-edit-avatar-actions">
            <div className="agents-profile-edit-avatar-buttons">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => avatarInputRef.current?.click()}
              >
                <ImagePlus size={14} aria-hidden="true" />
                {t("agents.configProfileAvatarChange")}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy || !avatar}
                onClick={() => {
                  setAvatar(null);
                  setAvatarError(null);
                }}
              >
                <X size={14} aria-hidden="true" />
                {t("agents.configProfileAvatarRemove")}
              </button>
            </div>
            <small>{t("agents.configProfileAvatarHint")}</small>
            {avatarError && (
              <small role="alert" className="agents-profile-edit-avatar-error">
                {avatarError}
              </small>
            )}
          </div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            aria-label={t("agents.configProfileAvatar")}
            disabled={busy}
            onChange={(event) => {
              selectAvatar(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
        <label className="settings-field">
          <span className="settings-field-label">
            {t("agents.configProfileName")}
          </span>
          <input
            className="input"
            autoFocus
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="settings-field">
          <span className="settings-field-label">
            {t("agents.configProfileColor")}
          </span>
          <div className="agents-profile-edit-colors">
            <button
              type="button"
              aria-label={t("agents.configTransparentColor")}
              title={t("agents.configTransparentColor")}
              aria-pressed={color === TRANSPARENT_IDENTITY_COLOR}
              className={`agents-profile-edit-color is-transparent${
                color === TRANSPARENT_IDENTITY_COLOR ? " is-active" : ""
              }`}
              onClick={() => setColor(TRANSPARENT_IDENTITY_COLOR)}
            />
            {AGENT_IDENTITY_COLORS.map((profileColor) => (
              <button
                type="button"
                key={profileColor}
                aria-label={t("agents.configSelectProfileColor", {
                  color: profileColor,
                })}
                aria-pressed={color === profileColor}
                className={`agents-profile-edit-color${color === profileColor ? " is-active" : ""}`}
                style={{ background: profileColor }}
                onClick={() => setColor(profileColor)}
              />
            ))}
          </div>
        </div>
        {error && (
          <div className="agents-profile-edit-error" role="alert">
            {error}
          </div>
        )}
        <div className="agents-profile-edit-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={busy}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void save()}
            disabled={busy || !name.trim()}
          >
            {busy ? (
              <span className="agents-loading-spinner" />
            ) : (
              <Save size={15} />
            )}
            {t("agents.configSaveProfile")}
          </button>
        </div>
      </div>
    </AppModal>
  );
}
