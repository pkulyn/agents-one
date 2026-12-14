import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationFiles } from "./ConversationFiles";
import { AgentMarkdown } from "./AgentMarkdown";
vi.mock("./useI18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const path = "D:/Users/demo/Desktop/示例 周报(V1.0).md";
const delivery = { conversationId: "c", messageId: "m", artifacts: [] };
beforeEach(() => {
  Object.defineProperty(window, "agentsOneAPI", {
    configurable: true,
    value: {
      conversationFileInfo: vi.fn().mockResolvedValue({
        name: "示例 周报(V1.0).md",
        path,
        relativePath: "../Desktop/示例 周报(V1.0).md",
        size: 1234,
        image: false,
      }),
      conversationFileAction: vi.fn().mockResolvedValue(true),
    },
  });
});
it("shows a remote delivery's provenance without taking authority from its source path", async () => {
  const source = "C:/WinPC/default-workspace/fixture.md";
  const checksum = "f".repeat(64);
  const { container } = render(
    <ConversationFiles
      delivery={{
        ...delivery,
        artifacts: [
          {
            kind: "file",
            id: "remote-1",
            label: "fixture.md",
            sourceMachine: "WinPC",
            sourcePath: source,
            sha256: checksum,
          },
        ],
      }}
      content="Delivered"
    >
      Delivered
    </ConversationFiles>,
  );
  await waitFor(() =>
    expect(container.querySelector(".chat-delivered-file")).not.toBeNull(),
  );
  expect(container.querySelector(".chat-delivered-file")).toHaveAttribute(
    "title",
    `WinPC\n${source}\nSHA-256: ${checksum}`,
  );
  fireEvent.click(screen.getByRole("button", { name: /fixture.md/ }));
  expect(window.agentsOneAPI.conversationFileAction).toHaveBeenCalledWith(
    { conversationId: "c", messageId: "m", artifactId: "remote-1" },
    "open",
    expect.any(Object),
  );
});

describe("delivered documents", () => {
  it("keeps list structure, renders clickable references without delivery cards, and routes the native menu to the same reply", async () => {
    const content = "1. 已完成文件：`" + path + "`\n2. 其他说明不变。";
    const { container } = render(
      <ConversationFiles delivery={delivery} content={content}>
        <AgentMarkdown>{content}</AgentMarkdown>
      </ConversationFiles>,
    );
    await waitFor(() =>
      expect(container.querySelector(".chat-document-link")).not.toBeNull(),
    );
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    const link = container.querySelector(".chat-document-link")!;
    expect(link.textContent).toBe("示例 周报(V1.0).md");
    expect(link.getAttribute("title")).toBe(path);
    fireEvent.click(link);
    expect(window.agentsOneAPI.conversationFileAction).toHaveBeenCalledWith(
      { conversationId: "c", messageId: "m", path },
      "open",
      expect.any(Object),
    );
    fireEvent.contextMenu(link);
    expect(window.agentsOneAPI.conversationFileAction).toHaveBeenCalledWith(
      expect.any(Object),
      "menu",
      expect.objectContaining({
        openWith: "chat.files.openWith",
        copyRelative: "chat.files.copyRelative",
      }),
    );
    expect(container.querySelectorAll(".chat-document-card")).toHaveLength(0);
    expect(link.querySelector(".file-type-icon")).toHaveAttribute(
      "data-file-type",
      "markdown",
    );
  });
  it("renders a Markdown file link without navigating the browser", async () => {
    const content = "文件：[周报](<" + path + ">)";
    const { container } = render(
      <ConversationFiles delivery={delivery} content={content}>
        <AgentMarkdown>{content}</AgentMarkdown>
      </ConversationFiles>,
    );
    await waitFor(() =>
      expect(container.querySelector(".chat-document-link")?.textContent).toBe(
        "周报",
      ),
    );
  });
  it("retains unverified paths as text, and displays actual diff counts excluding headers", async () => {
    vi.mocked(window.agentsOneAPI.conversationFileInfo).mockResolvedValue(null);
    const content = "`" + path + "`";
    const diffs = {
      ...delivery,
      artifacts: [
        {
          kind: "diff" as const,
          label: "周报修订",
          content:
            "--- a/report.md\n+++ b/report.md\n@@ -1 +1,2 @@\n-old\n+new\n+detail",
        },
      ],
    };
    const { container } = render(
      <ConversationFiles delivery={diffs} content={content}>
        <AgentMarkdown>{content}</AgentMarkdown>
      </ConversationFiles>,
    );
    await waitFor(() =>
      expect(window.agentsOneAPI.conversationFileInfo).toHaveBeenCalled(),
    );
    expect(container.querySelector(".chat-document-link")).toBeNull();
    expect(screen.getByText("+2")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
    expect(container.querySelector("code")?.textContent).toBe(path);
  });
});

it("keeps resolved file cards mounted when progress recreates equivalent delivery objects", async () => {
  const content = "生成完成。";
  const artifact = {
    id: "generated-1",
    kind: "file" as const,
    label: "报告.md",
  };
  const view = render(
    <ConversationFiles
      delivery={{ ...delivery, artifacts: [artifact] }}
      content={content}
    >
      <AgentMarkdown>{content}</AgentMarkdown>
    </ConversationFiles>,
  );
  await waitFor(() =>
    expect(view.container.querySelector(".chat-document-card")).not.toBeNull(),
  );
  const card = view.container.querySelector(".chat-document-card");
  expect(window.agentsOneAPI.conversationFileInfo).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 5; i++)
    view.rerender(
      <ConversationFiles
        delivery={{ ...delivery, artifacts: [{ ...artifact }] }}
        content={content}
      >
        <AgentMarkdown>{content}</AgentMarkdown>
      </ConversationFiles>,
    );
  expect(window.agentsOneAPI.conversationFileInfo).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector(".chat-document-card")).toBe(card);
});
it("hides the internal OpenCode snapshot summary while retaining actual revision diffs", () => {
  render(
    <ConversationFiles
      delivery={{
        ...delivery,
        artifacts: [
          {
            kind: "diff",
            label: "OpenCode 受控写入摘要",
            content: "report.md\t123 bytes",
          },
          {
            kind: "diff",
            label: "代码修订",
            content: "@@ -1 +1 @@\n-old\n+new",
          },
        ],
      }}
      content="完成"
    >
      <span>完成</span>
    </ConversationFiles>,
  );
  expect(screen.queryByText("OpenCode 受控写入摘要")).not.toBeInTheDocument();
  expect(screen.getByText("代码修订")).toBeVisible();
});

it("keeps verified file metadata and actions without the redundant artifact summary", async () => {
  const { container } = render(
    <ConversationFiles
      delivery={{
        ...delivery,
        artifacts: [
          {
            id: "file1",
            kind: "file",
            label: "示例 周报(V1.0).md",
            changeSummary: "Unnecessary generated document notes",
          },
        ],
      }}
      content="已完成"
    >
      <span>已完成</span>
    </ConversationFiles>,
  );
  await waitFor(() =>
    expect(container.querySelector(".chat-document-card")).not.toBeNull(),
  );
  expect(
    container.querySelectorAll(".chat-document-description small"),
  ).toHaveLength(1);
  expect(screen.queryByText("Unnecessary generated document notes")).toBeNull();
  fireEvent.click(container.querySelector(".chat-document-main")!);
  expect(window.agentsOneAPI.conversationFileAction).toHaveBeenCalledWith(
    expect.objectContaining({ artifactId: "file1" }),
    "open",
    expect.any(Object),
  );
});

describe("legacy remote artifact kinds", () => {
  it("renders a final-kind downloadable artifact as a document card", async () => {
    (
      window.agentsOneAPI.conversationFileInfo as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      name: "report.md",
      path: "D:/tmp/report.md",
      relativePath: "report.md",
      size: 37,
      image: false,
    });
    const { container } = render(
      <ConversationFiles
        delivery={{
          conversationId: "c",
          messageId: "m",
          artifacts: [
            {
              kind: "final",
              id: "artifact-1",
              label: "report.md",
              mime: "text/markdown",
              size: 37,
            },
          ],
        }}
        content="文档已生成。"
      >
        <span>文档已生成。</span>
      </ConversationFiles>,
    );
    await waitFor(() =>
      expect(container.querySelector(".chat-document-card")).not.toBeNull(),
    );
    expect(window.agentsOneAPI.conversationFileInfo).toHaveBeenCalledWith({
      conversationId: "c",
      messageId: "m",
      artifactId: "artifact-1",
    });
  });
});

it("hides only the anonymous echo of a matching explicit delivery", async () => {
  const file = {
    kind: "file" as const,
    label: "brief.md",
    sha256: "1".repeat(64),
    size: 22,
  };
  const { container } = render(
    <ConversationFiles
      delivery={{
        ...delivery,
        artifacts: [
          { ...file, id: "copy" },
          {
            ...file,
            id: "source",
            sourcePath: "C:/brief.md",
            sourceMachine: "WinPC",
          },
          { ...file, id: "other", sha256: "2".repeat(64) },
        ],
      }}
      content="test"
    >
      test
    </ConversationFiles>,
  );
  await waitFor(() =>
    expect(container.querySelectorAll(".chat-delivered-file")).toHaveLength(2),
  );
  expect(container.querySelector('[title*="WinPC"]')).not.toBeNull();
});
