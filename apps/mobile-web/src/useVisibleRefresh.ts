import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { codeOf, MobileWebError } from "./mobile-api";

export type RefreshOutcome =
  | void
  | "retry"
  | "approval_pending"
  | "live_run"
  | "rate_limited"
  | number;

export function refreshOutcome(error: unknown): RefreshOutcome {
  const code = codeOf(error);
  if (code === "rate_limited")
    return error instanceof MobileWebError
      ? (error.retryAfterMs ?? "rate_limited")
      : "rate_limited";
  if (
    ["connection_unavailable", "owner_offline", "owner_unavailable"].includes(
      code,
    )
  )
    return "retry";
}

/** Coalesce refreshes; backgrounding a tab aborts reads, not task writes. */
export function useVisibleRefresh(
  enabled: boolean,
  interval: number,
  read: (signal: AbortSignal) => Promise<RefreshOutcome>,
): () => void {
  const onRead = useEffectEvent(read);
  const trigger = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let stopped = false;
    let failures = 0;
    let rateLimitedUntil = 0;
    let wakePending = false;
    let lastNetworkWake = -Infinity;
    const run = (): void => {
      if (
        controller ||
        document.visibilityState !== "visible" ||
        stopped ||
        !navigator.onLine
      )
        return;
      window.clearTimeout(timer);
      if (rateLimitedUntil > Date.now()) {
        timer = window.setTimeout(run, rateLimitedUntil - Date.now());
        return;
      }
      const current = new AbortController();
      controller = current;
      const finish = (outcome: RefreshOutcome): void => {
        if (controller !== current) return;
        controller = undefined;
        const retryOnWake = wakePending && outcome === "retry";
        wakePending = false;
        let delay = interval;
        if (outcome === "rate_limited" || typeof outcome === "number") {
          delay =
            typeof outcome === "number" ? outcome : Math.max(interval, 15_000);
          rateLimitedUntil = Date.now() + delay;
        } else if (outcome === "retry") {
          delay = retryOnWake
            ? 0
            : Math.min(interval, 2_000 * 2 ** Math.min(failures, 4));
          failures++;
        } else {
          failures = 0;
          if (outcome === "approval_pending") delay = 1_500;
          else if (outcome === "live_run") delay = Math.min(interval, 4_000);
        }
        if (!stopped && document.visibilityState === "visible")
          timer = window.setTimeout(run, delay);
      };
      void onRead(current.signal).then(finish, () => finish("retry"));
    };
    const wake = (): void => {
      if (document.visibilityState !== "visible") return;
      if (controller) wakePending = true;
      else run();
    };
    const suspend = (): void => {
      window.clearTimeout(timer);
      const old = controller;
      controller = undefined;
      old?.abort();
      wakePending = false;
    };
    const online = (): void => {
      if (
        document.visibilityState !== "visible" ||
        Date.now() - lastNetworkWake < 500
      )
        return;
      lastNetworkWake = Date.now();
      // Wi-Fi and cell handoffs can leave a GET on the old socket until its
      // deadline. Refresh on the new network; rate-limit time still applies.
      suspend();
      run();
    };
    const visibility = (): void => {
      if (document.visibilityState === "visible") wake();
      else suspend();
    };
    trigger.current = run;
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", online);
    const offline = (): void => {
      lastNetworkWake = -Infinity;
      suspend();
    };
    window.addEventListener("offline", offline);
    window.addEventListener("pageshow", wake);
    run();
    return () => {
      stopped = true;
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pageshow", wake);
      trigger.current = () => {};
    };
  }, [enabled, interval]);
  return useCallback(() => trigger.current(), []);
}
