import { useState, useEffect, useCallback } from "react";
import { Toaster } from "react-hot-toast";
import { ThemeProvider, useTheme } from "./components/ThemeProvider";
import { FontProvider } from "./components/FontProvider";
import { ProfileModalProvider } from "./components/profile/ProfileModalProvider";
import { SettingsModalProvider } from "./components/settings/SettingsModalProvider";
import ErrorBoundary from "./components/ErrorBoundary";
import Layout from "./screens/Layout/Layout";
import agentsOneMark from "./assets/agents-one-mark.svg";
import SplashScreen from "./screens/SplashScreen/SplashScreen";
import { t as translate } from "../../shared/i18n";

type Screen = "splash" | "main";

// Minimum time for the complete contact → wordmark sequence. Gateway / config
// checks happen during this window, while the final wordmark gets a readable
// hold instead of disappearing as soon as its entrance finishes.
const SPLASH_MIN_MS = 2900;

/** Only the main shell may sync the primary window's native caption. */
function WindowsCaptionBar({
  startup,
}: {
  startup: boolean;
}): React.JSX.Element {
  const { resolved } = useTheme();
  useEffect(() => {
    // ThemeProvider applies the document theme in an effect. Read the CSS
    // tokens once that effect has run, not from a child effect before it.
    const callback = window.requestAnimationFrame(() => {
      const tokens = getComputedStyle(document.documentElement);
      void window.agentsOneAPI
        .setTitleBarColors?.(
          startup
            ? "#041426"
            : tokens.getPropertyValue("--bg-secondary").trim(),
          startup
            ? "#ececec"
            : tokens.getPropertyValue("--text-primary").trim(),
        )
        .catch(() => {
          /* The themed drag area remains usable. */
        });
    });
    return () => window.cancelAnimationFrame(callback);
  }, [resolved, startup]);
  return (
    <div className={`windows-caption-bar${startup ? " is-startup" : ""}`}>
      {!startup && (
        <span
          className="windows-caption-title"
          role="img"
          aria-label="Agents One"
        >
          {"Agents "}
          <span className="windows-caption-letter">
            <img src={agentsOneMark} alt="" />
          </span>
          ne
        </span>
      )}
    </div>
  );
}

function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>("splash");
  const [splashStatus, setSplashStatus] = useState<string | undefined>(
    undefined,
  );
  const isMac = window.electron?.process?.platform === "darwin";
  const isWindows = window.electron?.process?.platform === "win32";

  const runStartup = useCallback(async () => {
    const startedAt = Date.now();

    try {
      setSplashStatus(translate("navigation.shell.preparingWorkspace"));
      await window.agentsOneAPI.getConnectionConfig();
    } catch (err) {
      // Agents One is a Runtime aggregator. A transient connection/config
      // read must never block the desktop shell behind a first-install page.
      console.warn(
        "Startup connection check failed; opening the workspace.",
        err,
      );
    }

    setSplashStatus(undefined);
    const elapsed = Date.now() - startedAt;
    const wait = Math.max(0, SPLASH_MIN_MS - elapsed);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    setScreen("main");
  }, []);

  useEffect(() => {
    void runStartup();
  }, [runStartup]);

  const handleSplashFinished = useCallback(() => {
    /* splash transition is driven by the install check, not a timer */
  }, []);

  function renderScreen(): React.JSX.Element {
    switch (screen) {
      case "splash":
        return (
          <SplashScreen
            onFinished={handleSplashFinished}
            status={splashStatus}
          />
        );
      case "main":
        return <Layout />;
    }
  }

  return (
    <ThemeProvider>
      <FontProvider>
        <ProfileModalProvider>
          <SettingsModalProvider>
            <ErrorBoundary>
              <div
                className={`app${isMac ? " is-mac" : isWindows ? " is-windows" : ""}`}
              >
                {isMac && <div className="drag-region" />}
                {isWindows && (
                  <WindowsCaptionBar startup={screen === "splash"} />
                )}
                <div className="app-content">{renderScreen()}</div>
              </div>
              <Toaster
                position="bottom-right"
                reverseOrder={false}
                toastOptions={{
                  style: {
                    background: "var(--bg-elevated)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-bright)",
                    fontSize: 13,
                  },
                }}
              />
            </ErrorBoundary>
          </SettingsModalProvider>
        </ProfileModalProvider>
      </FontProvider>
    </ThemeProvider>
  );
}

export default App;
