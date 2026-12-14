import {
  ArrowLeft,
  Check,
  X,
  ShieldX,
  Send,
  Shield,
  ShieldQuestionMark,
  ShieldCheck,
  Square,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import type { Mutation, Policy } from "./mobile-api";
import { usePreferences } from "./preferences";
import { eligiblePolicies, policyLabels, type Catalog } from "./policies";

export function Back({
  onClick,
  iconOnly = false,
}: {
  onClick: () => void;
  iconOnly?: boolean;
}): React.JSX.Element {
  const { t } = usePreferences();
  return (
    <button
      className={iconOnly ? "icon-button back" : "back"}
      aria-label={t("Tasks")}
      onClick={onClick}
    >
      <ArrowLeft aria-hidden="true" /> {!iconOnly && t("Tasks")}
    </button>
  );
}

function policyRank(mode: Policy["mode"]): number {
  if (mode === "desktop_analysis" || mode === "inspect") return 0;
  if (mode === "desktop_full_access") return 2;
  return 1;
}
const shields: Partial<Record<Policy["mode"], typeof Shield>> = {
  desktop_analysis: ShieldX,
  inspect: ShieldX,
  desktop_auto: ShieldQuestionMark,
  desktop_full_access: ShieldCheck,
};

export function PolicySelect({
  options,
  value,
  onChange,
  disabled,
  iconOnly = false,
}: {
  options: Policy[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  iconOnly?: boolean;
}): React.JSX.Element {
  const { t } = usePreferences();
  const field = useId();
  const mode = options.find((option) => option.id === value)?.mode;
  const Icon = (mode && shields[mode]) || Shield;
  const ordered = [...options].sort(
    (a, b) => policyRank(a.mode) - policyRank(b.mode),
  );
  const title = mode ? t(policyLabels[mode]) : t("Select a policy");
  const sheet = useRef<HTMLDialogElement>(null);
  const labelFor = (policy: Policy): string =>
    t(policyLabels[policy.mode]) +
    (options.filter((option) => option.mode === policy.mode).length > 1
      ? ` (${policy.id})`
      : "");
  // Native select menus cannot display the three distinct shields. Keep the
  // native control as a fallback for older embedded browsers without dialogs.
  if (
    typeof HTMLDialogElement !== "undefined" &&
    typeof HTMLDialogElement.prototype.showModal === "function"
  )
    return (
      <div
        className={iconOnly ? "field policy-icon" : "field"}
        data-mode={mode}
      >
        <button
          type="button"
          className="policy-trigger"
          aria-label={`${t("Execution policy")} · ${title}`}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => sheet.current?.showModal()}
        >
          <Icon aria-hidden="true" size={19} />
          {!iconOnly && title}
        </button>
        <dialog
          ref={sheet}
          className="policy-sheet"
          aria-label={t("Execution policy")}
          onClick={(event) => {
            if (event.target === event.currentTarget) sheet.current?.close();
          }}
        >
          <div>
            <div className="policy-heading">
              <strong>{t("Execution policy")}</strong>
              <button
                type="button"
                aria-label={t("Close")}
                onClick={() => sheet.current?.close()}
              >
                <X size={18} />
              </button>
            </div>
            {ordered.map((policy) => {
              const OptionIcon = shields[policy.mode] ?? Shield;
              return (
                <button
                  key={policy.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={policy.id === value}
                  onClick={() => {
                    sheet.current?.close();
                    if (policy.id !== value) onChange(policy.id);
                  }}
                >
                  <OptionIcon aria-hidden="true" size={19} />
                  {labelFor(policy)}
                  {policy.id === value && (
                    <Check aria-hidden="true" size={17} />
                  )}
                </button>
              );
            })}
          </div>
        </dialog>
      </div>
    );
  return (
    <div
      className={iconOnly ? "field policy-icon" : "field"}
      title={iconOnly ? title : undefined}
      data-mode={iconOnly ? mode : undefined}
    >
      {iconOnly && <Icon aria-hidden="true" />}
      <label htmlFor={field}>
        {!iconOnly && <Icon size={16} aria-hidden="true" />}{" "}
        {t("Execution policy")}
      </label>
      <select
        id={field}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">{t("Select a policy")}</option>
        {ordered.map((policy) => (
          <option key={policy.id} value={policy.id}>
            {labelFor(policy)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function NewTask({
  catalog,
  maxText,
  blocked,
  back,
  create,
}: {
  catalog: Catalog;
  maxText: number;
  blocked: boolean;
  back: () => void;
  create: (
    action: Extract<Mutation, { action: "createConversation" }>,
    text: string,
  ) => void;
}): React.JSX.Element {
  const { t } = usePreferences();
  const runtimeField = useId();
  const projectField = useId();
  const [text, setText] = useState("");
  const [selectedRuntime, setRuntime] = useState("");
  const [projectId, setProjectId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const options = eligiblePolicies(catalog, "create");
  const runtimes = catalog.runtimes.filter((runtime) =>
    options.some((policy) => policy.runtimeId === runtime.id),
  );
  // Match the desktop's built-in fallback order; never select an agent
  // without Owner-verified creation authority.
  const runtimeId =
    selectedRuntime ||
    runtimes.find((runtime) => runtime.preferred)?.id ||
    runtimes.find((runtime) => runtime.kind === "one")?.id ||
    runtimes.find((runtime) => runtime.kind === "hermes")?.id ||
    (runtimes.length === 1 ? runtimes[0].id : "");
  const inRuntime = options.filter((policy) => policy.runtimeId === runtimeId);
  const inProject = inRuntime.filter(
    (policy) => (policy.projectId ?? "") === projectId,
  );
  const unique = (mode: Policy["mode"]): Policy | undefined => {
    const matches = inProject.filter((policy) => policy.mode === mode);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const policy = policyId
    ? inProject.find((policy) => policy.id === policyId)
    : (unique("desktop_auto") ??
      unique("desktop_analysis") ??
      unique("inspect"));
  const ready = !blocked && !!policy && !!text.trim();
  return (
    <section className="new-conversation" aria-labelledby="new-title">
      <header className="chat-header">
        <Back onClick={back} iconOnly />
        <h1 id="new-title">{t("New task")}</h1>
      </header>
      <form
        className="composer new-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || !policy) return;
          const title = Array.from(text.trim().replace(/\s+/g, " "))
            .slice(0, 72)
            .join("");
          create(
            {
              action: "createConversation",
              title,
              runtimeId,
              projectId: policy.projectId ?? null,
              executionPolicyId: policy.id,
            },
            text.trim(),
          );
        }}
      >
        <textarea
          aria-label={t("Message")}
          placeholder={t("Write a message…")}
          value={text}
          maxLength={maxText}
          onChange={(event) => {
            if (!selectedRuntime && runtimeId && event.target.value.trim())
              setRuntime(runtimeId);
            setText(event.target.value);
          }}
          rows={4}
        />
        <div className="new-composer-bar">
          <label htmlFor={runtimeField} className="sr-only">
            {t("Runtime")}
          </label>
          <select
            id={runtimeField}
            value={runtimeId}
            onChange={(event) => {
              setRuntime(event.target.value);
              setProjectId("");
              setPolicyId("");
            }}
          >
            <option value="">{t("Select a Runtime")}</option>
            {runtimes.map((runtime) => (
              <option key={runtime.id} value={runtime.id}>
                {runtime.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="icon-button primary"
            disabled={!ready}
            aria-label={t("Send new task")}
          >
            <Send aria-hidden="true" />
          </button>
        </div>
        {runtimeId && (
          <details className="new-task-options">
            <summary>
              {t(policy ? policyLabels[policy.mode] : "Select a policy")}
            </summary>
            {catalog.projects.some((project) =>
              inRuntime.some((row) => row.projectId === project.id),
            ) && (
              <div className="field">
                <label htmlFor={projectField}>{t("Project")}</label>
                <select
                  id={projectField}
                  value={projectId}
                  onChange={(event) => {
                    setProjectId(event.target.value);
                    setPolicyId("");
                  }}
                >
                  <option value="">{t("No project")}</option>
                  {catalog.projects
                    .filter((project) =>
                      inRuntime.some((row) => row.projectId === project.id),
                    )
                    .map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <PolicySelect
              options={inProject}
              value={policy?.id ?? ""}
              onChange={setPolicyId}
              disabled={blocked}
            />
          </details>
        )}
      </form>
      {!options.length && !blocked && (
        <p className="quiet">
          {t("There are no available execution policies for a new task.")}
        </p>
      )}
    </section>
  );
}

function ContextRing({
  usage,
}: {
  usage: { used: number; window: number; estimated: boolean };
}): React.JSX.Element {
  const { t, language } = usePreferences();
  const percentage = Math.min(
    100,
    Math.max(0, (usage.used / usage.window) * 100),
  );
  const label = `${t(usage.estimated ? "Estimated context usage" : "Context usage")}: ${usage.used.toLocaleString(language)} / ${usage.window.toLocaleString(language)}`;
  return (
    <svg
      className="composer-ring"
      role="img"
      aria-label={label}
      viewBox="0 0 26 26"
    >
      <title>{label}</title>
      <circle className="ring-track" cx="13" cy="13" r="10.5" />
      {percentage > 0 && (
        <circle
          className="ring-usage"
          cx="13"
          cy="13"
          r="10.5"
          pathLength="100"
          strokeDasharray={`${percentage} 100`}
          transform="rotate(-90 13 13)"
        />
      )}
    </svg>
  );
}

interface StopControl {
  id: string;
  requested: boolean;
  stop: () => void;
}

export function Composer({
  text,
  setText,
  options,
  initialPolicyId,
  changePolicy,
  model,
  modelControl,
  contextUsage,
  maxText,
  blocked,
  first,
  writable,
  sendBlocked,
  stops,
  send,
}: {
  text: string;
  setText: (value: string) => void;
  options: Policy[];
  initialPolicyId?: string;
  changePolicy?: (policy: Policy) => void;
  model?: string | null;
  modelControl?: React.ReactNode;
  contextUsage?: { used: number; window: number; estimated: boolean };
  maxText: number;
  blocked: boolean;
  first: boolean;
  writable: boolean;
  sendBlocked: boolean;
  stops: StopControl[];
  send: (policy: Policy, text: string) => void;
}): React.JSX.Element {
  const { t, language } = usePreferences();
  const [choice, setChoice] = useState<string>();
  const [stopChoice, setStopChoice] = useState("");
  const policy = options.find(
    ({ id }) => id === ((changePolicy ? undefined : choice) ?? initialPolicyId),
  );
  const stop = stops.find(({ id }) => id === stopChoice) ?? stops[0];
  // The Owner contract counts Unicode code points; textarea maxLength is UTF-16.
  const characterCount = Array.from(text).length;
  const exceedsLimit = characterCount > maxText;
  const canSend =
    writable &&
    !blocked &&
    !sendBlocked &&
    !!policy &&
    !!text.trim() &&
    !exceedsLimit;
  return (
    <form
      aria-label={t(
        writable
          ? first
            ? "First message"
            : "Continue original task"
          : "Run status",
      )}
      className="composer panel"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend && policy && !stop) send(policy, text);
      }}
    >
      {writable && (
        <textarea
          aria-label={t("Message")}
          placeholder={t("Continue typing…")}
          rows={2}
          value={text}
          maxLength={maxText * 2}
          aria-invalid={exceedsLimit}
          onChange={(event) => setText(event.target.value)}
          disabled={blocked || sendBlocked}
        />
      )}
      <div className="composer-bar">
        {writable && (
          <>
            <PolicySelect
              iconOnly
              options={options}
              value={policy?.id ?? ""}
              onChange={(id) => {
                if (!changePolicy) {
                  setChoice(id);
                  return;
                }
                const selected = options.find((option) => option.id === id);
                if (selected) changePolicy(selected);
              }}
              disabled={blocked || sendBlocked}
            />
            {modelControl ??
              (model && (
                <span
                  className="composer-model"
                  title={`${t("Model")}: ${model}`}
                >
                  <span className="sr-only">{t("Model")}: </span>
                  {model}
                </span>
              ))}
            {contextUsage && <ContextRing usage={contextUsage} />}
          </>
        )}
        {stops.length > 1 && (
          <select
            aria-label={t("Run to stop")}
            value={stop?.id}
            onChange={(event) => setStopChoice(event.target.value)}
            disabled={blocked}
          >
            {stops.map(({ id }) => (
              <option value={id} key={id}>
                {id}
              </option>
            ))}
          </select>
        )}
        {stop ? (
          <button
            type="button"
            className="danger composer-action"
            aria-label={t(stop.requested ? "Stop requested" : "Stop run")}
            title={t(stop.requested ? "Stop requested" : "Stop run")}
            disabled={blocked || stop.requested}
            onClick={stop.stop}
          >
            <Square aria-hidden="true" />
          </button>
        ) : (
          <button
            className="primary composer-action"
            aria-label={t(
              first ? "Send first message" : "Send to original task",
            )}
            title={t(first ? "Send first message" : "Send to original task")}
            disabled={!canSend}
          >
            <Send aria-hidden="true" />
          </button>
        )}
      </div>
      {writable && exceedsLimit && (
        <p className="composer-limit" role="alert">
          {t("Input characters")}: {characterCount.toLocaleString(language)} /{" "}
          {maxText.toLocaleString(language)}
        </p>
      )}
    </form>
  );
}
