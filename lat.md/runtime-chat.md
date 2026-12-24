# Runtime Chat Rendering

Runtime conversations reuse the native chat message union so every agent gets the same reasoning, tool, attachment, and media presentation without exposing control-plane noise as conversation content.

Agent answer bubbles fill the message column instead of shrinking to their widest Markdown block, so a short lead-in followed by a code block keeps the same visual width as the user bubble above.

Only the built-in **local** Hermes Runtime may enter the legacy profile-chat renderer. Every remote Runtime, including a Hermes definition carrying an old built-in marker, stays on `RuntimeChat` and dispatches through its registered Gateway v1 runtime ID; it must never be blocked by local model readiness validation.

## Runtime environment identity

Main adds one identity and execution-environment preface to every non-One Runtime task so the same agent cannot receive contradictory descriptions from different renderer surfaces.

[[src/main/runtime-environment-context.ts#runtimeEnvironmentContext]] names the product (for example Pi Agent or Claude Code), the user-facing Runtime name, the execution device (local computer or a paired remote device resolved through the Connect device registry), the project/grant state, the effective permission mode, and a rule to report only runtime-known model facts. It explicitly separates the agent's own device from the Agents One desktop client and forbids reading the client's configuration or credential directories. The renderer's former remote-only environment paragraph and ordinary-task platform rule were removed; the preface is now generated in Main for local and remote Runtime dispatches alike.

One keeps its existing `oneTaskContext` identity. The preface is dispatch-only; it is not written into the visible transcript.

## Runtime question cards

A provider-authored question block becomes an inline card. Reserve it for consequential missing decisions in an explicit task; greetings and low-risk defaults use plain conversation.

[[src/shared/runtime-question.ts#parseRuntimeQuestion]] extracts the last valid `[Agents One 提问]` JSON block, removes every valid block from the visible answer, and leaves malformed blocks untouched. A complete trailing JSON object with only its closing marker missing is still a question, including when it follows a delivery declaration. [[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#attachRuntimeQuestions]] emits one `clarify` row only for the latest unanswered agent reply; answered or historical blocks are stripped without reopening a card. [[src/renderer/src/screens/Chat/ClarifyCard.tsx#ClarifyCard]] accepts an optional `onSubmitAnswer`, so a Runtime choice is sent as the next ordinary user turn while the built-in path keeps `clarify.respond`. The answer therefore appears as a normal user message and survives reload without a new persistence field.

The environment preface teaches every Runtime the exact block shape. One's native clarify event is unchanged.

## Unified agent avatars

Settings, transcript rows, execution traces, conversation history and active-session tabs use one provider-mark resolver instead of separate letter or bot fallbacks.

[[src/renderer/src/components/common/AgentAvatar.tsx#AgentAvatar]] prefers a custom avatar, then the One mark, remote Pi π, bundled vendor marks, the local computer glyph, and finally the profile letter. Message identity carries `agentKind`/`agentLocation` through [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]]. RuntimeChat overrides persisted name/avatar/colour/kind with the current Runtime catalog at render time, so renaming or changing an avatar updates old turns immediately; a deleted Runtime keeps its stored snapshot. [[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] also listens to the canonical `runtimeChanged` event, fixing the case where the settings manager changed an appearance but the history list kept the old image.

The task list renders the provider mark directly on a transparent 24-pixel slot; it no longer paints the stored identity colour as a circular plate or border. The identity-colour picker offers an explicit transparent value as its default and ten unique accent hues (`AGENT_IDENTITY_COLORS`), replacing the older `PROFILE_COLORS.slice(0, 10)` that repeated purple and green. The default-agent menu and its picker use the same provider-mark resolver as the transcript.

## Declared remote deliverables

A remote Runtime that creates a document through a shell or another path the Office bridge does not observe can still produce the same document card as a local Runtime.

The Runtime environment preface asks every task to append a bounded `[交付物]` block with a path, optional SHA-256 and a one-line summary. `plugins/agents-one-plugin/src/adapters/delivery-artifacts.mjs#publishDeclaredOfficeDeliveries` reads each declared path through the Office bridge, verifies a supplied digest, and publishes it as a normal artifact; the Antigravity, Claude, Codex and OpenCode adapters call it after their observed-write artifacts. Existing Pi delivery parsing is unchanged. A failed or checksum-mismatched declaration produces a progress note rather than failing the turn.

## Explicit file delivery tool

Every Host-managed CLI Runtime now exposes a `deliver_file` tool, so a model can hand a file to the chat instead of pasting the whole document into its answer.

`plugins/agents-one-plugin/src/adapters/delivery-bridge.mjs#createDeliveryBridge` binds a loopback, token-protected endpoint per Run and decides the route: a path inside the granted Office project becomes `workspace.deliver`, which the desktop verifies and records as a delivery card pointing at the real document; any other readable path on the execution host is read, hashed and published through the existing Artifact API, then downloaded and materialized by the desktop. The Office MCP server, the Pi Office and delivery extensions and the in-process Claude tools all call this one endpoint, so the vendor CLIs do not each need their own file protocol. Delivery receipts include the real path, byte count and SHA-256.

## Real paths in the execution record

Paths are user-facing evidence rather than secrets: every paired execution host belongs to the same user, and the desktop needs the real document paths to audit and manage deliveries.

`plugins/agents-one-plugin/src/event-stream.mjs#sanitizeEventText` still masks bearer tokens, API keys and passwords but no longer replaces Windows or POSIX paths, and workspace events may carry absolute paths while `..` traversal remains rejected. Remote prompts now state the desktop project root, accept both relative and in-root absolute tool paths, and no longer instruct a model to guess or avoid the Office path. Collaboration handoffs and acceptance evidence pass the real paths through instead of `<本地路径>` placeholders; the remote boundary is stated as an access limit, not a hiding rule. Runs recorded before this change keep their previously redacted text because the original path was never stored.

## Remote model and reasoning status

Remote Runtime toolbars keep model and reasoning information visible instead of silently omitting the controls.

Antigravity reads the current model from the ACP session's `configOptions` when the CLI does not expose it in the result, so a completed turn reports the model it actually used. Remote Claude, Codex, Pi, OpenCode and Antigravity expose their model-advertised reasoning levels through the same switchable thinking control used locally; the selected level is a desktop-owned state carried in the next Gateway run input and applied by the Host adapter as Claude SDK `effort`, Codex `turn/start.effort`, ACP `session/set_config_option`, or Pi `set_thinking_level`. The task-type control uses the explicit labels “任务类型：单智能体” and “任务类型：多智能体协作” in both the button and its menu.

## Event presentation boundary

The renderer adapts durable runtime events without changing their stored records or main-process contracts.

OpenCode ACP thought chunks are provider deltas rather than cumulative snapshots. [[src/main/runtime-adapters/builtin/opencode-acp.ts]] accumulates each contiguous `agent_thought_chunk` sequence into a bounded snapshot and supplies it as both summary and detail, so the existing Runtime progress upsert and renderer produce one readable thought row instead of one row per fragment. `session/new.configOptions` is the source of the actual selected OpenCode model, while `usage_update` and `session/prompt` usage are retained on `AgentRuntimeRun` and its durable execution record. Reported model metadata takes precedence over a requested/configured model in [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]], preventing an invalid or unavailable model request from being displayed as if it were used.

OpenCode is an agent client identity, not the identity of the underlying model. Its ACP prompt receives a fixed product identity constraint; model output is otherwise kept intact. This corrects model defaults that answer identity questions as Claude Code or another client without rewriting ordinary business content.

[[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeEventMessages]] keeps reasoning, tool calls, tool results, and cancellation feedback visible. Consecutive progress deltas from Pi are coalesced into one reasoning row until a tool event interrupts them, so token-sized thoughts no longer render as dozens of separate “思考” rows. Error and timeout events may still mark a matching tool call as failed, but they do not create standalone system cards; artifact-publication events also do not create notice cards. Workspace Grant creation/absence messages are platform lifecycle state rather than model reasoning, so current and already-persisted copies are filtered from the visible thought rows. Diagnostics and artifact metadata remain available to their other consumers.

OpenCode's ACP tool trace is structured rather than a plain text progress line. The adapter maps `tool_call`/`tool_call_update` to the canonical tool evidence shape, including stable call id, tool name, bounded relative-path arguments, output content, and failure detail. Repeated snapshots are merged by call id in the renderer, which keeps the live and durable transcript to one tool row plus its result row. OpenCode 1.x does not currently advertise a thinking-level option through ACP; the input toolbar consequently shows `思考 自动` as a read-only provider status with an explanatory tooltip, instead of presenting levels that cannot be applied. Pi's verified native thinking picker remains unchanged.

The live typing bubble keeps only the neutral three-dot activity animation. [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]] no longer adds a separate rotating Agents One logo because that mark did not identify the responding Runtime or expose actionable state.

## OpenCode streamed Markdown and trace retention

OpenCode ACP answer and thought deltas preserve every space and newline so headings, lists, paragraphs and code indentation survive token boundaries.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#agentTextDelta]] reads text content without trimming. Answer fragments flow through the output callback and produce only one message status event per turn, preventing a long answer from evicting earlier thought/tool evidence from the existing bounded Runtime and archived execution histories. Tool evidence and provider metadata keep their existing normalization.

[[tests/agent-runtimes.test.ts]] streams more than 200 unique answer deltas, then saves and reloads the execution and checks that reasoning and named tool rows remain alongside the original Markdown. [[tests/opencode-acp.test.ts]] also checks whitespace-only deltas in the live output callback. Existing histories are not rewritten.

## Bounded execution trace retention

Answer-fragment events must not evict reasoning, tools or terminal evidence when a Runtime answer becomes a durable transcript.

[[src/shared/runtime-event-retention.ts#retainRuntimeEvents]] removes older message fragments before applying the existing chronological tail limit. Main uses it for both local and Gateway event appends; conversation storage uses the same policy for execution serialization. Live Runs and saved executions share a 200-event budget, so saving no longer truncates an 81–200 event trace. At process-only overflow the first uncoded reasoning event is retained alongside the newest 199 events, including terminal evidence. This remains bounded; intervening older process events may be omitted. Stored replies remain the authoritative answer text. The actual installed desktop bundle must carry both this retention policy and the OpenCode delta fix; validating a newer checkout alone does not update a separately packaged candidate.

[[tests/runtime-conversation-store.test.ts]] verifies that a trace followed by 240 answer fragments still renders reasoning and paired tools after save and reload. [[src/shared/runtime-event-retention.test.ts]] protects repeated live truncation, initial reasoning at process-only overflow and evidence-only ordering. The store test also reloads a Pi trace containing more than 80 process events and verifies its complete initial thought.

## Remote reasoning and sent attachments

RuntimeChat keeps remote reasoning text and the files that accompanied each user turn visible in the saved transcript.

[[src/shared/agent-event-stream.ts#agentEventTimelineEntry]] maps the complete Gateway `reasoning.summary` text into a bounded detail field, including older Hers events that carry the thought in `data.text`. [[src/main/agent-runtimes.ts]] retains up to 16,000 characters of event detail, and [[src/main/runtime-conversation-store.ts#cleanRuntimeEvent]] preserves that detail when the conversation is reopened.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] copies only attachment identity, type, name, and size into the user message. [[src/main/runtime-conversation-store.ts#cleanMessageAttachments]] validates and persists those display fields while excluding file contents, image data, and local paths. [[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeConversationMessage]] passes them to the same [[src/renderer/src/components/AttachmentChip.tsx#AttachmentChip]] used by the composer. A fixed 180-by-64-pixel card shows an image thumbnail when available or a type icon otherwise, plus a truncated filename.

[[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.test.ts]] verifies transcript mapping, and [[src/main/runtime-conversation-store.test.ts]] verifies safe metadata persistence and full reasoning-detail round trips.

## Execution location presentation

The composer no longer repeats a read-only execution-path popover; the session tab and the remote device's Settings entry already identify the execution location.

[[src/renderer/src/screens/RuntimeChat/RuntimeExecutionTarget.tsx#RuntimeExecutionTarget]] remains available as a reusable presentation component and its tests cover local, managed Connect and shared-project facts, but RuntimeChat does not mount it in the input toolbar. This keeps the toolbar focused on project, permissions, model, reasoning and task type, and avoids a second copy of the same device/project facts.

## Remote native full access

Full access means the Runtime's own execution host, not the desktop project, and no longer requires an Office Grant.

[[src/main/agent-runtimes.ts#startAgentRuntimeTask]] still requires `fullAccessConfirmed` and rechecks a remote pilot's advertised `permissionModes` before dispatch. Claude runs with `bypassPermissions` and native settings/tools/skills/MCP, Pi starts without the restricted policy extension or tool allowlist, Codex uses the App Server `danger-full-access` sandbox, and the ACP adapters keep their native modes. When a desktop project is linked, the Office bridge is added on top; without one, the agent works inside its native host authority.

The permission trigger and menu use a wand, eye and open lock for Auto, Read only and Full access. All permit web search. Ordinary chat no longer offers a separate Office command checkbox; explicit API command approval remains supported. Saved duplicate write echoes yield to verified cards with matching names, sizes and digests.

The composer shows the modes a probe actually advertises. An older or read-only Host keeps the automatic option mapped to analysis and disables full access with an explanation instead of failing after send. Projectless full access additionally requires the Host's `permissions.nativeFullAccess` capability; an older Host that advertises `full_access` only with a project keeps that restriction and the UI states it. Main rechecks the same capability before dispatch.

## OpenCode historical trace recovery

A fixed adapter cannot recreate evidence already evicted from an old execution, but a verified native OpenCode session export can supply the original reasoning and tool records for a targeted repair.

Recovery matches each native assistant turn through its parent user ID, original run time bounds and exact final-answer text after whitespace normalization. Verified native parts pass through [[src/main/runtime-adapters/builtin/opencode-acp.ts#startOpenCodeProcess]] for the existing bounded, redacted event shape. Repeated answer-fragment events are replaced by one status event so restored reasoning and tools fit the persisted execution limit.

Before writing, recovery saves a private backup and uses the existing [[src/main/runtime-conversation-store.ts#saveRuntimeConversation]] revision check. Only the matched reply execution events change; message identities, user/assistant text, model metadata and other conversations remain intact. The desktop must be validated through its actual IPC dispatch and visible original chat, because an isolated adapter check does not prove that a running Main process has loaded a new build.

## Pi model transport failures

Pi may emit assistant messages with `stopReason=error` and still exit with status code `0`. [[src/main/pi-runtime.ts#piOutputError]] makes a terminal structured model error fail the Runtime Run instead of producing an empty-success fallback in chat.

A later successful text response clears an earlier retry error, so Pi's built-in transient retries do not create false failures.

[[src/main/pi-runtime.ts#piChildEnvironment]] keeps the Pi subprocess environment bounded to desktop/runtime essentials and supported provider variables, but also passes the standard case-insensitive `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and `NO_PROXY` variables. This preserves the network behavior of a working terminal invocation in corporate environments without copying unrelated Electron environment secrets.

## Local CLI context occupancy

This section explains the provenance of thinking settings, token counts and context-window capacity.

The thinking control shows the chosen setting when explicit; in automatic mode it shows a reported level or “Auto” if none. Its tooltip distinguishes the next-run setting from observed execution metadata. Pi RPC supplies optional execution metadata; a missing report is never inferred from the requested setting.

Local Runtime context gauges use current prompt occupancy rather than total billed tokens. [[src/main/agent-runtimes.ts#normalizeLocalRuntimeUsage]] produces the canonical `contextUsedTokens` value.

Remote gauges require reported context occupancy and capacity, or a newer explicit compaction result with both values. Desktop model lookup and per-turn billed input do not establish the remote window. Antigravity ACP reports the pair only from explicit metadata such as an ACP `usage_update` containing both valid `used` and `size`. Estimates from metadata fallback and post-compaction projections are labeled separately.

Pi and One contribute `input/cacheRead/cacheWrite`; Claude Code contributes `input_tokens/cache_read_input_tokens/cache_creation_input_tokens`. Output tokens are excluded. Empty Pi SDK counters are not measurements: a new stream starts unknown and later placeholder frames leave the last reading intact. Cached-only input and smaller measurements after compaction remain valid. [[tests/agent-runtimes.test.ts]] exercises these transitions on the local run stream.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] restores the latest persisted usage when reopening a Runtime conversation. It prefers a provider-reported context window, then asynchronously resolves the selected local Runtime model through the main process; the shared model-family lookup is the final fallback. A fallback window or an input-token-only occupancy is marked as an estimate in the gauge tooltip instead of being presented as exact provider metadata. Provider-reported `contextUsedTokens`/`contextWindowTokens` always win.

Remote adapters contribute authoritative values where the native host exposes them: OpenCode's ACP usage, Pi's `get_session_stats`, and Claude's `modelUsage.contextWindow` with input+cache occupancy. Codex forwards native turn usage when the App Server reports it. A remote turn that provides only `inputTokens` has no context gauge.

## Runtime model context window

Local Runtime model limits are resolved against the catalogue that owns the selected model, not a fixed desktop constant.

[[src/main/pi-runtime.ts#getPiModelContextWindow]] reads Pi's `models.json` custom-provider definitions and `models-store.json` refreshed provider catalogue without invoking a slow CLI subprocess or exposing stored credentials. [[src/main/ipc/register.ts]] then falls through to an exact Agents One model-library override and the native provider/config discovery path. A provider-reported Run value remains highest priority, and the renderer heuristic is used only when every authoritative source returns no value.

## Quick chat locale boundary

Lightweight conversations use the active application locale for controls, progress fallbacks, and the bounded context protocol passed to a Runtime while preserving provider-authored event summaries verbatim.

[[src/renderer/src/screens/Layout/QuickChatPanel.tsx]] translates both visible controls and platform-authored prompt scaffolding. Persisted untitled conversations from either supported locale remain recognizable, so switching languages does not prevent the first real user message from replacing a legacy `New chat`/`新聊天` title. [[src/renderer/src/screens/Layout/QuickChatPanel.test.tsx]] protects the English surface and English context handoff.

Collaboration permission and workspace preflight failures are user-visible RuntimeChat system messages. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] passes the active UI translator into those preflight helpers and into timeline workspace labels. Their exported fallback behavior remains Chinese for legacy/non-rendered callers; role-name matchers and structured collaboration markers remain bilingual compatibility logic rather than UI copy.

## Task discussion drafts and running time

Quick chat shows only an avatar halo and thinking label while waiting for a committed reply. RuntimeChat shows a dawn ring, a rainbow sweep over its execution label, and naturally formatted times.

The task ring is closed in every frame: its rainbow layer rotates in 8 seconds, and a brighter independent highlight orbits in 3.25 seconds. Both freeze with reduced motion. The discussion avatar halo, execution text sweep and elapsed labels are unchanged.

Quick chat opens on the current task agent; saved threads retain their own identity and replace the message view while browsing history. [[src/renderer/src/screens/Layout/QuickChatPanel.tsx]] does not display tool parameters or provisional output from either local Runtime polling or legacy Hermes IPC. Terminal responses and errors remain visible. Adding a reply only appends to the draft.

[[src/renderer/src/screens/Chat/TaskExecutionIndicator.tsx#TaskExecutionIndicator]] uses the actual task start; collaboration uses its first started role. [[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeEventsToChatMessages]] passes reasoning timestamps until an observed tool, answer, or terminal event. A tool interval does not increase that reasoning counter. Reasoning rows display tenths of a second with a 0.1-second minimum for measured segments; total task time still uses whole seconds. The runtime transcript pins the live tail before paint and lets the browser preserve the anchor while the user reads history. Time updates locally without changing polling, and reduced motion stops the color animations but not the clock.

## Localized chat entry points

The main conversation's empty-state actions and compact context controls use the active locale for both visible labels and platform-authored prompts.

[[src/renderer/src/screens/Chat/ChatEmptyState.tsx]] forwards the localized suggestion prompt selected by the user rather than a fixed source-language string. [[src/renderer/src/screens/Chat/ContextGauge.tsx]] and [[src/renderer/src/screens/Chat/ChatInput.tsx]] also localize accessible context and attachment-capability descriptions without changing their actions or Runtime contracts.

[[src/renderer/src/screens/Chat/MessageRow.tsx]] formats timestamps, elapsed time, avatar dialogue actions, and branch controls in the active locale. Provider-authored message content and errors remain unchanged.

## Collaboration proposal control turn

An explicit multi-agent request must produce a platform-validated assignment before any implementation role performs workspace work, without making startup depend on a manual configuration dialog or a model completing hidden control syntax.

[[src/shared/task-collaboration-proposals.ts#createExplicitTaskCollaborationProposal]] recognizes an explicit collaboration/coordination request only when at least two registered runtimes have `负责`/`承担` responsibilities and resolves names and aliases against the enabled Runtime catalog. [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] persists the validated assignment against the existing task, normalizes local/remote workspace access, and guarantees that the current task Runtime is the project lead. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] then reuses the single user message and starts the lead as a normal visible agent turn instead of opening the setup dialog or submitting the brief twice.

Only requests accepted by [[src/shared/task-collaboration-proposals.ts#hasExplicitTaskCollaborationIntent]] may receive [[src/shared/task-collaboration-proposals.ts#taskCollaborationProposalProtocol]] or auto-start a model proposal. “Start executing”, task complexity, or an agent's preference for extra roles is not consent; unrequested control blocks are stripped and remain inert. An explicit but incomplete collaboration request may still let the lead return a validated proposal, whose visible planning turn is reused as its handoff.

[[src/shared/task-collaboration-proposals.ts#hasValidTaskCollaborationProposal]] validates every assignment against the enabled runtime allow-list. A valid proposal counts as a control-plane outcome in [[src/main/agent-runtimes.ts#hasRemoteWorkspaceOutcome]], so the Gateway may finish that planning turn without a Workspace audit entry or artifact; invalid and partial proposals do not bypass the existing evidence guard.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] writes each assigned Runtime's reasoning/tool event execution and final output back into the same transcript with that Runtime's name, avatar, color, role, and assignment id. The active live rows use the currently executing Runtime identity. A modifying role cannot hand off until it publishes a Runtime-verified file or adapter-produced diff. If a review returns `不通过`, the platform removes stale evidence, injects the review conclusion into the implementation retry, and reruns implementation and review up to a bounded three total attempts; the lead's final evidence-based acceptance is the only successful terminal state. Manual pause, intervention, and reassignment remain recovery paths.

The parent conversation appearance never follows whichever child Runtime was most recently started. Live child traces and durable handoffs carry their own identity, while identity-free parent history continues to use the addressed Runtime's name, avatar, and colour. Automatic collaboration startup links the persisted task record to the Runtime conversation after the conversation id exists; history recovery prefers that link and can recover older unlinked records through the unique Runtime run ids shared by role runs and message execution traces.

The collaboration poll loop merges every observed snapshot into the active run and updates the transcript before terminal completion. This keeps Pi, Claude Code, and Gateway/Hers reasoning and tool events progressive while preserving earlier events when a later provider snapshot is thinner. A reasoning-first or tool-only trace displays the producing Runtime's avatar and name once at the start of that role turn.

Remote execution has three distinct filesystem boundaries. Native tools and paths belong to the Runtime's own device; an Agents One desktop project is reachable only through an explicit Workspace Grant, remote mapping, or evidence bundle. A remote role that advertises Office Workspace support and has an attached project now defaults to `office_bridge`: [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx#collaborationWorkspacePreflight]] requires both the project and the probed capability, dispatch passes the Office project (workspace id or authorized path) without an evidence bundle, and the role prompt uses project-relative delivery paths instead of virtualizing the Office path as the Runtime's own. Opening the collaboration configurator from the composer carries that selected project into the dialog and the saved assignment; RuntimeChat also re-persists the resolved binding before dispatch so a later resume keeps the same Office project. Office-side Pi writes are published with their project-relative names, exact Office bytes and SHA-256, so a modifying role can hand off Runtime-verified delivery evidence. A remote role with no attached project remains native-runtime work, while explicit project access retains its existing safety checks.

## Directed role dialogue

Human intervention is a multi-turn role conversation inside the shared transcript, with downstream work held until the user explicitly resumes it.

[[src/renderer/src/components/TaskCollaborationRolePanel.tsx#TaskCollaborationRolePanel]] makes each configured role avatar a dialogue entry point. Runtime-owned avatars in [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]] carry the stable collaboration assignment id to the same entry point, so clicking either the role roster or a visible reply targets the producing role rather than merely its Runtime kind.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] pauses only the selected role when it is currently executing. A blocked join identifies its blocking predecessor and cannot send to it implicitly; the user can open the predecessor explicitly. A directed DAG turn runs only the requested eligible assignment. Each sent instruction is persisted in the main conversation and reruns only the target assignment; its native reasoning, tools, artifacts, and final reply use the ordinary message renderer. A successful guided turn marks that role complete but keeps later roles blocked in `paused` state. `继续后续任务` resumes from the following assignment, while another message reruns the same role for an additional turn.

[[src/shared/task-collaboration.ts#TaskCollaborationIntervention]] stores a bounded user instruction and optional role response. `shared` turns are injected into subsequent role prompts as both sides of the exchange; `role` turns and their generated artifact summaries are not automatically forwarded to other roles. Files in the shared workspace remain accessible to authorized members. [[src/shared/task-collaboration.ts#TaskCollaborationRoleRun]] also retains an optional provider session id so repeated guided turns continue the same underlying agent conversation when the Runtime supports sessions. Rerunning a role invalidates its and downstream roles' stale artifact evidence before review resumes.

## Artifact rendering

Real artifacts are rendered from execution metadata rather than from publication notices.

## Clickable delivered documents

Saved assistant replies render verified file references as inline links and delivery cards, with native open, Open With, Save As and path-copy actions; verified images display directly.

[[src/shared/conversation-files.ts#findDocumentReferences]] recognizes document paths in prose, inline code and Markdown links without converting fenced commands. [[src/main/conversation-files.ts#resolveConversationFile]] verifies the exact current-profile reply and regular file before granting a file-scoped action; local paths outside projects need no directory grant. Remote prose never authorizes a same-named local file. Persisted remote artifact ids can restore their downloaded copy after restart through the owning Runtime, with credentials remaining in Main. Replies saved before remote artifact kinds were normalized use `final`; the resolver and card renderer still accept that legacy kind so those cards remain actionable.

## Office workspace delivery identity

Office Workspace writes are verified with the producing run’s receipt and file hash. Project-linked cards never open a temporary download.

File identity comes from an authorized project and a contained, verified path, not a model-authored path or a filename match. Remote-only downloads cannot substitute for proof of an Office write. Historical replies and project files are not rewritten. Missing or unverifiable originals stay unavailable; projectless remote deliveries may still use a downloaded copy.

## Projectless One delivered documents

Saved One artifact cards resolve within the producing conversation's private workspace, including after restart; an app-owned directory is not a general project grant.

[[src/main/one-runtime/workspace-binding.ts#findOneConversationWorkspace]] reads existing directories only and requires a saved assistant artifact, local One runtime and current profile. Explicit project associations keep their existing authorization boundary. Neighboring conversations, profiles and runtimes, absolute/traversal references and escaping links cannot use the private-workspace fallback.

[[src/renderer/src/components/ConversationFiles.tsx#ConversationFiles]] preserves Markdown structure, exposes hover paths and native menus. Only persisted file artifacts create delivery cards; verified references in prose are inline links only. Compact cards show filename, format and size; revision diffs retain their actual line counts. Missing files retain their prose or an unavailable artifact card. No history migration, global filesystem grant or fabricated Undo state is involved. [[tests/conversation-files.test.ts]] covers local references, remote isolation and restored artifact ownership; component tests exercise links, menus, cards and diff headers.

[[tests/ipc-handlers.test.ts]] includes the dedicated conversation-files registration module when checking that every preload invocation has a matching scoped Main handler.

[[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeConversationMessage]] converts image artifacts into local `MEDIA` tokens and non-image files into attachments. Local file artifacts are openable links rather than download-only chips: hover exposes the complete path, click opens the file, and the native context menu supports opening, copying the path, copying bounded document content, and revealing the file in the system explorer. Remote URLs and data payloads retain save/download behavior. Hiding artifact-publication cards therefore does not hide images or files.

### File format icons

[[src/renderer/src/components/FileTypeIcon.tsx#FileTypeIcon]] shares bundled format-specific SVGs across delivered cards, inline file links, sent attachments, composer chips and legacy download chips.

Filename extensions take priority, MIME supplies a fallback, and unknown types retain a generic file icon. Real image thumbnails remain intact. Microsoft file-type assets keep their original colors; the community Markdown mark has a white backing in both themes. Icon sizes are 16, 24 and 48 pixels; changing presentation grants no file capability and changes no Runtime transport or stored data.

## Ordered delivery and per-agent identity

Collaboration execution must follow dependency order, preserve platform-verified delivery facts, and render each handoff under the Runtime that produced it.

### Explicit DAG scheduling

Explicit collaboration dependencies are validated and scheduled as deterministic topological waves.

[[src/shared/task-collaboration-graph.ts#buildTaskCollaborationGraph]] is the authoritative graph boundary. It validates stable assignment ids, unknown/self dependencies and cycles, then emits topological layers, downstream edges and sink nodes. A record where no assignment declares `dependsOn` remains the legacy serial list; once any assignment declares the field, empty/omitted dependencies are graph roots and every role in the same ready layer is dispatched concurrently.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] runs explicit graphs by topological wave. A join starts only after every direct dependency has platform-owned `succeeded` state. A failed branch marks only its descendants blocked, so unrelated branches can finish; Runtime artifact, permission, workspace and acceptance gates still apply to every node. The synthetic coordinator final review depends on every base-graph sink, preventing it from racing any terminal branch. `activeAssignmentIds` persists the current parallel wave without replacing the legacy singular active id used by serial records and directed recovery.

Live DAG rendering is also wave-shaped rather than singular. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx#ActiveCollaborationRun]] keeps one observed Runtime Run per active assignment, so sibling branches retain separate identities, reasoning summaries and tool rows while they overlap. Stopping the task cancels every active branch instead of only the most recently observed run.

[[src/renderer/src/screens/Layout/TaskCollaborationDialog.tsx]] exposes multi-select predecessor roles and rejects invalid graphs before dispatch. Proposal JSON may also carry stable `id` and `dependsOn` fields. Removing a role removes its id from remaining predecessor lists.

New dialog defaults for role, responsibility, and shared context are created in the active application locale. Existing draft assignments remain authoritative and are copied without translation or rewriting when the dialog opens.

[[src/renderer/src/screens/Layout/TaskCollaborationWorkspace.tsx]] presents the saved assignment and startup progress in the active locale while preserving Runtime names, project names, role assignments, and collaboration state as stored data.

[[src/shared/task-collaboration-proposals.ts#anchorTaskCollaborationCoordinator]] anchors project-lead, planning/orchestration and acceptance assignments to the Runtime that owns the conversation. A proposal can still select other Runtimes for implementation and independent review, but it cannot silently replace the user's addressed lead with another agent. If the lead owns an explicit terminal acceptance node, that node is the final review and no duplicate synthetic lead pass is appended.

[[src/shared/task-collaboration-proposals.ts#orderTaskCollaborationAssignments]] keeps coordinator roles before implementation and review roles even when the Runtime catalog is alphabetized or registered in another order. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx#collaborationRolePrompt]] instructs remote final reviewers to use the desktop's verified artifact evidence instead of probing a different filesystem. The user-facing completion marker is `[交付物]`; [[src/main/runtime-delivery.ts#verifyLocalDeliveryArtifacts]] still accepts the legacy `[交付契约]` marker for existing conversations. [[src/main/task-collaboration-store.ts#artifacts]] and [[src/main/task-collaboration-store.ts#timeline]] preserve delivery facts, retry metadata, and the audit trail across reloads. [[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#identityForMessage]] and [[src/renderer/src/screens/Chat/MessageList.tsx#messageIdentity]] carry the producing Runtime's name, avatar, colour, and role into durable and live message rows.

Durable collaboration traces are provider evidence, not fabricated chain-of-thought. [[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeConversationToChatMessages]] removes a remote `reasoning.summary` that merely mirrors the final answer. When a provider supplies tools but no reasoning summary, or only lifecycle/final events, the transcript adds a Runtime-owned “思考记录未上报” row that states exactly what is missing while retaining every event that was actually received. A non-avatar system card cannot consume the following answer's avatar slot. Claude Code `thinking` content blocks are promoted to real progress rows when the CLI provides them; their absence remains explicit rather than synthesized.

The collaboration overview is a compact bottom-right dashboard rather than three full-width rows before the first user message. It uses the settings/chat typography scale, remains collapsed by default, and preserves the role-avatar intervention entry points, artifact recovery actions and audit timeline. Its close control replaces the dashboard with a compact “协作看板” trigger at the same edge, so the user can hide and restore the whole overlay without losing execution state.

OpenCode tool rows are provider evidence, not generic activity placeholders. ACP `tool_call` snapshots are correlated by `callId` and retain the stable tool name, redacted relative-path arguments, output, and failure detail; repeated snapshots are merged at both the main-process archive boundary and the Renderer message boundary. OpenCode output chunks bypass the Hermes fallback event. Generic records already archived before this fix remain unchanged because their ACP fields were never persisted; rerun the task after launching the current Agents One build to obtain the structured trace.

## Regression coverage

Adapter tests protect both the quiet transcript and the actual artifact output path.

One workspace tool IDs are presented as Read File, Write File, List Files and Search Files; the actual file arguments and call correlation remain intact, including archived events.

Gateway attachment persistence waits for the tested conversation's terminal checkpoint, asserting its unique conversation ID, Runtime, user/agent messages and cleared active Run. Independent asynchronous conversations may save in any order, so the test does not infer persistence from rendered text or a global last-call ordering.

[[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.test.ts]] verifies that error, artifact, and workspace-authorization lifecycle notices are omitted while genuine reasoning and hydrated image artifacts remain. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.test.tsx]] protects progressive collaboration events, terminal snapshot merging, avatar-triggered pause, repeated target-only guided turns, shared response context, session reuse, explicit downstream resume, collaboration consent, remote-native workspace semantics, and model-label continuity; MessageList and file-component tests protect per-agent identity, avatar routing, quiet typing state, and local artifact actions.

The DAG regression holds two sibling Runtime runs open, asserts both Runtime identities and running states are simultaneously visible, and confirms the join is not dispatched until both siblings succeed. Shared graph tests additionally protect coordinator anchoring, legacy serial compatibility, parallel layers, multi-input joins, descendants, missing dependencies and cycle rejection.

## Pi read-only tool boundary

Pi read-only conversations retain file readers and query tools even without a selected project; a native tool-call hook blocks mutations rather than disabling every tool.

[[src/main/pi-runtime.ts#piExecArgs]] restricts analysis to read, grep, find and ls, adding native write/edit only for automatic runs. Restricted processes disable extension discovery and built-in MCP, exclude terminal/codemode/MCP tools, and explicitly load only the Main-generated permission hook. Full access retains the native resource configuration.

The generated [[src/main/pi-runtime.ts#piReadOnlyExtensionSource]] authorizes exact native tool names and rejects all other direct or nested calls, regardless of a custom tool readOnlyHint. A tools allowlist alone does not disable MCP in Pi. User instructions and skills may still provide context, but cannot grant extra tools. This is native tool capability control, not an operating-system filesystem sandbox; write-path isolation and each other Runtime require independent enforcement and verification.

## Pi native mode tool selection

Reviewed Pi full-access processes rebuild their startup loadout from current native defaults and default-active extension tools, so a previous analysis turn cannot silently remove editors.

[[src/main/pi-native-tools.ts#restorePiNativeTools]] follows merged native defaultTools names and modifiers without rewriting settings. A Main-owned startup extension runs before configured user session-start handlers. Reviewed Pi 1.4 full startup uses --no-builtin-tools to retain registered tools while skipping old transcript loadout restoration; unknown full-native versions retain their prior behavior. Current native defaults and extension selections apply to each full-access task or authorized native RPC process; restricted tasks and their write boundaries stay independent.

## Pi isolated health metadata

Version health discovery runs without user loader controls, credentials or native resources, using the same bounded isolated inspection as strict task admission.

[[src/main/pi-capabilities.ts#inspectPiVersion]] validates bounded semantic version output and unchanged executable/entry identity from a temporary metadata-only environment. [[src/main/pi-runtime.ts#probePiRuntime]] uses it instead of inheriting the task environment. Health discovery can report other native versions; [[src/main/pi-capabilities.ts#verifyPiStrictCapabilities]] separately requires the reviewed exact version for restricted tasks and preserves fixed strict diagnostics. Neither operation rewrites user configuration or claims installed-binary attestation.

## Pi strict CLI capability gate

Restricted Pi tasks require a reviewed native CLI version before any task content, attachments or workspace preparation reaches the executor. Unknown versions fail with a fixed diagnostic.

[[src/main/pi-capabilities.ts#verifyPiStrictCapabilities]] resolves and binds the actual command and wrapper entry, queries version in a temporary isolated home/config with minimal OS environment and offline resource-disabled flags, and accepts only exact reviewed Pi 1.4.0, 1.5.0, 1.7.0, 1.10.0 or 1.11.0. Each task rechecks file identity after metadata and before dispatch without a cached approval. Main checks task cancellation across startup waits so Stop cannot be followed by delayed prompt dispatch. Full access retains its explicit project requirement for the local Pi executor; the remote Host adapter does not share this local gate. Version metadata is compatibility evidence for a trusted user-selected CLI; it cannot sandbox a malicious binary or concurrent same-user filesystem changes.

## Pi 1.11.0 native compatibility

Pi 1.11.0 uses the reviewed restricted startup, native task RPC and Windows settlement drain. Set `AGENTS_ONE_TEST_PI_1_11` to the native launcher to test permissions, cancellation and model/effort persistence against a loopback provider.

For [[model-selection#Local Pi model and thinking controls]], [[src/main/pi-runtime.ts#getPiConfiguredModels]] reads local model maps and native defaults without launching Pi. A session with missing metadata uses one `get_state` snapshot, not a runtime-wide effort cache. [[src/main/pi-runtime.ts#executePiRpcCommand]] validates supported efforts before applying a change and reads the actual state in the same process after either setter. A missing or mismatched confirmation is not a successful switch.

## Pi 1.10.0 native compatibility

Local Pi 1.10.0 uses the existing isolated strict startup and native task RPC path. On Windows the verified 1.7.0 settlement drain also prevents a Node 25 libuv exit fault with 1.10.0. Unreviewed variants still fail closed.

Set `AGENTS_ONE_TEST_PI_1_10` to a real Pi 1.10.0 launcher to run the native permission, model discovery and abort tests. The initial native-resource RPC acknowledgement uses the existing 30-second allowance; steering and task timeouts remain unchanged.

## Pi 1.7.0 native compatibility

Pi 1.7.0 uses the existing restricted CLI and live RPC paths, with no permission expansion. Windows task RPC briefly drains settlement before closing stdin to avoid the observed Pi 1.7.0/Node 25 libuv exit fault.

[[src/main/pi-supported-versions.ts#isReviewedPiVersion]] keeps strict verification and task RPC selection aligned. When Pi 1.7.0 loads native resources in bridged automatic or full access, [[src/main/pi-live-input.ts#createPiLiveInput]] allows up to 30 seconds for the initial RPC acknowledgement, without extending steering or overall task deadlines. The opt-in native test (`AGENTS_ONE_TEST_PI_1_7` set to an actual Pi 1.7.0 CLI path) uses loopback model responses and isolated native configuration. It checks baseline tool exposure, read-only writes refused, automatic local edit allowed, out-of-scope write and terminal calls denied, disabled ambient extensions, model discovery, final settlement, and cancellation. Unknown versions, including prereleases, still fail closed in restricted modes.

## Pi restricted task environment

Analysis and automatic task processes omit inherited loader and runtime redirect controls while retaining provider credentials, proxy and certificate data. Explicit full access keeps native environment semantics.

[[src/main/pi-runtime.ts#piChildEnvironment]] filters execution-oriented environment names case-insensitively for restricted task spawns, including Node preloads/search paths, native dynamic loaders, package redirects and interpreter startup controls. It returns a new object and does not rewrite the parent process or saved settings. Metadata probes retain their separately isolated environment; out-of-band native controls retain their existing contract. This prevents inherited preload execution before a tool hook, but does not prove that command-backed native credentials or external search-tool resolution are contained.

## Pi non-executing native credentials

Restricted tasks reject command-backed native credentials and request headers before preparing or sending a prompt. Literal values, environment templates and OAuth credentials remain native data.

[[src/main/pi-config-policy.ts#assertPiNonExecutingConfig]] reads stable regular-file descriptors with an 8 MiB limit per native models/auth file and fixed diagnostics. It follows reviewed Pi 1.4 model line-comment/trailing-comma semantics and rejects commands only in native executable fields: provider keys, provider/model/override headers and stored API keys. Main rechecks before task launch without rewriting credentials or unknown fields. Native config roots stay outside automatic write authority even when relative to an implicit conversation cwd. Live OAuth updates remain native; this gate does not claim OS isolation from external same-user config edits after launch.

## Pi control-channel startup authority

Metadata and control RPC starts use reviewed non-executing startup settings. Opaque native slash commands require a live Main-owned full-access conversation and authorized project.

[[src/main/pi-runtime.ts#executePiRpcCommand]] validates the method and immutable request envelope, applies capability/config checks and removes extension, MCP, tool and loader startup authority from ordinary controls. [[src/main/pi-command-authority.ts#piNativeCommandContext]] binds full native resource discovery and slash execution to the current profile, conversation, Runtime, session and project; it rechecks revocation before spawn. [[src/main/pi-command-authority.ts#piControlScope]] also carries the authorized project into ordinary controls so native cwd-scoped lookup resumes the original history without granting resources. Native resource processes use the saved authorized project. Command catalogue and retry caches separate profile and authority scope; missing or downgraded bindings cannot reuse elevated results. No conversation, credentials or unknown configuration fields are rewritten.

## Pi query process context

Restricted native helpers run from a verified empty control directory while Pi retains the selected project context. Executable lookup cannot inherit relative or project-owned PATH directories.

[[src/main/pi-query-context.ts#createPiQueryContext]] asynchronously bounds namespace discovery, canonicalizes outside helper directories and checks directory ancestry identities, pins native config and common certificate/credential paths, and reuses one empty control directory per profile. [[src/main/pi-query-context.ts#enterPiQueryContext]] is embedded in the trusted extension and rechecks that directory before every tool call. Startup refuses overlapping managed query-bin namespaces; unknown control files are preserved and refused. Initial session cwd, native grep/find behavior, staged inputs and write authority stay bound to the original project. Full access keeps its native process context; this is not attestation of installed helper binaries or an OS sandbox.

## Pi automatic write scope

Automatic native write/edit calls bind to the Main-selected directory and its physical identity. Outside, linked, ambiguous and control targets are refused before the native tool runs.

[[src/main/pi-write-boundary.ts#createPiWriteBoundary]] pins directory identity, checks the actual native context cwd, validates every existing ancestor, and rejects hardlinks, junctions, protected configuration directories and the executing CLI files. New nested ordinary files remain writable when the scope does not overlap the running CLI installation. [[src/main/pi-runtime.ts#piReadOnlyExtensionSource]] embeds this self-contained check; Main passes its actual cwd, invocation files and installation directories, including the private fallback directory for projectless conversations. Pi-specific tilde, at-prefix, file-URL and Windows shell-drive aliases are rejected to keep the checked target consistent with native resolution. Readers and staged attachment inputs retain their prior access. This guard is not an OS sandbox against a separate process racing filesystem changes.

Explicit automatic workspaces cannot overlap Electron user data, any desktop or Hermes native profile, Pi config, or the Main/CLI installation. Main resolves native Pi config tilde, shell-drive, file-URL and cwd-relative spellings; missing protected paths resolve through their nearest existing physical ancestor, and inspection failures deny writing. The implicit projectless directory alone retains its bounded temporary writes; selecting that same private path explicitly does not grant authority. Full access keeps its explicit project contract.

## Automatic permission defaults

New full-chat, tray and quick-chat conversations default to automatic permission while existing explicit selections and transport-specific authority remain intact.

[[src/shared/runtime-permissions.ts#automaticRuntimeTaskMode]] resolves automatic to safe_write for native runtimes and for remote Gateways that declare `safe_write`. A remote Host whose live probe or cached capability snapshot declares only analysis keeps read-only, and an unprobed remote CLI pilot stays read-only rather than sending a mode the adapter will reject. Legacy remote Gateway records without mode metadata retain their prior automatic behavior, including unscoped OpenCode conversations. Browser agents retain their analysis-only capability. The mode reflects executable capability; a browser agent never gains local filesystem tools. Explicit mobile inspection policies and read-only analysis branches retain their enforced authority.

Mobile desktop-task policies use the same automatic mode at Owner dispatch. [[src/main/mobile-control/execution-coordinator.ts#MobileExecutionCoordinator#checkApproval]] permits a projectless automatic write only for the generated desktop-task policy; legacy project-write approvals stay project-bound. Full access is dispatched only when the current generated policy carries explicit confirmation, including on continued turns.

[[src/main/app/tray-runtime-task.ts#startTrayRuntimeTask]] persists auto instead of the former implicit analysis selection, and quick chat uses the same resolver. Main resolves omitted task modes at dispatch without rewriting saved conversations or provider configuration.

## Permission conflict feedback

Every dispatched task receives its effective permission and instructions to name blocked operations and the permission required before attempting unsupported work.

[[src/shared/runtime-permissions.ts#runtimePermissionInstruction]] distinguishes read-only, automatic safe-write, isolated implementation and full access. Read-only permits queries but no creation or mutation; automatic permits reading, queries, creation and editing through native tools, scripts and document generators. Deletion requires confirmation for that individual operation; full access permits it without another confirmation and does not require a project folder.

Main adds this context for local and Gateway task dispatch. Pi native denial results carry the blocked tool and required permission back to the model, including nested calls. If safe-write restoration catches removed originals, [[src/shared/runtime-permissions.ts#runtimeRemovalBlockedMessage]] makes local adapters report an actionable failure even when the provider exits successfully; restoration text must not disappear behind a structured final answer.

## Pi reasoning preview boundary

Pi reasoning keeps a short progress summary and a separate bounded detail so long thoughts remain readable in live chat and after durable reload.

[[src/main/agent-runtimes.ts#appendOutputEvent]] preserves original whitespace in Pi thinking detail instead of reducing the entire thought to 520 preview characters. Growing snapshots with identical clipped summaries update one progress event, and shorter later snapshots cannot replace longer detail. Existing redaction and event-detail bounds still apply.

[[tests/agent-runtimes.test.ts]] streams snapshots past the preview boundary, verifies a single complete thought, saves/reloads the execution and checks the renderer's reasoning content. Earlier truncated conversation events are not rewritten automatically; their native Pi JSONL remains available for targeted recovery.

## Cross-runtime native permission enforcement

Native adapters carry read-only, automatic and full-access modes through transport-specific controls. Enforcement requires separate verification for each Runtime; deletion recovery is not an execution sandbox.

Read-only keeps its native restrictions. Ordinary automatic turns use a Main-owned per-run tool approval bridge: OpenCode ACP, Claude pre-tool hooks and Pi tool hooks can run document generation tools, and declared deletion intent waits for confirmation. Codex automatic turns use bidirectional App Server approvals because exec JSONL cannot answer native requests. These operation checks are not an OS sandbox and cannot prove arbitrary opaque code harmless.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodePermissionEnvironment]] preserves unrelated inherited environment settings without writing provider config. [[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodePermissionDenial]] decides the ACP operation boundary. [[tests/opencode-acp.test.ts]] exercises actual request/response exchanges for read, search, edit, delete and move across modes. Automatic no longer silently downgrades a native or Gateway conversation to read-only just because no desktop project was selected. Browser and remote adapters remain constrained by the capabilities and authority their service actually provides.

## ACP agent request identity preservation

ACP permission and error replies retain the original numeric or string ID, including zero and numeric strings. Coercion can leave permitted tools waiting; permission decisions and session identity stay unchanged.

## ACP turn session and deadline metadata

OpenCode reports its native session ID immediately after creation or restore, before a prompt completes. The task timeout overrides the runtime fallback deadline so both layers enforce the same turn budget.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#startOpenCodeProcess]] publishes session metadata before prompting; [[src/main/agent-runtimes.ts#startAgentRuntimeTask]] records it while running, retaining continuation after cancellation or timeout. The process fixture checks both shorter and longer task deadlines, including servers without model metadata.

## OpenCode Windows system proxy inheritance

OpenCode inherits an enabled Windows manual proxy in its child process when no explicit CLI proxy is set, preventing direct-connection timeouts on systems whose desktop networking already uses a proxy.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodeProxyEnvironment]] preserves explicit proxy and bypass variables and existing permission settings. A bounded read-only HKCU query supplies manual proxy routes for OpenCode probes and tasks; provider files, Windows settings and other runtimes are untouched. Loopback bypass keeps ACP and local model endpoints reachable. Tests cover disabled, invalid, protocol-specific and explicitly overridden settings.

## Pi attachment output retention

Pi input image echoes must never evict a completed assistant answer from the bounded Runtime output.

[[src/main/pi-runtime.ts#piOutputFrame]] removes image payloads from JSONL output and retains assistant messages in the terminal agent_end snapshot. UTF-8 decoding and complete-line framing happen before redaction, buffering and Main callbacks, preserving parseable final messages across process chunks. The original staged input remains intact; binary data is input evidence rather than conversation output. [[tests/pi-attachment-output.test.ts]] reproduces a multi-megabyte terminal echo and split Chinese UTF-8 bytes through a real subprocess and validates the same final-answer summary used by chat.

## OpenCode attachment transport

OpenCode receives each explicitly attached file through ACP content blocks backed by validated per-task copies, on both new and resumed sessions.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#startOpenCodeProcess]] reuses input staging and sends images as image blocks, UTF-8 text as embedded resources, and other documents through their existing resource links. Word documents are extracted to bounded text before dispatch so unsupported Word file parts cannot enter model history. A manifest names only staged copies and the native reader can open those exact files. Main retains input hashes and metadata on the Run without publishing inputs as output artifacts or changing workspace permissions. ACP process fixtures verify contents from staged paths; the Main regression checks dispatch, completion, input evidence and durable reply rendering.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodeWindowsEnvironment]] normalizes launcher-escaped Windows path variables only in the child environment and supplies standard executable suffixes if PATHEXT is absent. Explicit suffixes, proxy settings, permissions and unrelated environment values remain intact; provider and OS configuration are not rewritten.

When OpenCode has no explicit shell override, [[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodeShellEnvironment]] probes the installed Windows shell with a bounded no-profile command. A bundled pwsh that aborts on unsupported CET is skipped in favor of a working Windows PowerShell or Git Bash. The choice is process-local, preserves an explicit SHELL, and leaves tool permission checks intact.

## Claude and Codex attachment regression

Claude Code and Codex preserve explicit attachment copies and complete final answers on both new and continued conversations, including when Chinese output spans process chunks.

Claude attachments use the CLI staged-directory route, including read-only conversations; they never enter the SDK-only text control path. Codex desktop turns use App Server text and local-image input in both new and resumed threads; staged files remain available in the prompt context. Mobile execution retains its audited CLI boundary. [[tests/claude-codex-attachments.test.ts]] launches process fixtures that read the copied bytes, emit a megabyte tool result and split a Chinese UTF-8 character in the final JSON event, then checks streaming and completed summaries plus the original session continuation.

[[src/main/claude-code-runtime.ts#startClaudeCodeProcess]] and [[src/main/codex-runtime.ts#startCodexProcess]] decode stdout and stderr independently with incremental UTF-8 decoders and flush them on close before terminal summarization. This prevents replacement characters at valid byte boundaries without changing permissions, native arguments, staged content or output limits.

Codex desktop execution additionally uses [[src/main/codex-runtime.ts#codexDesktopEnvironment]] to probe pwsh binaries in its inherited PATH. Only directories whose pwsh reports the known CET incompatibility are excluded in the child environment, letting native shell discovery choose a healthy installed shell. Other probe failures, healthy candidates and all non-shell settings are retained. Mobile inspection and controlled project-write processes keep their existing verified environment and identity unchanged.

## Workspace recovery failures

A safe-write recovery failure preserves the original backup and produces a Runtime error instead of a successful completion or a hanging process result.

[[src/main/workspace-protection.ts#protectWorkspaceFromRemoval]] attempts each missing original independently. Locked paths, replacement directories and symlink parents retain the backup for retry. Only a complete recovery disposes it. Claude Code, Codex, Pi and OpenCode propagate the recovery error in their ordinary completion result; this fallback does not establish operating-system sandboxing.

## ACP task-scoped permission decisions

OpenCode permission replies preserve the original numeric or string RPC ID and approve only an explicit one-time option bound to the current native session. Permanent or ambiguous choices never substitute for one-time authority.

Both local and remote clients reject mismatched or missing sessions, duplicate option IDs, unknown kinds, invalid identifiers and automatic native mode switches. Rejection is reported in task evidence and terminal state. Protocol subprocess regressions verify execution markers, persistent-grant markers, valid edits and response identity; these gates do not establish an operating-system sandbox or certify arbitrary script side effects.

Local automatic OpenCode tasks approve only read, search, fetch, think and native edit categories. Opaque execution and missing or unknown categories are rejected before a one-time grant; explicit full access retains its native behavior. Real ACP subprocess tests assert both the response and absence of an execution marker.

## Claude non-executing user configuration

Read-only and automatic Claude CLI tasks reject command-backed user or project credentials before creating the conversation directory, staging inputs, backing up files or spawning the executor.

[[src/main/claude-config-policy.ts#assertClaudeNonExecutingUserConfig]] reads bounded stable regular-file snapshots of native user/global settings and logical/canonical project ancestor settings. Missing sources are allowed; malformed, ambiguous or command-bearing sources fail with a fixed diagnostic. Literal, environment and OAuth data are not rewritten; explicit full and implementation startup retain native behavior. This conservative preflight does not certify managed/remote policy, provider helpers, inherited execution environment, SDK controls or the complete native tool boundary. [[tests/claude-user-config-start.test.ts]] exercises the actual CLI start function and proves denial precedes input preparation, backup and process dispatch.

## Claude strict native task dispatch

Read-only and automatic Claude CLI tasks use reviewed native file-tool restrictions and verify the executable before task inputs or workspace preparation reach it. Unknown executor bytes fail closed.

[[src/main/claude-capabilities.ts#verifyClaudeStrictCapabilities]] hashes the exact reviewed Windows Claude Code 2.1.287 native executable without executing metadata commands, bounds the digest stream and rechecks file identity. Main supplies a live run cancellation callback across asynchronous verification and dispatch. Analysis selects plan with Read/Glob/Grep; automatic selects acceptEdits with Read/Write/Edit/Glob/Grep. Both use restricted/safe-mode, empty strict MCP configuration, no permission prompts and an option terminator. Full/implementation native arguments remain explicit. [[tests/claude-capability-start.test.ts]] covers startup effects, cancellation and mode arguments; [[tests/claude-native-capabilities.test.ts]] rejects unknown/same-size bytes and cancels real file hashing. Managed/remote credentials, inherited execution environment, private-root and attachment write policies, and SDK controls require separate verification; these flags do not establish an OS sandbox.

## Claude trusted user credential environment

Strict Claude CLI tasks copy reviewed literal user credential and transport values into the child environment because native restricted mode ignores user settings. Project settings never supply these values.

[[src/main/claude-config-policy.ts#assertClaudeNonExecutingUserConfig]] returns a Main-only allowlist from the stable user settings snapshot. User values override inherited values, matching the reviewed native precedence, while the parent environment and original files stay unchanged. API keys, direct bearer tokens, base URL, headers, OAuth token data and reviewed proxy/certificate values remain literal strings; loader/internal control variables are excluded. Active unreviewed provider or authentication routing is rejected before task effects rather than silently reinterpreted. Full/implementation keep native settings loading. [[tests/claude-user-config-start.test.ts]] covers precedence, project exclusion, custom roots, malformed values and provider refusal. This projection does not certify managed/remote/provider processes, inherited execution variables or real OAuth refresh.

## Claude restricted child environment

Read-only and automatic Claude tasks omit inherited loader and runtime redirect controls and force the reviewed native CLI to use its bundled ripgrep for queries. Explicit full access retains native environment selection.

[[src/main/claude-environment.ts#claudeChildEnvironment]] filters known Node, Bun, OS-library, shell, Python, Ruby, Perl and OpenSSL execution controls after applying the trusted user credential snapshot. It preserves credential, proxy, certificate and config-location data without changing the parent environment. Inherited USE_BUILTIN_RIPGREP overrides cannot select a project PATH executable during a permitted Grep. [[tests/claude-child-environment.test.ts]] covers case aliases, data preservation and full/implementation behavior; [[tests/claude-capability-start.test.ts]] checks actual task dispatch options. Other helper PATH/cwd behavior, managed/remote/provider processes, private roots and SDK controls remain separate boundaries.

## Claude canonical helper lookup

Restricted Claude CLI startup excludes project-owned helper lookup paths while preserving the native working directory and session location. Canonical directory checks also reject external aliases into the project.

[[src/main/claude-query-context.ts#prepareClaudeQueryEnvironment]] resolves the selected directory and absolute PATH directories under a bounded asynchronous deadline. Empty, relative, missing and project-owned entries are excluded; ambiguous aliases or no safe lookup fail before input preparation or dispatch. Credentials and other data stay unchanged, and full/implementation retain native lookup. Cancellation and executable identity are rechecked after asynchronous startup. [[tests/claude-query-context.test.ts]] covers real directories, junction aliases, cancellation and late timeout completion; [[tests/claude-capability-start.test.ts]] verifies the actual start call keeps its project cwd. This gate addresses project helper lookup, separately from managed/provider processes, private file roots and SDK controls.

## Claude SDK startup authority

Strict SDK queries share verified native startup boundaries and bind persistent processes to a profile, Runtime and project. Native customizations require current Main-owned full-access conversation authority.

[[src/main/claude-sdk-policy.ts#prepareClaudeSdkPolicy]] validates non-executing configuration, trusted user credentials, reviewed executable identity and canonical outside-project helper lookup before query creation. Its actual spawn callback rechecks cancellation and authority; strict queries name only Read, Glob and Grep and pass native restricted/safe-mode/empty-MCP/no-prompt controls. [[src/main/claude-command-authority.ts#claudeControlScope]] resolves project and full-access authority from current Main conversation data rather than a registered default directory or provider session identifier alone.

Persistent SDK cache entries include profile, Runtime, selected project and executable, with a private startup-environment fingerprint. Each new turn/control revalidates policy; changed credentials reopen an idle Query with the original native session. SDK transport, working directory, partial events and model/compact controls remain native. Initialization failure, stream EOF and explicit cancellation settle pending work and close the Query; unconfirmed shutdown is reported. Main shutdown admission observes cleanup rejection with a fixed diagnostic. [[tests/claude-agent-sdk-policy.test.ts]], [[tests/claude-command-authority.test.ts]] and [[tests/agent-runtimes.test.ts]] cover startup refusal, cache isolation, authority changes and Main cancellation.

## Claude private workspace exclusion

Strict Claude CLI and SDK tasks refuse selected directories that contain application private data or lie inside protected data roots. Main rejects the task before input staging or executor startup.

The exclusion compares logical and canonical paths for Agents One, Hermes and Claude configuration roots. Main-owned conversation cwd is permitted only at its expected physical location. Ordinary sibling projects, attachments and explicit full-access behavior retain their existing contracts. This is a conservative application boundary, without an operating-system sandbox claim.

## OpenCode private workspace exclusion

Read-only and automatic OpenCode tasks reject explicitly selected projects overlapping application private data before staging inputs or starting the ACP process.

[[src/main/runtime-adapters/builtin/opencode-acp.ts#startOpenCodeProcess]] reuses the existing logical and canonical workspace overlap check. Main-owned projectless conversations and explicit full access retain their startup paths. [[tests/opencode-private-roots.test.ts]] verifies private roots and ancestors fail before input preparation and dispatch, while ordinary sibling projects still reach dispatch. This preflight does not sandbox arbitrary absolute-path reads by a third-party executor.

## Cancellation terminal observation

Stopping a single Runtime task keeps its result observer alive until the terminal conversation checkpoint is durable and the composer can accept the next turn.

The cancel request does not itself clear the active run or stop terminal polling. Main-owned runs wait for Main persistence; Renderer-owned runs retain their existing serialized terminal writer. A rejected cancellation remains observable. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.test.tsx]] covers both persistence owners from the stop button through cancellation and a durable follow-up answer.

## Automatic tool execution and deletion confirmation

Automatic permission allows read/query/create/edit tools and document generators. Deletion intent is checked separately.

The shared policy identifies declared deletion operations, destructive command forms and deleted-file patches, while ordinary document content does not trigger confirmation.

The loopback permission capability belongs to one live Run, is never saved in user config, rejects wrong tokens and browser-origin requests, and denies unresolved work on disposal. Main rechecks task state after each confirmation. Full-access tasks use native host permissions without choosing a project; read-only and controlled mobile policies remain distinct.

### One deletion consent revoked by cancellation

If a One Run is cancelled while one-time deletion confirmation is pending, a later approval must not delete the file.

[[src/main/one-runtime/workspace-tools.test.ts]] resolves the confirmation only after aborting the Run and verifies the original workspace file remains unchanged.

## No-project full access

A full-access turn may start without linking a project folder and can operate on an explicit path on its execution host. The implicit working directory does not restrict this host authority.

For a remote Runtime the execution host is the agent's own device; for a local Runtime it is the user's computer. Isolated implementation tasks still require a project. Remote access to desktop-project files still uses its existing Workspace Grant or Office bridge and is not implied by full access.

## Native CLI deletion approvals

Codex uses App Server command/file approval requests; Claude CLI uses a per-process pre-tool command hook and Pi uses its native tool hook.

OpenCode answers ACP requests once, allowing generation and editing and confirming deletions. Approval decisions never become session-wide permission rules.

## Remote deletion approval lifecycle

Gateway requests carry an explicit permissionMode alongside legacy read/write. Updated SDK adapters receive a per-run authorizeTool callback; pending deletions wait for confirmation.

Requests are returned by run polling and answered through authenticated run-bound endpoints. Cancellation and terminal status revoke pending requests.

Full access applies to the remote execution host. Access to desktop files still uses the configured workspace transport; its automatic deletions require desktop confirmation, while full-access deletions do not prompt again. Older third-party services require corresponding permission-protocol support; desktop text alone cannot enforce their native tools.

## Local task inactivity monitoring

Ordinary local CLI/API tasks have no elapsed-time cutoff. Thinking, tool calls/results and nonempty output reset a ten-minute silence watchdog, even when transcript deduplication hides repeated activity.

Silence emits one advisory progress event with code `runtime_inactive`; the run stays active and its process is not cancelled. New activity removes the stale notice and rearms monitoring. Completion and manual cancellation clear the watchdog. Explicit task budgets, mobile policy execution, remote Gateway and browser limits retain their existing contracts.

## Inactivity warning visibility

The Runtime chat shows one localized inactivity advisory in an agent message bubble during a live run. Repeated advisories coalesce; completed history hides stale advisories and keeps tools and final replies.

## Hermes native approval forwarding

Hermes 原生审批必须经 Connector 和远端适配器转发到同一 SDK Run，才能在桌面逐次确认删除。重复事件不重复授权，取消后的迟到回复失效，无法区分的并行原生审批会终止执行。

原生请求以独立 request ID 绑定 vendor Run 和 Runtime；回传仅允许 once/deny，不创建会话或永久授权。参见 `plugins/agents-one-plugin/src/hermes-approval-bridge.mjs` 的 `createHermesApprovalForwarder`。

## Hermes Run policy before smart approval

Hermes 的全局 Smart 审批不能覆盖 Agents One 本轮权限。带明确模式标记的 API Run 在已有串行工具授权钩子内先检查删除意图，逐次请求原生 Gateway 回调；其他客户端保持原有策略。

自动模式允许文档生成与编辑；删除只接受本次 once，拒绝、超时、无回调或未知响应均阻止工具执行。完全访问直接继续本轮工具，读取模式阻止未知执行和删除。策略实现见 [[plugins/agents-one-plugin/examples/hermes_run_permissions.py#tool_permission_block]]，删除识别与桌面共享策略通过跨语言用例对照。

## Task outcome message visibility

Cancellation and timeout notices appear once in the agent message bubble, using the current UI language. The renderer hides event cards, localizes legacy fallback text and preserves partial replies, tool evidence and stored history.

## OpenCode document model inputs

Word attachments are extracted from validated staged copies before ACP dispatch. New and resumed sessions receive the document text as user data while source bytes and input hashes remain unchanged.

## OpenCode provider failures

Explicit quota failures from the active session's primary request end a hanging ACP prompt through redacted stderr diagnostics. Title generation, other sessions and ordinary output cannot trigger termination.

## OpenCode model fallback

Pre-output model availability failures try other models advertised by the native session, closing each previous process before retrying. Session identity and permissions persist.

Image inputs use the native model catalog to select image-capable models. Exhaustion appears as one localized agent reply.

## Universal Word attachment dispatch

All desktop Runtime transports and ordinary native chat receive bounded Word text from explicitly staged .docx attachments before dispatch. Original file copies and hashes remain audit evidence; binary Word blocks cannot poison provider history.

## Universal model failure convergence

Explicit provider quota, authentication and unsupported-model error events trigger the existing cleanup path and finish as failed agent replies. Tool failures and retry notices remain nonterminal, and ordinary silence retains its advisory watchdog.

Model failures are visible in a single live agent bubble while native cleanup or remote stop confirmation is pending; tool errors do not create this model-failure reply.

## Completed execution process fold

Completed reasoning and tool records share one optional process row, keeping the final answer and user decisions visible.

[[src/renderer/src/screens/Chat/ExecutionTraceGroup.tsx#ExecutionTraceGroup]] reuses the existing thought and tool controls inside a default-closed group. Counts deduplicate tool call ids. The chevron follows duration with no Expand/Collapse text; localized labels, keyboard activation, theme colors and reduced motion remain supported. [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]] groups only contiguous process rows with the same runtime and collaboration assignment. Current live traces remain visible, and final replies, system notices, attachments on replies and clarification controls stay outside. Completed trace details mount only on first expansion so a collapsed transcript does not build hidden tool and reasoning DOM. Once mounted, the details stay mounted when closed so nested expansion state is preserved; opening a completed group also survives message refreshes under its stable first-event key. Nested process rows disable their inherited content-visibility optimization: the outer row already owns containment, and nested auto containment can stall layout capture after expansion.

[[src/renderer/src/screens/Chat/MessageList.test.tsx]] covers lazy detail mounting, nested state across close/reopen, completion, ongoing and earlier turns, identity boundaries, external confirmation controls, count deduplication, arrow order and English labels.

## Explicit task mode

The composer toolbar stores ordinary or collaborative execution explicitly. Natural-language requests and model proposals cannot switch task mode or launch hidden platform collaboration.

[[src/renderer/src/screens/RuntimeChat/TaskModeControl.tsx#TaskModeControl]] opens the existing team editor without dispatching a brief. A complete team needs two distinct enabled agents, assigned responsibilities and valid dependencies. Every message in collaborative mode uses platform scheduling; unavailable or incomplete assignments fail visibly instead of falling back to ordinary execution. Running tasks lock mode changes. Switching back selects the future reply agent and preserves messages, author identity and collaboration history; native session binding is cleared when the owner changes. [[src/renderer/src/screens/Layout/taskMode.ts#switchTaskToSingle]] restores the mode if owner persistence fails. Legacy collaboration records default to collaborative mode and retain unknown fields.

## Inline collaboration progress

Active collaborative tasks show a compact progress strip above the composer, with actual per-role states and completed counts. Completed or cancelled work and ordinary mode hide the strip.

[[src/renderer/src/screens/RuntimeChat/CollaborationProgress.tsx#CollaborationProgress]] defaults to a compact summary and role buttons. Its chevron reveals responsibilities, latest events, directed dialogue and retained delivery/intervention controls. Waiting, paused and blocked execution stays visible for intervention. Final replies and role execution evidence remain in the conversation after the strip disappears. [[src/renderer/src/screens/RuntimeChat/CollaborationProgress.test.tsx]] and [[src/renderer/src/screens/Layout/taskMode.test.ts]] verify visibility and safe mode conversion.

Reopening interrupted Renderer-owned scheduling checks the recorded native runs. If none remain active, the execution becomes paused without losing evidence or starting work; live or unconfirmed runs stay locked.

Opening directed dialogue closes expanded progress to return space to its controls. The intervention panel shows the role error, latest event detail or handoff, falling back to its configured responsibility when no execution detail exists.

Owner conversion sends only Renderer-writable conversation fields; Main-owned active-run ownership is never round-tripped through Renderer saves, even when its read value is undefined. Narrow windows hide only the participant count to keep the mode label on one line.

Team setup memoizes its initial assignments so mount synchronization cannot replace role ids between the first selection and its change handler. Chinese and English configuration-only flows retain all initial agent selections.

## Projectless collaboration handoff

A persisted collaboration assignment binds local CLI roles to one Main-owned, canonical task directory. This separates a new task from old runtime-wide folders and makes produced files visible to later local roles.

[[src/main/collaboration-working-directory.ts#bindCollaborationWorkingDirectory]] verifies task mode, assignment and Runtime before attaching a non-serializable internal directory marker; explicit user-selected workspaces keep precedence. Physical aliases are rejected, and adapters recheck the marker at startup. OpenCode snapshots the bound directory even without a user project. Automatic-mode collaboration deliveries use the existing Main file/hash verifier, which now accepts Markdown-quoted paths and multiple contracts and exposes a verified relative path alongside the native path. Invalid or out-of-root files remain untrusted. [[tests/collaboration-working-directory.test.ts]] and [[tests/agent-runtimes.test.ts]] cover the boundary and an actual ACP child process writing a verified file.

DAG role runs are observed only by their collaboration scheduler; ordinary polling cannot overwrite the owner conversation with a child Runtime session. A blocked delivery retains its actual reply; a private guided reply stays in its role-scoped intervention rather than the shared handoff. Starting coordinators receive a planning-only stage and current task time; they must not inspect stale task directories or judge downstream results before dispatch.

## Compact intervention controls

The intervention panel uses one compact typography scale and styled controls. Optional permission and agent reassignment controls stay under a closed disclosure so the current issue, instruction and primary actions stay visible.

The task sidebar places the collaboration badge beside the agent name, leaving the task title on the next line. This changes presentation only, retaining task identity, records and dispatch behavior.

Saving an intervention preserves the unresolved error, records the instruction for later roles, and explains that only sending starts execution immediately. The role prompt includes the current local calendar date to resolve relative dates independently of older files.

## Role presets and compact team setup

The collaboration setup starts with role and agent choices. Eight bilingual role presets fill editable responsibilities and explicit context transfer selections; custom roles and existing assignments remain intact.

[[src/shared/task-collaboration-presets.ts#COLLABORATION_ROLE_PRESETS]] defines the catalogue. The optional contextSources assignment field controls project attachment, prior handoff and artifact transfer; the brief and acceptance evidence remain required. Old records without a selection keep prior sharing behavior. [[src/main/task-collaboration-store.ts]] validates and round-trips bounded source values without rewriting legacy text. Context selection is not a filesystem permission boundary.

[[src/renderer/src/screens/Layout/TaskCollaborationDialog.tsx]] keeps prerequisites and workspace overrides in a closed advanced disclosure. Unspecified workspace access is resolved from the current execution device and project at dispatch; remote project evidence is prepared and attached using the same resolution. Explicit dependencies keep DAG semantics, and editing preserves their stable ids. [[src/renderer/src/screens/Layout/CollaborationAgentPicker.tsx]] displays runtime avatars in a bounded popup with keyboard navigation, dismissal and selection feedback. Preset role meaning is consistent in Chinese and English; unknown roles retain legacy classification.

New teams store an explicit serial chain so adding research or analysis does not invoke legacy role-name sorting. Text-only teams review actual completed handoffs using H references, recorded separately from file artifacts; file-producing teams retain the required delivery/hash contract. No ordinary model reply is promoted into a file artifact.

## Collaboration live turn ownership

The Renderer scheduler owns a collaboration turn from preflight to durable completion. Ordinary conversation refresh and collaboration recovery cannot clear its busy state or replace its live role progress with an older snapshot.

[[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] guards both asynchronous readback paths while a turn is owned, snapshots role state before publication, and rejects older execution readbacks. Live thinking/tool rows and the composer stop action remain active across Main conversation notifications. Stopping fans out to every active branch, catches runs whose start resolves after stop, waits for cancellation acknowledgements, and blocks further role dispatch. Failed cancellation remains waiting with explicit feedback. Ordinary single-task terminal observation is unchanged.

Every role inherits the composer permission mode unless the user explicitly chose a role-scoped intervention override. Role responsibility determines delivery expectations, not an automatic read-only downgrade; task read-only and deletion protections still apply. Completed progress is hidden for success, cancellation and completed review/failure outcomes while actionable unfinished intervention remains visible.

## Stable delivered file rendering

File candidates are keyed by their actual reference, content and file metadata, so unrelated live progress does not repeatedly remove and reload already resolved file cards.

[[src/renderer/src/components/ConversationFiles.tsx]] retains real file/revision cards while suppressing the redundant internal OpenCode workspace snapshot summary. The original snapshot remains available to platform evidence and write protection; this is a display filter, not deletion of delivery records.

## Running user updates

Running tasks accept native input or ordered follow-ups. Pi RPC, Codex App Server and verified OpenCode ACP append input to the active run. Unsupported or rejected input stays visible and never silently cancels a task.

Codex binds the active turn before dispatching coalesced notifications and awaits shared cleanup so stale completion cannot end a new turn.

User text is recorded before awaiting native acknowledgement, preserving submission order even when ACP responds only after updated work settles. Multiple native inputs retain separate requests. The composer shows pending, acknowledged and rejected states in the current language.

Codex desktop execution uses the existing App Server approval bridge for all desktop permission modes. Read-only and workspace-write sandboxes remain explicit; automatic permissions retain per-tool authorization. Native steering binds both thread ID and expected turn ID. The independently audited mobile CLI path remains unchanged.

OpenCode appends native ACP prompts within the same session and keeps the original process alive until every outstanding prompt settles. A rejected additional prompt does not cancel the original work. The installed OpenCode 1.19 protocol is verified separately from future ACP versions that may reject concurrent prompts.

Collaboration shares user revisions with later roles. Follow-up mode remains FIFO, while native failure preserves the original task and input rather than invoking stop-and-resume.

Directed dialogue in both serial and DAG execution resumes the targeted role’s recorded provider session when available. Historical handoffs matching a private intervention reply and their associated artifacts are excluded from other roles’ context.

## Remote trace availability and expanded alignment

Remote execution histories preserve genuine reasoning and paired tool evidence, and render only the answer when a completed turn contains no reasoning or tool events.

[[src/renderer/src/screens/RuntimeChat/runtimeChatMessageAdapter.ts#runtimeConversationToChatMessages]] retains actual tool events across history reload while suppressing final-answer copies masquerading as reasoning. Absent telemetry adds no synthetic execution notice or invented thoughts. [[src/renderer/src/screens/Chat/ExecutionTraceGroup.tsx#ExecutionTraceGroup]] reuses the original reasoning/tool rows; expanded content has no extra left rail or indentation and maintains compact live-row spacing.

## Project file restoration after restart

Saved local file artifacts resolve through the conversation’s authorized project ID and exact relative path after transient run memory is gone.

[[src/main/conversation-files.ts#resolveConversationFile]] verifies ownership by the saved assistant reply, the current project capability, and canonical containment before returning file information. It does not search unrelated folders or treat remote prose as a local file grant. Revoked projects, missing files and symlink escapes stay unavailable.

## Pending running input capsules

Running supplements use a separate queue above the unchanged composer. Each pending item owns its mode, editable text and delivery state.

[[src/renderer/src/screens/RuntimeChat/useRuntimeInputQueue.ts#useRuntimeInputQueue]] defaults to native correction but never dispatches until explicit confirmation. Confirmed deferred follow-ups wait for the round and complete answer persistence. [[src/renderer/src/screens/RuntimeChat/RuntimeInputQueue.tsx#RuntimeInputQueue]] provides per-item mode, edit, delete, retry and confirm-send controls; dispatched messages become immutable until native receipt.

### Default correction and mutable pending messages

New supplements default to correction and remain unsent until Confirm send is clicked. They can be edited or deleted and leave the queue only after native acknowledgement.

### Editing and deferred follow-up

Editing or changing mode invalidates prior confirmation; saving changes never sends the message. Confirmed follow-up stays queued until the current answer is complete, then starts a new task.

### Failure retention and serial dispatch

Failed inputs retain their text and require explicit retry. Native requests dispatch serially and do not cancel the original task. Stopping a task pauses unsent capsules so they cannot silently restart it.

### Native receipt order

Accepted corrections enter the execution timeline at native receipt, after preceding tools and before subsequent assistant commentary.

One records its actual SDK user-message boundary before acknowledging input. Other live adapters record acceptance after their native acknowledgement. Replay maps this bounded event to a user bubble; no platform delivery notice or synthetic assistant acknowledgement is inserted. Native commentary and user input survive answer-fragment trimming within the existing event budget.

## Verified One compaction usage

Manual One compaction returns persisted native summary metadata and a post-compaction estimate, preserving observed system and tool overhead. The context gauge uses the saved result until newer model usage arrives.

[[src/main/one-runtime/worker.ts]] checks summary persistence before reporting completion and reports the effective SDK model window for normal tasks as well, avoiding a stale configured-default denominator after model selection. [[src/renderer/src/screens/Chat/ContextGauge.tsx#ContextGauge]] labels projection-based estimates until the next provider response calibrates them. Non-reducing summaries are reported honestly. Platform retry and model-call diagnostics never become model reasoning, including historical events. One has no platform-enforced model-call count; legacy configuration keys remain inert for compatibility.

## Provider usage windows

Provider quota windows are telemetry on the Runtime capability snapshot, never authority or a hidden substitute for a failed request.

`AgentRuntimeUsageLimits` stores checked time, bounded session/weekly/monthly/other windows with used percent and reset time, or an explicit unsupported/probe-failed reason. The Claude Host probe maps SDK `get_usage` five-hour, weekly, model-scoped and extra-usage spend data into that shape; other providers may omit it. [[src/main/agents-one-remote-gateway.ts]] normalizes the Gateway response and [[src/main/agent-runtimes.ts#runtimeCapabilitySnapshotFrom]] preserves it across reloads. [[src/renderer/src/screens/RuntimeChat/RuntimeExecutionTarget.tsx#RuntimeExecutionTarget]] shows the windows in the existing execution-location popover and states when the provider reports none, without inventing percentages.

## Execution boundary label

The composer shows the execution boundary as an icon and text without an outlined badge, retaining its accessible label and native execution details.

## Gateway artifact download integrity

A remote artifact download must match the requested ID and any digest or length already recorded for the producing run or saved reply.

The check runs before temporary or project staging and also on retries. History downloads with different expected digests or lengths do not share a cache entry. Legacy descriptors without those fields still use the download response validation.

## Collaboration identity and return to latest

Progress and orchestration pickers use the shared avatar resolver for configured images and native agent marks. The icon-only return-to-latest control keeps its accessible label and uses instant scrolling when reduced motion is requested.

A smooth jump re-anchors at scroll end if revealed rows changed the scroll height.

## Latest-message live indicator

When reading above the live tail, fresh Runtime output starts a slowly rotating cyan edge. Terminal states or three seconds of unchanged output settle to a closed ring; reduced-motion settings keep it static.

Only visible output and trace activity can restart the effect. Polling unchanged state or removing a finished sibling cannot restart it. Arrival at the end and existing scroll anchoring still control button visibility.

## Completed review answers and native progress

Gateway final answers remain separate from provider diagnostics and tool-turn commentary. Collaboration pauses at an acceptance role with no final answer instead of forwarding a synthetic handoff to final sign-off.

[[src/shared/runtime-output.ts#summarizeTaskOutput]] distinguishes supported provider frames from plain responses containing JSON evidence. Gateway reconciliation keeps a full plain snapshot, but uses `assistant.completed` when a diagnostic snapshot would hide the answer. Local Pi and One publish committed assistant text from tool turns as `assistant_progress`; remote Pi Hosts send the same progress through `run.status`, which [[src/shared/agent-event-stream.ts#agentEventTimelineEntry]] renders as an assistant message. A progress entry is never a final answer. If a native agent emits no user-facing text, Agents One does not invent progress from reasoning or tools.

## Permission details and archived agent marks

Runtime permission cards show the three standard choices where capabilities allow. Office command confirmation is separate from the permission card.

Applicable full-access tasks put the checkbox in collapsed Office options. Execution permissions and request fields are unchanged.

The archive uses [[src/renderer/src/components/common/AgentAvatar.tsx#AgentAvatar]] for registry and conversation snapshot identities, including remote Pi and provider marks when no custom avatar was supplied. This does not migrate archives or write appearance settings.

## Pushed run updates

The renderer no longer has to poll for every remote progress step.

Main subscribes to the Gateway event stream for a running remote Run, merges durable pushes into the same ID-deduplicated timeline without advancing the snapshot cursor, and sends the updated Run to the renderer through the `agent-runtime-run-updated` IPC event. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] applies a pushed Run directly, drops its poll to a five-second safety cadence while events are arriving, and wakes the poll immediately when a pushed Run is terminal so the existing terminal commit path still owns persistence. A subscription that ends or reports an error coalesces a final status query and wakes the renderer once reconciliation completes. An idle Connect that never answers disables streaming for the Run and leaves polling as the fallback. Transient text deltas do not enter the persisted timeline; the final text comes from the authoritative snapshot.

## Durable local execution and mobile delivery cards

One and local Pi keep native thinking snapshots by assistant message and content position. Repeated text after a tool is a new step. Native tool lifecycle and result messages share the same call identity.

The bounded desktop trace drops ordinary answer fragments and excess progress before tool evidence. Permission choices display 只读模式、 自主模式、完全访问 in that order without changing stored policy IDs. Sent attachments inherit the dark user bubble palette.

Mobile Web opts in to delivery metadata on inline and paginated reads. Only artifact readers receive matching assistant file metadata after message indexing. The expandable card hides paired receipt prose, never elevates a path into a file capability and falls back to the existing transcript on older Owners.

Native `turn_end` echoes the prior assistant message after tool settlement and does not start a second trace. Mobile browsers with dialog support show a shield for each policy, with a native selector fallback in older WebViews.

## Desktop checkpoints and native Pi output

One poller owns each renderer Run. A terminal message must be saved before its file capability is resolved. Views suppress duplicate agent checkpoints for the same Run and body without changing saved history or message cursors.

[[src/main/pi-delivery.ts#PiWrites]] matches successful native document writes by call id. Private Pi files are reopened only with workspace containment and matching size, name and SHA-256. Never recover an arbitrary desktop file from a path in model prose.

Pi 1.10 RPC sends delta-only thinking updates. Their content index and message identity converge with final snapshots. Dispatch, accepted task, Pi process and native prompt status are ephemeral, not fabricated thoughts. A short npm transport hint is bound to node, CLI and manifest identity; restricted checks remain fresh.

## Mobile focused run and document reading

A detail read can opt into one live original desktop Run without refreshing every historic Run. The owner checks the conversation, runtime and live identity and projects bounded activity. Other clients retain the existing run-reading path.

A separate on-demand read uses a saved message ID and delivery hash under both conversation and artifact read scopes. The desktop resolves the original file capability and checks fresh bytes before producing bounded text; no general filesystem or download route is exposed.

Supported mobile reading formats include UTF-8 notes and Markdown, PDF, DOCX, PPTX and XLSX. Office ZIPs have an expansion limit, XML rejects DTDs, and the reader does not execute formulas or follow external content. A Pi RPC state response is a readiness signal, not the start of model inference.

## Answer cards and native commentary

[[src/renderer/src/screens/Chat/MessageRow.tsx#MessageRow]] gives normal agent answers a rounded tinted surface without an accent rail. User bubbles, controls, loading indicators and error messages retain their own styling.

The adapter marks native assistant progress only in the view. [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]] keeps leading and trailing progress visible as plain text. Commentary between completed trace sections of the same identity expands in sequence with the tools and reasoning, without folding the final answer or crossing a user correction.

## Branch label in chat

[[src/renderer/src/screens/Chat/ContextFolderChip.tsx#ProjectBranch]] shows a read-only branch or short detached revision beside an authorized project. Modified trees add an amber dot; hover reveals the full name even when space is limited.

Only the active chat refreshes on task transitions, focus and a bounded interval. A changed binding unmounts the previous reader. Hidden windows skip probes and missing results take no space.
