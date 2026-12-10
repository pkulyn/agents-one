import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useVisibleRefresh, type RefreshOutcome } from "./useVisibleRefresh";

it("retries transient reads early and does not bypass rate-limit backoff on reconnect", async () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi
    .fn<(_signal: AbortSignal) => Promise<RefreshOutcome>>()
    .mockResolvedValueOnce("retry")
    .mockResolvedValueOnce("rate_limited")
    .mockResolvedValue(undefined);
  const { result, unmount } = renderHook(() =>
    useVisibleRefresh(true, 8_000, read),
  );
  try {
    await vi.advanceTimersByTimeAsync(1999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    act(result.current);
    act(() => window.dispatchEvent(new Event("online")));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    unmount();
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

it("recovers on the server's remaining rate window instead of restarting a fixed backoff", async () => {
  vi.useFakeTimers();
  const visible = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi
    .fn<(_signal: AbortSignal) => Promise<RefreshOutcome>>()
    .mockResolvedValueOnce(3_000)
    .mockResolvedValue(undefined);
  const { result, unmount } = renderHook(() =>
    useVisibleRefresh(true, 12_000, read),
  );
  try {
    await vi.advanceTimersByTimeAsync(2_999);
    act(result.current);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    visible.mockRestore();
    vi.useRealTimers();
  }
});

it("checks a pending approval sooner, then returns to the ordinary session cadence", async () => {
  vi.useFakeTimers();
  const visible = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi
    .fn<(_signal: AbortSignal) => Promise<RefreshOutcome>>()
    .mockResolvedValueOnce("approval_pending")
    .mockResolvedValue(undefined);
  const { unmount } = renderHook(() => useVisibleRefresh(true, 8_000, read));
  try {
    await vi.advanceTimersByTimeAsync(1_499);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    unmount();
    visible.mockRestore();
    vi.useRealTimers();
  }
});

it("replaces a stranded read on the new network without waiting for its timeout", async () => {
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const read = vi.fn(
    (_signal: AbortSignal) => new Promise<RefreshOutcome>(() => {}),
  );
  const { unmount } = renderHook(() => useVisibleRefresh(true, 12_000, read));
  try {
    expect(read).toHaveBeenCalledTimes(1);
    network.mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("offline")));
    expect(read.mock.calls[0][0].aborted).toBe(true);
    network.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("online")));
    expect(read).toHaveBeenCalledTimes(2);
    act(() => window.dispatchEvent(new Event("online")));
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0].aborted).toBe(false);
  } finally {
    unmount();
    visibility.mockRestore();
    network.mockRestore();
  }
});

it("polls one verified Run at four seconds and returns to idle cadence", async () => {
  vi.useFakeTimers();
  const visible = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi
    .fn<(_signal: AbortSignal) => Promise<RefreshOutcome>>()
    .mockResolvedValueOnce("live_run")
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(undefined);
  const { unmount } = renderHook(() => useVisibleRefresh(true, 8_000, read));
  try {
    await vi.advanceTimersByTimeAsync(3_999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    unmount();
    visible.mockRestore();
    vi.useRealTimers();
  }
});

it("coalesces foreground refresh and aborts reads while hidden", async () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi.fn((_signal: AbortSignal) => Promise.resolve());
  const { result, unmount } = renderHook(() =>
    useVisibleRefresh(true, 8_000, read),
  );
  try {
    expect(read).toHaveBeenCalledTimes(1);
    act(result.current);
    expect(read).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("hidden");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(read.mock.calls[0][0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    unmount();
    visibility.mockRestore();
    vi.useRealTimers();
  }
});
