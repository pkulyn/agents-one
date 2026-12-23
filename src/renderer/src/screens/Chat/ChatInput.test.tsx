import { createRef } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// ChatInput pulls translations through useI18n (which requires the i18next
// provider). Stub it so the component can render in isolation; the keys are
// irrelevant to keyboard behavior.
vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
    setLocale: vi.fn(),
  }),
}));

vi.mock("./hooks/useVoiceInput", () => ({
  useVoiceInput: () => ({
    supported: false,
    recording: false,
    elapsedSeconds: 0,
    recordingLimitSeconds: null,
    transcribing: false,
    error: null,
    toggle: vi.fn(),
  }),
}));

import { ChatInput, type ChatInputHandle } from "./ChatInput";

afterEach(cleanup);

function renderInput(
  slashCommands?: React.ComponentProps<typeof ChatInput>["slashCommands"],
  options: Partial<React.ComponentProps<typeof ChatInput>> = {},
): {
  onSubmit: ReturnType<typeof vi.fn>;
  textarea: HTMLTextAreaElement;
} {
  const onSubmit = vi.fn();
  render(
    <ChatInput
      isLoading={false}
      onSubmit={onSubmit}
      onAbort={vi.fn()}
      slashCommands={slashCommands}
      {...options}
    />,
  );
  const textarea = screen.getByPlaceholderText(
    "chat.typeMessage",
  ) as HTMLTextAreaElement;
  return { onSubmit, textarea };
}

it("offers only the normal send action after text is entered", () => {
  const { onSubmit, textarea } = renderInput();
  fireEvent.change(textarea, { target: { value: "hello" } });
  expect(screen.queryByTitle("chat.quickAskTitle")).not.toBeInTheDocument();
  fireEvent.click(screen.getByTitle("chat.send"));
  expect(onSubmit).toHaveBeenCalledWith("hello", []);
});

describe("ChatInput — CJK IME Enter handling", () => {
  // Repro: typing Korean (or any CJK IME), the final syllable stays in
  // composition. macOS Chromium can deliver the finalizing Enter as a plain
  // keydown (isComposing=false, keyCode=13) before compositionend commits the
  // last syllable, so submitting on that keydown sends a truncated message.
  it("does not submit while an IME composition is still active", () => {
    const { onSubmit, textarea } = renderInput();

    fireEvent.compositionStart(textarea);
    // State only holds what was committed so far — last syllable not yet in.
    fireEvent.change(textarea, { target: { value: "안녕하세" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Must not fire — otherwise the truncated "안녕하세" goes out.
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits the full text after composition ends", () => {
    const { onSubmit, textarea } = renderInput();

    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "안녕하세" } });
    fireEvent.keyDown(textarea, { key: "Enter" }); // swallowed: still composing

    // compositionend commits the last syllable; React flushes the full value.
    fireEvent.compositionEnd(textarea, { target: { value: "안녕하세요" } });
    fireEvent.change(textarea, { target: { value: "안녕하세요" } });
    fireEvent.keyDown(textarea, { key: "Enter" }); // now a real submit

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("안녕하세요", []);
  });
});

describe("ChatInput — slash command palette", () => {
  it("opens on slash and filters commands while typing", () => {
    const { textarea } = renderInput();

    fireEvent.change(textarea, { target: { value: "/" } });
    expect(
      screen.getByRole("dialog", { name: "chat.commandsTitle" }),
    ).toBeTruthy();
    expect(screen.getByText("agents")).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "/lea" } });
    expect(screen.getByText("learn")).toBeTruthy();
    expect(screen.queryByText("agents")).toBeNull();
  });

  it("keeps the palette non-modal and lets a skill command be selected", () => {
    const { onSubmit, textarea } = renderInput([
      {
        name: "/skill-creator",
        description: "Create or update a reusable skill",
        category: "tools",
      },
    ]);

    fireEvent.change(textarea, { target: { value: "/skill" } });
    expect(
      screen.getByRole("dialog", { name: "chat.commandsTitle" }),
    ).toHaveAttribute("aria-modal", "false");

    fireEvent.click(screen.getByRole("option", { name: /skill-creator/i }));
    expect(onSubmit).toHaveBeenCalledWith("/skill-creator", []);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("dismisses the palette on outside pointer input without blocking it", () => {
    const { textarea } = renderInput();
    const outside = document.createElement("button");
    document.body.append(outside);

    fireEvent.change(textarea, { target: { value: "/lea" } });
    fireEvent.pointerDown(outside);

    expect(screen.queryByRole("dialog")).toBeNull();
    outside.remove();
  });

  it("closes with Escape from anywhere in the modal while keeping the draft", () => {
    const { textarea } = renderInput();

    fireEvent.change(textarea, { target: { value: "/lea" } });
    const option = screen.getByRole("option", { name: /learn/i });
    option.focus();
    fireEvent.keyDown(option, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(textarea.value).toBe("/lea");
    expect(document.activeElement).toBe(textarea);
  });

  it("virtualizes large command catalogs", () => {
    const commands = Array.from({ length: 1_000 }, (_, index) => ({
      name: `/command-${index}`,
      description: `Command ${index}`,
      category: "agent" as const,
    }));
    const { textarea } = renderInput(commands);

    fireEvent.change(textarea, { target: { value: "/" } });

    expect(screen.getByText("1000 commands")).toBeTruthy();
    expect(screen.getAllByRole("option").length).toBeLessThan(30);
    expect(screen.getByText("command-0")).toBeTruthy();
    expect(screen.queryByText("command-999")).toBeNull();

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(screen.getByText("command-999")).toBeTruthy();
    expect(screen.queryByText("command-0")).toBeNull();
  });

  it("shows Runtime command source and availability metadata", () => {
    const { textarea } = renderInput([
      {
        name: "/review",
        description: "Review the current patch",
        category: "tools",
        argumentHint: "[--strict]",
        source: "plugin",
        availability: "idle",
      },
    ]);

    fireEvent.change(textarea, { target: { value: "/" } });

    expect(screen.getByText("plugin · idle")).toBeTruthy();
    expect(screen.getByText("[--strict]")).toBeTruthy();
  });
});

describe("ChatInput — attachments while a queued runtime run is finishing", () => {
  it("keeps attachments locked by default during a run", () => {
    renderInput(undefined, { isLoading: true });

    expect(screen.getByRole("button", { name: "chat.attach" })).toBeDisabled();
  });

  it("allows transports with a follow-up queue to pick an attachment", () => {
    renderInput(undefined, {
      isLoading: true,
      attachmentsEnabled: true,
      allowAttachmentsWhileLoading: true,
    });

    expect(screen.getByRole("button", { name: "chat.attach" })).toBeEnabled();
  });
});

it("sends supplemental input while keeping Stop available", () => {
  const onAbort = vi.fn();
  const { onSubmit, textarea } = renderInput(undefined, {
    isLoading: true,
    runningSendLabel: "Send update",
    onAbort,
  });
  fireEvent.change(textarea, { target: { value: "Use the revised scope" } });
  fireEvent.click(screen.getByRole("button", { name: "Send update" }));
  expect(onSubmit).toHaveBeenCalledWith("Use the revised scope", []);
  fireEvent.click(screen.getByTitle("common.stop"));
  expect(onAbort).toHaveBeenCalledTimes(1);
});

describe("skill selection in the shared composer", () => {
  const commands = [
    {
      name: "/skills",
      description: "Choose skills",
      category: "tools" as const,
      insertText: "/skill",
    },
    {
      name: "/skill user:pdf",
      skillName: "pdf",
      insertText: "/skill user:pdf ",
      description: "Read and create PDF files",
      category: "tools" as const,
      source: "skill" as const,
    },
    {
      name: "/skill user:reader",
      skillName: "reader",
      insertText: "/skill user:reader ",
      description: "Read documents",
      category: "tools" as const,
      source: "skill" as const,
    },
  ];
  it("filters skill choices and completes a draft without executing the list command", () => {
    const { textarea, onSubmit } = renderInput(commands);
    fireEvent.change(textarea, { target: { value: "/skill" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(textarea, { target: { value: "/skill pdf" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");
    expect(screen.getByText("pdf")).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(textarea, { target: { value: "summarize this" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("/skill user:pdf summarize this", []);
  });
  it("offers bare names without hijacking ordinary messages", () => {
    const { textarea, onSubmit } = renderInput(commands);
    fireEvent.change(textarea, { target: { value: "read" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("read", []);
    fireEvent.change(textarea, { target: { value: "read today" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(textarea, { target: { value: "READER" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("reader")).toBeVisible();
    fireEvent.change(textarea, { target: { value: "pdf" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "common.remove reader" }),
    );
    expect(textarea.value).toBe("pdf");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith("pdf", []);
  });

  it("keeps completion opt-in through composition and Escape", () => {
    const { textarea, onSubmit } = renderInput(commands);
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "pdf" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.compositionEnd(textarea);
    expect(textarea.value).toBe("pdf");
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("pdf", []);
  });

  it("keeps the selected route across submission, history and rejected drafts", () => {
    const ref = createRef<ChatInputHandle>();
    const { textarea, onSubmit } = renderInput(
      [
        ...commands,
        {
          ...commands[1],
          name: "/skill agents-user:reader",
          skillName: "reader",
          insertText: "/skill agents-user:reader ",
          description: "Other reader",
        },
      ],
      { ref },
    );
    fireEvent.change(textarea, { target: { value: "rea" } });
    fireEvent.click(screen.getByRole("option", { name: /Other reader/ }));
    fireEvent.change(textarea, { target: { value: "summarize" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith(
      "/skill agents-user:reader summarize",
      [],
    );
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(screen.getByText("reader")).toBeVisible();
    expect(textarea.value).toBe("summarize");
    act(() => ref.current!.restore("/skill user:pdf revise"));
    expect(textarea.value).toBe("revise");
    expect(screen.getByText("pdf")).toBeVisible();
    textarea.setSelectionRange(0, 0);
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.queryByText("pdf")).toBeNull();
    expect(textarea.value).toBe("revise");
  });

  it("completes native skills with Tab and sends their original invocation", () => {
    const { textarea, onSubmit } = renderInput([
      {
        ...commands[1],
        name: "/skill:verify",
        skillName: "verify",
        insertText: "/skill:verify ",
      },
    ]);
    fireEvent.change(textarea, { target: { value: "ver" } });
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(screen.getByText("verify")).toBeVisible();
    expect(textarea.value).toBe("");
    fireEvent.change(textarea, { target: { value: "/test" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("/skill:verify /test", []);
  });

  it("keeps an unmatched skill query editable and cancellable", () => {
    const { textarea, onSubmit } = renderInput(commands);
    fireEvent.change(textarea, { target: { value: "/skills missing" } });
    expect(screen.getByText("chat.skillsEmpty")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(textarea.value).toBe("/skills missing");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
