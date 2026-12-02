import {
  ArrowLeft,
  Check,
  FileCode2,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  AgentRuntimeDefinition,
  AgentRuntimeKind,
  AgentRuntimeProbe,
  AgentRuntimeDraft,
} from "../../../../shared/agent-runtimes";
import type { AgentRuntimeAdapterManifest } from "../../../../shared/runtime-adapters";
import { useI18n } from "../../components/useI18n";
import {
  draftFromRuntime,
  runtimeTemplate,
} from "../../components/settings/AgentRuntimesPane";
import { AgentAvatar } from "./AgentAvatar";
import { AgentProfileEditorDialog } from "./AgentProfileEditorDialog";

const LOCAL_KIND_ORDER: AgentRuntimeKind[] = [
  "pi",
  "claude-code",
  "codex",
  "opencode",
  "antigravity",
];

interface LocalAgentManagementViewProps {
  /** Undefined starts a new local Runtime draft. */
  runtime?: AgentRuntimeDefinition;
  probe?: AgentRuntimeProbe;
  onBack: () => void;
  onChanged: () => void;
  onSaved: (runtime: AgentRuntimeDefinition) => void;
}

function localKinds(
  manifests: AgentRuntimeAdapterManifest[],
): AgentRuntimeKind[] {
  const available = new Set<string>();
  for (const manifest of manifests) {
    if (
      manifest.locations.includes("local") &&
      manifest.localCliCommand &&
      !manifest.kinds.some((kind) => kind === "one" || kind === "web-agent")
    ) {
      for (const kind of manifest.kinds) available.add(kind);
    }
  }
  const ordered = LOCAL_KIND_ORDER.filter((kind) => available.has(kind));
  for (const kind of available) {
    if (!ordered.includes(kind as AgentRuntimeKind)) {
      ordered.push(kind as AgentRuntimeKind);
    }
  }
  return ordered;
}

function kindLabel(
  kind: AgentRuntimeKind,
  manifests: AgentRuntimeAdapterManifest[],
): string {
  return (
    manifests.find((manifest) => manifest.kinds.includes(kind))?.displayName ||
    kind
  );
}

function secondsFromTimeout(timeoutMs?: number): string {
  if (!timeoutMs || !Number.isFinite(timeoutMs)) return "300";
  return String(Math.max(1, Math.round(timeoutMs / 1000)));
}

/**
 * Full-page local agent access and management. Unlike a remote paired device,
 * a local CLI runs on this computer, so the page edits the executable and
 * lifecycle directly instead of showing the remote execution path.
 */
export function LocalAgentManagementView({
  runtime,
  probe,
  onBack,
  onChanged,
  onSaved,
}: LocalAgentManagementViewProps): React.JSX.Element {
  const { t } = useI18n();
  const [manifests, setManifests] = useState<AgentRuntimeAdapterManifest[]>([]);
  const [detectedPaths, setDetectedPaths] = useState<
    Record<string, string | null>
  >({});
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [draft, setDraft] = useState<AgentRuntimeDraft>(() =>
    runtime
      ? draftFromRuntime(runtime)
      : runtimeTemplate("pi", {}, undefined, "local", t),
  );
  const [argsText, setArgsText] = useState(() =>
    (runtime?.config.acpArgs || []).join("\n"),
  );
  const [timeoutSeconds, setTimeoutSeconds] = useState(() =>
    secondsFromTimeout(runtime?.config.timeoutMs),
  );
  const [busy, setBusy] = useState<
    "save" | "probe" | "remove" | "toggle" | null
  >(null);
  const [flash, setFlash] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [liveProbe, setLiveProbe] = useState<AgentRuntimeProbe | undefined>(
    probe,
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const isNew = !runtime;
  const kinds = useMemo(() => localKinds(manifests), [manifests]);

  useEffect(() => {
    let cancelled = false;
    setAssetsLoading(true);
    void Promise.all([
      window.agentsOneAPI.listAgentRuntimeAdapters?.(),
      window.agentsOneAPI.detectLocalCliPaths?.(),
    ])
      .then(([adapters, detected]) => {
        if (cancelled) return;
        if (adapters) setManifests(adapters);
        if (detected) {
          setDetectedPaths(detected);
          setDraft((current) => {
            if (!isNew) return current;
            const detectedPath = detected[current.kind];
            if (
              !detectedPath ||
              current.config.executablePath?.trim() === detectedPath
            ) {
              return current;
            }
            return {
              ...current,
              config: {
                ...current.config,
                executablePath: detectedPath,
              },
            };
          });
        }
      })
      .catch(() => {
        /* the form still works with the adapter's default command */
      })
      .finally(() => {
        if (!cancelled) setAssetsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isNew]);

  useEffect(() => {
    if (!runtime) return;
    setDraft(draftFromRuntime(runtime));
    setArgsText((runtime.config.acpArgs || []).join("\n"));
    setTimeoutSeconds(secondsFromTimeout(runtime.config.timeoutMs));
    setLiveProbe(probe);
  }, [runtime, probe]);

  const selectedManifest = useMemo(
    () =>
      manifests.find((manifest) => manifest.kinds.includes(draft.kind)) ||
      undefined,
    [draft.kind, manifests],
  );

  const updateField = (key: "name" | "id", value: string): void => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const updateConfig = (key: "executablePath", value: string): void => {
    setDraft((current) => ({
      ...current,
      config: { ...current.config, [key]: value },
    }));
  };

  const changeKind = (kind: AgentRuntimeKind): void => {
    const manifest = manifests.find((item) => item.kinds.includes(kind));
    const next = runtimeTemplate(kind, detectedPaths, manifest, "local", t);
    setDraft(next);
    setArgsText("");
    setTimeoutSeconds(secondsFromTimeout(next.config.timeoutMs));
    setLiveProbe(undefined);
    setError(undefined);
    setFlash(undefined);
  };

  const buildDraft = (): AgentRuntimeDraft => {
    const timeoutMs = Math.max(1, Number(timeoutSeconds) || 300) * 1000;
    return {
      ...draft,
      id: draft.id.trim(),
      name: draft.name.trim(),
      enabled: draft.enabled,
      config: {
        ...draft.config,
        executablePath: draft.config.executablePath?.trim() || undefined,
        acpArgs: argsText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
        timeoutMs,
        transport: "cli",
        agentTransport: "local-cli",
      },
    };
  };

  const save = async (): Promise<AgentRuntimeDefinition | undefined> => {
    const next = buildDraft();
    if (!next.name) {
      setError(t("agents.agentWorkspace.localNameRequired"));
      return undefined;
    }
    if (!next.id) {
      setError(t("agents.agentWorkspace.localIdRequired"));
      return undefined;
    }
    if (!next.config.executablePath) {
      setError(t("agents.agentWorkspace.localExecutableRequired"));
      return undefined;
    }
    setBusy("save");
    setError(undefined);
    setFlash(undefined);
    try {
      const saved = await window.agentsOneAPI.saveAgentRuntime(next);
      setDraft(draftFromRuntime(saved));
      setFlash(t("agents.agentWorkspace.localSaved"));
      onSaved(saved);
      onChanged();
      return saved;
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t("agents.agentWorkspace.localSaveFailed"),
      );
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async (): Promise<void> => {
    setBusy("probe");
    setError(undefined);
    setFlash(undefined);
    try {
      const result =
        await window.agentsOneAPI.probeAgentRuntimeDraft(buildDraft());
      setLiveProbe(result);
      setFlash(
        result.state === "healthy"
          ? t("agents.agentWorkspace.localProbeHealthy")
          : result.message || t("agents.agentWorkspace.localProbeUnhealthy"),
      );
    } catch (probeError) {
      setError(
        probeError instanceof Error
          ? probeError.message
          : t("agents.agentWorkspace.localProbeFailed"),
      );
    } finally {
      setBusy(null);
    }
  };

  const toggleEnabled = async (): Promise<void> => {
    if (!runtime) return;
    const next: AgentRuntimeDraft = {
      ...draftFromRuntime(runtime),
      enabled: !runtime.enabled,
      config: {
        ...runtime.config,
        executablePath: draft.config.executablePath?.trim() || undefined,
        acpArgs: argsText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
        timeoutMs: Math.max(1, Number(timeoutSeconds) || 300) * 1000,
      },
    };
    setBusy("toggle");
    setError(undefined);
    try {
      const saved = await window.agentsOneAPI.saveAgentRuntime(next);
      setDraft(draftFromRuntime(saved));
      onSaved(saved);
      onChanged();
    } catch (toggleError) {
      setError(
        toggleError instanceof Error
          ? toggleError.message
          : t("agents.agentWorkspace.localSaveFailed"),
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = async (): Promise<void> => {
    if (!runtime) return;
    if (
      !window.confirm(
        t("agents.agentWorkspace.localRemoveConfirm", { name: runtime.name }),
      )
    ) {
      return;
    }
    setBusy("remove");
    setError(undefined);
    try {
      await window.agentsOneAPI.removeAgentRuntime(runtime.id);
      onChanged();
      onBack();
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : t("agents.agentWorkspace.localRemoveFailed"),
      );
    } finally {
      setBusy(null);
    }
  };

  const title = isNew
    ? t("agents.agentWorkspace.localAddTitle")
    : draft.name.trim() ||
      runtime?.name ||
      t("agents.agentWorkspace.localAgentTitle");
  const statusLabel = liveProbe
    ? liveProbe.state === "healthy"
      ? t("agents.agentWorkspace.localStatusHealthy")
      : liveProbe.state === "degraded"
        ? t("agents.agentWorkspace.localStatusPartial")
        : t("agents.agentWorkspace.localStatusUnavailable")
    : runtime?.enabled === false
      ? t("agents.agentWorkspace.localStatusDisabled")
      : t("agents.agentWorkspace.localStatusUnchecked");
  const statusClass = liveProbe
    ? liveProbe.state === "healthy"
      ? "is-ok"
      : liveProbe.state === "degraded"
        ? "is-partial"
        : "is-error"
    : runtime?.enabled === false
      ? "is-muted"
      : "is-muted";

  return (
    <section className="agent-local-page">
      <header className="agents-manager-heading agent-local-heading">
        <div className="agent-local-title">
          <button
            type="button"
            className="agent-local-back"
            aria-label={t("agents.agentWorkspace.backToWorkspace")}
            onClick={onBack}
          >
            <ArrowLeft size={16} />
          </button>
          <span className={`agents-runtime-icon ${draft.kind}`}>
            <AgentAvatar
              runtime={{
                kind: draft.kind,
                location: "local",
                avatar: runtime?.avatar,
                name: draft.name,
              }}
              size={24}
            />
          </span>
          <div>
            <h2>{title}</h2>
            <p>
              {t("agents.agentWorkspace.localSubtitle")}
              {selectedManifest ? ` · ${selectedManifest.displayName}` : ""}
            </p>
          </div>
        </div>
        <div className="agent-local-actions">
          {runtime ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setProfileOpen(true)}
              disabled={busy !== null}
            >
              <Pencil size={13} />
              {t("agents.agentWorkspace.editProfile")}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void testConnection()}
            disabled={busy !== null || assetsLoading}
          >
            {busy === "probe" ? (
              <LoaderCircle size={14} className="settings-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            {t("agents.agentWorkspace.localTestConnection")}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void save()}
            disabled={busy !== null || !draft.enabled}
          >
            {busy === "save" ? (
              <LoaderCircle size={14} className="settings-spin" />
            ) : (
              <Save size={14} />
            )}
            {isNew
              ? t("agents.agentWorkspace.localSaveAndAdd")
              : t("agents.agentWorkspace.localSave")}
          </button>
        </div>
      </header>

      <div className="agent-local-status">
        <div>
          <span className={`agent-local-status-dot ${statusClass}`} />
          <strong>{statusLabel}</strong>
          <span>
            {selectedManifest?.displayName || draft.kind}
            {liveProbe?.nativeVersion ? ` · v${liveProbe.nativeVersion}` : ""}
            {liveProbe?.checkedAt
              ? ` · ${new Date(liveProbe.checkedAt).toLocaleTimeString()}`
              : ""}
          </span>
        </div>
        <span>{t("agents.agentWorkspace.localTaskSettingsHint")}</span>
      </div>

      {flash ? (
        <p className="agent-local-flash" role="status">
          <Check size={13} />
          {flash}
        </p>
      ) : null}
      {error ? (
        <p className="agent-local-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="agent-local-layout">
        <div className="agent-local-main">
          <section className="agent-local-card">
            <div className="agent-local-card-heading">
              <div>
                <h3>{t("agents.agentWorkspace.localAccessConfig")}</h3>
                <p>{t("agents.agentWorkspace.localAccessHint")}</p>
              </div>
            </div>
            {isNew ? (
              <div className="agent-local-grid">
                <label className="agent-local-field">
                  <span>{t("agents.agentWorkspace.localType")}</span>
                  <select
                    value={draft.kind}
                    onChange={(event) =>
                      changeKind(event.target.value as AgentRuntimeKind)
                    }
                  >
                    {kinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {kindLabel(kind, manifests)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="agent-local-field">
                  <span>{t("agents.agentWorkspace.localId")}</span>
                  <input
                    value={draft.id}
                    onChange={(event) => updateField("id", event.target.value)}
                  />
                </label>
              </div>
            ) : null}
            <label className="agent-local-field">
              <span>{t("agents.agentWorkspace.localName")}</span>
              <input
                value={draft.name}
                onChange={(event) => updateField("name", event.target.value)}
              />
            </label>
            <label className="agent-local-field">
              <span>{t("agents.agentWorkspace.localExecutable")}</span>
              <span className="agent-local-input-row">
                <FileCode2 size={14} aria-hidden="true" />
                <input
                  value={draft.config.executablePath || ""}
                  placeholder={selectedManifest?.localCliCommand || "pi"}
                  onChange={(event) =>
                    updateConfig("executablePath", event.target.value)
                  }
                />
              </span>
            </label>
            <label className="agent-local-field">
              <span>{t("agents.agentWorkspace.localArgs")}</span>
              <textarea
                rows={3}
                value={argsText}
                placeholder={t("agents.agentWorkspace.localArgsHint")}
                onChange={(event) => setArgsText(event.target.value)}
              />
            </label>
            <label className="agent-local-field agent-local-timeout">
              <span>{t("agents.agentWorkspace.localTimeout")}</span>
              <span>
                <input
                  inputMode="numeric"
                  value={timeoutSeconds}
                  onChange={(event) => setTimeoutSeconds(event.target.value)}
                />
                <em>{t("agents.agentWorkspace.seconds")}</em>
              </span>
            </label>
          </section>

          <section className="agent-local-card">
            <div className="agent-local-card-heading">
              <div>
                <h3>{t("agents.agentWorkspace.localRuntimeMode")}</h3>
                <p>{t("agents.agentWorkspace.localRuntimeModeHint")}</p>
              </div>
            </div>
            <div className="agent-local-plain-row">
              <div>
                <strong>{t("agents.agentWorkspace.localInvocation")}</strong>
                <p>{t("agents.agentWorkspace.localInvocationHint")}</p>
              </div>
              <span className="agent-local-tag">
                {t("agents.agentWorkspace.localLocalCli")}
              </span>
            </div>
            <div className="agent-local-plain-row">
              <div>
                <strong>{t("agents.agentWorkspace.localProject")}</strong>
                <p>{t("agents.agentWorkspace.localProjectHint")}</p>
              </div>
              <span className="agent-local-tag is-muted">
                {t("agents.agentWorkspace.localSetInChat")}
              </span>
            </div>
          </section>
        </div>

        <aside className="agent-local-side">
          <section className="agent-local-card">
            <div className="agent-local-card-heading">
              <div>
                <h3>{t("agents.agentWorkspace.localStatusTitle")}</h3>
                <p>{t("agents.agentWorkspace.localStatusHint")}</p>
              </div>
            </div>
            <dl className="agent-local-status-list">
              <div>
                <dt>{t("agents.agentWorkspace.localConnectionState")}</dt>
                <dd>
                  <span className={`agent-local-status-dot ${statusClass}`} />
                  {statusLabel}
                </dd>
              </div>
              <div>
                <dt>{t("agents.agentWorkspace.localVersion")}</dt>
                <dd>{liveProbe?.nativeVersion || "—"}</dd>
              </div>
              <div>
                <dt>{t("agents.agentWorkspace.localIdentity")}</dt>
                <dd className="mono">{draft.id}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="btn btn-secondary btn-sm agent-local-full"
              onClick={() => void testConnection()}
              disabled={busy !== null}
            >
              <RefreshCw size={13} />
              {t("agents.agentWorkspace.localRetest")}
            </button>
          </section>
          {!isNew ? (
            <section className="agent-local-card agent-local-danger">
              <div className="agent-local-card-heading">
                <div>
                  <h3>{t("agents.agentWorkspace.localManageTitle")}</h3>
                  <p>{t("agents.agentWorkspace.localManageHint")}</p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm agent-local-full"
                onClick={() => void toggleEnabled()}
                disabled={busy !== null}
              >
                {runtime?.enabled === false
                  ? t("agents.agentWorkspace.localEnable")
                  : t("agents.agentWorkspace.localDisable")}
              </button>
              <button
                type="button"
                className="agent-local-remove"
                onClick={() => void remove()}
                disabled={busy !== null}
              >
                <Trash2 size={13} />
                {t("agents.agentWorkspace.localRemove")}
              </button>
            </section>
          ) : null}
        </aside>
      </div>

      {profileOpen && runtime ? (
        <AgentProfileEditorDialog
          runtime={runtime}
          onClose={() => setProfileOpen(false)}
          onSaved={(saved) => {
            setProfileOpen(false);
            setDraft(draftFromRuntime(saved));
            setFlash(t("agents.agentWorkspace.localSaved"));
            onSaved(saved);
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}
