import type { RuntimeModelOption } from "../../../../shared/runtime-commands";
import { useI18n } from "../../components/useI18n";

export function RuntimeModelLabel({
  model,
  current,
}: {
  model: RuntimeModelOption;
  current: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const label = model.displayName?.trim() || model.id;
  const detail = [model.provider, label !== model.id ? model.id : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <div className="agent-workspace-model-copy">
        <strong>{label}</strong>
        {detail ? <small>{detail}</small> : null}
      </div>
      {current ? (
        <span className="agent-workspace-model-current">
          {t("agents.agentWorkspace.modelCurrent")}
        </span>
      ) : null}
    </>
  );
}
