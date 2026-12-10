// Presentation hint only; never used for execution or persisted by Main.
let preference: { profile: string; id: string } | undefined;

export function observeDesktopComposerDefault(
  profile: string,
  id: unknown,
): void {
  if (id === null) {
    if (preference?.profile === profile) preference = undefined;
  } else if (
    typeof id === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id)
  ) {
    preference = { profile, id };
  }
}

export function desktopComposerDefault(profile: string): string | undefined {
  return preference?.profile === profile ? preference.id : undefined;
}
