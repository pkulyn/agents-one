# Voice input

Voice input turns one recorded utterance into an editable composer draft while preserving the existing task, attachment, persistence, and send paths.

## Shared composer behavior

The shared composer owns the microphone UI, so both native Hermes chat and every Runtime task conversation receive the same behavior without duplicating send logic.

[[src/renderer/src/screens/Chat/ChatInput.tsx#ChatInput]] places the microphone directly to the right of the web-preview globe in the composer toolbar; click it or press `Ctrl+M` to start and stop. It snapshots the existing draft when recording starts. [[src/renderer/src/screens/Chat/hooks/useVoiceInput.ts#useVoiceInput]] converts microphone samples to 16kHz PCM and sends them continuously while the configured ASR v1.4 service returns only punctuated sentence-level final text after a natural pause. It appends each whole sentence to the draft, exposes an elapsed timer with no upper bound, and never auto-submits transcript text. Failures leave draft text and attachments intact.

A recording strip aligns with the composer. [[src/renderer/src/screens/Chat/VoiceWave.tsx#VoiceWave]] reads a passive analyser on the existing microphone source. A local energy and zero-crossing gate draws a flat line during quiet periods and a live trace for voice-like signals. It never filters audio sent to ASR. Reduced motion uses a static activity mark; narrow layouts hide the stop hint. Only errors use the warning palette.

Provider error details are shown verbatim when present; platform-authored unsupported, configuration, start, transport, transcription, and stop fallbacks follow the active application locale.

## Main-process service routing

The main process owns the transcription endpoint and optional Bearer credential. Trusted settings can explicitly reveal a saved key; remote pages and auxiliary windows cannot use that IPC.

[[src/renderer/src/components/settings/VoiceInputPane.tsx#VoiceInputPane]] lets each Profile opt into a self-hosted or trusted compatible service. Its URL and enabled state are validated in [[src/main/hermes.ts#saveVoiceInputConfig]]. Normal config reads return only key presence; the eye button requests [[src/main/hermes.ts#revealVoiceInputCredential]] and hides the value again on toggle or profile changes. A revealed value does not become a replacement draft. New installations have no default service URL, so [[src/main/hermes.ts#getVoiceTranscriptionConfig]] rejects voice capture until the user explicitly enables a configured endpoint. [[src/main/voice-stream.ts#startStreamingTranscription]] derives a `ws:`/`wss:` `/v1/audio/transcriptions/stream` endpoint, owns the WebSocket and optional Bearer credential, verifies the IPC sender for every audio chunk, and relays only validated v1.4 `final`, error, and end events through [[src/main/ipc/register.ts#registerIpcHandlers]]. The legacy file-upload [[src/main/hermes.ts#transcribeAudio]] remains available for API compatibility but composer voice input uses the stream. No Runtime, conversation, project, or history schema is modified.

## Portable voice isolation

Portable voice settings belong to the effective Agents One profile, never the host Hermes environment or credential provider. A missing local setting means voice is disabled with no endpoint or key.

[[src/main/portable-voice-settings.ts#readPortableVoiceEnvironment]] supplies explicit empty defaults, and [[src/main/portable-voice-settings.ts#savePortableVoiceSettings]] preserves unknown fields in the app-owned `desktop/voice-input.json`. Profile-scoped keys use the existing OS-protected store and cannot fall back to plaintext or host environment credentials. Saving, retained endpoint resolution, health checks and transcription all use the same portable source. Installed legacy voice configuration remains compatible; no Hermes file is rewritten by portable reads or saves.

## Transport and privacy boundary

Recording is an explicit user action, but transport security remains a deployment responsibility.

The v1.4 service is streaming and single-connection serial, so renderer audio capture and service responses run independently rather than retranscribing cumulative recordings. It uses a 0.8-second pause to return whole punctuated sentences instead of partial frames. Streaming removes the 120-second and 25 MB whole-clip bounds; each IPC audio chunk is capped at 256 KiB as a transport sanity check. `AGENTS_ONE_VOICE_STREAM_AUDIT=1` adds an opt-in, in-memory connection summary to Main logs: Renderer capture counts, Main WebSocket counts, and final-text sequence with timestamps. It never writes the audit to chat history, task/project data, or configuration, and must be disabled after testing because the opt-in log contains transcript text. While recording, the composer renders an accessible sound-wave status and elapsed-time counter above itself; it disappears when capture stops. New open-source installs send no audio until a user enables a specific service from Settings; the health-only connection test uploads no audio. Production deployments must use HTTPS/WSS before enabling Bearer authentication because an HTTP/WS endpoint exposes both audio and credentials in transit. The operational setup lives in `docs/AGENTS_ONE_VOICE_INPUT.md`.

## Saved endpoint projection

Voice configuration exposes only the saved endpoint origin and a retained path marker; malformed saved URLs never echo their raw value. Native transcription retains the full endpoint.

Unchanged markers resolve only against the target profile current endpoint for save and health checks. Edited or encoded markers are rejected before writes or requests. A malformed endpoint can be disabled while retained; enabling requires a valid complete URL. Draft key validation precedes all configuration writes, without claiming a disk transaction across env keys. Each profile mounts an independent settings pane and unavailable loads keep controls disabled, preventing late responses or empty defaults from overwriting another profile.

Health transport failures use fixed diagnostics, including timeout and non-Error rejections, so private native URL details cannot escape through an exception message.
