export type ConversationAccessMode = "auto" | "analysis" | "full_access";

/** Only the desktop policy modes with identical next-turn semantics can change a desktop conversation. */
export function conversationAccessModeForPolicy(
  mode: unknown,
): ConversationAccessMode | undefined {
  switch (mode) {
    case "desktop_auto":
      return "auto";
    case "desktop_analysis":
      return "analysis";
    case "desktop_full_access":
      return "full_access";
    default:
      return undefined;
  }
}
