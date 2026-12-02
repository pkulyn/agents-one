import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToolActivityGroup } from "./HistoryRow";
import type { ToolCallMessage, ToolResultMessage } from "./types";

function call(office: boolean): ToolCallMessage {
  return {
    id: "call",
    kind: "tool_call",
    role: "agent",
    callId: "call-1",
    name: "write",
    args: '{"path":"collab-proof.txt"}',
    status: "completed",
    ...(office ? { office: true } : {}),
  };
}

function result(office: boolean): ToolResultMessage {
  return {
    id: "result",
    kind: "tool_result",
    role: "agent",
    callId: "call-1",
    name: "write",
    content: "Successfully wrote to collab-proof.txt",
    ...(office ? { office: true } : {}),
  };
}

describe("ToolActivityGroup", () => {
  it("shows an Office badge on Office workspace tool rows", () => {
    render(
      <ToolActivityGroup
        items={[call(true), result(true)]}
        showAvatar={false}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: /write/i })[0]);
    expect(screen.getAllByText("Office").length).toBeGreaterThan(0);
  });

  it("omits the Office badge for local tool rows", () => {
    render(
      <ToolActivityGroup
        items={[call(false), result(false)]}
        showAvatar={false}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: /write/i })[0]);
    expect(screen.queryByText("Office")).not.toBeInTheDocument();
  });
});
