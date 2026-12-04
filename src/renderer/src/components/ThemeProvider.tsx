import { createContext, useContext, useEffect, useState } from "react";
import {
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  LEGACY_THEME_STORAGE_KEY,
  THEMES,
  THEME_STORAGE_KEY as STORAGE_KEY,
} from "../constants";
import { readMigratedStorageValue } from "../utils/brandMigration";

/** "system" follows the OS preference; any other value is a theme id. */
type Theme = "system" | string;

interface ThemeContextValue {
  /** The user's selection: "system" or a specific theme id. */
  theme: Theme;
  /** The theme id actually applied to <html> (never "system"). */
  resolved: string;
  setTheme: (theme: Theme) => void;
  /** Whether corners are rounded (radius tokens) or squared off (0). */
  rounded: boolean;
  setRounded: (rounded: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "system",
  resolved: DEFAULT_DARK_THEME,
  setTheme: () => {},
  rounded: true,
  setRounded: () => {},
});

const THEME_IDS = new Set(THEMES.map((t) => t.id));
const RADIUS_STORAGE_KEY = "agents-one.rounded.v1";
const LEGACY_RADIUS_STORAGE_KEY = "hermes-rounded";

function getSystemTheme(): string {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? DEFAULT_DARK_THEME
    : DEFAULT_LIGHT_THEME;
}

function resolve(theme: Theme): string {
  return theme === "system" ? getSystemTheme() : theme;
}

export function ThemeProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [theme, setThemeState] = useState<Theme>(() => {
    const stored = readMigratedStorageValue(
      STORAGE_KEY,
      LEGACY_THEME_STORAGE_KEY,
    );
    if (stored === "system" || (stored && THEME_IDS.has(stored))) return stored;
    return DEFAULT_DARK_THEME;
  });
  const [resolved, setResolved] = useState<string>(() => resolve(theme));
  const [rounded, setRoundedState] = useState<boolean>(
    () =>
      readMigratedStorageValue(
        RADIUS_STORAGE_KEY,
        LEGACY_RADIUS_STORAGE_KEY,
      ) !== "false",
  );

  function setTheme(next: Theme): void {
    setThemeState(next);
    localStorage.setItem(STORAGE_KEY, next);
  }

  function setRounded(next: boolean): void {
    setRoundedState(next);
    localStorage.setItem(RADIUS_STORAGE_KEY, String(next));
  }

  // Listen for system preference changes
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    function onChange(): void {
      if (theme === "system") {
        setResolved(getSystemTheme());
      }
    }
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  // Update resolved whenever theme changes
  useEffect(() => {
    setResolved(resolve(theme));
  }, [theme]);

  // Apply data-theme attribute to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", resolved);
    if (window.electron?.process.platform !== "win32") return;
    const tokens = getComputedStyle(root);
    void window.agentsOneAPI
      .setTitleBarColors?.(
        tokens.getPropertyValue("--bg-secondary").trim(),
        tokens.getPropertyValue("--text-primary").trim(),
      )
      .catch(() => {
        /* The themed drag area remains usable. */
      });
  }, [resolved]);

  // Apply data-radius attribute to <html> ("none" squares off all corners)
  useEffect(() => {
    document.documentElement.setAttribute(
      "data-radius",
      rounded ? "default" : "none",
    );
  }, [rounded]);

  return (
    <ThemeContext.Provider
      value={{ theme, resolved, setTheme, rounded, setRounded }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
