import { describe, expect, it } from "vitest";
import {
  parseRuntimeQuestion,
  RUNTIME_QUESTION_INSTRUCTION,
  stripRuntimeDeliveryBlocks,
} from "./runtime-question";

describe("Runtime question blocks", () => {
  it("extracts a structured question and strips it from the visible answer", () => {
    const parsed = parseRuntimeQuestion(
      [
        "我先确认一下范围。",
        "[Agents One 提问]",
        '{"question":"先处理哪个文件？","choices":["src/main.ts","README.md"],"allowFreeText":true}',
        "[/Agents One 提问]",
      ].join("\n"),
    );
    expect(parsed.displayContent).toBe("我先确认一下范围。");
    expect(parsed.question).toEqual({
      question: "先处理哪个文件？",
      choices: ["src/main.ts", "README.md"],
      allowFreeText: true,
    });
  });

  it("accepts a fenced JSON payload and option objects", () => {
    const parsed = parseRuntimeQuestion(
      [
        "需要你选择：",
        "[Agents One 提问]",
        "```json",
        '{"question":"运行哪个目录？","choices":[{"label":"项目目录"},{"value":"临时目录"}]}',
        "```",
        "[/Agents One 提问]",
      ].join("\n"),
    );
    expect(parsed.question?.choices).toEqual(["项目目录", "临时目录"]);
    expect(parsed.question?.allowFreeText).toBe(false);
    expect(parsed.displayContent).toBe("需要你选择：");
  });

  it("recovers complete inline JSON missing its closing marker", () => {
    const body = `结论如下。
[Agents One 提问] {"question":"是否回填？","choices":["保留不动","回填"],"allowFreeText":true}`;
    expect(parseRuntimeQuestion(body)).toEqual({
      displayContent: "结论如下。",
      question: {
        question: "是否回填？",
        choices: ["保留不动", "回填"],
        allowFreeText: true,
      },
    });
    const partial = body.slice(0, -1);
    expect(parseRuntimeQuestion(partial)).toEqual({ displayContent: partial });
    expect(
      parseRuntimeQuestion(`${body}
保留后续说明`).displayContent,
    ).toBe(`${body}
保留后续说明`);
  });

  it("leaves an invalid block in the answer instead of deleting text", () => {
    const content =
      "结论如下。\n[Agents One 提问]\n{not-json}\n[/Agents One 提问]";
    const parsed = parseRuntimeQuestion(content);
    expect(parsed.displayContent).toBe(content);
    expect(parsed.question).toBeUndefined();
  });

  it("uses only the last valid block and keeps the instruction explicit", () => {
    const parsed = parseRuntimeQuestion(
      [
        "[Agents One 提问]",
        '{"question":"旧问题","choices":[]}',
        "[/Agents One 提问]",
        "中间说明。",
        "[Agents One 提问]",
        '{"question":"新问题","choices":["继续"]}',
        "[/Agents One 提问]",
      ].join("\n"),
    );
    expect(parsed.question?.question).toBe("新问题");
    expect(parsed.displayContent).toBe("中间说明。");
    expect(RUNTIME_QUESTION_INSTRUCTION).toContain("[Agents One 提问]");
    expect(RUNTIME_QUESTION_INSTRUCTION).toContain("allowFreeText");
    expect(RUNTIME_QUESTION_INSTRUCTION).toContain("问候、闲聊");
    expect(RUNTIME_QUESTION_INSTRUCTION).toContain("实质返工");
    expect(RUNTIME_QUESTION_INSTRUCTION).toContain("不替代工具权限确认");
  });
});

describe("Runtime delivery blocks", () => {
  it("removes a trailing delivery declaration from the visible answer", () => {
    expect(
      stripRuntimeDeliveryBlocks(
        "文档已生成。\n\n[交付物]\n路径：/office-workspace/report.md\n变更摘要：报告",
      ),
    ).toBe("文档已生成。");
  });

  it("keeps ordinary prose unchanged", () => {
    expect(stripRuntimeDeliveryBlocks("没有交付物。")).toBe("没有交付物。");
  });
});
