import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentRuntimeRun } from "../../../../shared/agent-runtimes";
import { useLatestOutputMotion } from "./useLatestOutputMotion";

afterEach(() => vi.useRealTimers());

it("moves only on new output, closes on silence, and stops on completion", () => {
  vi.useFakeTimers();
  const run: AgentRuntimeRun = {
    id: "fixture",
    runtimeId: "agent",
    startedAt: 1,
    status: "running",
    output: "",
    events: [],
  };
  const hook = renderHook(({ runs }) => useLatestOutputMotion(runs), {
    initialProps: { runs: [run] },
  });
  expect(hook.result.current).toBe(false);
  const output = { ...run, output: "new text" };
  hook.rerender({ runs: [output] });
  expect(hook.result.current).toBe(true);
  act(() => vi.advanceTimersByTime(2_800));
  hook.rerender({ runs: [{ ...output }] });
  act(() => vi.advanceTimersByTime(250));
  expect(hook.result.current).toBe(false);
  hook.rerender({ runs: [{ ...output, output: "another text" }] });
  expect(hook.result.current).toBe(true);
  hook.rerender({ runs: [{ ...output, status: "succeeded" }] });
  expect(hook.result.current).toBe(false);
});
