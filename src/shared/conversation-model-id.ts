/** Match an opaque catalogue ID; model choices are never endpoints or commands. */
export function validConversationModelId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    !/\s/u.test(value) &&
    !value.includes("://") &&
    Array.from(value).every(
      (character) =>
        character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
    )
  );
}
