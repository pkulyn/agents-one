# Session model override

The in-chat (bottom) model picker selects a model for the **current conversation only** — it never rewrites `config.yaml`, so the Settings global default is preserved (#688), and carries the full model identity so cross-provider switches route correctly.

The override is held in renderer state on each `<Chat>` run ([[src/renderer/src/screens/Chat/Chat.tsx]]), persisted by session id, and sent with every message; it is cleared when the conversation is cleared/reset and is absent on a fresh chat, so new conversations start on the global default. This is distinct from the persisted [[model-context]] default that non-chat surfaces read.

## Full identity, not just the model name

The override is a `SessionModelOverride` (`{provider, model, baseUrl}`), not a bare model string — because switching across providers must change routing, not only the `model` field.

The picker builds it via [[src/renderer/src/screens/Chat/hooks/useModelConfig.ts#effectiveOverrideBaseUrl]], the same baseUrl rule `selectModel` applies (keep the URL only for `custom`/`ollama-cloud`; clear it for named providers that have a canonical base URL), so the session pick and a persisted save can't drift. It is threaded renderer → preload IPC → main `sendMessage` as `modelOverride`.

## Desktop-only persistence

The selected model/provider is saved in a desktop-owned table keyed by session id, without storing API keys.

[[src/main/session-model-override-store.ts]] holds `desktop_session_model_overrides` with `provider`, `model`, and `base_url` only. [[src/renderer/src/screens/Chat/Chat.tsx#Chat]] restores the saved value for a resumed session, applies it to the local picker with `persist:false`, and saves later changes once a gateway session id exists. Deleting a session removes the row through [[src/main/sessions.ts#deleteSessionRows]].

## Text-only legacy fallback routes via CLI

Text-only legacy turns can use the CLI fallback when a session override changes provider or base URL away from `config.yaml`.

The upstream runtime applies the session switch on the active gateway session with `/model <model> --provider <provider>`, then attaches media and submits on that same session. Agents One's Hermes Runtime dashboard transport follows that path; [[src/main/hermes.ts#shouldForceCliForSessionOverride]] keeps the CLI escape hatch only for text-only legacy fallback, where it can pass `-m <model>` and `--provider` without dropping attachments. Same-provider model swaps stay on the gateway/API path, where the new `model` string is sufficient. Remote mode has no local CLI transport, so it remains limited to the model string.

## Attachment turns stay on session transport

Attachment turns must not be forced through the CLI override fallback because the CLI path cannot carry multimodal input.

[[src/main/hermes.ts#sendMessageViaCli]] can inline text-file attachments but ignores images, while the gateway/API path preserves image parts and path refs through [[src/main/hermes.ts#buildUserContent]]. When a session override is active and the user sends attachments, [[src/main/hermes.ts#shouldForceCliForSessionOverride]] leaves the turn eligible for the dashboard/gateway or API transport instead of silently dropping media.

## Runtime model metadata continuity

Runtime conversations keep the most recently reported provider/model label visible while a new run has not yet returned metadata.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] reads the current run's model first, then falls back to the latest persisted execution model. Starting a reply therefore does not flash “model unavailable”; a later provider update replaces the retained label with the new real model.

## One thinking preference and stable picker

One remembers accepted thinking choices per desktop profile and runtime, defaults to medium, and keeps the composer stable while the compact model picker is open.

[[src/renderer/src/screens/RuntimeChat/oneThinkingPreference.ts#readOneThinkingPreference]] restores a validated local UI preference; [[src/renderer/src/screens/RuntimeChat/oneThinkingPreference.ts#saveOneThinkingPreference]] stores only accepted choices, including explicit off. Runtime configuration, provider defaults and conversation history are not rewritten. A new One worker without a requested level also starts at medium.

[[src/shared/one-thinking.ts#ONE_THINKING_LEVELS]] includes Max. [[src/main/one-runtime/session.ts#createOneSession]] preserves native catalogue thinking mappings for wrapped models and delegates unsupported effort clamping to the SDK. Max therefore requests the highest native mapped effort without inventing provider capabilities.

[[src/renderer/src/screens/RuntimeChat/RuntimeModelPicker.tsx#RuntimeModelPicker]] positions and focuses once per anchor, preserving search and option focus across selection updates. The composer retains its opening labels until the picker closes; command errors still restore the last accepted selection. The compact six-level selection bar itself uses stronger colour/glow at higher effort, without a separate meter or scope note.

## Runtime catalogue latency

Remote model and thinking choices reuse the successfully retrieved Gateway catalogue for 15 seconds, without caching a failed fetch or replacing native validation. Remote Pi and Claude command discovery no longer starts a local provider process.

## Local Pi model and thinking controls

An active, idle local Pi chat previews the model catalogue and reported effort without setting an override. Both toolbar buttons open the same [[src/renderer/src/screens/RuntimeChat/RuntimeModelPicker.tsx#RuntimeModelPicker]] used by One.

The preview is scoped to runtime, chat, native session and selected model. Toolbar opens can reuse it for one minute. Explicit slash queries and model changes still request live data; the Runtime validates each selection.
