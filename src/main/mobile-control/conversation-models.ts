import type { AgentRuntimeDefinition } from "../../shared/agent-runtimes";
import type { RuntimeConversation } from "../../shared/runtime-conversations";
import { oneConversationModels } from "../one-runtime/model-controls";
import { validConversationModelId } from "../../shared/conversation-model-id";
import { publicPlatformText } from "./conversation-projection";

/** One's next-turn-only selector is safe to share without firing native commands. */
export function sharedConversationModels(
  runtime?: AgentRuntimeDefinition,
): Array<{
  id: string;
  label: string;
  provider?: string;
  imageInput?: boolean;
  isDefault?: boolean;
}> {
  if (
    runtime?.kind !== "one" ||
    runtime.location !== "local" ||
    !runtime.enabled ||
    runtime.configurationIssue ||
    runtime.needsReauthorization
  )
    return [];
  return oneConversationModels(runtime).flatMap((option) => {
    const { id } = option;
    if (!validConversationModelId(id)) return [];
    const label = publicPlatformText(option.displayName ?? id)
      .trim()
      .slice(0, 160);
    const provider = publicPlatformText(option.provider ?? "")
      .trim()
      .slice(0, 100);
    if (!label) return [];
    return [
      {
        id,
        label,
        ...(provider && { provider }),
        ...(option.imageInput === true && { imageInput: true }),
        ...(option.isDefault === true && { isDefault: true }),
      },
    ];
  });
}

export function canUseSharedConversationModel(
  runtime: AgentRuntimeDefinition | undefined,
  conversation: RuntimeConversation,
  modelId: string,
): boolean {
  return (
    conversation.runtimeKind === "one" &&
    conversation.runtimeLocation === "local" &&
    runtime?.id === conversation.runtimeId &&
    sharedConversationModels(runtime).some((option) => option.id === modelId)
  );
}
