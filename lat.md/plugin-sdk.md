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

The Connect Gateway v1 path allowlist preserves URL-encoded Artifact IDs as one route segment, including IDs containing encoded slashes, while malformed escapes and decoded traversal remain rejected before forwarding.

## Connect shutdown lifecycle

Shutdown rejects new admissions, shares one completion promise and closes all WebSockets, including peers that never authenticate. After a one-second grace period, remaining WebSockets and HTTP connections are terminated.

Outstanding Gateway requests receive a service-stopping transport error before closing. Hello timers are cleared on socket teardown. Mobile shutdown and state-save errors are reported after network cleanup; a failure cannot silently leave the listener or upgraded peers running. Transport shutdown does not certify cancellation of a remote Run.

## Standalone Connect package

The Connect package stages the canonical mobile Owner runtime module and its two JSON contracts during npm prepack.

Installed services load the packaged copy, while a fresh source checkout can load the repository contract directly. The packaged service starts without any checkout-adjacent contract directory.
