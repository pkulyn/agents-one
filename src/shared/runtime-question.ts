/**
 * Structured question block shared by every Runtime transport.
 *
 * The block is prompt-level presentation, not a Gateway protocol change: any
 * agent can end its reply with a bounded question, and the renderer turns it
 * into the same interactive card used by the built-in clarify path.
 */
export const RUNTIME_QUESTION_OPEN = "[Agents One 提问]";
export const RUNTIME_QUESTION_CLOSE = "[/Agents One 提问]";

/**
 * Remove a trailing delivery declaration from the visible answer. The file
 * itself is shown as an artifact/file card, so repeating path and checksum in
 * prose is noise.
 */
export function stripRuntimeDeliveryBlocks(content: string): string {
  return content
    .replace(/\n*\[(?:交付物|交付契约)\][\s\S]*$/, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const RUNTIME_QUESTION_INSTRUCTION = [
  "[Agents One 提问格式]",
  "当你确实需要用户补充信息、做选择或确认时，在回复末尾追加一个提问块；没有需要用户回答的问题时不要输出该块：",
  RUNTIME_QUESTION_OPEN,
  '{"question":"需要用户回答的问题","choices":["选项一","选项二"],"allowFreeText":true}',
  RUNTIME_QUESTION_CLOSE,
  "choices 可以为空数组；不要用它复述普通总结或自问自答。块之后停止，等待用户回答。",
].join("\n");

export interface RuntimeQuestion {
  question: string;
  choices: string[];
  allowFreeText: boolean;
}

export interface ParsedRuntimeQuestion {
  /** Assistant content with a valid question block removed. */
  displayContent: string;
  question?: RuntimeQuestion;
}

const MAX_QUESTION_CHARS = 2_000;
const MAX_CHOICES = 8;
const MAX_CHOICE_CHARS = 200;

function boundedText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function parseQuestionPayload(payload: string): RuntimeQuestion | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return undefined;
  const record = parsed as Record<string, unknown>;
  const question = boundedText(
    record.question ?? record.prompt ?? record.text,
    MAX_QUESTION_CHARS,
  );
  if (!question) return undefined;
  const rawChoices = Array.isArray(record.choices)
    ? record.choices
    : Array.isArray(record.options)
      ? record.options
      : [];
  const choices = rawChoices.slice(0, MAX_CHOICES).flatMap((choice) => {
    if (typeof choice === "string") {
      const text = boundedText(choice, MAX_CHOICE_CHARS);
      return text ? [text] : [];
    }
    if (choice && typeof choice === "object" && !Array.isArray(choice)) {
      const item = choice as Record<string, unknown>;
      const text = boundedText(
        item.label ?? item.value ?? item.text,
        MAX_CHOICE_CHARS,
      );
      return text ? [text] : [];
    }
    return [];
  });
  return {
    question,
    choices: [...new Set(choices)],
    allowFreeText:
      record.allowFreeText === true ||
      record.allow_free_text === true ||
      choices.length === 0,
  };
}

/**
 * Extract the last valid question block. Invalid blocks are left untouched so
 * a provider formatting mistake cannot silently delete part of its answer.
 */
export function parseRuntimeQuestion(content: string): ParsedRuntimeQuestion {
  if (!content.includes(RUNTIME_QUESTION_OPEN))
    return { displayContent: content };
  const pattern = new RegExp(
    `${escapeRegExp(RUNTIME_QUESTION_OPEN)}([\\s\\S]*?)${escapeRegExp(
      RUNTIME_QUESTION_CLOSE,
    )}`,
    "g",
  );
  const matches = [...content.matchAll(pattern)];
  // Providers sometimes omit the closing marker. Recover only a complete,
  // valid JSON payload at the end of the reply, never partial JSON or prose.
  const trailingStart = content.lastIndexOf(RUNTIME_QUESTION_OPEN);
  const trailingPayload = content.slice(
    trailingStart + RUNTIME_QUESTION_OPEN.length,
  );
  const trailing = !trailingPayload.includes(RUNTIME_QUESTION_CLOSE)
    ? /^\s*(?:```json\s*)?(\{[\s\S]*\})(?:\s*```)?\s*$/i.exec(trailingPayload)
    : null;
  const recovered = trailing && parseQuestionPayload(trailing[1]);
  if (recovered) {
    return {
      displayContent: parseRuntimeQuestion(
        content.slice(0, trailingStart),
      ).displayContent.trimEnd(),
      question: recovered,
    };
  }
  if (!matches.length) return { displayContent: content };
  let question: RuntimeQuestion | undefined;
  let displayContent = content;
  // Remove every valid block from the visible answer; the last one owns the
  // interactive card. Invalid blocks stay untouched as ordinary text.
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const match = matches[index];
    const start = match.index ?? 0;
    const payload = match[1]
      .replace(/^\s*```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .trim();
    const parsed = parseQuestionPayload(payload);
    if (!parsed) continue;
    question ??= parsed;
    displayContent = `${displayContent.slice(0, start)}${displayContent.slice(
      start + match[0].length,
    )}`;
  }
  if (!question) return { displayContent: content };
  displayContent = displayContent
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { displayContent, question };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
