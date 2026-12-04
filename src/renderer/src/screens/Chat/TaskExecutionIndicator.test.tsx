import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { t as translate } from "../../../../shared/i18n";
import { I18nProvider } from "../../components/I18nProvider";
import {
  ChatElapsedTime,
  formatTaskElapsed,
  TaskExecutionIndicator,
} from "./TaskExecutionIndicator";

it("counts from the actual start time and does not wrap at one hour", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(3_600_000);
    const { container, unmount } = render(
      <I18nProvider>
        <TaskExecutionIndicator startedAt={1000} />
      </I18nProvider>,
    );
    expect(
      container.querySelector(".chat-task-execution-ring"),
    ).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("timer").textContent).toMatch(
      /(?:59分59秒|59m 59s)/,
    );
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("timer").textContent).toMatch(
      /(?:1小时0分1秒|1h 0m 1s)/,
    );
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    const zh = (key: string, options?: Record<string, unknown>): string =>
      translate(key, "zh-CN", options);
    expect(formatTaskElapsed(-1, zh)).toBe("0秒");
    expect(formatTaskElapsed(19000, zh)).toBe("19秒");
    expect(formatTaskElapsed(2108, zh, "tenth")).toBe("2.1秒");
    expect(formatTaskElapsed(891, zh, "tenth")).toBe("0.8秒");
    expect(formatTaskElapsed(6, zh, "tenth")).toBe("0.1秒");
    expect(formatTaskElapsed(0, zh, "tenth")).toBe("0.1秒");
    expect(formatTaskElapsed(100, zh, "tenth")).toBe("0.1秒");
    expect(formatTaskElapsed(60_125, zh, "tenth")).toBe("1分0.1秒");
    expect(formatTaskElapsed(134000, zh)).toBe("2分14秒");
    expect(formatTaskElapsed(3727000, zh)).toBe("1小时2分7秒");
  } finally {
    vi.useRealTimers();
  }
});

it("freezes the elapsed label at a tool boundary instead of counting tool time", () => {
  const { rerender } = render(
    <I18nProvider>
      <ChatElapsedTime startedAt={1000} />
    </I18nProvider>,
  );
  rerender(
    <I18nProvider>
      <ChatElapsedTime startedAt={1000} endedAt={9000} />
    </I18nProvider>,
  );
  expect(screen.getByRole("timer").textContent).toMatch(/^(?:8秒|8s)$/);
});
