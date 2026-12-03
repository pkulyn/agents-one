import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../../components/I18nProvider";
import {
  formatTaskElapsed,
  TaskExecutionIndicator,
} from "./TaskExecutionIndicator";

it("counts from the actual start time and does not wrap at one hour", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(3_600_000);
    const { unmount } = render(
      <I18nProvider>
        <TaskExecutionIndicator startedAt={1000} />
      </I18nProvider>,
    );
    expect(screen.getByRole("timer")).toHaveTextContent("00:59:59");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("timer")).toHaveTextContent("01:00:01");
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(formatTaskElapsed(-1)).toBe("00:00:00");
  } finally {
    vi.useRealTimers();
  }
});
