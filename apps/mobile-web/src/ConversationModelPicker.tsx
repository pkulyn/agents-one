import { Check, ChevronDown, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ConversationModelOptions } from "./mobile-api";
import { usePreferences } from "./preferences";

export function ConversationModelPicker({
  label,
  disabled,
  load,
  choose,
}: {
  label: string;
  disabled: boolean;
  load: (signal: AbortSignal) => Promise<ConversationModelOptions>;
  choose: (modelId: string) => void;
}): React.JSX.Element {
  const { t } = usePreferences();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<ConversationModelOptions>();
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    if (!open || disabled) return;
    const controller = new AbortController();
    void load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult(value);
      },
      () => {
        if (!controller.signal.aborted) setProblem(true);
      },
    );
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      controller.abort();
      document.removeEventListener("pointerdown", outside);
    };
  }, [open, disabled, load]);
  const groups = new Map<string, ConversationModelOptions["items"]>();
  const needle = query.trim().toLocaleLowerCase();
  for (const item of result?.items ?? []) {
    if (
      ![item.label, item.provider ?? ""].some((value) =>
        value.toLocaleLowerCase().includes(needle),
      )
    )
      continue;
    const provider = item.provider ?? t("Available models");
    groups.set(provider, [...(groups.get(provider) ?? []), item]);
  }
  return (
    <div
      className="model-picker"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Enter" && open && event.target === search.current)
          event.preventDefault();
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        className="model-picker-trigger"
        ref={trigger}
        disabled={disabled}
        aria-label={`${t("Choose model")} · ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        aria-controls={id}
        onClick={(event) => {
          if (!open) {
            if (event.detail === 0)
              requestAnimationFrame(() => search.current?.focus());
            setQuery("");
            setResult(undefined);
            setProblem(false);
          }
          setOpen(!open);
        }}
      >
        <span>{label}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && !disabled && (
        <section
          id={id}
          className="model-picker-sheet panel"
          role="dialog"
          aria-label={t("Choose model")}
        >
          <header>
            <strong>{t("Choose model")}</strong>
            <button
              type="button"
              className="icon-button"
              aria-label={t("Close model picker")}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X aria-hidden="true" />
            </button>
          </header>
          <label className="model-search">
            <Search aria-hidden="true" />
            <input
              ref={search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("Search models")}
              placeholder={t("Search models")}
              type="search"
              autoComplete="off"
            />
          </label>
          <div className="model-options" aria-busy={!result && !problem}>
            {problem && (
              <p className="quiet" role="alert">
                {t("Could not read available models")}
              </p>
            )}
            {!result && !problem && (
              <p className="quiet" role="status">
                {t("Loading models…")}
              </p>
            )}
            {result && !groups.size && (
              <p className="quiet">{t("No matching models")}</p>
            )}
            {[...groups].map(([provider, items]) => (
              <div key={provider}>
                <h3>{provider}</h3>
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="model-option"
                    aria-pressed={result?.selectedId === item.id}
                    onClick={() => {
                      setOpen(false);
                      trigger.current?.focus();
                      if (result?.selectedId !== item.id) choose(item.id);
                    }}
                  >
                    <span>{item.label}</span>
                    {item.imageInput && <small>{t("Vision")}</small>}
                    {result?.selectedId === item.id && (
                      <Check aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
