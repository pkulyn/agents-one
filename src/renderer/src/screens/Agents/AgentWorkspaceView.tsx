import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  GripVertical,
  KeyRound,
  MessageSquare,
  MonitorSmartphone,
  Pencil,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentRuntimeDeviceList,
  AgentRuntimeDefinition,
  AgentRuntimeProbe,
} from "../../../../shared/agent-runtimes";
import type { RuntimeModelOption } from "../../../../shared/runtime-commands";
import { useI18n } from "../../components/useI18n";
import { AgentAvatar } from "./AgentAvatar";
import { DeviceRenameDialog } from "./DeviceRenameDialog";
import {
  orderRuntimeModels,
  readRuntimeModelPreferences,
  saveRuntimeModelPreferences,
  type RuntimeModelPreferences,
} from "./runtimeModelPreferences";

interface AgentWorkspaceViewProps {
  runtimes: AgentRuntimeDefinition[];
  probes: Record<string, AgentRuntimeProbe>;
  devices: AgentRuntimeDeviceList | null;
  devicesLoading: boolean;
  deviceError?: string;
  revokingDeviceId?: string;
  onOpenOne: (runtimeId: string) => void;
  onOpenLocalAgent: (runtimeId: string) => void;
  onEditAppearance: (runtime: AgentRuntimeDefinition) => void;
  onManageRuntime: (runtimeId: string) => void;
  onChat: (runtime: AgentRuntimeDefinition) => void;
  onRevokeDevice: (deviceId: string) => void;
  onDeviceRenamed: () => void;
}

const KIND_LABEL: Record<string, string> = {
  one: "One",
  pi: "Pi Agent",
  codex: "Codex",
  "claude-code": "Claude Code",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  hermes: "Hermes",
  "web-agent": "Web Agent",
};

const EMPTY_PREFERENCES: RuntimeModelPreferences = { order: [], disabled: [] };

const REMOTE_KIND_ORDER = [
  "pi",
  "codex",
  "claude-code",
  "opencode",
  "antigravity",
  "hermes",
];

function kindLabel(kind: string): string {
  return KIND_LABEL[kind] || kind;
}

/**
 * Master-detail agent workspace for remote devices. Local One and local CLI
 * agents are navigation rows with their own full pages; only paired-device
 * agents stay in the right-hand detail.
 */
export function AgentWorkspaceView({
  runtimes,
  probes,
  devices,
  devicesLoading,
  deviceError,
  revokingDeviceId,
  onOpenOne,
  onOpenLocalAgent,
  onEditAppearance,
  onManageRuntime,
  onChat,
  onRevokeDevice,
  onDeviceRenamed,
}: AgentWorkspaceViewProps): React.JSX.Element {
  const { t } = useI18n();
  const [appVersion, setAppVersion] = useState("");
  useEffect(() => {
    let cancelled = false;
    void window.agentsOneAPI
      ?.getAppVersion?.()
      .then((value) => {
        if (!cancelled) setAppVersion(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const versionFor = (runtime: AgentRuntimeDefinition): string =>
    runtime.kind === "one"
      ? appVersion
      : probes[runtime.id]?.nativeVersion?.trim() || "";
  const visibleRuntimes = useMemo(
    () => runtimes.filter((runtime) => runtime.kind !== "web-agent"),
    [runtimes],
  );
  const localRuntimes = useMemo(
    () =>
      visibleRuntimes
        .filter((runtime) => runtime.location === "local")
        .sort((left, right) => {
          if (left.kind === "one") return -1;
          if (right.kind === "one") return 1;
          return left.name.localeCompare(right.name);
        }),
    [visibleRuntimes],
  );
  const remoteRuntimes = useMemo(() => {
    const order = (kind: string): number => {
      const index = REMOTE_KIND_ORDER.indexOf(kind);
      return index < 0 ? REMOTE_KIND_ORDER.length : index;
    };
    return visibleRuntimes
      .filter((runtime) => runtime.location === "remote")
      .sort(
        (left, right) =>
          order(left.kind) - order(right.kind) ||
          left.name.localeCompare(right.name),
      );
  }, [visibleRuntimes]);
  const remoteGroups = useMemo(() => {
    const groups = new Map<
      string,
      { deviceId: string; runtimes: AgentRuntimeDefinition[] }
    >();
    for (const runtime of remoteRuntimes) {
      const deviceId = runtime.config.connect?.deviceId || "__legacy__";
      const group = groups.get(deviceId) || { deviceId, runtimes: [] };
      group.runtimes.push(runtime);
      groups.set(deviceId, group);
    }
    return [...groups.values()];
  }, [remoteRuntimes]);

  const deviceFor = (
    deviceId: string,
  ): AgentRuntimeDeviceList["devices"][number] | undefined =>
    devices?.devices.find((device) => device.deviceId === deviceId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renameDeviceOpen, setRenameDeviceOpen] = useState(false);
  const selected = selectedId
    ? remoteRuntimes.find((runtime) => runtime.id === selectedId) ||
      remoteRuntimes[0]
    : remoteRuntimes[0];
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selected?.id]);

  const [models, setModels] = useState<RuntimeModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | undefined>();
  const [modelReloadToken, setModelReloadToken] = useState(0);
  const [draggingModelId, setDraggingModelId] = useState<string | null>(null);
  const [modelPreferences, setModelPreferences] =
    useState<RuntimeModelPreferences>(EMPTY_PREFERENCES);

  useEffect(() => {
    if (!selected) {
      setModels([]);
      setModelsError(undefined);
      setModelsLoading(false);
      setModelPreferences(EMPTY_PREFERENCES);
      return;
    }
    let cancelled = false;
    setModels([]);
    setModelsError(undefined);
    setModelsLoading(true);
    setModelPreferences(readRuntimeModelPreferences(selected));
    const listModels = window.agentsOneAPI?.listAgentRuntimeModels;
    if (!listModels) {
      setModelsError(t("agents.agentWorkspace.modelsError"));
      setModelsLoading(false);
      return;
    }
    void (async () => {
      // The paired Host can still be finishing its gateway startup when the
      // workspace first selects an agent. Retry once before declaring the
      // catalogue unavailable.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const catalogue = await listModels(selected.id);
          if (cancelled) return;
          if (catalogue.length || attempt === 1) {
            setModels(catalogue);
            setModelsError(undefined);
            return;
          }
        } catch (error) {
          if (cancelled) return;
          if (attempt === 1) {
            setModelsError(
              error instanceof Error
                ? error.message
                : t("agents.agentWorkspace.modelsError"),
            );
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (cancelled) return;
      }
    })().finally(() => {
      if (!cancelled) setModelsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selected, modelReloadToken, t]);

  const orderedModels = useMemo(
    () => orderRuntimeModels(models, modelPreferences),
    [models, modelPreferences],
  );
  const disabledModels = useMemo(
    () => new Set(modelPreferences.disabled),
    [modelPreferences.disabled],
  );
  const enabledModelCount = orderedModels.filter(
    (model) => !disabledModels.has(model.id),
  ).length;
  const currentModel = selected?.config.model?.trim();

  const persistModelPreferences = (next: RuntimeModelPreferences): void => {
    setModelPreferences(next);
    if (selected) saveRuntimeModelPreferences(selected, next);
  };

  const toggleModel = (modelId: string): void => {
    const disabled = new Set(modelPreferences.disabled);
    if (disabled.has(modelId)) {
      disabled.delete(modelId);
    } else {
      if (enabledModelCount <= 1) return;
      disabled.add(modelId);
    }
    persistModelPreferences({
      order: orderedModels.map((model) => model.id),
      disabled: [...disabled],
    });
  };

  const moveModel = (modelId: string, offset: number): void => {
    const index = orderedModels.findIndex((model) => model.id === modelId);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= orderedModels.length) return;
    const next = [...orderedModels];
    [next[index], next[target]] = [next[target], next[index]];
    persistModelPreferences({
      order: next.map((model) => model.id),
      disabled: modelPreferences.disabled,
    });
  };

  const dropModel = (targetId: string): void => {
    if (!draggingModelId || draggingModelId === targetId) {
      setDraggingModelId(null);
      return;
    }
    const next = [...orderedModels];
    const from = next.findIndex((model) => model.id === draggingModelId);
    const to = next.findIndex((model) => model.id === targetId);
    if (from < 0 || to < 0) {
      setDraggingModelId(null);
      return;
    }
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    persistModelPreferences({
      order: next.map((model) => model.id),
      disabled: modelPreferences.disabled,
    });
    setDraggingModelId(null);
  };

  const health = (runtime: AgentRuntimeDefinition): string => {
    if (!runtime.enabled) return "disabled";
    if (runtime.kind === "one") return "healthy";
    return probes[runtime.id]?.state || "unknown";
  };
  const statusLabel = (runtime: AgentRuntimeDefinition): string => {
    const state = health(runtime);
    if (state === "disabled") return t("agents.agentWorkspace.statusDisabled");
    if (state === "healthy") return t("agents.agentWorkspace.statusCallable");
    if (state === "degraded") return t("agents.agentWorkspace.statusPartial");
    if (state === "unreachable")
      return t("agents.agentWorkspace.statusOffline");
    if (state === "unsupported")
      return t("agents.agentWorkspace.statusUnsupported");
    if (probes[runtime.id]?.message)
      return t("agents.agentWorkspace.statusError");
    return t("agents.agentWorkspace.statusUnknown");
  };
  const statusClass = (runtime: AgentRuntimeDefinition): string => {
    const state = health(runtime);
    return state === "healthy"
      ? "is-callable"
      : state === "degraded"
        ? "is-partial"
        : state === "unreachable"
          ? "is-offline"
          : "is-unknown";
  };
  const deviceLabel = (runtime: AgentRuntimeDefinition): string => {
    if (runtime.location === "local")
      return t("agents.agentWorkspace.thisComputer");
    const deviceId = runtime.config.connect?.deviceId;
    return (
      (deviceId && deviceFor(deviceId)?.displayName) ||
      deviceId?.replace(/^device_/, "").slice(0, 12) ||
      t("agents.agentWorkspace.remoteDevice")
    );
  };
  const selectedDevice = selected?.config.connect?.deviceId
    ? deviceFor(selected.config.connect.deviceId)
    : undefined;
  const selectedHealth = selected ? health(selected) : "unknown";
  // The live probe result is fresher than the Runtime record returned by the
  // previous list read. Use it first so a successful refresh cannot leave the
  // status badge green while the capability list still shows the failed probe.
  const selectedCapabilities = selected
    ? (probes[selected.id]?.capabilities ?? selected.capabilitySnapshot)
    : undefined;
  const selectedOffice = selectedCapabilities?.officeWorkspace;
  const selectedOperations = selectedOffice?.operations || [];
  const selectedUsage = selectedCapabilities?.usageLimits;
  const selectedNativeAuth = selectedCapabilities?.nativeAuth;

  const renderLocalProvider = (
    runtime: AgentRuntimeDefinition,
  ): React.JSX.Element => {
    const isOne = runtime.kind === "one";
    return (
      <button
        type="button"
        className="agent-workspace-provider is-navigable"
        key={runtime.id}
        onClick={() =>
          isOne ? onOpenOne(runtime.id) : onOpenLocalAgent(runtime.id)
        }
      >
        <span className={`agents-runtime-icon ${runtime.kind}`}>
          <AgentAvatar runtime={runtime} size={20} />
        </span>
        <span className="agent-workspace-provider-copy">
          <strong>{runtime.name}</strong>
          <small>
            {isOne
              ? t("agents.agentWorkspace.builtinAgent")
              : t("agents.agentWorkspace.localAgent")}
            {versionFor(runtime) ? ` · v${versionFor(runtime)}` : ""}
          </small>
        </span>
        <span className={`agent-workspace-status ${statusClass(runtime)}`}>
          {statusLabel(runtime)}
        </span>
        <ChevronRight
          size={13}
          aria-hidden="true"
          className="agent-workspace-provider-chevron"
        />
      </button>
    );
  };

  const renderRemoteProvider = (
    runtime: AgentRuntimeDefinition,
  ): React.JSX.Element => {
    const probeMessage =
      health(runtime) === "healthy" ? undefined : probes[runtime.id]?.message;
    return (
      <button
        type="button"
        className={`agent-workspace-provider${
          runtime.id === selected?.id ? " is-selected" : ""
        }`}
        key={runtime.id}
        title={probeMessage}
        onClick={() => setSelectedId(runtime.id)}
      >
        <span className={`agents-runtime-icon ${runtime.kind}`}>
          <AgentAvatar runtime={runtime} size={20} />
        </span>
        <span className="agent-workspace-provider-copy">
          <strong>{runtime.name}</strong>
          <small>
            {versionFor(runtime) ? `v${versionFor(runtime)} · ` : ""}
            {runtime.capabilitySnapshot?.nativeAuth?.state === "authenticated"
              ? t("agents.agentWorkspace.authConfigured")
              : t("agents.agentWorkspace.authUnknown")}
          </small>
        </span>
        <span className={`agent-workspace-status ${statusClass(runtime)}`}>
          {statusLabel(runtime)}
        </span>
      </button>
    );
  };

  const modelsHint = selected
    ? selected.location === "remote"
      ? t("agents.agentWorkspace.modelsHintRemote", {
          device: deviceLabel(selected),
        })
      : t("agents.agentWorkspace.modelsHintLocal")
    : "";
  const modelsUnavailableHint =
    selected?.location === "remote"
      ? t("agents.agentWorkspace.modelsUnavailableRemote")
      : t("agents.agentWorkspace.modelsUnavailableLocal");

  return (
    <section
      className="agent-workspace-view"
      aria-label={t("agents.agentWorkspace.title")}
    >
      <div className="agent-workspace-layout">
        <aside className="agent-workspace-sidebar">
          <section>
            <h3>{t("agents.agentWorkspace.local")}</h3>
            <div className="agent-workspace-provider-list">
              {localRuntimes.length ? (
                localRuntimes.map(renderLocalProvider)
              ) : (
                <p className="agent-workspace-empty">
                  {t("agents.agentWorkspace.noLocal")}
                </p>
              )}
            </div>
          </section>
          <section>
            <h3>
              {t("agents.agentWorkspace.connectedDevices")}{" "}
              <span>{remoteGroups.length}</span>
            </h3>
            {deviceError ? (
              <p className="agent-workspace-error">{deviceError}</p>
            ) : null}
            {remoteGroups.length ? (
              remoteGroups.map((group) => {
                const device = deviceFor(group.deviceId);
                return (
                  <div className="agent-workspace-device" key={group.deviceId}>
                    <div className="agent-workspace-device-heading">
                      <MonitorSmartphone size={15} aria-hidden="true" />
                      <strong>
                        {device?.displayName ||
                          group.deviceId.replace(/^device_/, "").slice(0, 12)}
                      </strong>
                      <span
                        className={`agents-device-state is-${
                          device?.state || "unknown"
                        }`}
                      >
                        {device?.state === "online"
                          ? t("agents.deviceStateOnline")
                          : device?.state === "offline"
                            ? t("agents.deviceStateOffline")
                            : device?.state === "revoked"
                              ? t("agents.deviceStateRevoked")
                              : t("agents.deviceStateUnknown")}
                      </span>
                    </div>
                    <div className="agent-workspace-provider-list">
                      {group.runtimes.map(renderRemoteProvider)}
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="agent-workspace-empty">
                {devicesLoading
                  ? t("agents.agentWorkspace.devicesLoading")
                  : t("agents.agentWorkspace.noDevices")}
              </p>
            )}
          </section>
        </aside>

        <main className="agent-workspace-detail" ref={detailRef}>
          {selected ? (
            <>
              <header className="agent-workspace-detail-heading">
                <div className="agent-workspace-detail-identity">
                  <span className={`agents-runtime-icon ${selected.kind}`}>
                    <AgentAvatar runtime={selected} size={28} />
                  </span>
                  <div>
                    <h2>{selected.name}</h2>
                    <p>
                      {deviceLabel(selected)} ·{" "}
                      {versionFor(selected)
                        ? `v${versionFor(selected)}`
                        : kindLabel(selected.kind)}
                    </p>
                  </div>
                </div>
                <div className="agent-workspace-detail-buttons">
                  <span
                    className={`agent-workspace-status ${statusClass(selected)}`}
                  >
                    {statusLabel(selected)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onEditAppearance(selected)}
                  >
                    <Pencil size={13} />
                    {t("agents.agentWorkspace.editProfile")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={
                      !selected.enabled ||
                      selectedHealth !== "healthy" ||
                      !onChat
                    }
                    onClick={() => onChat(selected)}
                  >
                    <MessageSquare size={14} />
                    {t("agents.agentWorkspace.startChat")}
                  </button>
                </div>
              </header>

              {selectedHealth !== "healthy" && probes[selected.id]?.message ? (
                <p className="agent-workspace-probe-message" role="status">
                  {probes[selected.id]?.message}
                </p>
              ) : null}

              <section className="agent-workspace-section">
                <div className="agent-workspace-section-heading">
                  <h3>{t("agents.agentWorkspace.capabilities")}</h3>
                  {selected.lastProbe?.checkedAt ? (
                    <span>
                      {t("agents.agentWorkspace.checkedAt", {
                        time: new Date(
                          selected.lastProbe.checkedAt,
                        ).toLocaleTimeString(),
                      })}
                    </span>
                  ) : null}
                </div>
                <ul className="agent-workspace-capabilities">
                  {[
                    {
                      label: t("agents.agentWorkspace.capRead"),
                      ok:
                        selectedCapabilities?.workspaceAccess === true ||
                        Boolean(selectedOffice),
                    },
                    {
                      label: t("agents.agentWorkspace.capWrite"),
                      ok: selectedOperations.includes("workspace.write"),
                    },
                    {
                      label: t("agents.agentWorkspace.capTerminal"),
                      ok: selectedOperations.includes(
                        "workspace.process.start",
                      ),
                    },
                    {
                      label: t("agents.agentWorkspace.capCollaboration"),
                      ok:
                        selectedCapabilities?.tools === true ||
                        selectedCapabilities?.artifacts === true,
                    },
                  ].map((capability) => (
                    <li key={capability.label}>
                      {capability.ok ? (
                        <Check size={14} aria-hidden="true" className="is-ok" />
                      ) : (
                        <X
                          size={14}
                          aria-hidden="true"
                          className="is-missing"
                        />
                      )}
                      <span>{capability.label}</span>
                    </li>
                  ))}
                </ul>
                <div className="agent-workspace-status-facts">
                  <div className="agent-workspace-auth">
                    <KeyRound size={15} aria-hidden="true" />
                    <span>
                      {selectedNativeAuth?.state === "authenticated"
                        ? t("agents.agentWorkspace.authConfigured")
                        : selectedNativeAuth?.state === "unauthenticated"
                          ? t("agents.agentWorkspace.authMissing")
                          : t("agents.agentWorkspace.authUnknown")}
                      {selectedNativeAuth?.detail
                        ? ` · ${selectedNativeAuth.detail}`
                        : ""}
                    </span>
                  </div>
                  {selectedUsage?.windows.length ? (
                    <ul className="agent-workspace-usage">
                      {selectedUsage.windows.map((window) => (
                        <li key={window.id}>
                          <span>{window.label}</span>
                          <strong>{Math.round(window.usedPercent)}%</strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="agent-workspace-muted">
                      {selectedUsage?.unavailable?.message ||
                        t("agents.agentWorkspace.usageUnavailable")}
                    </p>
                  )}
                </div>
              </section>

              <section className="agent-workspace-section agent-workspace-models">
                <div className="agent-workspace-section-heading">
                  <div>
                    <h3>{t("agents.agentWorkspace.models")}</h3>
                    <p>{modelsHint}</p>
                  </div>
                  <div className="agent-workspace-section-meta">
                    {models.length ? (
                      <span>
                        {t("agents.agentWorkspace.modelsEnabledCount", {
                          enabled: enabledModelCount,
                          total: orderedModels.length,
                        })}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="agent-workspace-icon-button"
                      aria-label={t("agents.agentWorkspace.modelsRefresh")}
                      title={t("agents.agentWorkspace.modelsRefresh")}
                      onClick={() => setModelReloadToken((value) => value + 1)}
                      disabled={modelsLoading}
                    >
                      <RefreshCw
                        size={13}
                        className={modelsLoading ? "settings-spin" : ""}
                      />
                    </button>
                  </div>
                </div>
                {modelsLoading ? (
                  <p className="agent-workspace-model-state">
                    {t("agents.agentWorkspace.modelsLoading")}
                  </p>
                ) : modelsError ? (
                  <div className="agent-workspace-model-state is-error">
                    <span>{modelsError}</span>
                    <button
                      type="button"
                      className="agent-workspace-inline-action"
                      onClick={() => setModelReloadToken((value) => value + 1)}
                    >
                      {t("agents.agentWorkspace.modelsRetry")}
                    </button>
                  </div>
                ) : orderedModels.length ? (
                  <ul className="agent-workspace-model-list">
                    {orderedModels.map((model, index) => {
                      const enabled = !disabledModels.has(model.id);
                      const current = currentModel
                        ? model.id === currentModel
                        : model.isDefault === true;
                      const label = model.displayName?.trim() || model.id;
                      return (
                        <li
                          key={model.id}
                          draggable
                          onDragStart={(event) => {
                            setDraggingModelId(model.id);
                            event.dataTransfer.setData("text/plain", model.id);
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            dropModel(model.id);
                          }}
                          onDragEnd={() => setDraggingModelId(null)}
                          className={`agent-workspace-model${
                            enabled ? "" : " is-disabled"
                          }${
                            draggingModelId === model.id ? " is-dragging" : ""
                          }`}
                        >
                          <GripVertical
                            size={14}
                            aria-hidden="true"
                            className="agent-workspace-model-grip"
                          />
                          <div className="agent-workspace-model-copy">
                            <strong>{label}</strong>
                            <small>
                              {model.provider ? `${model.provider} · ` : ""}
                              {label === model.id ? "" : model.id}
                            </small>
                          </div>
                          {current ? (
                            <span className="agent-workspace-model-current">
                              {t("agents.agentWorkspace.modelCurrent")}
                            </span>
                          ) : null}
                          <div className="agent-workspace-model-order">
                            <button
                              type="button"
                              aria-label={t(
                                "agents.agentWorkspace.modelMoveUp",
                                {
                                  model: label,
                                },
                              )}
                              title={t("agents.agentWorkspace.modelMoveUp", {
                                model: label,
                              })}
                              disabled={index === 0}
                              onClick={() => moveModel(model.id, -1)}
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              aria-label={t(
                                "agents.agentWorkspace.modelMoveDown",
                                {
                                  model: label,
                                },
                              )}
                              title={t("agents.agentWorkspace.modelMoveDown", {
                                model: label,
                              })}
                              disabled={index === orderedModels.length - 1}
                              onClick={() => moveModel(model.id, 1)}
                            >
                              <ChevronDown size={14} />
                            </button>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={
                              enabled
                                ? t("agents.agentWorkspace.modelDisable", {
                                    model: label,
                                  })
                                : t("agents.agentWorkspace.modelEnable", {
                                    model: label,
                                  })
                            }
                            title={
                              enabled && enabledModelCount <= 1
                                ? t("agents.agentWorkspace.modelLastEnabled")
                                : enabled
                                  ? t("agents.agentWorkspace.modelDisable", {
                                      model: label,
                                    })
                                  : t("agents.agentWorkspace.modelEnable", {
                                      model: label,
                                    })
                            }
                            className={`agent-workspace-switch${
                              enabled ? " is-on" : ""
                            }`}
                            disabled={enabled && enabledModelCount <= 1}
                            onClick={() => toggleModel(model.id)}
                          >
                            <span aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="agent-workspace-model-state">
                    {modelsUnavailableHint}
                  </p>
                )}
              </section>

              <section className="agent-workspace-section agent-workspace-connection-section">
                <div className="agent-workspace-section-heading">
                  <h3>{t("agents.agentWorkspace.connection")}</h3>
                  <div className="agent-workspace-connection-actions">
                    {selectedDevice ? (
                      <button
                        type="button"
                        className="agent-workspace-inline-action"
                        onClick={() => setRenameDeviceOpen(true)}
                      >
                        {t("agents.agentWorkspace.renameDevice")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="agent-workspace-inline-action"
                      onClick={() => onManageRuntime(selected.id)}
                    >
                      <Settings2 size={12} />
                      {t("agents.agentWorkspace.manageDevice")}
                    </button>
                    {selected.config.connect?.deviceId ? (
                      <button
                        type="button"
                        className="agent-workspace-inline-action is-danger"
                        disabled={
                          revokingDeviceId ===
                            selected.config.connect.deviceId ||
                          selectedDevice?.state === "revoked"
                        }
                        onClick={() =>
                          onRevokeDevice(selected.config.connect!.deviceId!)
                        }
                      >
                        {selectedDevice?.state === "revoked"
                          ? t("agents.deviceRevoked")
                          : revokingDeviceId ===
                              selected.config.connect.deviceId
                            ? t("agents.deviceRevoking")
                            : t("agents.deviceRevoke")}
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="agent-workspace-connection">
                  <Cloud size={16} aria-hidden="true" />
                  <div>
                    <strong>
                      {t("agents.agentWorkspace.connectConnection")}
                    </strong>
                    <small>
                      {selectedDevice?.endpointHost ||
                        selected.config.connect?.endpoint ||
                        t("agents.agentWorkspace.connectConnectionHint")}
                    </small>
                  </div>
                  <span
                    className={`agent-workspace-status ${statusClass(selected)}`}
                  >
                    {statusLabel(selected)}
                  </span>
                </div>
                {selectedDevice?.deviceFingerprint ? (
                  <p className="agent-workspace-fingerprint">
                    {selectedDevice.deviceFingerprint}
                  </p>
                ) : null}
              </section>
            </>
          ) : (
            <div className="agent-workspace-empty-detail">
              <MonitorSmartphone size={28} aria-hidden="true" />
              <p>{t("agents.agentWorkspace.selectHint")}</p>
            </div>
          )}
        </main>
      </div>

      {renameDeviceOpen && selectedDevice ? (
        <DeviceRenameDialog
          deviceId={selectedDevice.deviceId}
          displayName={
            selectedDevice.displayName ||
            selectedDevice.deviceId.replace(/^device_/, "").slice(0, 12)
          }
          onClose={() => setRenameDeviceOpen(false)}
          onSaved={() => {
            setRenameDeviceOpen(false);
            onDeviceRenamed();
          }}
        />
      ) : null}
    </section>
  );
}
