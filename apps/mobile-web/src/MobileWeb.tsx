import { RefreshCw, ShieldCheck } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { takeInvitation } from "./invitation";
import {
  browserSession,
  codeOf,
  isActive,
  MobileWebError,
  type Session,
} from "./mobile-api";
import { errorText } from "./feedback";
import { clearPendingReceipt } from "./useOperations";
import { refreshOutcome, useVisibleRefresh } from "./useVisibleRefresh";
import { Workspace } from "./Workspace";
import { ComputerPlatform, Wordmark } from "./ComputerIdentity";
import { aliasKey, PreferencesProvider, usePreferences } from "./preferences";

export function MobileWeb({
  invitation,
}: {
  invitation?: string;
}): React.JSX.Element {
  return (
    <PreferencesProvider>
      <MobileSession invitation={invitation} />
    </PreferencesProvider>
  );
}

function MobileSession({
  invitation,
}: {
  invitation?: string;
}): React.JSX.Element {
  const { t } = usePreferences();
  const [aliasDraft, setAliasDraft] = useState<{
    binding: string;
    name: string;
  }>();
  const [firstAlias, setFirstAlias] = useState<typeof aliasDraft>();
  const [invite, setInvite] = useState(invitation);
  const [session, setSession] = useState<Session>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [bindingChanged, setBindingChanged] = useState(false);
  const generation = useRef(0);
  const writing = useRef(false);
  const binding = useRef<string>(undefined);
  const receiveLink = useEffectEvent(() => {
    const next = takeInvitation(window.location, window.history);
    if (
      !next ||
      writing.current ||
      signingOut ||
      bindingChanged ||
      (session && ["active", "pending", "approved"].includes(session.state))
    )
      return;
    setInvite(next);
    setProblem(undefined);
  });
  useEffect(() => {
    const changed = (): void => receiveLink();
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const apply = (view: Session): void => {
    if (isActive(session) && !isActive(view))
      clearPendingReceipt(session.receiptScope);
    if (isActive(view)) {
      const next = JSON.stringify([
        view.owner.ownerId,
        view.owner.spaceId,
        view.csrfToken,
      ]);
      if (binding.current && binding.current !== next) setBindingChanged(true);
      binding.current ??= next;
    }
    if (["pending", "approved", "active"].includes(view.state))
      setInvite(undefined);
    setSession(view);
  };
  const check = useVisibleRefresh(!signingOut, 8_000, async (signal) => {
    if (writing.current) return;
    const version = generation.current;
    try {
      const view = await browserSession.read(signal);
      if (!signal.aborted && version === generation.current) {
        apply(view);
        if (["pending", "approved", "active"].includes(view.state))
          setProblem(undefined);
        if (view.state === "pending") return "approval_pending";
      }
    } catch (error) {
      if (!signal.aborted && version === generation.current) {
        if (error instanceof MobileWebError && error.status === 401)
          apply({ state: "expired" });
        const code = codeOf(error);
        setProblem(code);
        return refreshOutcome(error);
      }
    }
  });
  const onUnauthorized = useCallback(() => check(), [check]);

  async function write(action: "pair" | "complete" | "logout"): Promise<void> {
    if (writing.current) return;
    if (action === "pair" ? !invite : !session?.csrfToken) return;
    writing.current = true;
    generation.current++;
    setBusy(true);
    setProblem(undefined);
    try {
      if (action === "pair") {
        setInvite(undefined);
        setAliasDraft(undefined);
        setFirstAlias(undefined);
        const pairing = await browserSession.pair(invite!);
        binding.current = undefined;
        apply(pairing);
      } else if (action === "complete") {
        const view = await browserSession.complete(session!.csrfToken!);
        if (
          isActive(view) &&
          aliasDraft?.name.trim() &&
          aliasDraft.binding === aliasKey(view.owner)
        )
          setFirstAlias(aliasDraft);
        setAliasDraft(undefined);
        apply(view);
      } else {
        setSigningOut(true);
        setFirstAlias(undefined);
        await browserSession.logout(session!.csrfToken!);
        binding.current = undefined;
        setBindingChanged(false);
        setSigningOut(false);
        apply({ state: "unpaired" });
      }
    } catch (error) {
      const view =
        action === "logout"
          ? await browserSession.read().catch(() => undefined)
          : undefined;
      if (view && (view.state === "expired" || view.state === "unpaired")) {
        binding.current = undefined;
        setBindingChanged(false);
        setSigningOut(false);
        apply(view);
      } else {
        setProblem(codeOf(error));
      }
    } finally {
      writing.current = false;
      setBusy(false);
      if (action !== "logout") check();
    }
  }

  if (isActive(session) && !signingOut && !bindingChanged) {
    return (
      <Workspace
        session={session}
        firstAlias={firstAlias}
        consumeFirstAlias={() => setFirstAlias(undefined)}
        onUnauthorized={onUnauthorized}
        onLogout={() => void write("logout")}
      />
    );
  }

  const pairing = session?.state === "pending" || session?.state === "approved";
  const invitedOwner = pairing ? session.owner : undefined;
  const invitedBinding = invitedOwner ? aliasKey(invitedOwner) : undefined;
  return (
    <main className="entry">
      <header className="app-bar">
        <Wordmark />
      </header>
      <section className="panel entry-card" aria-labelledby="entry-title">
        <p className="eyebrow">{t("Mobile workspace")}</p>
        <h1 id="entry-title">
          {t(
            signingOut
              ? "Signing out"
              : bindingChanged
                ? "Connection changed"
                : "Connect to your computer",
          )}
        </h1>
        {signingOut ? (
          <p>
            {t(
              "Signing out of this browser does not stop tasks on the computer.",
            )}
          </p>
        ) : bindingChanged ? (
          <p>{t(errorText("binding_changed"))}</p>
        ) : pairing ? (
          <>
            {invitedOwner && invitedBinding && (
              <div className="invited-computer">
                <div className="device-identity">
                  <ComputerPlatform platform={invitedOwner.platform} />
                  <strong>{invitedOwner.label}</strong>
                </div>
                <label className="alias-field">
                  <span>{t("Computer name (optional)")}</span>
                  <input
                    maxLength={32}
                    autoComplete="off"
                    disabled={busy}
                    aria-label={t("Computer name (optional)")}
                    value={
                      aliasDraft?.binding === invitedBinding
                        ? aliasDraft.name
                        : ""
                    }
                    onChange={(event) =>
                      setAliasDraft({
                        binding: invitedBinding,
                        name: event.target.value,
                      })
                    }
                  />
                  <span className="quiet">
                    {t("Leave blank to use the computer’s original name.")}
                  </span>
                </label>
              </div>
            )}
            <p>
              {t(
                session.state === "pending"
                  ? "On the desktop, approve this browser only if the verification phrase matches."
                  : "The desktop approved this browser. Finish connecting to open your tasks.",
              )}
            </p>
            {session.verificationPhrase && (
              <div className="phrase" aria-label={t("Verification phrase")}>
                {session.verificationPhrase}
              </div>
            )}
          </>
        ) : !session ? (
          <p>{t("Checking this browser’s connection…")}</p>
        ) : invite ? (
          <p>
            {t(
              "Use this invitation to ask the desktop to authorize this browser.",
            )}
          </p>
        ) : (
          <p>
            {session.state === "expired"
              ? `${t("The browser session or invitation expired.")} `
              : session.state === "rejected"
                ? `${t("The desktop declined the request.")} `
                : ""}
            {t(
              "Scan a new QR code or open a new link from Mobile connection on your desktop.",
            )}
          </p>
        )}
        {problem && (
          <p className="notice" role="alert">
            {t(errorText(problem))}
          </p>
        )}
        <div className="actions">
          {signingOut ? (
            <button disabled={busy} onClick={() => void write("logout")}>
              {t(busy ? "Signing out…" : "Retry sign out")}
            </button>
          ) : (
            !bindingChanged && (
              <>
                {session?.state === "approved" && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void write("complete")}
                  >
                    <ShieldCheck aria-hidden="true" /> {t("Open workspace")}
                  </button>
                )}
                {invite && session && !pairing && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void write("pair")}
                  >
                    {t("Request approval")}
                  </button>
                )}
                <button className="secondary" disabled={busy} onClick={check}>
                  <RefreshCw aria-hidden="true" /> {t("Check connection")}
                </button>
              </>
            )
          )}
        </div>
      </section>
      <p className="quiet entry-note">
        {t("Tasks run on your computer, not in this browser.")}
      </p>
    </main>
  );
}
