import { useState, useEffect, useCallback } from "react";
import { Plus } from "../../assets/icons";
import {
  ArrowLeft,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  UserRound,
  Brain,
  Puzzle,
  Sparkles,
  X,
  Pencil,
} from "lucide-react";
import { AppModal, AppModalTitle } from "../../components/modal/AppModal";
import { useI18n } from "../../components/useI18n";
import AgentRuntimesPane from "../../components/settings/AgentRuntimesPane";
import OneAgentConfigurationPane, {
  type OneAgentConfigSection,
} from "../../components/settings/OneAgentConfigurationPane";
import { OneAgentGlyph } from "../../components/AgentTypeGlyphs";
import {
  NO_AGENT_RUNTIME_CAPABILITIES,
  type AgentRuntimeDefinition,
  type AgentRuntimeDeviceList,
  type AgentRuntimeProbe,
} from "../../../../shared/agent-runtimes";
import { AgentWorkspaceView } from "./AgentWorkspaceView";
import { AddDeviceDialog } from "./AddDeviceDialog";
import { AgentProfileEditorDialog } from "./AgentProfileEditorDialog";
import { LocalAgentManagementView } from "./LocalAgentManagementView";

interface AgentsProps {
  onChatWithRuntime?: (runtime: AgentRuntimeDefinition) => void;
}

function Agents({ onChatWithRuntime }: AgentsProps): React.JSX.Element {
  const { t } = useI18n();
  type AgentsPage = "workspace" | "one" | "local";
  const [page, setPage] = useState<AgentsPage>("workspace");
  const [localRuntimeId, setLocalRuntimeId] = useState<string | null>(null);
  const [localNew, setLocalNew] = useState(false);
  const [addDeviceOpen, setAddDeviceOpen] = useState(false);
  const [selectedConfigRuntimeId, setSelectedConfigRuntimeId] = useState<
    string | null
  >(null);
  const [activeConfigSection, setActiveConfigSection] =
    useState<OneAgentConfigSection>("model");
  const [profileTarget, setProfileTarget] =
    useState<AgentRuntimeDefinition | null>(null);
  const [credentialStates, setCredentialStates] = useState<
    Record<string, boolean>
  >({});
  const [credentialStatesLoaded, setCredentialStatesLoaded] = useState(false);
  const [runtimes, setRuntimes] = useState<AgentRuntimeDefinition[]>([]);
  const [runtimesLoaded, setRuntimesLoaded] = useState(false);
  const [runtimeProbes, setRuntimeProbes] = useState<
    Record<string, AgentRuntimeProbe>
  >({});
  const [runtimeProbeLoading, setRuntimeProbeLoading] = useState(false);
  const [connectDevices, setConnectDevices] =
    useState<AgentRuntimeDeviceList | null>(null);
  const [connectDevicesLoading, setConnectDevicesLoading] = useState(false);
  const [connectDeviceError, setConnectDeviceError] = useState<string>();
  const [revokingDeviceId, setRevokingDeviceId] = useState<string>();
  const [managerTarget, setManagerTarget] = useState<{
    mode: "new" | "manage";
    runtimeId?: string;
    pairDevice?: boolean;
  } | null>(null);
  const loadRuntimes = useCallback(async (): Promise<void> => {
    if (!window.agentsOneAPI.listAgentRuntimes) {
      setRuntimesLoaded(true);
      return;
    }
    setRuntimeProbeLoading(true);
    try {
      setRuntimes(await window.agentsOneAPI.listAgentRuntimes());
      setRuntimesLoaded(true);
    } catch {
      setRuntimes([]);
      setRuntimeProbeLoading(false);
      setRuntimesLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadRuntimes();
  }, [loadRuntimes]);

  const loadConnectDevices = useCallback(async (): Promise<void> => {
    if (!window.agentsOneAPI.listConnectDevices) return;
    setConnectDevicesLoading(true);
    setConnectDeviceError(undefined);
    try {
      setConnectDevices(await window.agentsOneAPI.listConnectDevices());
    } catch (error) {
      setConnectDeviceError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setConnectDevicesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (page !== "workspace") return;
    void loadConnectDevices();
  }, [page, loadConnectDevices]);

  const revokeConnectDevice = async (deviceId: string): Promise<void> => {
    if (
      !window.confirm(
        t("agents.deviceRevokeConfirm", {
          device: deviceId,
        }),
      )
    )
      return;
    setRevokingDeviceId(deviceId);
    setConnectDeviceError(undefined);
    try {
      await window.agentsOneAPI.revokeConnectDevice(deviceId);
      await Promise.all([loadConnectDevices(), loadRuntimes()]);
    } catch (error) {
      setConnectDeviceError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setRevokingDeviceId(undefined);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const enabledRuntimes = runtimes.filter(
      (runtime) =>
        runtime.enabled &&
        runtime.kind !== "one" &&
        runtime.kind !== "web-agent",
    );
    if (page !== "workspace") {
      setRuntimeProbeLoading(false);
      return;
    }
    if (enabledRuntimes.length === 0) {
      setRuntimeProbeLoading(false);
      return;
    }
    setRuntimeProbeLoading(true);
    void Promise.all(
      enabledRuntimes.map(async (runtime) => {
        try {
          return [
            runtime.id,
            await window.agentsOneAPI.probeAgentRuntime(runtime.id),
          ] as const;
        } catch (error) {
          return [
            runtime.id,
            {
              runtimeId: runtime.id,
              state: "unknown",
              capabilities: NO_AGENT_RUNTIME_CAPABILITIES,
              checkedAt: Date.now(),
              message:
                error instanceof Error && error.message.trim()
                  ? error.message
                  : t("agents.healthCheckFailed"),
            },
          ] as const;
        }
      }),
    )
      .then((results) => {
        if (cancelled) return;
        setRuntimeProbes(
          Object.fromEntries(
            results.filter(
              (result): result is readonly [string, AgentRuntimeProbe] =>
                result !== null,
            ),
          ),
        );
      })
      .finally(() => {
        if (!cancelled) setRuntimeProbeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, runtimes, t]);

  const configurableRuntimes = runtimes.filter(
    (runtime) => runtime.kind === "one",
  );
  const selectedConfigRuntime =
    configurableRuntimes.find(
      (runtime) => runtime.id === selectedConfigRuntimeId,
    ) || configurableRuntimes[0];

  useEffect(() => {
    let cancelled = false;
    const oneRuntimes = runtimes.filter((runtime) => runtime.kind === "one");
    setCredentialStatesLoaded(false);
    if (!window.agentsOneAPI.getAgentRuntimeCredentialStatus) {
      setCredentialStates({});
      setCredentialStatesLoaded(true);
      return;
    }
    void Promise.all(
      oneRuntimes.map(async (runtime) => {
        try {
          const status =
            await window.agentsOneAPI.getAgentRuntimeCredentialStatus(
              runtime.id,
            );
          return [runtime.id, status.configured] as const;
        } catch {
          return [runtime.id, false] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setCredentialStates(Object.fromEntries(entries));
      setCredentialStatesLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [runtimes]);

  function notifyRuntimeChanged(): void {
    void loadRuntimes();
    window.dispatchEvent(
      new CustomEvent("agents-one:runtime-appearance-changed"),
    );
  }

  const isExtensionSection =
    activeConfigSection === "plugins" || activeConfigSection === "mcp";

  const localRuntime = localRuntimeId
    ? runtimes.find((runtime) => runtime.id === localRuntimeId)
    : undefined;

  return (
    <div className="agents-container agents-manager-container">
      {page === "workspace" ? (
        <header className="agents-manager-heading">
          <div className="agents-manager-heading-copy">
            <h2 className="agents-title">{t("agents.managerTitle")}</h2>
            <p>{t("agents.managerDescription")}</p>
          </div>
          <div className="agents-manager-heading-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                void loadRuntimes();
                void loadConnectDevices();
              }}
              disabled={runtimeProbeLoading}
            >
              <RefreshCw
                size={14}
                className={runtimeProbeLoading ? "settings-spin" : ""}
              />
              {t("agents.agentWorkspace.refresh")}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setAddDeviceOpen(true)}
            >
              <Plus size={14} />
              {t("agents.agentWorkspace.addDevice")}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setLocalNew(true);
                setLocalRuntimeId(null);
                setPage("local");
              }}
            >
              <Plus size={14} />
              {t("agents.agentWorkspace.addLocalAgent")}
            </button>
          </div>
        </header>
      ) : page === "one" ? (
        <header className="agents-manager-heading agent-one-heading">
          <div className="agent-local-title">
            <button
              type="button"
              className="agent-local-back"
              aria-label={t("agents.agentWorkspace.backToWorkspace")}
              onClick={() => setPage("workspace")}
            >
              <ArrowLeft size={16} />
            </button>
            <span className="agents-runtime-icon one">
              <OneAgentGlyph size={24} />
            </span>
            <div>
              <h2>{selectedConfigRuntime?.name || "One"}</h2>
              <p>{t("agents.agentWorkspace.oneBuiltinSubtitle")}</p>
            </div>
          </div>
        </header>
      ) : null}

      {page === "one" ? (
        <section id="agents-configuration-panel" className="agents-config-view">
          <div className="agents-config-layout">
            <aside className="agents-config-sidebar">
              <div className="agents-config-runtime-list">
                {configurableRuntimes.length ? (
                  configurableRuntimes.map((runtime) => {
                    const isSelected =
                      (selectedConfigRuntime?.id || null) === runtime.id;
                    const configured = Boolean(
                      runtime.config.endpoint?.trim() &&
                      runtime.config.model?.trim() &&
                      credentialStates[runtime.id],
                    );
                    return (
                      <div
                        className="agents-config-runtime-row"
                        key={runtime.id}
                      >
                        <button
                          type="button"
                          className={`agents-config-runtime${isSelected ? " is-active" : ""}`}
                          aria-pressed={isSelected}
                          onClick={() => setSelectedConfigRuntimeId(runtime.id)}
                        >
                          <span className="agents-config-runtime-icon">
                            {runtime.avatar ? (
                              <img src={runtime.avatar} alt="" />
                            ) : (
                              <OneAgentGlyph size={19} />
                            )}
                          </span>
                          <span className="agents-config-runtime-copy">
                            <strong>{runtime.name}</strong>
                            <small
                              className={`agents-config-runtime-state${configured ? " is-ready" : " is-pending"}`}
                            >
                              {!credentialStatesLoaded &&
                              runtime.config.endpoint?.trim() &&
                              runtime.config.model?.trim()
                                ? t("agents.configCheckingCredential")
                                : configured
                                  ? t("agents.configAgentReady")
                                  : t("agents.configAgentNeedsSetup")}
                            </small>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="agents-config-profile-edit"
                          aria-label={t("agents.configEditProfile", {
                            name: runtime.name,
                          })}
                          onClick={() => setProfileTarget(runtime)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <p className="agents-config-empty-list">
                    {!runtimesLoaded
                      ? t("agents.configLoading")
                      : t("agents.configEmptyList")}
                  </p>
                )}
              </div>
              <div className="agents-config-nav-heading">
                {t("agents.configSectionsTitle")}
              </div>
              <nav
                className="agents-config-sections"
                aria-label={t("agents.configSectionsTitle")}
              >
                <button
                  type="button"
                  className={activeConfigSection === "model" ? "is-active" : ""}
                  onClick={() => setActiveConfigSection("model")}
                >
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  <span className="agents-config-section-copy">
                    <span>{t("agents.configModelSettings")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={
                    activeConfigSection === "personality" ? "is-active" : ""
                  }
                  onClick={() => setActiveConfigSection("personality")}
                >
                  <UserRound size={15} aria-hidden="true" />
                  <span className="agents-config-section-copy">
                    <span>{t("agents.configPersonalization")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={
                    activeConfigSection === "memory" ? "is-active" : ""
                  }
                  onClick={() => setActiveConfigSection("memory")}
                >
                  <Brain size={15} aria-hidden="true" />
                  <span className="agents-config-section-copy">
                    <span>{t("agents.configMemory")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={
                    activeConfigSection === "skills" ? "is-active" : ""
                  }
                  onClick={() => setActiveConfigSection("skills")}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span className="agents-config-section-copy">
                    <span>{t("agents.configSkills")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={isExtensionSection ? "is-active" : ""}
                  onClick={() => setActiveConfigSection("plugins")}
                >
                  <Puzzle size={15} aria-hidden="true" />
                  <span className="agents-config-section-copy">
                    <span>{t("agents.configExtensions")}</span>
                  </span>
                </button>
              </nav>
              <div className="agents-config-sidebar-note">
                {t("agents.configIndependenceHint")}
              </div>
            </aside>
            <div className="agents-config-editor">
              {selectedConfigRuntime ? (
                <OneAgentConfigurationPane
                  key={`one-config:${selectedConfigRuntime.id}`}
                  runtime={selectedConfigRuntime}
                  section={activeConfigSection}
                  onChanged={notifyRuntimeChanged}
                  onSectionChange={setActiveConfigSection}
                />
              ) : !runtimesLoaded ? (
                <div className="agents-config-state">
                  <span className="agents-loading-spinner" />
                  {t("agents.configLoading")}
                </div>
              ) : (
                <div className="agents-config-state agents-config-state--empty">
                  <span className="agents-manager-mode-icon agents-manager-mode-icon--config">
                    <Settings2 size={21} aria-hidden="true" />
                  </span>
                  <strong>{t("agents.configEmptyTitle")}</strong>
                  <p>{t("agents.configEmptyDescription")}</p>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setManagerTarget({ mode: "new" })}
                  >
                    <Plus size={14} />
                    {t("agents.configEmptyAction")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      ) : page === "local" ? (
        <LocalAgentManagementView
          runtime={localNew ? undefined : localRuntime}
          probe={localRuntime ? runtimeProbes[localRuntime.id] : undefined}
          onBack={() => {
            setPage("workspace");
            setLocalNew(false);
          }}
          onChanged={notifyRuntimeChanged}
          onSaved={(saved) => {
            setLocalRuntimeId(saved.id);
            setLocalNew(false);
          }}
        />
      ) : (
        <section className="agents-access-view">
          <AgentWorkspaceView
            runtimes={runtimes}
            probes={runtimeProbes}
            devices={connectDevices}
            devicesLoading={connectDevicesLoading}
            deviceError={connectDeviceError}
            revokingDeviceId={revokingDeviceId}
            onOpenOne={(runtimeId) => {
              setSelectedConfigRuntimeId(runtimeId);
              setPage("one");
            }}
            onOpenLocalAgent={(runtimeId) => {
              setLocalRuntimeId(runtimeId);
              setLocalNew(false);
              setPage("local");
            }}
            onEditAppearance={(runtime) => setProfileTarget(runtime)}
            onManageRuntime={(runtimeId) =>
              setManagerTarget({ mode: "manage", runtimeId })
            }
            onChat={(runtime) => onChatWithRuntime?.(runtime)}
            onRevokeDevice={(deviceId) => void revokeConnectDevice(deviceId)}
            onDeviceRenamed={() => void loadConnectDevices()}
          />
        </section>
      )}

      <AppModal
        open={Boolean(managerTarget)}
        onOpenChange={(open) => {
          if (!open) setManagerTarget(null);
        }}
        className="agents-runtime-manager-modal"
        labelledBy="runtime-manager-title"
      >
        <div className="agents-create-modal-header">
          <AppModalTitle
            id="runtime-manager-title"
            className="agents-create-modal-title"
          >
            {managerTarget?.mode === "new"
              ? managerTarget.pairDevice
                ? t("agents.devicesPair")
                : t("agents.addAgent")
              : t("agents.manageAgent")}
          </AppModalTitle>
          <button
            className="profile-modal-close"
            type="button"
            onClick={() => setManagerTarget(null)}
            aria-label={t("agents.close")}
          >
            <X size={18} />
          </button>
        </div>
        {managerTarget && (
          <div className="agents-runtime-manager-body">
            <AgentRuntimesPane
              key={`${managerTarget.mode}:${managerTarget.runtimeId || "new"}:${managerTarget.pairDevice ? "pair" : "default"}`}
              embedded
              startNew={managerTarget.mode === "new"}
              pairDevice={managerTarget.pairDevice === true}
              hideRemoteType={
                managerTarget.mode === "new" && !managerTarget.pairDevice
              }
              initialRuntimeId={managerTarget.runtimeId}
              onCancel={() => setManagerTarget(null)}
              onChanged={() => {
                notifyRuntimeChanged();
              }}
            />
          </div>
        )}
      </AppModal>

      {profileTarget && (
        <AgentProfileEditorDialog
          runtime={profileTarget}
          onClose={() => setProfileTarget(null)}
          onSaved={(saved) => {
            setProfileTarget(null);
            void loadRuntimes();
            window.dispatchEvent(
              new CustomEvent("agents-one:runtime-appearance-changed"),
            );
            if (selectedConfigRuntimeId === saved.id) {
              setSelectedConfigRuntimeId(saved.id);
            }
          }}
        />
      )}
      <AddDeviceDialog
        open={addDeviceOpen}
        onClose={() => setAddDeviceOpen(false)}
        onPaired={() => {
          void loadRuntimes();
          void loadConnectDevices();
        }}
      />
    </div>
  );
}

export default Agents;
