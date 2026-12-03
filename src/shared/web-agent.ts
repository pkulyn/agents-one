/** Legacy browser Runtime record types, retained for history and rollback.
 * @lat: [[web-agent-runtime]]
 */

export const WEB_AGENT_PROVIDERS = ["doubao", "chatgpt", "grok"] as const;
export type WebAgentProvider = (typeof WEB_AGENT_PROVIDERS)[number];

export const WEB_AGENT_ERROR_CODES = [
  "WEB_LOGIN_REQUIRED",
  "WEB_USER_VERIFICATION_REQUIRED",
  "WEB_PAGE_UNSUPPORTED",
  "WEB_NAVIGATION_BLOCKED",
  "WEB_UPLOAD_REJECTED",
  "WEB_SUBMISSION_UNCONFIRMED",
  "WEB_RESPONSE_TIMEOUT",
  "WEB_PROVIDER_RATE_LIMITED",
  "WEB_PROVIDER_ERROR",
  "WEB_DOWNLOAD_FAILED",
  "WEB_SESSION_CRASHED",
  "WEB_CANCEL_UNCONFIRMED",
] as const;
export type WebAgentErrorCode = (typeof WEB_AGENT_ERROR_CODES)[number];

export interface WebAgentRuntimeSettings {
  provider: WebAgentProvider;
  /** Opaque local identifier, never an account name, email, or phone number. */
  profileId: string;
  adapterVersion: string;
  enabled: boolean;
}

export interface WebAgentUserActionRequired {
  kind: "login" | "verification" | "confirmation" | "page_recovery";
  message: string;
  code: WebAgentErrorCode;
}
