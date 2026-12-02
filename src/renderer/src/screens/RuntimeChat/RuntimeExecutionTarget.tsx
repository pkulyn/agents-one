import {
  ChevronDown,
  Cloud,
  Folder,
  History,
  KeyRound,
  Monitor,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  deriveAgentRuntimeConnectionProfile,
  type AgentRuntimeDefinition,
  type AgentRuntimeHealthState,
} from "../../../../shared/agent-runtimes";
import { useI18n } from "../../components/useI18n";
import { OfficeFileHistoryDialog } from "./OfficeFileHistoryDialog";

interface RuntimeExecutionTargetProps {
  runtime: AgentRuntimeDefinition;
  workspace?: string | null;
  workspaceAvailable?: boolean;
  healthState?: AgentRuntimeHealthState;
  onOpenAgentManager?: () => void;
}

const HEALTH_LABEL_KEY: Record<AgentRuntimeHealthState, string> = {
  healthy: "runtimeChat.executionTarget.healthHealthy",
  degraded: "runtimeChat.executionTarget.healthDegraded",
  unreachable: "runtimeChat.executionTarget.healthUnreachable",
  unsupported: "runtimeChat.executionTarget.healthUnsupported",
  unknown: "runtimeChat.executionTarget.healthUnknown",
};

/**
 * Read-only execution-path summary for a remote task. It deliberately reports
 * where the selected Runtime runs and where its project bytes live; it does not
 * claim that a not-yet-negotiated Office bridge or command capability exists.
 */
export function RuntimeExecutionTarget({
  runtime,
  workspace,
  workspaceAvailable,
  healthState: liveHealthState,
  onOpenAgentManager,
}: RuntimeExecutionTargetProps): React.JSX.Element | null {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [fileHistoryOpen, setFileHistoryOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);

  const remote = runtime.location === "remote";
  const connectionProfile = deriveAgentRuntimeConnectionProfile(runtime);
  const connectionLabel = !remote
    ? runtime.kind === "one"
      ? t("runtimeChat.executionTarget.builtinExecution")
      : t("runtimeChat.executionTarget.localExecution")
    : connectionProfile === "managed-connect"
      ? t("runtimeChat.executionTarget.managedConnect")
      : connectionProfile === "self-hosted-gateway"
        ? t("runtimeChat.executionTarget.selfHostedGateway")
        : t("runtimeChat.executionTarget.remoteRuntimeHost");
  const healthState = liveHealthState || runtime.lastProbe?.state || "unknown";
  const healthLabel = t(HEALTH_LABEL_KEY[healthState]);
  const workspaceAccess = remote
    ? (workspaceAvailable ??
      (runtime.capabilitySnapshot?.workspaceAccess === true ||
        Boolean(runtime.capabilitySnapshot?.officeWorkspace)))
    : true;
  const workspaceLabel = workspace?.trim()
    ? remote
      ? t("runtimeChat.executionTarget.localWorkspace", { workspace })
      : workspace
    : t("runtimeChat.executionTarget.noWorkspace");
  const usageLimits = runtime.capabilitySnapshot?.usageLimits;
  const nativeAuth = runtime.capabilitySnapshot?.nativeAuth;
  const nativeAuthLabel = nativeAuth
    ? nativeAuth.state === "authenticated"
      ? t("runtimeChat.executionTarget.nativeAuthAuthenticated")
      : nativeAuth.state === "unauthenticated"
        ? t("runtimeChat.executionTarget.nativeAuthUnauthenticated")
        : t("runtimeChat.executionTarget.nativeAuthUnknown")
    : t("runtimeChat.executionTarget.nativeAuthUnknown");
  const connectTokenLabel = runtime.needsReauthorization
    ? t("runtimeChat.executionTarget.connectTokenNeedsReauth")
    : runtime.authRef
      ? t("runtimeChat.executionTarget.connectTokenConfigured")
      : t("runtimeChat.executionTarget.connectTokenMissing");
  const resetLabel = (value: string): string => {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  };

  return (
    <>
      <span className="runtime-execution-target" ref={rootRef}>
        <button
          type="button"
          className="chat-model-trigger runtime-chat-model-trigger runtime-execution-target-trigger"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t("runtimeChat.executionTarget.manage")}
          title={t("runtimeChat.executionTarget.manage")}
          onClick={() => setOpen((value) => !value)}
        >
          {remote ? (
            <Cloud size={14} aria-hidden="true" />
          ) : (
            <Monitor size={14} aria-hidden="true" />
          )}
          <span className="chat-model-name" title={runtime.name}>
            {remote
              ? runtime.name
              : runtime.kind === "one"
                ? t("runtimeChat.executionTarget.builtinExecution")
                : t("runtimeChat.executionTarget.localExecution")}
          </span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
        {open ? (
          <div
            className="runtime-execution-target-menu"
            role="menu"
            aria-label={t("runtimeChat.executionTarget.menuTitle")}
          >
            <strong className="runtime-execution-target-heading">
              {t("runtimeChat.executionTarget.menuTitle")}
            </strong>
            <div className="runtime-execution-target-row">
              {remote ? (
                <Cloud size={15} aria-hidden="true" />
              ) : (
                <Monitor size={15} aria-hidden="true" />
              )}
              <span>
                <small>
                  {t("runtimeChat.executionTarget.executionDevice")}
                </small>
                <strong>{connectionLabel}</strong>
              </span>
            </div>
            <div className="runtime-execution-target-row">
              <Folder size={15} aria-hidden="true" />
              <span>
                <small>
                  {t("runtimeChat.executionTarget.workspaceDevice")}
                </small>
                <strong>{workspaceLabel}</strong>
                {remote && workspace?.trim() && workspaceAccess ? (
                  <small>
                    {t("runtimeChat.executionTarget.localWorkspaceGrant")}
                  </small>
                ) : null}
              </span>
            </div>
            {remote ? (
              <>
                <div className="runtime-execution-target-row">
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>
                    <small>{t("runtimeChat.executionTarget.health")}</small>
                    <strong>{healthLabel}</strong>
                  </span>
                </div>
                <div className="runtime-execution-target-row">
                  <KeyRound size={15} aria-hidden="true" />
                  <span>
                    <small>{t("runtimeChat.executionTarget.nativeAuth")}</small>
                    <strong>{nativeAuthLabel}</strong>
                    {nativeAuth?.detail ? (
                      <small>{nativeAuth.detail}</small>
                    ) : null}
                  </span>
                </div>
                <div className="runtime-execution-target-row">
                  <KeyRound size={15} aria-hidden="true" />
                  <span>
                    <small>
                      {t("runtimeChat.executionTarget.connectToken")}
                    </small>
                    <strong>{connectTokenLabel}</strong>
                  </span>
                </div>
              </>
            ) : null}
            {!workspaceAccess ? (
              <p className="runtime-execution-target-note">
                {t("runtimeChat.executionTarget.workspaceUnavailable")}
              </p>
            ) : null}
            {usageLimits ? (
              <div className="runtime-execution-target-usage">
                <small>{t("runtimeChat.executionTarget.usage")}</small>
                {usageLimits.windows.length ? (
                  usageLimits.windows.map((window) => (
                    <div
                      className="runtime-execution-target-usage-row"
                      key={window.id}
                    >
                      <span>{window.label}</span>
                      <strong>{Math.round(window.usedPercent)}%</strong>
                      {window.resetsAt ? (
                        <small>
                          {t("runtimeChat.executionTarget.usageResets", {
                            time: resetLabel(window.resetsAt),
                          })}
                        </small>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <small>
                    {usageLimits.unavailable?.message ||
                      t("runtimeChat.executionTarget.usageUnavailable")}
                  </small>
                )}
              </div>
            ) : null}
            {remote && workspace?.trim() ? (
              <button
                type="button"
                className="runtime-execution-target-manage"
                onClick={() => {
                  setOpen(false);
                  setFileHistoryOpen(true);
                }}
              >
                <History size={14} aria-hidden="true" />
                {t("runtimeChat.executionTarget.fileHistoryOpen")}
              </button>
            ) : null}
            {onOpenAgentManager ? (
              <button
                type="button"
                className="runtime-execution-target-manage"
                onClick={() => {
                  setOpen(false);
                  onOpenAgentManager();
                }}
              >
                {t("runtimeChat.executionTarget.agent")} · {runtime.name}
              </button>
            ) : null}
          </div>
        ) : null}
      </span>
      {fileHistoryOpen && workspace?.trim() ? (
        <OfficeFileHistoryDialog
          workspace={workspace}
          onClose={() => setFileHistoryOpen(false)}
        />
      ) : null}
    </>
  );
}
