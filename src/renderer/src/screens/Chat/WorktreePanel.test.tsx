import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WorktreePanel } from "./WorktreePanel";

vi.mock("../../components/useI18n", () => {
  const t = (key: string): string => key;
  return { useI18n: () => ({ t }) };
});
vi.mock("./FileViewer", () => ({ FileViewer: () => null }));

it("uses small delivery icons for files but not directories", async () => {
  vi.stubGlobal("agentsOneAPI", {
    readWorkspaceDirectory: async () => [
      { name: "report.DOCX", isDirectory: false },
      { name: "folder.pdf", isDirectory: true },
    ],
  });
  try {
    const { container } = render(<WorktreePanel workspaceId="project" />);
    await screen.findByText("report.DOCX");
    expect(container.querySelectorAll(".file-type-icon")).toHaveLength(1);
    expect(
      container.querySelector('[data-file-type="docx"]')?.getAttribute("width"),
    ).toBe("16");
    expect(container.querySelector(".worktree-folder-icon")).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});
