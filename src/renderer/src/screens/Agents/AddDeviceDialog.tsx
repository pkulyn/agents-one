import {
  ChevronDown,
  Cloud,
  KeyRound,
  Link2,
  LoaderCircle,
  ShieldCheck,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ConnectPairingPreview } from "../../../../shared/agents-one-connect";
import type { AgentRuntimeDraft } from "../../../../shared/agent-runtimes";
import { AppModal, AppModalTitle } from "../../components/modal/AppModal";
import { useI18n } from "../../components/useI18n";
import { runtimeTemplate } from "../../components/settings/AgentRuntimesPane";

type PairingMode = "connect" | "ssh";

interface AddDeviceDialogProps {
  open: boolean;
  onClose: () => void;
  onPaired: () => void;
}

const DEFAULT_CONNECT_ENDPOINT = "https://connect.agentsone.cn";

function normalizePairingCode(value: string): string {
  const linked = value
    .trim()
    .match(/(?:^|[^A-Za-z0-9])([A-Za-z2-9]{10})(?:$|[^A-Za-z0-9])/);
  if (linked) return linked[1].toUpperCase();
  return value.replace(/[\s-]/g, "").toUpperCase();
}

function isPairingCode(value: string): boolean {
  return /^[A-Z2-9]{10}$/.test(value);
}

/**
 * The device pairing dialog mirrors the approved design: Connect is the only
 * executable path; SSH reverse tunnel is shown for parity but explicitly
 * unavailable because its transport was removed from the product.
 */
export function AddDeviceDialog({
  open,
  onClose,
  onPaired,
}: AddDeviceDialogProps): React.JSX.Element {
  const { t } = useI18n();
  const [mode, setMode] = useState<PairingMode>("connect");
  const [code, setCode] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Empty means "use the application's configured Connect endpoint"; a value
  // is only sent when the user explicitly overrides it.
  const [connectEndpoint, setConnectEndpoint] = useState("");
  const [preview, setPreview] = useState<ConnectPairingPreview | undefined>();
  const [deviceName, setDeviceName] = useState("");
  const [busy, setBusy] = useState<"preview" | "confirm" | null>(null);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!open) {
      setMode("connect");
      setCode("");
      setAdvancedOpen(false);
      setConnectEndpoint("");
      setPreview(undefined);
      setDeviceName("");
      setBusy(null);
      setError(undefined);
    }
  }, [open]);

  const runtimeDescriptors = useMemo(
    () => preview?.runtimes || [],
    [preview?.runtimes],
  );

  const previewDevice = async (): Promise<void> => {
    const normalized = normalizePairingCode(code);
    if (!isPairingCode(normalized)) {
      setError(t("agents.addDevice.invalidCode"));
      return;
    }
    setBusy("preview");
    setError(undefined);
    try {
      const result =
        await window.agentsOneAPI.previewAgentsOneConnectPairingCode(
          normalized,
          undefined,
          connectEndpoint.trim() || undefined,
        );
      setPreview(result);
      setDeviceName(result.displayName || "");
    } catch (previewError) {
      setError(
        previewError instanceof Error
          ? previewError.message
          : t("agents.addDevice.previewFailed"),
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmPairing = async (): Promise<void> => {
    if (!preview) return;
    const primary = runtimeDescriptors.find(
      (runtime) => runtime.runtimeId === preview.runtimeId,
    );
    const base = runtimeTemplate("hermes", {}, undefined, "remote", t);
    const draft: AgentRuntimeDraft = {
      ...base,
      id: preview.runtimeId,
      name: deviceName.trim() || preview.displayName || "WinPC",
      kind: primary?.kind || base.kind,
      ...(primary?.adapterId ? { adapterId: primary.adapterId } : {}),
      ...(primary?.adapterVersion
        ? { adapterVersion: primary.adapterVersion }
        : {}),
      config: {
        ...base.config,
        endpoint: connectEndpoint.trim() || undefined,
        timeoutMs: base.config.timeoutMs,
      },
    };
    setBusy("confirm");
    setError(undefined);
    try {
      await window.agentsOneAPI.completeAgentsOneConnectPairingPreview(
        preview.sessionId,
        draft,
      );
      onPaired();
      onClose();
    } catch (pairError) {
      setError(
        pairError instanceof Error
          ? pairError.message
          : t("agents.addDevice.pairFailed"),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <AppModal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      className="agent-add-device-modal"
      labelledBy="agent-add-device-title"
    >
      <button
        type="button"
        className="agent-add-device-close"
        aria-label={t("agents.addDevice.close")}
        onClick={onClose}
      >
        <X size={15} />
      </button>
      <AppModalTitle
        id="agent-add-device-title"
        className="agent-add-device-title"
      >
        {t("agents.addDevice.title")}
      </AppModalTitle>
      <p className="agent-add-device-description">
        {t("agents.addDevice.description")}
      </p>

      <div className="agent-add-device-modes" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "connect"}
          className={`agent-add-device-mode${mode === "connect" ? " is-active" : ""}`}
          onClick={() => {
            setMode("connect");
            setError(undefined);
          }}
        >
          <Cloud size={15} aria-hidden="true" />
          <span>
            <strong>{t("agents.addDevice.connect")}</strong>
            <small>{t("agents.addDevice.connectHint")}</small>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "ssh"}
          className={`agent-add-device-mode${mode === "ssh" ? " is-active" : ""}`}
          onClick={() => {
            setMode("ssh");
            setPreview(undefined);
            setError(undefined);
          }}
        >
          <Terminal size={15} aria-hidden="true" />
          <span>
            <strong>{t("agents.addDevice.ssh")}</strong>
            <small>{t("agents.addDevice.sshHint")}</small>
          </span>
        </button>
      </div>

      {mode === "connect" ? (
        <div key="connect" className="agent-add-device-form">
          <label className="agent-add-device-field">
            <span>{t("agents.addDevice.codeLabel")}</span>
            <span className="agent-add-device-code">
              <Link2 size={14} aria-hidden="true" />
              <input
                value={code}
                placeholder={t("agents.addDevice.codePlaceholder")}
                onChange={(event) => {
                  setCode(event.target.value);
                  setPreview(undefined);
                }}
                disabled={busy !== null}
              />
            </span>
          </label>
          <div className="agent-add-device-note">
            <ShieldCheck size={14} aria-hidden="true" />
            <p>{t("agents.addDevice.connectNote")}</p>
          </div>
          <button
            type="button"
            className="agent-add-device-advanced"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((value) => !value)}
          >
            {t("agents.addDevice.advanced")}
            <ChevronDown size={12} className={advancedOpen ? "is-open" : ""} />
          </button>
          {advancedOpen ? (
            <label className="agent-add-device-field">
              <span>{t("agents.addDevice.connectEndpoint")}</span>
              <input
                value={connectEndpoint}
                placeholder={DEFAULT_CONNECT_ENDPOINT}
                onChange={(event) => setConnectEndpoint(event.target.value)}
                disabled={busy !== null}
              />
            </label>
          ) : null}
        </div>
      ) : (
        <div key="ssh" className="agent-add-device-form">
          <div className="agent-add-device-ssh-grid">
            <label className="agent-add-device-field">
              <span>{t("agents.addDevice.server")}</span>
              <input placeholder="relay.example.com" disabled />
            </label>
            <label className="agent-add-device-field agent-add-device-port">
              <span>{t("agents.addDevice.port")}</span>
              <input value="22" readOnly disabled />
            </label>
          </div>
          <label className="agent-add-device-field">
            <span>{t("agents.addDevice.user")}</span>
            <input placeholder="agents-one-relay" disabled />
          </label>
          <label className="agent-add-device-field">
            <span>{t("agents.addDevice.privateKey")}</span>
            <span className="agent-add-device-key">
              <KeyRound size={14} aria-hidden="true" />
              <span>{t("agents.addDevice.privateKeyPlaceholder")}</span>
              <button type="button" disabled>
                {t("agents.addDevice.chooseFile")}
              </button>
            </span>
          </label>
          <label className="agent-add-device-field">
            <span>{t("agents.addDevice.sshCodeLabel")}</span>
            <input
              placeholder={t("agents.addDevice.codeVerifyPlaceholder")}
              disabled
            />
          </label>
          <div className="agent-add-device-warning">
            <TriangleAlert size={14} aria-hidden="true" />
            <p>{t("agents.addDevice.sshUnavailable")}</p>
          </div>
        </div>
      )}

      {preview ? (
        <div className="agent-add-device-preview" role="status">
          <div>
            <Cloud size={15} aria-hidden="true" />
            <strong>
              {preview.displayName || t("agents.addDevice.remoteDevice")}
            </strong>
            <span>{t("agents.addDevice.previewReady")}</span>
          </div>
          {runtimeDescriptors.length ? (
            <ul>
              {runtimeDescriptors.map((runtime) => (
                <li key={runtime.runtimeId}>
                  <span>{runtime.displayName || runtime.runtimeId}</span>
                  <small>{runtime.kind}</small>
                </li>
              ))}
            </ul>
          ) : null}
          {preview.deviceFingerprint ? (
            <p className="agent-add-device-fingerprint">
              {preview.deviceFingerprint}
            </p>
          ) : null}
          <label className="agent-add-device-field">
            <span>{t("agents.addDevice.deviceName")}</span>
            <input
              value={deviceName}
              onChange={(event) => setDeviceName(event.target.value)}
              disabled={busy !== null}
            />
          </label>
        </div>
      ) : (
        <div className="agent-add-device-preview-copy">
          <h3>{t("agents.addDevice.previewTitle")}</h3>
          <p>{t("agents.addDevice.previewDescription")}</p>
        </div>
      )}

      {error ? (
        <p className="agent-add-device-error" role="alert">
          {error}
        </p>
      ) : null}

      <footer className="agent-add-device-footer">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onClose}
          disabled={busy !== null}
        >
          {t("agents.addDevice.cancel")}
        </button>
        {preview ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void confirmPairing()}
            disabled={busy !== null || !deviceName.trim()}
          >
            {busy === "confirm" ? (
              <LoaderCircle size={14} className="settings-spin" />
            ) : (
              <Link2 size={14} />
            )}
            {t("agents.addDevice.confirm")}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void previewDevice()}
            disabled={
              busy !== null ||
              mode === "ssh" ||
              !isPairingCode(normalizePairingCode(code))
            }
          >
            {busy === "preview" ? (
              <LoaderCircle size={14} className="settings-spin" />
            ) : (
              <Link2 size={14} />
            )}
            {mode === "ssh"
              ? t("agents.addDevice.sshPreview")
              : t("agents.addDevice.preview")}
          </button>
        )}
      </footer>
    </AppModal>
  );
}
