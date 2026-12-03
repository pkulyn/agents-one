import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { AgentRuntimeDefinition } from "../../../../shared/agent-runtimes";
import type { RuntimeModelOption } from "../../../../shared/runtime-commands";
import { useI18n } from "../../components/useI18n";
import { RuntimeModelLabel } from "./RuntimeModelLabel";
import { applyRuntimeModelPreferences } from "./runtimeModelPreferences";

export function LocalRuntimeModels({
  runtime,
}: {
  runtime: AgentRuntimeDefinition;
}): React.JSX.Element {
  const { t } = useI18n();
  const [models, setModels] = useState<RuntimeModelOption[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setModels([]);
    setStatus("loading");
    const list = window.agentsOneAPI.listAgentRuntimeModels;
    if (!list) {
      setStatus("error");
      return;
    }
    void list(runtime.id)
      .then((catalogue) => {
        if (!active) return;
        setModels(catalogue);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [runtime, refresh]);
  const defaultId =
    runtime.config.model?.trim() || models.find((model) => model.isDefault)?.id;
  const available = applyRuntimeModelPreferences(models, runtime, defaultId);
  const ordered = [
    ...available.filter((model) => model.id === defaultId),
    ...available.filter((model) => model.id !== defaultId),
  ];
  return (
    <section
      className="agent-local-card agent-workspace-models"
      aria-label={t("agents.agentWorkspace.models")}
    >
      <div className="agent-workspace-section-heading">
        <div>
          <h3>{t("agents.agentWorkspace.models")}</h3>
          <p>{t("agents.agentWorkspace.localModelsReadOnly")}</p>
        </div>
        <button
          type="button"
          className="agent-workspace-icon-button"
          aria-label={t("agents.agentWorkspace.modelsRefresh")}
          title={t("agents.agentWorkspace.modelsRefresh")}
          disabled={status === "loading"}
          onClick={() => setRefresh((value) => value + 1)}
        >
          <RefreshCw
            size={13}
            className={status === "loading" ? "settings-spin" : ""}
          />
        </button>
      </div>
      {status === "loading" ? (
        <p role="status" className="agent-workspace-model-state">
          {t("agents.agentWorkspace.modelsLoading")}
        </p>
      ) : status === "error" ? (
        <p role="status" className="agent-workspace-model-state is-error">
          {t("agents.agentWorkspace.modelsError")}
        </p>
      ) : ordered.length ? (
        <ul className="agent-workspace-model-list">
          {ordered.map((model) => (
            <li
              key={model.id}
              className="agent-workspace-model agent-workspace-model--readonly"
            >
              <RuntimeModelLabel
                model={model}
                current={model.id === defaultId}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="agent-workspace-model-state">
          {t("agents.agentWorkspace.localModelsEmpty")}
        </p>
      )}
    </section>
  );
}
