const errors: Record<string, string> = {
  binding_changed:
    "The computer’s connection changed. Reopen this page to check it. No action was moved to another computer.",
  claim_rejected:
    "The desktop did not approve this browser. Get a new link from the desktop to try again.",
  credential_expired:
    "This browser is no longer authorized. Get a new link from the desktop.",
  cursor_expired:
    "This page of results expired. Refresh to load the latest history.",
  connection_unavailable:
    "The connection was interrupted. Try again after it reconnects.",
  rate_limited:
    "The connection is busy. Waiting briefly before refreshing again.",
  invalid_local_input:
    "The title or message does not fit the computer’s limits.",
  invitation_expired:
    "This invitation is no longer valid. Get a new link from the desktop.",
  owner_offline:
    "The computer is not reachable. Your tasks may still be running.",
  protocol_incompatible:
    "This browser could not verify the response from the computer.",
  project_binding_conflict:
    "The project binding has changed. Refresh the task before continuing.",
  requires_owner_action:
    "This action is not available remotely. Check the desktop for details.",
  revision_conflict:
    "The task changed on the computer. Review the refreshed task before sending again.",
  revoked:
    "This browser’s access was revoked. Get a new link from the desktop.",
  run_active: "This task already has an active run.",
  scope_denied: "This browser does not have permission for that action.",
  unverified_policy: "The computer no longer allows that execution policy.",
};

export function errorText(code: string): string {
  return Object.hasOwn(errors, code)
    ? errors[code]
    : "Could not complete this request. Check the connection and try refreshing.";
}

export function humanize(value: string): string {
  return value.replaceAll("_", " ");
}
