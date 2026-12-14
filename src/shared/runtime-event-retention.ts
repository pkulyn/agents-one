import type { AgentRuntimeEvent } from "./agent-runtimes";

/** Keep live and saved transcripts under the same bounded event budget. */
export const MAX_RUNTIME_TRACE_EVENTS = 200;

/** Preserve initial reasoning and recent evidence ahead of answer fragments. */
export function retainRuntimeEvents(
  events: readonly AgentRuntimeEvent[],
  limit: number,
): AgentRuntimeEvent[] {
  if (limit <= 0) return [];
  let overflow = events.length - limit;
  if (overflow <= 0) return [...events];
  const evidence = events.filter((event) => {
    if (
      event.type === "message" &&
      event.code !== "user_input" &&
      event.code !== "assistant_progress" &&
      overflow > 0
    ) {
      overflow -= 1;
      return false;
    }
    return true;
  });

  const initialReasoning = evidence.find(
    (event) => event.type === "progress" && !event.code && event.summary.trim(),
  );
  // A legacy Host can send hundreds of token-sized progress events. Once
  // plain answer fragments are gone, trim progress before evicting tool pairs.
  const tail = evidence
    .filter((event, index) => {
      if (
        overflow > 0 &&
        index !== evidence.length - 1 &&
        event !== initialReasoning &&
        event.type === "progress" &&
        !event.tool
      ) {
        overflow--;
        return false;
      }
      return true;
    })
    .slice(-limit);
  // Keep the newest terminal/status event even for a one-event budget.
  if (limit > 1 && initialReasoning && !tail.includes(initialReasoning)) {
    return [initialReasoning, ...tail.slice(1)];
  }
  return tail;
}
