# Adapter Registry

Agents One resolves Runtime identity, configuration metadata, and adapter availability through a registry so new local or remote agents do not require parallel hard-coded UI lists.

## Registry contract

The renderer-safe contract lives in `src/shared/runtime-adapters.ts`. The main-process registry lives in `src/main/runtime-adapters/registry.ts` and owns unique adapter IDs, manifest lookup, legacy-kind resolution, and future execution hooks.

## Built-in adapters

The initial manifest catalog registers Hermes, Codex, Claude Code, Pi Agent, OpenCode, and OpenClaw. OpenCode supports local CLI/ACP and the first remote Host/Gateway v1 delivery; OpenClaw remains remote Gateway v1.

The OpenCode adapter uses a shell-free local process and ACP JSON-RPC over stdio for initialize, session creation/resume, prompt streaming, permission responses, cancellation, and local diff evidence. ACP `agent_thought_chunk` and `agent_message_chunk` values are deltas: the adapter accumulates thought deltas into bounded snapshots before emitting Runtime progress, while only message deltas contribute to the final answer. OpenCode session `configOptions` and usage updates are normalized into the canonical Run model/usage metadata; local-process redaction preserves token counters while still removing credential fields. Every OpenCode prompt carries a bounded Agents One/OpenCode identity instruction scoped to self-identification, so the underlying model cannot silently present itself as another client while product comparisons remain possible. Workspace diffs contain only relative paths plus bounded size/SHA-256 evidence. A configured workspace is probe-only; task execution uses the explicitly selected conversation workspace, and a workspace-less automatic conversation is read-only. The OpenClaw adapter keeps the desktop boundary on Agents One Gateway v1; vendor-native credentials stay behind the remote Adapter/Connector.

OpenCode ACP `tool_call` and `tool_call_update` events are handled by the OpenCode adapter before generic event normalization. The adapter retains the first stable tool title (completed frames may replace it with a path), correlates updates by `toolCallId`, sanitizes workspace paths to relative paths, preserves bounded input/output summaries, and emits canonical tool call/result/error events. The renderer merges repeated snapshots for one call id, so a tool first appears by name and then gains its arguments without producing duplicate rows. OpenCode 1.x currently reports reasoning deltas but no session-level thinking/reasoning option in ACP `configOptions`; the toolbar therefore displays an explicit `思考 自动` status and explains that the current model controls reasoning. A selectable picker remains reserved for runtimes that return verified levels.

OpenCode assistant chunks are already delivered through the ACP adapter's `onOutput` channel; [[src/main/agent-runtimes.ts#appendOutputEvent]] must not send them through the legacy Hermes JSONL fallback. The main process also merges repeated structured `tool_call` snapshots by `tool.callId`, and [[src/main/runtime-adapters/event-normalizer.ts#normalizeRuntimeEvent]] accepts wrapped ACP payloads as a defense-in-depth path. This protects both the live transcript and the durable Runtime conversation from generic “工具调用已开始”/“Hermes 正在生成回复” pollution. A previously archived generic event has no recoverable ACP payload and is not rewritten retroactively.

## Manifest-driven configuration

Runtime fields are derived from manifests while native session restoration preserves existing conversation identity.

OpenCode ACP continuation accepts standard `resume` objects and `loadSession`; restoring an existing ID can return an empty object. Loaded history notifications are ignored during restoration, and unsupported or failed restoration produces an error rather than a new conversation. The Gateway and native identity boundary is described in [[plugin-sdk#Conversation and provider identities]] and [[plugin-sdk#ACP continuation and replay]].

Preload exposes serializable manifests; the Runtime form renders declared non-secret fields and stores bounded future values in `adapterOptions`.

## Compatibility and quarantine

Runtime records preserve adapter metadata and unknown future kinds. Legacy records derive metadata on read, while unknown kinds remain visible and probe as unsupported.

Runtime conversation storage applies the same bounded kind validation, so OpenCode, OpenClaw, and future adapter conversations are not dropped during persistence. Runtime execution metadata is persisted with the final OpenCode answer, and incomplete optional artifact records are ignored safely instead of aborting the whole conversation save.

## UI and CLI discovery

`list-agent-runtime-adapters` exposes only serializable manifests through preload. Local CLI detection reads the same manifest catalog, so adding a CLI command does not require another detection list.

## Conformance and verification

Registration rejects malformed identity, route, field, and Secret declarations. Tests cover migration, quarantine, Windows shims, ACP events, Gateway authorization, and main dispatch.

## Remote CLI hosting

Remote CLI execution shares one provider-neutral Host, Gateway v1, and multi-Runtime Connector instead of adding a Relay or pairing stack per CLI.

The delivery combines the Host and multi-Runtime Connector foundation with the OpenCode ACP, Codex App Server, Claude Agent SDK, Pi RPC, and Antigravity ACP remote adapters. Every remote CLI adapter is enabled by default in packaged builds; deployment environment values can still disable one. No provider may add a dedicated Relay, pairing flow, or Gateway. See [[remote-cli-host]] for the implemented routing boundary and gates.

## Truthful remote permission modes

A remote adapter advertises only modes it can execute. Workspace-confined automatic writes are the default for Codex and Antigravity and can be disabled with `allowWorkspaceWrites: false`; deletion still asks for this run's confirmation.

`full_access` means the Runtime's own execution host, not the desktop project. Claude uses the SDK's bypass mode and native tool/skill/MCP discovery, Pi starts without the restricted policy extension and tool allowlist, Codex uses the App Server `danger-full-access` sandbox with no approvals, and the ACP adapters retain their native session modes. An Office Workspace Grant is optional and, when present, adds the Office MCP bridge instead of being a prerequisite. The desktop still requires an explicit full-access selection and confirmation flag for each run.

Hosts that support this advertise `permissions.nativeFullAccess: true`; older Hosts omit it, so the desktop keeps projectless full access disabled and Main rejects a projectless request instead of sending a mode the old adapter refuses.

`automaticRuntimeTaskMode` consults the last probe/cached `permissionModes`: a remote Host that declares `safe_write` defaults to automatic, while an older or read-only Host defaults to analysis instead of receiving a mode it would reject. Legacy remote Gateway records without mode metadata keep their prior automatic behavior.

## Host-materialized input attachments

The Gateway Host accepts input attachments without a per-vendor upload helper and removes them with the Run.

Uploaded bytes stay in memory until a Run claims them, are written into a per-Run directory on the execution host, and are named in the prompt with their absolute paths. The directory is deleted when the Run reaches a terminal state. This lets remote Pi, Claude, Codex, OpenCode, and Antigravity read pasted files with their native tools without adding a per-vendor file protocol.

## Remote file delivery

Host-managed CLI adapters expose one `deliver_file` tool instead of a per-vendor file protocol.

The tool calls a loopback, token-protected per-Run delivery bridge; a path inside the Office project becomes `workspace.deliver` so the desktop shows a card for the real document, while any other execution-host path is read, hashed and published through the Artifact API. ACP, Codex and Claude receive the bridge through their MCP/native tool configuration; Pi registers it from the Office or delivery extension, including full-access runs. Hosts advertise `artifacts.deliver` so Main can hint the tool without guessing. Delivery receipts carry the real path, size and SHA-256, and credential masking is unchanged.
