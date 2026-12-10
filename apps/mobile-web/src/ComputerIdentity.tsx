import { Apple, Monitor, Terminal } from "lucide-react";
import wordmark from "../../../src/renderer/src/assets/agents-one-wordmark.svg";
import darkWordmark from "../../../src/renderer/src/assets/agents-one-wordmark-on-dark.svg";
import type { Owner } from "./mobile-api";
import { usePreferences } from "./preferences";

export function Wordmark(): React.JSX.Element {
  const { dark } = usePreferences();
  return (
    <img
      className="wordmark"
      src={dark ? darkWordmark : wordmark}
      alt="Agents One"
    />
  );
}

function WindowsIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z" />
    </svg>
  );
}

export function ComputerPlatform({
  platform,
}: {
  platform?: Owner["platform"];
}): React.JSX.Element {
  const { t } = usePreferences();
  const [Icon, name] =
    platform === "windows"
      ? ([WindowsIcon, "Windows"] as const)
      : platform === "mac"
        ? ([Apple, "macOS"] as const)
        : platform === "linux"
          ? ([Terminal, "Linux"] as const)
          : ([Monitor, "System unknown"] as const);
  return (
    <>
      <span className={`computer-icon ${platform ?? "unknown"}`}>
        <Icon aria-hidden="true" />
      </span>
      <span className="platform-name">{t(name)}</span>
    </>
  );
}
