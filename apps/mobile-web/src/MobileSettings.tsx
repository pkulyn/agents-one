import { ArrowLeft, ChevronRight, LogOut } from "lucide-react";
import { useState } from "react";
import { usePreferences } from "./preferences";

export function MobileSettings({
  name,
  alias,
  canEditAlias,
  onAlias,
  onComputers,
  onBack,
  backTo,
  onLogout,
}: {
  name: string;
  alias: string;
  canEditAlias: boolean;
  onAlias: (name: string) => void;
  onComputers: () => void;
  onBack: () => void;
  backTo: "Tasks" | "Select computer";
  onLogout: () => void;
}): React.JSX.Element {
  const { language, theme, setLanguage, setTheme, t } = usePreferences();
  const [draft, setDraft] = useState(alias);
  return (
    <section className="content settings" aria-labelledby="settings-title">
      <header className="section-header">
        <button className="icon-button" aria-label={t(backTo)} onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
        </button>
        <h1 id="settings-title">{t("Settings")}</h1>
      </header>
      <h2>{t("General")}</h2>
      <p className="eyebrow">{t("Display")}</p>
      <div className="panel settings-group">
        <label className="settings-row">
          {t("Language")}
          <select
            value={language}
            onChange={(event) =>
              setLanguage(event.target.value === "zh-CN" ? "zh-CN" : "en")
            }
          >
            <option value="en">English</option>
            <option value="zh-CN">简体中文</option>
          </select>
        </label>
        <label className="settings-row">
          {t("Appearance")}
          <select
            value={theme}
            onChange={(event) => {
              const value = event.target.value;
              setTheme(
                value === "light" || value === "dark" ? value : "system",
              );
            }}
          >
            <option value="system">{t("System")}</option>
            <option value="light">{t("Light")}</option>
            <option value="dark">{t("Dark")}</option>
          </select>
        </label>
      </div>
      <p className="eyebrow">{t("Connection")}</p>
      <div className="panel settings-group">
        <button type="button" className="settings-row" onClick={onComputers}>
          <span>{t("Current computer")}</span>
          <strong>{name}</strong>
          <ChevronRight aria-hidden="true" />
        </button>
        <div className="settings-row">
          <span>{t("This browser")}</span>
          <span className="authorized">{t("Authorized")}</span>
        </div>
        {canEditAlias && (
          <form
            className="alias-setting"
            onSubmit={(event) => {
              event.preventDefault();
              onAlias(draft);
              setDraft(draft.trim());
            }}
          >
            <label className="alias-field">
              {t("Computer name (optional)")}
              <input
                aria-label={t("Computer name (optional)")}
                value={draft}
                maxLength={32}
                autoComplete="off"
                onChange={(event) => setDraft(event.target.value)}
              />
              <span className="quiet">
                {t("Leave blank to use the computer’s original name.")}
              </span>
            </label>
            <button className="secondary" disabled={draft.trim() === alias}>
              {t("Save name")}
            </button>
          </form>
        )}
      </div>
      <button className="panel sign-out danger" onClick={onLogout}>
        <LogOut aria-hidden="true" /> {t("Sign out")}
      </button>
      <p className="quiet">
        {t("Signing out of this browser does not stop tasks on the computer.")}
      </p>
    </section>
  );
}
