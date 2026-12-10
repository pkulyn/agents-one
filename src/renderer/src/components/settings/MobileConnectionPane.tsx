import { useEffect, useRef, useState } from "react";
import { ChevronRight, Copy, Smartphone, RefreshCw, Link } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useI18n } from "../useI18n";
import MobileWriteRecovery from "./MobileWriteRecovery";
import type {
  MobileConnectionCommand,
  MobileConnectionInvitation,
  MobileConnectionStatus,
} from "../../../../shared/mobile-connection";

type PairingClaim = NonNullable<MobileConnectionStatus["claims"]>[number];
type WebInvitation = { url: string; expiresAt: string };

function isUnexpired(expiresAt: string, now: number): boolean {
  return Date.parse(expiresAt) > now;
}

export default function MobileConnectionPane({
  profile,
}: {
  profile?: string;
}): React.JSX.Element {
  return <ProfileMobileConnectionPane key={profile} profile={profile} />;
}

function ProfileMobileConnectionPane({
  profile,
}: {
  profile?: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const text = (key: string): string => t(`settings.mobile.${key}`);
  const [status, setStatus] = useState<MobileConnectionStatus>({
    configured: false,
  });
  const [endpoint, setEndpoint] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [androidInvitation, setAndroidInvitation] =
    useState<MobileConnectionInvitation>();
  const [webInvitation, setWebInvitation] = useState<WebInvitation>();
  const [webInviteFailed, setWebInviteFailed] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{
    invitation: MobileConnectionInvitation | WebInvitation;
    message: "copied" | "copyFailed" | "webCopyFailed";
  }>();
  const [time, setTime] = useState(Date.now());
  const [approved, setApproved] = useState<Record<string, boolean>>({});
  const [revoke, setRevoke] = useState<{ id: string; name: string }>();
  const [showRecovery, setShowRecovery] = useState(false);
  const mounted = useRef(true),
    lock = useRef(false),
    refreshing = useRef(false),
    requestSequence = useRef(0),
    generation = useRef(0),
    copySequence = useRef(0);
  function clearInvitations(): void {
    copySequence.current++;
    setAndroidInvitation(undefined);
    setWebInvitation(undefined);
    setCopyFeedback(undefined);
    setWebInviteFailed(false);
  }
  function clearWebInvitation(): void {
    copySequence.current++;
    setCopyFeedback((current) =>
      current && "url" in current.invitation ? undefined : current,
    );
    setWebInvitation(undefined);
    setWebInviteFailed(false);
  }
  async function run(
    command: MobileConnectionCommand,
    { background = false }: { background?: boolean } = {},
  ): Promise<void> {
    if (lock.current || (background && refreshing.current)) return;
    if (
      command.action === "save" ||
      (command.action === "enabled" && !command.enabled)
    )
      clearInvitations();
    if (command.action === "inviteWeb") setWebInviteFailed(false);
    if (background) refreshing.current = true;
    else {
      lock.current = true;
      setBusy(true);
    }
    const version = generation.current;
    const sequence = ++requestSequence.current;
    try {
      const result = await window.agentsOneAPI.manageMobileConnection(
        profile,
        command,
      );
      if (
        !mounted.current ||
        version !== generation.current ||
        sequence !== requestSequence.current
      )
        return;
      const next = result.status;
      setStatus(next);
      setError(
        next.connectionError ? text(`errors.${next.connectionError}`) : "",
      );
      const canPair =
        next.configured && next.owner && next.enabled && !next.connectionError;
      if (
        !canPair ||
        next.endpoint !== status.endpoint ||
        next.owner?.ownerId !== status.owner?.ownerId ||
        next.owner?.spaceId !== status.owner?.spaceId
      )
        clearInvitations();
      else if (
        next.webRemoteUrl !== status.webRemoteUrl ||
        next.webInvitationVersion !== status.webInvitationVersion
      )
        clearWebInvitation();
      if (command.action === "save") setToken("");
      if (next.endpoint) setEndpoint(next.endpoint);
      if (canPair && command.action === "invite" && result.invitation)
        setAndroidInvitation(result.invitation);
      if (
        canPair &&
        command.action === "inviteWeb" &&
        next.webRemoteUrl &&
        next.webInvitationVersion === 1
      ) {
        const invitation = result.invitation;
        const url = invitation?.invitation
          ? `${next.webRemoteUrl}#invite=${encodeURIComponent(invitation.invitation)}`
          : "";
        // The link is ASCII. QR byte mode with level M allows up to 2331 bytes.
        if (
          url &&
          url.length <= 2331 &&
          invitation &&
          isUnexpired(invitation.expiresAt, Date.now())
        ) {
          setWebInvitation({ url, expiresAt: invitation.expiresAt });
        } else {
          clearWebInvitation();
          setWebInviteFailed(true);
        }
      }
      setTime(Date.now());
      if (command.action === "approve" || command.action === "reject")
        setApproved((old) => ({ ...old, [command.id]: false }));
      if (command.action === "revoke") setRevoke(undefined);
    } catch (cause) {
      if (
        mounted.current &&
        version === generation.current &&
        sequence === requestSequence.current
      ) {
        if (command.action === "inviteWeb") {
          clearWebInvitation();
          setWebInviteFailed(true);
          return;
        }
        const code =
          String((cause as Error)?.message).match(
            /(invalid_input|scope_denied|secure_storage_unavailable|protocol_incompatible|connection_binding_conflict|invitation_expired|service_unavailable)/,
          )?.[1] || "generic";
        clearInvitations();
        setError(text(`errors.${code}`));
      }
    } finally {
      if (version === generation.current) {
        if (background) refreshing.current = false;
        else {
          lock.current = false;
          if (mounted.current) setBusy(false);
        }
      }
    }
  }
  const runLatest = useRef(run);
  useEffect(() => {
    runLatest.current = run;
  });
  useEffect(() => {
    mounted.current = true;
    const version = ++generation.current;
    lock.current = false;
    refreshing.current = false;
    void runLatest.current({ action: "status" });
    const timer = setInterval(() => {
      setTime(Date.now());
      void runLatest.current({ action: "status" }, { background: true });
    }, 5000);
    return () => {
      mounted.current = false;
      generation.current = version + 1;
      clearInterval(timer);
    };
  }, [profile]);
  const pendingClaims = status.claims?.filter(
    (claim) => claim.state === "pending" && isUnexpired(claim.expiresAt, time),
  );
  const webClaims = pendingClaims?.filter((claim) => claim.channel === "web");
  const appClaims = pendingClaims?.filter((claim) => claim.channel !== "web");
  const nextExpiry = Math.min(
    ...[
      webInvitation,
      androidInvitation,
      ...(webClaims ?? []),
      ...(status.devices ?? []).filter((device) => !device.revoked),
    ].flatMap((value) =>
      value && isUnexpired(value.expiresAt, time)
        ? [Date.parse(value.expiresAt)]
        : [],
    ),
  );
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(
      () => setTime(Date.now()),
      Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [nextExpiry, time]);
  const serviceAvailable = status.configured && !!status.owner && !error;
  const activeDevices = (status.devices ?? []).filter(
    (device) => !device.revoked && isUnexpired(device.expiresAt, time),
  );
  const serviceState = serviceAvailable
    ? "ready"
    : error || status.configured
      ? "serviceUnavailable"
      : busy
        ? "loading"
        : "serviceNotConfigured";
  const pairingUnavailable = !serviceAvailable
    ? serviceState
    : !status.enabled
      ? "disabled"
      : undefined;
  const webUnavailable =
    pairingUnavailable ??
    (!status.webRemoteUrl || status.webInvitationVersion !== 1
      ? "webUnsupported"
      : undefined);
  const webApprovalPending = !!webClaims?.length;
  const liveWebInvitation =
    !webUnavailable &&
    !webApprovalPending &&
    webInvitation &&
    isUnexpired(webInvitation.expiresAt, time)
      ? webInvitation
      : undefined;
  useEffect(() => {
    // A Web claim consumes the code. Keep the approval visible instead of
    // showing a spent QR, and mint the next code after approval or expiry.
    if (webApprovalPending) {
      setWebInvitation(undefined);
      return;
    }
    if (webUnavailable || liveWebInvitation || webInviteFailed || busy) return;
    void runLatest.current({ action: "inviteWeb" });
  }, [
    webApprovalPending,
    webUnavailable,
    liveWebInvitation,
    webInviteFailed,
    busy,
  ]);
  const androidExpired =
    androidInvitation && !isUnexpired(androidInvitation.expiresAt, time);
  async function copyInvitation(
    invitation: WebInvitation | MobileConnectionInvitation,
  ): Promise<void> {
    if (lock.current || !isUnexpired(invitation.expiresAt, Date.now())) return;
    const web = "url" in invitation;
    const version = generation.current;
    const sequence = ++copySequence.current;
    let message: NonNullable<typeof copyFeedback>["message"];
    try {
      await navigator.clipboard.writeText(
        web ? invitation.url : invitation.invitation,
      );
      message = "copied";
    } catch {
      message = web ? "webCopyFailed" : "copyFailed";
    }
    if (
      mounted.current &&
      version === generation.current &&
      sequence === copySequence.current
    )
      setCopyFeedback({ invitation, message });
  }
  function renderClaim(claim: PairingClaim): React.JSX.Element {
    const selected = status.allowedScopes || [];
    return (
      <div
        key={claim.id}
        className="settings-subsection"
        style={{ display: "grid", gap: 10 }}
      >
        <strong>{claim.deviceLabel}</strong>
        <div>
          {text("phrase")}: <code>{claim.verificationPhrase}</code>
        </div>
        {claim.channel !== "web" && (
          <span className="settings-field-hint">
            {text("expiry")}: {new Date(claim.expiresAt).toLocaleString()}
          </span>
        )}
        <label>
          <input
            type="checkbox"
            checked={!!approved[claim.id]}
            disabled={busy}
            onChange={(e) =>
              setApproved({
                ...approved,
                [claim.id]: e.target.checked,
              })
            }
          />{" "}
          {text("match")}
        </label>
        <p className="settings-field-hint">{text("pairedTasksHint")}</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn btn-primary"
            disabled={busy || !approved[claim.id] || !selected.length}
            onClick={() => {
              if (!isUnexpired(claim.expiresAt, Date.now())) return;
              void run({
                action: "approve",
                id: claim.id,
                verificationPhrase: claim.verificationPhrase,
                scopes: selected,
              });
            }}
          >
            {text("approve")}
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void run({ action: "reject", id: claim.id })}
          >
            {text("reject")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="settings-modal-pane" style={{ display: "grid", gap: 20 }}>
      <header className="mobile-connection-header">
        <div>
          <h3>
            <Smartphone size={20} aria-hidden="true" />
            {text("title")}
          </h3>
          <p className="settings-field-hint">{text("description")}</p>
        </div>
        <span
          className="mobile-connection-service"
          data-available={!!serviceAvailable}
          role="status"
        >
          {text(serviceState)}
        </span>
      </header>
      {error && (
        <div role="alert" className="settings-pane-flash">
          {error}
        </div>
      )}
      {status.configured && status.owner && (
        <div className="settings-subsection">
          <div className="mobile-connection-context">
            <label>
              <input
                type="checkbox"
                checked={!!status.enabled}
                disabled={busy || !serviceAvailable}
                onChange={(e) =>
                  void run({ action: "enabled", enabled: e.target.checked })
                }
              />
              {text("enabled")}
            </label>
          </div>
          <p className="settings-field-hint">{text("enabledHint")}</p>
          {!status.taskChannelReady && (
            <p className="settings-field-hint">{text("taskPending")}</p>
          )}
        </div>
      )}
      {serviceAvailable && status.enabled && !!appClaims?.length && (
        <section aria-label={text("pending")}>
          <h4>{text("pending")}</h4>
          {appClaims.map(renderClaim)}
        </section>
      )}
      <section className="mobile-connection-web" aria-label={text("webTitle")}>
        <p className="settings-field-hint">{text("webHint")}</p>
        {webUnavailable ? (
          <p className="settings-field-hint">{text(webUnavailable)}</p>
        ) : (
          <>
            {liveWebInvitation && (
              <QRCodeSVG
                className="mobile-connection-qr"
                role="img"
                aria-label={text("webQrLabel")}
                value={liveWebInvitation.url}
                size={224}
                marginSize={4}
                level="M"
              />
            )}
            {(liveWebInvitation || webInviteFailed) && !webApprovalPending && (
              <div className="mobile-connection-web-actions">
                {liveWebInvitation && (
                  <button
                    type="button"
                    className="btn"
                    aria-disabled={busy}
                    onClick={() => void copyInvitation(liveWebInvitation)}
                  >
                    <Copy size={14} aria-hidden="true" />
                    {text("webCopy")}
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  aria-disabled={busy}
                  onClick={() => {
                    if (!busy) void run({ action: "inviteWeb" });
                  }}
                >
                  {text(liveWebInvitation ? "webRegenerate" : "webRetry")}
                </button>
              </div>
            )}
            {!webApprovalPending && (
              <div role="status" className="settings-field-hint">
                {webInviteFailed
                  ? text("webInviteFailed")
                  : liveWebInvitation
                    ? copyFeedback?.invitation === liveWebInvitation &&
                      text(copyFeedback.message)
                    : text("webPreparing")}
              </div>
            )}
          </>
        )}
        {serviceAvailable && status.enabled && !!webClaims?.length && (
          <section
            className="mobile-connection-web-claims"
            aria-label={text("webPending")}
          >
            <h5>{text("webPending")}</h5>
            {webClaims.map(renderClaim)}
          </section>
        )}
      </section>
      <details className="mobile-connection-android">
        <summary>
          <span>
            <Smartphone size={16} aria-hidden="true" />
            {text("androidTitle")}
          </span>
          <span>
            {text("androidOpen")} <ChevronRight size={16} aria-hidden="true" />
          </span>
        </summary>
        {pairingUnavailable ? (
          <p className="settings-field-hint">{text(pairingUnavailable)}</p>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void run({ action: "invite" })}
            >
              {text("invite")}
            </button>
            {androidInvitation && (
              <div className="settings-subsection">
                <strong>{text("invitation")}</strong>
                <p style={{ overflowWrap: "anywhere", userSelect: "text" }}>
                  {androidExpired
                    ? text("expired")
                    : androidInvitation.invitation}
                </p>
                <p className="settings-field-hint">
                  {text("expiry")}:{" "}
                  {new Date(androidInvitation.expiresAt).toLocaleString()}
                </p>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || androidExpired}
                  onClick={() => void copyInvitation(androidInvitation)}
                >
                  {text(
                    copyFeedback?.invitation === androidInvitation &&
                      copyFeedback.message === "copied"
                      ? "copied"
                      : "copy",
                  )}
                </button>
                {copyFeedback?.invitation === androidInvitation &&
                  copyFeedback.message === "copyFailed" && (
                    <p className="settings-field-hint" role="status">
                      {text("copyFailed")}
                    </p>
                  )}
                <p className="settings-field-hint">{text("instructions")}</p>
              </div>
            )}
          </>
        )}
      </details>
      {status.configured && status.owner && (
        <>
          <details className="mobile-connection-setup">
            <summary>{text("devices")}</summary>
            {!activeDevices.length && (
              <p className="settings-field-hint">{text("noDevices")}</p>
            )}
            {activeDevices.map((device) => (
              <div key={device.deviceId} className="settings-subsection">
                <strong>{device.deviceLabel}</strong>
                <span style={{ marginLeft: 8 }}>{text("active")}</span>
                <p className="settings-field-hint">
                  {device.scopes
                    .map((scope) => text(`scopes.${scope.replace(":", "_")}`))
                    .join(" · ")}
                </p>
                <p className="settings-field-hint">
                  {text("expiry")}:{" "}
                  {new Date(device.expiresAt).toLocaleString()}
                  <br />
                  {text("lastSeen")}:{" "}
                  {new Date(device.lastSeenAt).toLocaleString()}
                </p>
                <button
                  className="btn"
                  disabled={busy || !!error}
                  onClick={() =>
                    setRevoke({
                      id: device.deviceId,
                      name: device.deviceLabel,
                    })
                  }
                >
                  {text("revoke")}
                </button>
              </div>
            ))}
          </details>
          {revoke && (
            <div
              role="alertdialog"
              aria-label={text("revoke")}
              className="settings-subsection"
            >
              <p>{t("settings.mobile.revokeConfirm", { name: revoke.name })}</p>
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void run({ action: "revoke", id: revoke.id })}
              >
                {text("confirm")}
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => setRevoke(undefined)}
              >
                {text("cancel")}
              </button>
            </div>
          )}
        </>
      )}
      <details className="mobile-connection-setup" open={!status.configured}>
        <summary>{text("connectionSetup")}</summary>
        <div className="settings-field">
          <label className="settings-field-label" htmlFor="mobile-endpoint">
            {text("endpoint")}
          </label>
          <input
            id="mobile-endpoint"
            className="input"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://connect.example.com"
            disabled={busy || status.configured}
          />
        </div>
        <div className="settings-field">
          <label className="settings-field-label" htmlFor="mobile-token">
            {text("token")}
          </label>
          <input
            id="mobile-token"
            className="input"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            disabled={busy}
          />
          <p className="settings-field-hint">{text("setup")}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            className="btn btn-primary"
            disabled={busy || !endpoint.trim() || !token.trim()}
            onClick={() =>
              void run({ action: "save", endpoint, managementToken: token })
            }
          >
            <Link size={14} />
            {text("save")}
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void run({ action: "status" })}
          >
            <RefreshCw size={14} />
            {text("refresh")}
          </button>
          {busy && <span role="status">{text("loading")}</span>}
        </div>
      </details>
      <details onToggle={(event) => setShowRecovery(event.currentTarget.open)}>
        <summary>{text("advancedRecovery")}</summary>
        {showRecovery && <MobileWriteRecovery profile={profile} />}
      </details>
    </div>
  );
}
