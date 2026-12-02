import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const activeLocale = vi.hoisted(() => ({ value: "zh-CN" as "en" | "zh-CN" }));

vi.mock("../../components/useI18n", async () => {
  const { t } = await vi.importActual<typeof import("../../../../shared/i18n")>(
    "../../../../shared/i18n",
  );
  return {
    useI18n: () => ({
      t: (key: string, options?: Record<string, unknown>): string =>
        t(key, activeLocale.value, options),
    }),
  };
});

import { OfficeFileHistoryDialog } from "./OfficeFileHistoryDialog";

function installApi(
  overrides: Partial<{
    list: ReturnType<typeof vi.fn>;
    rollback: ReturnType<typeof vi.fn>;
  }> = {},
): void {
  const list =
    overrides.list ||
    vi.fn().mockResolvedValue([
      {
        id: "snapshot-1",
        path: "src/app.ts",
        operation: "write",
        bytes: 12,
        createdAt: Date.now(),
        afterSha256: "a".repeat(64),
      },
    ]);
  const rollback = overrides.rollback || vi.fn().mockResolvedValue({});
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: {
      listOfficeWorkspaceSnapshots: list,
      rollbackOfficeWorkspaceSnapshot: rollback,
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OfficeFileHistoryDialog", () => {
  it("lists Office snapshots and restores after confirmation", async () => {
    const list = vi.fn().mockResolvedValue([
      {
        id: "snapshot-1",
        path: "src/app.ts",
        operation: "write",
        bytes: 12,
        createdAt: Date.now(),
        afterSha256: "a".repeat(64),
      },
    ]);
    const rollback = vi.fn().mockResolvedValue({});
    installApi({ list, rollback });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <OfficeFileHistoryDialog
        workspace="C:/project"
        onClose={() => undefined}
      />,
    );

    expect(await screen.findByText("src/app.ts")).toBeTruthy();
    expect(screen.getByText(/修改/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /恢复此版本/ }));

    await waitFor(() =>
      expect(rollback).toHaveBeenCalledWith(
        "C:/project",
        "snapshot-1",
        "a".repeat(64),
      ),
    );
    expect(await screen.findByText(/已恢复 src\/app.ts/)).toBeTruthy();
  });

  it("does not roll back when the user cancels confirmation", async () => {
    const rollback = vi.fn();
    installApi({ rollback });
    vi.spyOn(window, "confirm").mockReturnValue(false);

    render(
      <OfficeFileHistoryDialog
        workspace="C:/project"
        onClose={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /恢复此版本/ }));
    expect(rollback).not.toHaveBeenCalled();
  });
});
