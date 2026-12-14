# Remote CLI Host

Remote CLI Host is the shared provider-neutral process boundary for remote structured CLI Runtimes, with OpenCode ACP as the first implemented remote Adapter.

## Shared Gateway and Runtime routing

One Host owns one authenticated Gateway v1 server and registers one or more explicit Runtime IDs; every Run, cancellation, model/usage update, event, Artifact, and whitelisted Runtime command request is dispatched to the selected registered Adapter.

The Host rejects duplicate or malformed Runtime IDs, rejects disabled Runtimes, requires `runtimeId` when more than one Runtime is registered, and never accepts an arbitrary command, executable, shell string, or unrestricted path from a Gateway request. Connect forwards only the Gateway v1 allowlist, including Runtime commands and run approval replies. The production loopback adapter forwards the selected Runtime ID and retains finite SSE snapshots as text. On a multi-Runtime Host, the request route binds a new Run and gates Run reads, cancellation, approvals, and published Artifacts. Legacy Artifact ownership is recovered only when the persisted Run references identify a single Runtime.

Host state may be persisted through `statePath` using the Gateway SDK's atomic snapshot. Idempotency records, provider session identity, terminal Run evidence, model/usage metadata, and bounded journal entries survive a process restart. Queued/running/cancelling Runs enter an explicit reconciliation state on the next query; an Adapter may implement `reconcileRun(vendorRunId, record, context)` to rehydrate provider evidence, otherwise the Host emits a deterministic `host_restart_reconciliation_required` failure instead of silently reporting success.

Before refusing admission on the Runtime concurrency limit, the Host reconciles the blocking records from their adapter, so a run that finished while nobody was polling it frees its slot instead of leaking it; genuinely still-active blockers keep the 429.

Production Hosts should pass `trustedAdapterIds` and `requireAdapterManifest: true`; a manifest ID must match the Runtime registration, and `verifyAdapter` can add signature or local trust-store checks. Runtime-specific `limits.maxConcurrentRuns` is enforced before dispatch. OpenCode only receives the default safe process environment plus explicitly allowlisted keys (`allowedEnv`); arbitrary Gateway input cannot add environment variables, commands, or paths.

A Main-only staging helper validates a remote artifact checksum and filename, uses isolated run and artifact directories, rejects aliases and conflicts, and permits identical retries. A separate fail-closed scope decision treats missing, unmatched, private or ambiguous intervention state as private. For active remote roles, Main rechecks the persisted assignment and scope after authenticated download, verifies the run and download checksums, and stages the file before exposing a relative delivery path. Projectless tasks use a Main-owned directory; project tasks resolve the saved workspace capability or an authorized legacy project root on each delivery. Revoked or unknown project authorization prevents shared staging.

Published Artifact bytes are stored beside the atomic Host state when `statePath` is configured, so completed output remains downloadable after a Host restart. The persisted state contains metadata only; credentials and raw provider payloads are excluded from the diagnostics, while explicit deliveries may retain their redacted source path in authorized artifact metadata.

## User-level Host launcher

The SDK CLI can probe one registered native adapter or serve an explicit set of Runtime descriptors from a local configuration.

The launcher requires a durable absolute state path and workspace roots, binds only to loopback and reads its Gateway credential from the Host process environment. The ready record reports descriptor metadata with no credentials. Hers can remain on its own Gateway and share the Connector with this Host.

## OpenCode ACP remote Adapter

OpenCode ACP is the first remote Adapter implemented on the shared Host.

The Adapter starts the configured executable through shell-free ACP JSON-RPC, creates or resumes sessions, separates assistant deltas from reasoning summaries and tool events, records provider-reported `actualModel` and usage, handles cancellation and permissions, and publishes bounded workspace changes as Artifacts.

Adapter probing performs an ACP `initialize` handshake and reports the detected
OpenCode runtime version; it is not satisfied by a standalone executable
`--version` check. Host workspace paths are realpath-normalized and must remain
inside the configured Host root, including when a requested directory is a
symbolic link.

OpenCode ACP handshake requests use a short deadline; a model turn has a separate five-minute default, configurable by the trusted Host up to one hour. Cancellation remains available while the turn is running.

Analysis-only runs cancel permission requests; file or tool runs require the Host's configured workspace and keep workspace evidence relative, bounded, and hashable. The Adapter does not expose raw chain of thought, credentials, environment variables, absolute paths, or an unregistered executable.

## Codex App Server protocol pilot

The home-side Codex adapter runs App Server turns in an approved workspace and supports opt-in structured patch approval and artifact publication.

The adapter binds events and cancellation to the native thread and turn IDs, validates the workspace on resume, and uses JSONL to keep streamed answer and tool events separate. In analysis it advertises the read-only sandbox; automatic mode adds native file-change requests while each proposed path is checked within the approved workspace. Directory-wide grants and command escalation are declined in automatic mode. Deletion uses per-Run Gateway confirmation, and only confirmed completed writes can become bounded artifacts. The desktop pilot accepts Codex Gateway registrations only when `AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1` is enabled (default on in packaged builds), hides modes the Gateway does not advertise, and forwards `safe_write` only after the probe declares it. The desktop keeps the pilot under its own manifest ID and forwards the paired Connect Runtime ID even if the desktop record has a different ID. Native login and real-provider acceptance remain pending.

The adapter follows the T3 Code (MIT) policy mapping instead of named permission profiles: analysis runs the native read-only sandbox with never-ask approvals, and safe_write runs the native workspace-write sandbox with on-request approvals, so Codex confines its own writes and every escalation reaches the Host permission gate. Safe_write is available unless the Host sets `allowWorkspaceWrites: false`. Full access uses the App Server `danger-full-access` sandbox with no approval prompts, because the desktop already required an explicit per-run confirmation; an Office Grant adds the Office MCP bridge without narrowing that native host authority. OS-enforced read scopes are deliberately not requested because the unelevated Windows restricted-token backend cannot enforce them and fails closed ([upstream implementation](https://github.com/openai/codex/blob/main/codex-rs/sandboxing/src/windows.rs)); the capability boundary states reads are not OS-confined. The probe verifies the read-only pair with an ephemeral thread.

## Claude Agent SDK protocol pilot

The home-side Claude adapter validates the SDK tool-policy handshake, binds native session IDs to the configured workspace, and provides read and structured write tool modes.

The pilot permits Read, Glob and Grep within a registered workspace, with Write and Edit added in automatic mode. Full access uses `bypassPermissions` with native user/project/local settings, skills and MCP discovery, and does not require an Office Grant; Office tools are added when a Grant exists. The SDK must confirm the pre-tool hook before the Host sends the prompt. Approval and unrestricted tools are absent from the advertised capability. Completed SDK write hooks identify artifacts, which are rechecked and size-bounded before publication. Native login and cross-network desktop rollout require real-host verification.

### Cancellation acknowledgement does not wait for SDK cleanup

Claude cancellation acknowledges the abort request promptly while query iterator cleanup completes asynchronously and the Host reports the eventual terminal state.

### Consistent remote trace presentation

Every remote CLI adapter emits the same Event Stream v1 vocabulary so the desktop trace reads identically per runtime.

Thinking streams become `reasoning.summary`; tool execution uses the declared `tool.started`/`tool.completed`/`tool.failed` types (never the legacy `tool.call` names that the durable journal drops); `assistant.completed` carries the model and usage metadata the native run actually provides. Adapters advertise `reasoningSummaries` and `usageMetadata` only after they emit them.

## Pi RPC protocol pilot

The Pi adapter starts a local JSONL RPC process and requires proof of the trusted workspace extension before sending a restricted task. Pi native session files stay in a workspace-specific Host directory.

Restricted analysis/automatic turns start with discovery of user extensions disabled and enable only the configured read or structured write tools. Full access starts Pi without the restricted policy extension or tool allowlist, so its native extensions, skills and built-in tools apply on the execution host; an Office Grant still installs the Office bridge for desktop project work. A supplied native session ID can resume a single local session file within the selected workspace's private bucket. Confirmed write results are eligible for bounded artifact delivery. The desktop pilots for Claude and Pi use separate enabled-by-default gates and discover the available permission modes through Gateway v1. Native CLI verification requires the real-host acceptance stage.

Cancellation is bounded: the adapter sends a short native abort, tears the process down through the shared shutdown guard, and frees the Runtime concurrency slot within a fixed grace window even if the executor stalls, while native settlement frames (for example an aborted `agent_end`) still converge the turn.

Pi loads a fixed-destination Bing RSS `web_search` tool under all three modes, including Office turns. It grants no file, arbitrary URL or shell access. Explicit Host delivery suppresses a matching automatic write echo only for the same path, name and bytes.

### Delivery without a selected workspace

A Pi conversation without a selected project uses its registered Host default directory for delivery. Restricted modes accept existing in-scope files only; the permission hook and the bridge both enforce that scope.

The Office route still requires its independent Grant, and full access retains the execution host's existing read authority. The resulting Artifact is downloaded by ID and hash-checked, not opened by its source path.

## Antigravity CLI protocol pilot

The Antigravity adapter drives the Google Antigravity CLI's ACP server mode (`agy acp`) through the shared ACP client machinery.

One workspace-confined process per run; ACP session updates map onto the shared event vocabulary, and the CLI's advertised session modes (resume/load/list) provide continuation. Credentials follow the T3 Code (MIT) isolation for the 1.5 CLI: it keeps Google sign-ins in one OS keyring entry unless it believes it runs over SSH, so the adapter sets a nominal `SSH_CONNECTION`, forcing the file-stored token under the default CLI home that service and interactive sessions read alike; ambient Google variables are stripped and auto-update disabled. The one-time sign-in runs through `agy acp --login` on the host machine; sign-in debt surfaces as a sign-in-required run error. The desktop pilot stays behind `AGENTS_ONE_REMOTE_ANTIGRAVITY_ACP_V1`; real-host verification requires the actual logged-in CLI.

## Multi-Runtime Connector contract

A Connector can publish multiple explicitly authorized Runtimes through one versioned tunnel.

It advertises a Runtime list in the Connect hello and forwards the selected `runtimeId`; legacy single-Runtime credentials and hello messages remain readable, while the server authorizes and routes each listed Runtime independently.

A pilot Connector can set `AGENTS_ONE_CONNECTOR_DIR` to an absolute directory for its own pairing and credentials. Each runtime handler can bind its own local Gateway endpoint and token while the existing connector retains its default credential directory.

Connect device status exposes only the non-secret Connector version, protocol,
online state, and last-seen timestamp. The Settings diagnostics view combines
that status with Desktop/Gateway/Host/Adapter/Provider and last-Run metadata;
tokens, private keys, full paths, and model text remain excluded.

The desktop recognizes the Host OpenCode ACP identity as the existing desktop OpenCode adapter when persisting a remote Runtime. A new pairing preview discovers the Connector’s primary identity without constraining it to the desktop draft ID, and registration preserves the approved upstream Runtime identity. The desktop persists the primary and additional claimed Runtime descriptors separately, retaining the Runtime-scoped managed credential and explicit Connect route for each Runtime. Pairing responses may include a legacy aggregate token for backward compatibility, but new desktop Runtime records use the scoped token and never expose either token to Renderer. Artifact requests carry the same Runtime identity through a restricted header so a shared Host cannot accidentally dispatch them to its primary Adapter.

Connector-first pairing completion and device revocation use the user-level protected credential store when the CLI calls them without options. An empty store returns the relevant pairing-state error.

## Run-scoped input attachments

Uploaded input bytes are accepted even when the vendor adapter has no upload helper.

The Host keeps them in memory with a one-hour TTL, materializes the Run's `artifactIds` into a private per-Run directory on the execution host, and adds a bounded path manifest to the adapter prompt. The directory is removed when the Run reaches a terminal state; it never becomes an output artifact. Filenames are reduced to safe basenames, duplicate names are suffixed, and the existing upload byte limit applies. Image and document contents remain native files for each CLI's own reader.

This is a transport convenience, not a new filesystem grant: the adapter's native tools and the separate Workspace Grant rules still decide what the agent can read.

## Verification

Tests cover the ACP boundary, event separation, metadata, Artifacts, multi-Runtime routing, and consecutive requests across the Connector tunnel.

The Connector end-to-end case pairs an OpenCode ACP process fixture and a Hers Gateway fixture through one Connector using the production loopback forwarder. It exercises separate Runtime credentials, a completed SSE snapshot followed by reconnection and another Run, approval replies, and Hers conversation continuation. A scoped GET event request can carry a non-negative `afterSequence`; the loopback adapter sends it as `Last-Event-ID` and the Gateway returns later events. A Host regression verifies that a published Artifact retains its Runtime scope after a restart.

Connector contract tests inject a deterministic Windows credential protector on
Windows CI, so the non-interactive runner profile cannot make the transport
suite flaky. The real current-user DPAPI round trip is a separate explicit
interactive-Windows acceptance command: `npm --prefix
plugins/agents-one-connector run test:dpapi`. The production protector remains
bounded by `DPAPI_TIMEOUT_MS` (60 seconds) to tolerate a cold user-profile
initialization without waiting indefinitely or exposing child-process output.

Production rollout still requires real OpenCode versions, provider login, Windows/Linux, reconnect, and Connect E2E gates from the unified Runtime PRD.

## Remote CLI rollout gates

Each remote CLI adapter is enabled by default in packaged builds, so the add-agent flow lists every remote type without a separate setup.

| Adapter     | Gate                                    |
| ----------- | --------------------------------------- |
| OpenCode    | `AGENTS_ONE_REMOTE_OPENCODE_V1`         |
| Codex       | `AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1` |
| Claude Code | `AGENTS_ONE_REMOTE_CLAUDE_AGENT_SDK_V1` |
| Pi          | `AGENTS_ONE_REMOTE_PI_RPC_V1`           |
| Antigravity | `AGENTS_ONE_REMOTE_ANTIGRAVITY_ACP_V1`  |

An explicitly set rollout environment value still overrides the default: `1`/`true`/`on` keeps the adapter enabled, while any other non-empty value hides it for deployment, tests, or emergency rollback. When a gate is off, the registry removes the remote location/transport and Main rejects save, probe, and task dispatch for that adapter.

## Explicit output delivery

Remote CLI Runs can hand a file back to the desktop with the `deliver_file` tool.

`plugins/agents-one-plugin/src/adapters/delivery-bridge.mjs#createDeliveryBridge` runs one loopback endpoint per Run. Office project paths are delegated to the desktop `workspace.deliver` operation and become cards that open the real document; execution-host paths are read, bounded, hashed and published as Host artifacts and then downloaded by the desktop. The Office MCP server, Pi extensions and Claude in-process tools share this endpoint, so a vendor CLI needs no upload helper and no raw bytes cross the workspace queue.

Host bridge deliveries carry the execution machine name and real source path separately from the local cache path used by Main. The desktop file card in a saved conversation shows the machine in its caption and exposes source path and SHA-256 in its tooltip. It still opens by conversation and Artifact ID, never by the source path.

## Live event streaming

A Run's events are pushed instead of polled, so a remote turn no longer costs one tunnel round trip per progress check.

`plugins/agents-one-plugin/src/remote-gateway-plugin.mjs` returns a finite snapshot from `GET /runs/{id}/events`; only `?live=1` keeps the response open: it writes the backlog after the cursor, forwards every journal append through `EventJournal.subscribe`, refreshes status, output, artifacts and model metadata on a bounded timer while a stream is open, and ends the response at the terminal state. Streaming deltas are transient and never enter the bounded journal, so they cannot evict durable tool or reasoning evidence. `GET /runs/{id}` accepts `afterSequence` and reports `lastSequence`, and the Host advertises `capabilities.eventStream.push`.

The Connect tunnel carries `subscribe`, `unsubscribe` and `event_end` frames beside the existing `event` frame, caps concurrent subscriptions per Runtime, binds each relay to its exact Desktop and Connector sockets, and advertises `capabilities.subscriptions` in `hello_ack`. `plugins/agents-one-connector/src/connector-client.mjs` follows the Host stream incrementally and forwards each event; `plugins/agents-one-connector/adapters/gateway-v1-loopback.mjs` exposes `subscribe` next to the buffered snapshot path. Disconnecting a Desktop aborts its Connector stream; a Connector disconnect ends only its own subscriptions. A desktop only subscribes when Connect advertises support, and falls back to snapshots if the stream ends or delivers nothing. Slow live readers are disconnected instead of growing an unbounded write buffer.

## Warm native processes

A continuation turn no longer pays process spawn and the vendor handshake.

`plugins/agents-one-plugin/src/adapters/warm-pool.mjs` keeps at most one idle native process per startup key and recycles it after ten idle minutes; a concurrent release disposes the superseded process and timer. Pi reuses only the same native session and compatible native tool configuration after a clean turn. Office Grant turns are cold to keep native MCP connections scoped to one Grant. An idle delivery bridge has no active publisher.

## Office long poll

An idle Office scheduler no longer sleeps a fixed second between remote tool calls.

`plugins/agents-one-plugin/src/workspace-bridge.mjs` exposes `pullLong` and `waitForResult`; the Grant pull route holds an idle request for up to fifteen seconds and answers as soon as work is queued, and the Office bridge awaits the queue's completion notification instead of polling every 80 ms. The desktop pull transport uses a timeout above the hold. Revocation and expiry release waiters, and an aborted pull cannot lease future work.

## Warm processes for the ACP adapters

OpenCode and Antigravity reuse a native process the same way Pi does for compatible non-Office turns. Codex and Claude Code still start cold.

`AcpClient.bind` replaces only the per-Run context — update handler, permission mode, tool authorizer, permission-denied handler, diagnostic handler and Office client, clearing any absent callbacks — while the child process and native session stay alive. Both adapters pool an entry per start configuration, reuse it only when the Run asks for the session that entry holds, and keep it only after a clean, uncancelled turn without a permission denial; a new conversation, a dead process or a failed turn discards the entry and cold-starts. `warm: false` disables pooling for callers that must own the full teardown, and `dispose()` releases every pooled process.
