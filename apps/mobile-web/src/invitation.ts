export function takeInvitation(
  location: Location,
  history: History,
): string | undefined {
  if (!location.hash) return;
  const values = new URLSearchParams(location.hash.slice(1)).getAll("invite");
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}`,
  );
  return values.length === 1 && values[0] ? values[0] : undefined;
}
