# Plugin SDK

The Plugin SDK hosts provider adapters behind Remote Gateway v1 while preserving truthful capability discovery, durable event ordering, and redacted operational evidence.

## Stable event capabilities

Event-stream enhancement flags describe Adapter support at process startup; they do not change based on which event types happened to appear in recent runs.

`plugins/agents-one-plugin/src/remote-gateway-plugin.mjs` reads the Adapter's `capabilities.eventStream` object once and normalizes it through `eventStreamCapability` in `src/event-stream.mjs`. Undeclared reasoning, tool, model, or usage flags remain absent, so basic adapters keep working without claiming telemetry they cannot produce.

## Provider evidence before terminal state

Provider events must be appended before the SDK synthesizes `run.completed` or `run.failed`, keeping final answers and operational evidence inside the run boundary.

The Gateway plugin refreshes output, artifacts, model, usage, and Adapter events before applying terminal status. Connector adapters return `assistant.completed`, tool, and Workspace events through the standard `getRun().events` array instead of mutating the SDK's internal journal.

## Redacted workspace evidence

Durable Workspace events retain only safe operation metadata and Grant-relative paths, while tool timing and stable call identifiers remain available for audit.

`EventJournal` accepts the v1 Workspace operations, drops absolute or parent-traversal paths, keeps stable event IDs, and preserves non-negative tool duration fields. Its existing text sanitization continues to redact credentials and absolute paths in summaries.

## Request body compatibility

Gateway request decoding accepts Buffer, typed-array, and string chunks because Connector and proxy implementations do not all expose Node HTTP bodies in the same representation.

`readJsonBody` normalizes every chunk to a Buffer before concatenation and JSON parsing, preventing string chunks from crashing `Buffer.concat`.

## Proxy-safe SSE responses

SSE responses leave hop-by-hop connection negotiation to Node and the reverse proxy, preventing a completed event stream from poisoning the next pooled Gateway request.

`plugins/agents-one-plugin/src/remote-gateway-plugin.mjs` does not emit an explicit `Connection` response header. It disables intermediary transformation and nginx buffering while allowing incoming `Connection: close` and ordinary HTTP/1.1 requests to keep their native socket semantics.

## Regression coverage

SDK tests protect capability truthfulness, terminal ordering, Workspace evidence, body compatibility, stable deduplication, artifacts, CLI framing, and isolation between completed SSE responses and later Run requests through a pooled reverse proxy.

`plugins/agents-one-plugin/test/plugin.test.mjs` covers successful and failed terminal refreshes, stable declared flags, relative Workspace metadata, unsafe-path removal, mixed string/Buffer bodies, Artifact round trips, JSONL records split across chunks, and three consecutive `POST /runs` requests after consuming SSE through a one-socket reverse-proxy pool in both default and `Connection: close` modes.

SSE resume accepts either a numeric sequence or a previously emitted stable event ID in `Last-Event-ID`; only later journal entries are replayed. Five alternating numeric/stable reconnects protect against proxy-state pollution and intermittent HTTP 400 responses. Production and release-acceptance Gateway deployments must also provide a durable `statePath`. Without it, the SDK remains suitable only for ephemeral development because a process restart cannot reconcile an in-memory Run.

The public diagnostic `scripts/diagnose-gateway-sse-post.mjs` selects the Agents One Gateway v1 object-input/`id` contract for `/agents-one/v1` endpoints and the native Hermes v1 string-input/`run_id` contract for `/v1` endpoints. Its regression server exercises both forms, preventing a request-shape mismatch from being misreported as an SSE or proxy failure.

## Conversation and provider identities

Gateway conversation identity is stable from the first adapter request; provider session identity remains separate and is recovered from durable Runs within the same Runtime.

The SDK passes the generated or supplied conversationId to `adapter.startRun`, preserving the original request fingerprint for idempotency. Follow-up requests receive the latest provider sessionId for that conversation from the persisted Run journal. Older clients that saved a provider ID can resolve that alias within the same Runtime, without rewriting history. An existing canonical conversation takes precedence over an alias. The Remote CLI Host rejects an explicit provider session ID unless its durable journal already binds that ID to the same Runtime and conversation. Generic Gateway plugins may still delegate explicit session admission to their adapter. Desktop Gateway runs retain conversationId before sessionId so later requests continue using the canonical Gateway identity. `test/conversation.test.mjs` covers first-turn binding, retry idempotency, process restart, Runtime isolation and legacy aliases; `tests/agent-runtimes.test.ts` covers four dispatches with distinct Gateway/provider identities.

## ACP continuation and replay

OpenCode restores existing native sessions using advertised ACP v1 capabilities and suppresses loaded history so previous answers do not appear as new output.

Local and remote adapters accept object or boolean `resume` capabilities, prefer `session/resume`, and otherwise use `session/load` when `loadSession` is true. An empty restore result retains the requested native sessionId. Missing capabilities or restore errors fail explicitly without creating another session. `tests/opencode-acp.test.ts` and `test/opencode-continuation.test.mjs` protect capability variants, empty responses, replay suppression and restoration failure. Controlled protocol regressions do not replace real Runtime conversations against the fixed candidate.

## Diagnostic terminal reconciliation

The SSE diagnostic refreshes every Run to a terminal state before starting another request, preventing the diagnostic itself from exhausting concurrency slots.

`scripts/diagnose-gateway-sse-post.mjs` consumes both event streams and polls each Run with a bounded deadline. `tests/gateway-sse-diagnostic.test.ts` uses one active slot released only by GET reconciliation for both supported contracts, so missing reconciliation fails the regression.

## ACP turn deadlines

Ordinary local ACP turns have no prompt deadline; explicit task budgets remain separate from bounded handshake and cancellation controls. Cancellation must allow native tools to finish stopping before process cleanup.

### Long prompt completion

A real ACP child takes more than thirty seconds to finish a prompt within the Runtime deadline; the caller must receive the complete response instead of a handshake timeout.

### Cancellation preserves continuation

A real ACP child acknowledges tool cancellation after a delay and persists its state; the next process restores the same native session and successfully responds, detecting premature process termination.

The test allows fifteen seconds for two native process launches and cancellation settlement under parallel suite load. Its acknowledgement and resumed-session assertions remain strict; Runtime handshake, prompt and cancellation deadlines are unchanged.

### Ordinary turns have no prompt deadline

The local task executor disables the prompt RPC deadline for ordinary tasks, so a configured control timeout cannot interrupt active work. A real child regression checks this path while explicit budgets retain deadline behavior.

### Configured deadline remains bounded

A short configured Runtime deadline aborts a longer prompt after successful initialization, ensuring the extended default cannot bypass the user's task limit.

### Unresponsive cancellation cleanup

An ACP child that ignores cancellation is forcibly cleaned up after a bounded grace window, ensuring graceful cancellation cannot indefinitely block the desktop or leave its process running.

## Connect pairing admission

All five Gateway Connect pairing POST routes share the existing eight-attempt, sixty-second socket-source budget before JSON body parsing. Proxy headers cannot mint a new source budget.

Expired source counters are removed, and a full bounded source table rejects new peers without evicting live budgets. Admission does not debounce accepted credential persistence; business-state capacity and lifecycle cleanup require separate gates.

## Connect state retention

Connect bounds new pairing and device records at 256 each, rejecting capacity overflow without evicting active authority or consuming a pending pairing. Existing oversized state remains available but cannot grow through new admission.

Expired pending credentials are removed during cleanup, with five minutes of expired status retained. Paired devices outlive pairing expiry. Revoked devices retain status for twenty-four hours, then their pairing and credential indexes are removed. Accepted mutations retain synchronous persistence.

Read traffic triggers at most one state sweep per second. Mutations and state loading force a sweep, so accepted credential changes remain durable without making every public health request rescan all credential indexes.

## Mobile Web via Connect

Connect can optionally serve the standalone mobile browser workspace from its configured HTTPS origin. This is a separate client of the existing Owner protocol, not a replacement for Android or desktop.

[[src/renderer/src/components/settings/MobileConnectionPane.tsx]] automatically issues the Web QR when the enabled pane opens and rotates it on expiry while the pane remains open. It replaces the consumed QR with the pending approval, then issues a new code. Copy and manual replacement remain available. Web issuance requires a verified same-origin advertisement with `webInvitationVersion: 1`. The single-use QR expires after 24 hours, while approval has at most five minutes and cannot outlast its QR. Only one Web code is current per Owner and space. Replacing or expiring it does not revoke a browser already signed in. Web device grants expire 30 days after pairing and expired grants disappear from the paired-device UI without a revoke request. Android keeps its separate original five-minute invitation. The subproject CI gate runs the Mobile Web tests alongside the Connect and plugin suites.

`services/agents-one-connect/src/mobile-web.mjs` serves only the dedicated build, delegates pairing approval and device grants to Connect and routes a narrow operation allowlist through the existing Owner tunnel. The browser holds an opaque session cookie; writes require the configured origin and session CSRF protection. Logout affects the browser session, while device revocation and stopping sharing deny access. Restart invalidates in-memory browser sessions. Android retains its original authorization contract.

[[apps/mobile-web/src/useOperations.ts#useOperations]] looks up an uncertain write by its original receipt key without resending. One unresolved reference can survive a same-tab reload, partitioned by the approved browser session and checked against the Owner data epoch. The tab does not persist credentials, message text or drafts. The first Web client refreshes visible-tab snapshots rather than adding a browser event stream. Task detail reads the last observed Run after it leaves the active list so a stop receipt does not stand in for the actual terminal status. [[apps/mobile-web/src/useVisibleRefresh.ts#useVisibleRefresh]] recovers transient reads on a bounded timer or an online/page-show event; rate-limited reads back off and a live authorization is not discarded on transport errors. A failed refresh keeps the last verified history in the current tab.

The Web workspace separates authorized computer selection, project-grouped tasks, conversation, and settings. It keeps the last verified task-list page in memory when navigating within the same browser workspace; a throttled return from a conversation does not erase those rows. Desktop pairing shows only active device grants in a collapsed section without changing revocation records. A computer alias is a browser preference scoped to the verified origin, Owner and space; the platform comes from Owner status or appears as unknown. Runtime avatars use a narrowly authorized same-origin JSON read with a local fallback. The send control and its replacement while a Run can be stopped are icon-only buttons with accessible names; unsupported pause is not shown. An opted-in task detail includes the Owner's saved access mode, reported model, and available context usage with an estimate flag. Desktop and Owner reuse [[src/shared/conversation-composer-evidence.ts#conversationContextUsage]] for reported context evidence; the browser does not substitute input characters for tokens. Older services fall back to the standard detail, and unreported evidence is not invented.

A signed-in browser can explicitly change the next-turn mode only through an equivalent, enforced desktop policy for that Runtime and project. The revision-checked command changes only the original conversation, returns the normal mutation receipt, and is not exposed to native clients. Desktop uses the existing conversation-change notification, and its own explicit policy changes use the same narrow store operation. An active Run cannot be changed. If there is no safe policy mapping, legacy options stay one-turn-only and never change desktop settings.

The mutation preflight still verifies the Owner epoch immediately before dispatch. Receipt completion refreshes the affected task instead of repeating the preflight's bootstrap read. Connect keeps a shared pool and separate headroom for bootstrap, task-list first pages, keyed receipt lookups, and task/Run details, all within the existing sixty Web reads per device and minute. It reports the remaining window with `Retry-After`. Throttled bootstrap does not discard a verified browser binding, and throttled messages do not hide a verified Run. The browser honors that window without replaying a mutation. Native client limits and authorization are unchanged.

The local One Runtime opts into a shared task model picker. The Web input bar opens a searchable provider-grouped list from the Owner and marks the confirmed choice. Choosing an exact provider-qualified ID updates the original conversation at its expected revision and uses normal mutation receipts. The desktop observes the same saved choice, and both next-turn paths pass it to One without changing Runtime defaults. An active Run, invalid choice, or unverified workspace authority cannot be used to change it. Other Runtimes and thinking intensity are not part of this picker.

The phone workspace uses a device switch row, a full-width new-task entry and initially folded project groups. Task and reply rows share desktop avatar marks plus authorized custom images. Replies render safe Markdown. Active Runs show the agent identity, short thinking/tool summaries and then the verified timer; terminal success does not add a second badge. Browser activity-only reads do not scan unused artifacts.

New task opens a message composer with the desktop's preferred eligible Runtime and no title field. One explicit Send uses separate create and turn receipts. A direct verified creation receipt can carry the persisted task revision via Web opt-in, so its first turn does not depend on loading the detail page. The second mutation still checks the Owner binding, revision and policy. A recovered creation receipt opens the task with an unsent draft instead. The preferred Runtime is a scoped in-memory presentation hint and never grants authority. The desktop-selected access mode is separate from the effective restrictions of the Runtime transport. Acknowledged sends show a human waiting state, while reconciliation stays in the background and never resends an uncertain mutation.

Network recovery replaces in-flight browser reads after an online event, without bypassing Retry-After or replaying writes. A cancelled read is not evidence of device revocation. Read paths use currently verified approval evidence instead of probing provider CLIs; mutations retain the existing write gate. Concurrent catalogue reads reuse a three-second Owner-scoped projection. A freshly generated Desktop policy row can be described without regenerating all policy choices, but is never accepted as write authorization.

In the same browser tab, reopening one of the last four verified conversations can display its recent transcript immediately while the Owner is checked again. This bounded cache is in memory only, expires after two minutes, and does not make mutations or Run status available until verified. A cold browser open requests the recent visible page alongside the conversation with a 768 KiB bound and falls back to separate pagination on older Owners or larger transcripts. The conversation paints before optional Run activity; one confirmed running task uses a four-second foreground interval.

While desktop approval is pending, the visible browser checks the session every 1.5 seconds after each successful pending response; otherwise it uses the regular session cadence. Hidden tabs and server-requested backoff retain their existing behavior.

Browser bootstrap checks the signed-in Owner binding without waiting for native history priming, source event reconciliation or optional execution-policy probes. The browser still performs this fresh check before writes, and native bootstrap retains its original snapshot/event preparation. Older services can reject the browser opt-in and use their original route.

When an Owner list response has no continuation cursor, it does not retain a pagination snapshot. Unusable snapshots from polling cannot fill the device limit or block a confirmed create receipt; issued pagination cursors keep the original limits and semantics.

On narrow screens the task list and conversation prioritize task content: no routine success banners, tab activity log, or second create entry. The composer uses a shield-check, eye, and shield-alert for Automatic, Read-only, and Full access; the native policy picker retains readable names. Actual context occupancy is a ring with an accessible description, omitted when unknown. Pending/rejected receipts are still actionable, and smaller action artwork keeps a 44px hit target.

## Remote ACP process closure

Remote OpenCode terminal status is published only after the child close event confirms process and stdio teardown. Probe and cancellation also await closure; duplicate shutdown requests share one completion promise.

Shutdown rejects pending RPCs, escalates an unresponsive child within a bounded deadline and reports failure if closure cannot be confirmed. Workspace artifact capture follows closure, so late process writes are not omitted from the final snapshot.

## Connect state recovery

Invalid or unreadable persisted Gateway state disables Gateway HTTP and WebSocket admission until an operator restores valid state and restarts the service. Startup, rejected requests and shutdown preserve the file.

The entire collection and identity structure is validated before authorization indexes are installed. Unsupported versions, malformed records and duplicate identities fail closed; diagnostics omit original JSON. Missing files initialize a new store, while independent mobile authorization retains its own checks and persistence.

## SSE metadata integrity

Journal IDs must fit a single bounded SSE field. IDs containing control characters or exceeding 512 characters are replaced with stable SHA-256 identifiers before storage and serialization.

Safe provider IDs retain their exact existing cursor and deduplication behavior. Unsafe IDs deduplicate consistently across refresh and persisted-journal reload; missing IDs retain random UUID allocation. Event types remain restricted to the existing whitelist, and JSON serialization keeps body newlines inside the data field. Real HTTP regressions cover forged metadata, replay cursors and legacy journal recovery.

## Connect tunnel request ownership

Each pending Gateway tunnel request belongs to its exact Desktop and Connector connections. Disconnect or replacement settles the affected requests and releases capacity without touching newer connections.

The desktop reuses one persistent multiplexed socket per Connect endpoint, Runtime and gateway token, correlating concurrent responses by requestId. Workspace pulls and Run queries therefore no longer replace or serialize each other, while other Runtime routes remain independent.

The Connector leg receives an opaque unique correlation ID; responses restore the original Desktop request ID. This prevents late responses from matching a reused ID after reconnection. Responses must match their pending Runtime, and requests for unadvertised Runtimes fail explicitly. Replacing a Desktop closes the old connection instead of transferring its pending work.

The desktop reports Connect WebSocket close code 4001 as invalid or revoked Runtime authorization. Ordinary socket closes retain the transport error.

Connect and the loopback Connector preserve URL-encoded Artifact IDs as one route segment, including encoded slashes. Malformed escapes, control characters and decoded traversal remain rejected before forwarding. Live subscriptions use an opaque Connector-side ID and are bound to the originating sockets, Runtime and Run. They are never restored from disk, including stale subscription fields written by early versions.

### Run status cursor compatibility

A deployed Desktop can request a Run status with `?afterSequence=<integer>`. Connect normalizes that exact read to a bare Run path before forwarding to Connectors that only accept paths, returning the full snapshot without breaking the tunnel.

New desktops use bare paths for Connect status reads so rolling Connect back does not reintroduce the close loop. Direct Gateway reads still support a cursor. Other routes, methods, and malformed cursor queries remain rejected by the existing path gate. The live event subscription and the `/events` cursor frame use their own contracts.

## Connect shutdown lifecycle

Shutdown rejects new admissions, shares one completion promise and closes all WebSockets, including peers that never authenticate. After a one-second grace period, remaining WebSockets and HTTP connections are terminated.

Outstanding Gateway requests receive a service-stopping transport error before closing. Hello timers are cleared on socket teardown. Mobile shutdown and state-save errors are reported after network cleanup; a failure cannot silently leave the listener or upgraded peers running. Transport shutdown does not certify cancellation of a remote Run.

## Standalone Connect package

The Connect package stages the canonical mobile Owner runtime module and its two JSON contracts during npm prepack.

Installed services load the packaged copy, while a fresh source checkout can load the repository contract directly. The packaged service starts without any checkout-adjacent contract directory.

## Remote trace compaction

The journal batches explicitly streamed summary fragments from Pi, Claude, OpenCode and Antigravity before allocating durable sequence numbers. The first fragment is immediate; tools, other events and terminal states flush pending content in order.

Snapshots and replayed summaries are not deltas. Codex reports public completed summaries only. Pi observes the registered delivery extension as a tool without adding it to workspace permissions. The journal remains bounded to avoid unlimited history growth.

## ACP Office badges

A delivery server is not an Office Grant.

`plugins/agents-one-plugin/src/adapters/opencode-acp.mjs#markOfficeTool` labels only recognized Office tools in a grant-bound session, carrying that classification to a nameless result by Run-local call ID.

The Connect integration fixture owns its OpenCode adapter and disposes it after the test, so the warm process and delivery bridge do not keep the test runner alive until idle expiry.
