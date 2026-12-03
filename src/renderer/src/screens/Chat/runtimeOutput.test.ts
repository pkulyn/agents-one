import { describe, expect, it } from "vitest";
import { summarizeTaskOutput } from "./runtimeOutput";

describe("summarizeTaskOutput", () => {
  it("surfaces the final Codex answer while retaining transport context", () => {
    const summary = summarizeTaskOutput(
      `Reading additional input from stdin...\n{"type":"item.completed","item":{"type":"error","message":"Falling back from WebSockets to HTTPS transport. request timed out"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"Runtime test succeeded."}}\n{"type":"turn.completed","usage":{"input_tokens":120,"output_tokens":8}}`,
    );

    expect(summary).toEqual({
      finalText: "Runtime test succeeded.",
      transportNote: "WebSocket unavailable; completed over HTTPS.",
      usage: "120 input / 8 output tokens",
      hasStructuredEvents: true,
    });
  });

  it("leaves normal plain-text runtime output alone", () => {
    expect(summarizeTaskOutput("plain output")).toEqual({
      hasStructuredEvents: false,
    });
  });

  it("does not treat a review containing JSON evidence as provider transport", () => {
    const review = [
      "[验收结论]",
      "状态：通过",
      "```json",
      '{"type":"result","result":"fixture"}',
      "```",
      '{"pass":true}',
    ].join("\n");
    expect(summarizeTaskOutput(review)).toEqual({ hasStructuredEvents: false });
  });

  it("does not promote a Pi tool-turn update to a final answer", () => {
    const message = {
      role: "assistant",
      content: [{ type: "text", text: "开始核对" }, { type: "toolCall" }],
    };
    const raw = [
      JSON.stringify({ type: "message_end", message }),
      JSON.stringify({ type: "agent_end", messages: [message] }),
    ].join("\n");
    expect(summarizeTaskOutput(raw)).toEqual({ hasStructuredEvents: true });
  });

  it("surfaces a Claude Code stream-json result without its startup metadata", () => {
    const summary = summarizeTaskOutput(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Claude is working."}]}}\n{"type":"result","result":"Claude task succeeded.","usage":{"input_tokens":20,"output_tokens":4}}',
    );

    expect(summary).toEqual({
      finalText: "Claude task succeeded.",
      usage: "20 input / 4 output tokens",
      hasStructuredEvents: true,
    });
  });

  it("removes leaked Pi reasoning and malformed tool-call markup", () => {
    const summary = summarizeTaskOutput(
      '{"type":"agent_end","messages":[{"role":"assistant","content":[{"type":"text","text":"我来检查一下。 <tool_call>dir</think>"}]}]}',
    );

    expect(summary).toEqual({ hasStructuredEvents: true });
  });

  it("keeps Pi final text after a completed internal block", () => {
    const summary = summarizeTaskOutput(
      '{"type":"agent_end","messages":[{"role":"assistant","content":[{"type":"text","text":"<think>inspect</think><tool_call>ls</tool_call>项目已检查完成。"}]}]}',
    );

    expect(summary).toEqual({
      finalText: "项目已检查完成。",
      hasStructuredEvents: true,
    });
  });
});
