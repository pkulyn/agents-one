# Main Process

The Electron main process keeps the entrypoint small and separates app lifecycle from IPC registration.

## Entrypoint

`src/main/index.ts` performs only pre-ready setup and delegates startup.

[[src/main/index.ts]] applies GPU crash preferences, enables the optional CDP testing port, and calls [[src/main/app/start.ts#startMainProcess]]. This keeps one-off process boot concerns separate from windows, menus, updater wiring, and IPC.

## One first-run defaults

First launch provides One with the product avatar and no model credentials or demo tasks. External agents require registration; an implicit legacy Pi appears only for existing Pi task history.

[[src/main/one-default.ts#initializeDefaultOne]] seeds the dedicated registry once before windows and background work start. Existing One definitions, disabled state, custom appearance, unknown settings and explicit dedicated registries are preserved. The initialization marker prevents a later deletion from being undone. The renderer prefers One when no default agent was selected and opens configuration once for an unconfigured One; connected agents remain in their separate local, remote and web onboarding flow. Task-mode controls use list/workflow glyphs distinct from the model icon.

[[src/main/startup-data-policy.ts#automaticLegacyImportAllowed]] disables both brand-directory and Hermes desktop-data adoption for legacy launcher and marked ZIP-folder portable launches, including launches with an explicit user-data override. A portable data root starts empty and receives its own migration marker; existing portable data is retained. Installed launches keep the verified legacy-copy upgrade path.

[[src/main/project-folders.ts#listProjectFolders]] also applies that policy to read-time fallback: missing portable project metadata never reads a Hermes project registry. Explicit app-owned registrations persist, including an empty registry after removing the last project.

## GPU Fallback

Hardware acceleration is disabled and persisted after a GPU-process crash so machines without a usable GPU avoid an infinite crash → relaunch loop — but only temporarily, so a transient crash can't strand a working GPU on SwiftShader.

[[src/main/gpu-fallback.ts#applyGpuPreferences]] disables hardware acceleration when a crash flag, relaunch sentinel, or `HERMES_DISABLE_GPU` says so, while keeping SwiftShader WebGL available. Persistent GPU-off fallback is honored by default on Windows/Linux, but macOS clears stale flags unless `HERMES_GPU_FALLBACK=1` forces it, protecting the Office tab from permanent software-rendering lag. [[src/main/gpu-fallback.ts#installGpuCrashGuard]] watches fatal GPU-process exits and relaunches with software rendering where the persistent fallback is enabled.

### Flag expiry

The persisted `disable-gpu.flag` is only honored for 24 hours after the crash that wrote it; a stale or unparseable flag is cleared at launch and hardware acceleration is retried.

GPU crashes are often transient (driver update mid-session, a since-removed virtual display adapter, a Chromium blocklist gap for a brand-new GPU), and before the TTL a single crash silently pinned Windows/Linux machines to software rendering forever — a user with an RTX 5060 Ti ran the Office 3D tab at 1 fps on 10+ CPU cores for over a week. If the GPU genuinely still crashes, the re-armed crash guard re-persists a fresh flag, so a broken machine pays at most one crash+relaunch per 24-hour window.

### User preference

Settings → Appearance offers a tri-state hardware-acceleration preference — Auto (crash-guard driven, the default), Always on, Always off — persisted in `gpu-preference.json` beside the crash flag.

The preference lives in `userData`, not renderer settings storage, because [[src/main/gpu-fallback.ts#getGpuPreference]] must read it synchronously before app-ready — the only point where hardware acceleration can still be disabled. Precedence is `HERMES_DISABLE_GPU` env (support escape hatch) > relaunch sentinel (a crash still rescues the current session even under "Always on") > preference > crash flag. Under "Always on" the crash guard relaunches with the sentinel but skips persisting the flag, so every subsequent launch retries hardware acceleration; "Always off" suppresses the crash guard and the Office banner's re-enable button (the banner points at Settings instead). [[src/main/gpu-fallback.ts#setGpuPreference]] writes the file (IPC `set-gpu-preference`, validated in the main process); changes apply after a relaunch via [[src/main/gpu-fallback.ts#relaunchApp]] (IPC `relaunch-app`). The Appearance pane (`src/renderer/src/components/settings/AppearancePane.tsx`) compares the saved preference against the `bootPreference` captured by [[src/main/gpu-fallback.ts#applyGpuPreferences]] so its "restart to apply" prompt survives closing and reopening Settings.

### Renderer visibility and recovery

Software rendering is no longer silent: the Office tab shows a warning banner with a one-click recovery when hardware acceleration is off.

[[src/main/gpu-fallback.ts#getGpuStatus]] reports whether the GPU is disabled, why (`env` / `preference` / `sentinel` / `flag`), and whether the app can recover; [[src/main/gpu-fallback.ts#reenableGpuAndRelaunch]] deletes the flag and relaunches without the GPU-off sentinel (refused when `HERMES_DISABLE_GPU=1` forces software rendering, since a relaunch would inherit it). Both are exposed over IPC (`get-gpu-status`, `reenable-gpu`) via the preload bridge, and the Office screen (`src/renderer/src/screens/Office/Office.tsx`) renders the banner over the 3D view — the one surface where SwiftShader is painfully visible. The one-click re-enable applies only to crash fallbacks: env- and preference-forced software rendering render an informational banner without the button.

## App Lifecycle

Lifecycle code owns Electron windows, global app events, and shutdown cleanup.

[[src/main/app/start.ts#startMainProcess]] registers crash logging, IPC handlers, updater handlers, Electron ready/activate/window-all-closed/before-quit events, CSP headers, security hardening, and the main BrowserWindow.

### Agents One data ownership

Agents One durable desktop state follows Electron `userData` under `data/`; Hermes native state remains under the optional Hermes home.

[[src/main/agents-one-data-root.ts#agentsOneDataRoot]] resolves the app-owned root and profile homes. Before the window, scheduler, or mobile Owner starts, [[src/main/app/start.ts#startMainProcess]] runs [[src/main/agents-one-data-migration.ts#migrateLegacyAgentsOneData]] to copy legacy desktop files and split `desktop_*` SQLite tables from Hermes `state.db` into Agents One `desktop.db`. The migration verifies staged copies and switches the new root atomically, preserving the original Hermes database and legacy files. Runtime/Quick Chat history, projects, schedules, staged attachments, profile metadata, caches, and no-workspace Runtime directories belong to Agents One; native Hermes sessions, configuration, credentials, memory and skills remain optional Hermes data. [[src/main/agents-one-data-root.ts#agentsOneProfileHome]] places every desktop profile under `data/profiles/<profile>/`, including explicit `data/profiles/default/`; this is distinct from Hermes [[src/main/utils.ts#profileHome]], where the default profile maps to Hermes home. Runtime and Quick Chat conversation readers and writers must share the Agents One profile home through [[src/main/runtime-conversation-store.ts#storeFilePath]], so records remain visible even when Hermes home is relocated.

Pi, Codex, Claude Code and OpenCode use a selected project directory only when the task carries an explicit workspace. With no project, each local process `cwd` is an Agents One per-profile runtime directory under `data/profiles/<profile>/desktop/runtime-chat/`; [[src/main/runtime-adapters/builtin/opencode-acp.ts#openCodeConversationWorkspace]] provides OpenCode's directory. Profile setup's workspace detection is a probe and does not select the cwd or silently bind the conversation to a project.

Normal shutdown is a quiescing transition, not a best-effort synchronous cleanup. [[src/main/app/start.ts]] first closes admission for new Runtime tasks, stops and waits for schedule ticks, aborts legacy active requests, and awaits [[src/main/agent-runtimes.ts#cancelAllAgentRuntimeTasks]] before closing temporary media, dashboards, and SQLite. The `before-quit` event is prevented until this ordering completes, avoiding a normal app exit racing a local CLI process that can still write its workspace. The same Runtime quiet gate is applied before backup restore replaces profile data in [[src/main/ipc/register.ts#registerIpcHandlers]].

Gateway restart tests launch real short-lived child processes with a temporary repository as their working directory. Their teardown uses asynchronous recursive removal with bounded Windows lock retries, so a just-exited process cannot turn a successful behavioral assertion into a transient `EPERM`, while a persistent process leak still fails the suite.

[[src/main/app/start.ts]] supports the `AGENTS_ONE_OPEN_DEVTOOLS=1` diagnostic launch path so packaged builds can expose renderer console errors when startup fails before the UI paints; the former variable remains a temporary compatibility fallback.

The packaged renderer keeps its meta CSP aligned with the production response CSP so file-backed startup assets load consistently from `file://` before the main-process header can help.

Because electron-vite emits a bundled main file at `out/main/index.js`, packaged renderer loading resolves `../renderer/index.html` from `__dirname` to reach `out/renderer/index.html`.

### Notification-area tray and quick task composer

On Windows and other supported desktop platforms, closing the main window hides it instead of quitting the process.

The packaged application must include a non-empty, structurally valid `resources/icon.png` outside the ASAR because Electron can otherwise create a notification host from an empty `nativeImage` without showing a recoverable tray icon. The Windows package smoke gate checks the unpacked asset before launching either distribution.

[[src/main/app/tray.ts#setupTray]] owns the notification-area icon and positions two frameless utility windows above it: the double-left-click quick composer and the right-click task menu. The task menu reads existing Runtime conversations and session caches through a sender-bound, read-only IPC; running tasks and the three newest completed tasks are direct rows. Hovering or focusing `More` expands the same window leftward while keeping the main panel anchored on the right, exposing the remaining completed tasks in reverse chronological order as a separate scrollable panel. The compact main/history panels meet at a zero-gap shared edge and use one shell shadow; the collapsed/expanded widths are allow-listed by the main process. Its renderer uses a real two-column grid so long titles can ellipsize without hiding the fixed, right-aligned project-name column; unassociated tasks leave that column blank. Task titles and project names share one explicit Windows typography contract—`Microsoft YaHei UI` first, 12px size, 400 weight and 18px line height—and differ only through semantic color and alignment, preventing mixed Chinese/Latin fallback from producing mismatched visual sizes. This replaces the native menu accelerator-column workaround because Windows drops arbitrary non-shortcut accelerator text. The full-app `New Task` action reuses the existing `menu-new-chat` event. Escape, window blur, and leaving the combined menu surface dismiss auxiliary content without changing task data.

A single left click restores and focuses the main window after a 500ms double-click decision interval. A double left click cancels that pending action and toggles the quick composer; a subsequent double click closes it. Native click events immediately following a double click are suppressed. A second right click toggles the task menu closed. The same state check also covers a surface waiting for its first `ready-to-show`, so repeated clicks cancel a pending reveal rather than letting it appear after the user has already dismissed it; clicking the other button still switches surfaces as before.

On Windows, a tray right click can blur the task menu before Electron delivers the tray callback. Its blur dismissal is therefore deferred by one event turn: the callback can still recognize an open menu and close it on a second right click, while ordinary focus loss retains the existing automatic dismissal.

[[src/main/app/tray-task-list.ts#groupTrayTasks]] keeps grouping, deduplication, title compaction and folder-name-only display independent from Electron. Legacy active chats add only transient title/project metadata to their existing in-memory abort records; no prompt, project path or task state is added to persisted conversation files.

The tray's double-left-click surface loads the regular renderer with `?tray=1`, which [[src/renderer/src/screens/QuickComposer/QuickComposer.tsx]] routes to a 560px agent-first capsule. It reuses [[src/renderer/src/screens/Chat/ChatInput.tsx]] for safe attachment staging and the same voice capture, recording timer and `Ctrl+M` shortcut as the main composer; in recording state the status bar overlaps the capsule by one pixel to remove the seam and is inset 36px on each side, aligning with the straight top edge between the capsule's rounded corners. One paperclip menu offers file upload and authorized project-folder registration. The selected enabled Runtime receives the task without changing persisted Runtime configuration. Agent, attachment, voice-status and attachment-strip DOM changes explicitly remeasure the transparent frameless window through a sender-bound 96–420px resize IPC; the main process preserves the bottom edge so popovers open upward and the closed surface has no empty footer. The first position is horizontally centred in the tray icon's display and vertically above the taskbar; a dedicated drag region marks only interactive `will-move` events, so programmatic resize/reposition cannot suppress default centring and later tray clicks preserve a user-chosen in-process position. The right-click surface uses `?trayMenu=1` and [[src/renderer/src/screens/TrayMenu/TrayMenu.tsx]]; its narrow preload methods only read prepared display rows, resize/close auxiliary windows, or forward existing open/new/quit actions. Neither surface adds a second persistence path.

Quick-composer controls, picker-dialog copy, platform error fallbacks, Runtime location labels, and accessible names follow the active application locale. Runtime names, project names, and provider errors remain unchanged user/provider data.

The right-click task menu follows the same locale for section headings, empty/count states, flyout labels, and application actions. Persisted task titles and project names are never translated or rewritten.

#### Durable quick tasks

The tray quick composer must create the same durable Runtime conversation as the main chat before it closes, then keep saving the terminal reply while its window is gone.

[[src/main/app/tray-runtime-task.ts#startTrayRuntimeTask]] starts the selected Runtime under the active profile and records the user prompt with its run id in the existing conversation store. The tray-only IPC accepts only its own composer window. [[src/main/app/tray-runtime-task.ts#watchTrayRuntimeTask]] continues polling in the main process, including remote Gateway runs that need polling, and [[src/main/app/tray-runtime-task.ts#finishTrayRuntimeTask]] appends one final reply or failure with the web session id and execution timeline. The main window receives a narrow conversation-change event so the sidebar and any open task refresh immediately. A failed initial save cancels the dispatched run; a repeat terminal observation does not duplicate the result. The tray menu and completion card open this persisted conversation.

#### Task completion toast

A live terminal task outcome raises one non-focusing, tray-anchored status card so background work remains visible without taking keyboard focus. Historical terminal snapshots first discovered by mobile background reads are not new completions.

[[src/main/agent-runtimes.ts#onAgentRuntimeRunFinished]] emits presentation-only terminal metadata after a Runtime run finishes; the event is process-local and does not add fields to persisted run, Runtime, or conversation records. [[src/main/app/start.ts#startMainProcess]] forwards successful, failed, cancelled and timed-out outcomes, resolves an existing Runtime conversation by its active run id when available, and passes bounded title/error detail, task id, Runtime identity and configured avatar to [[src/main/app/tray.ts#setupTray]]. Legacy Hermes chat uses the same in-memory path: explicit aborts produce one cancelled outcome, timeout-shaped errors are classified as timed out, other errors are failed, and a per-run guard prevents an abort's later error callback from raising a duplicate card. The previous native error notification is removed so one terminal outcome has one status surface. Task-schedule start events also carry the selected Runtime's display identity and raise a `scheduled_started` card after the tray controller exists; clicking it opens the newly created Runtime conversation when available, and the later Runtime terminal event still reports its final outcome.

The tray controller loads `?trayCompletion=1` in a fixed transparent BrowserWindow, aligns it above the real tray bounds, and uses `showInactive()` with `focusable: false` so the card cannot steal keyboard focus. [[src/renderer/src/screens/TrayCompletionToast/TrayCompletionToast.tsx]] renders the approved Agents One header plus agent speech bubble and uses the same rainbow dawn-ring SVG as the app favicon; it must not fall back to the legacy yellow Hermes icon. The task avatar still falls back to a generic agent icon when no Runtime avatar is configured. Status combines icon, explicit text and semantic color rather than relying on color alone: purple/play for a scheduled start, green/check for success, red/cross for failure, grey/stop for cancellation and orange/clock for timeout. Failure and timeout cards include one compact reason line. All five statuses pause dismissal while hovered and otherwise close after 3 seconds. The full card opens the matched Runtime conversation when a task id exists; contexts without a durable conversation safely open the main window. IPC data/action handlers are sender-bound to the completion window, and shutdown removes the listener and destroys the window without changing user data.

Status labels, platform summaries, dismissal hints, relative time, avatar alternatives, and the card action name follow the application locale. Task titles, Runtime names, and supplied failure details remain original execution data.

## Remote dashboard URL prefixes

Remote dashboards may sit under a path prefix.

Remote mode can point `RemoteDashboardUrl` at a reverse-proxied base such as `https://host/hermes-dashboard` while the gateway API uses a separate path. [[src/main/dashboard.ts#dashboardWsUrl]] therefore appends `/api/ws` to the normalized dashboard base path instead of replacing the path with root `/api/ws`, so chat probes and dashboard transport use `/hermes-dashboard/api/ws`. [[tests/dashboard-remote.test.ts]] covers this proxied-base regression.

## Multi-agent runtime direction

Agents One uses a capability-driven Runtime registry without changing Hermes Agent Runtime Dashboard or legacy-chat fallback semantics.

Agents One owns the durable control plane, while the user selects a project coordinator Runtime. Authorization and persisted task ownership stay inside the desktop boundary.

Remote Hermes transcript continuation remains experimental; the public support boundary is recorded in `KNOWN_ISSUES.md`.

All remote dashboard management requests must preserve a reverse-proxy path prefix such as `/hermes-dashboard` (the old `remote-sessions.ts` dashboard API was removed with the legacy remote transport — plan D5; remote agents now go through Gateway v1).

The first runtime-registry backend lives in [[src/shared/agent-runtimes.ts]] and [[src/main/agent-runtimes.ts]]. It exposes a protected built-in Hermes runtime plus user-defined non-secret runtimes, rejects secret-looking config fields, and surfaces Electron IPC for listing, saving, removing, probing, starting, querying, and cancelling runtime tasks through [[src/main/ipc/register.ts#registerIpcHandlers]] and the preload bridge.

Runtime capability declarations include `orchestration` and `mailbox` in addition to chat, dispatch, streaming, cancellation, tools, memory, artifacts, and workspace access. They remain explicitly `false` until the controlled Project/TaskEvent APIs exist; task dispatch alone must never be presented as multi-agent coordination capability.

Task-conversation collaboration uses a client-owned control boundary: the coordinator or the deterministic explicit-assignment parser returns a runtime-allow-listed proposal, and Agents One persists and automatically dispatches only those registered runtimes. [[src/main/agent-runtimes.ts#hasRemoteWorkspaceOutcome]] treats that valid proposal as a control outcome rather than a completed file operation, so a proposal-only Gateway turn does not need Workspace audit evidence; actual workspace execution remains subject to the existing audit/artifact guard.

For local Codex, Claude Code, and Pi `full_access` runs, [[src/main/runtime-delivery.ts#verifyLocalDeliveryArtifacts]] converts a textual `[交付契约]` into a `file` artifact only after the main process resolves the path inside the selected workspace, verifies that it is a real file, recalculates SHA-256, and matches the declared hash. Missing, escaped, or mismatched files publish no artifact and therefore cannot unlock a later review role.

The legacy remote OpenClaw bridge client was removed (plan D5): remote agents now connect through Gateway v1 via [[src/main/remote-workspace-gateway.ts]] and [[src/main/agents-one-remote-gateway.ts]].

The minimal runtime-management UI lives in [[src/renderer/src/components/settings/AgentRuntimesPane.tsx]] and is mounted under Settings -> Runtimes. It lists built-in and user runtimes, saves only non-secret config fields, supports enable/disable, probes health/capabilities, and removes user runtimes. [[src/renderer/src/components/settings/AgentRuntimesPane.test.tsx]] covers load/probe/save behavior alongside the backend registry tests.

### Registration form (plan 1.5)

The add-agent form has two shapes: a remote Gateway v1 URL plus token, or a local executable path.

For a new agent the location and transport come from the selected kind template (Hermes → remote Gateway HTTP; Pi/Codex/Claude Code → local CLI), so the form cannot produce old inconsistent combinations. [[src/main/local-cli-detect.ts#detectLocalCliPaths]] scans PATH for `pi` / `claude` / `codex` (including Windows wrapper extensions) and prefills the path through `detect-local-cli-paths`. [[src/main/local-cli-detect.test.ts]] fixes this resolution contract.

### Codex worktree runtime and scheduled Runtime conversations

The first local coding runtime runs Codex through the permission boundary selected for each task. Scheduled work uses the same Runtime conversation path as an ordinary new task instead of a parallel hidden task system.

[[src/main/codex-runtime.ts]] probes the local Codex CLI and starts `codex exec` with an argument array, `shell: false`, a bounded environment, JSON output, and an explicit read-only or workspace-write sandbox. An implementation task first creates a detached worktree under the active profile's `desktop/worktrees/codex` directory; the original repository is never used as the process working directory. The resulting worktree path, diff summary, capped/redacted output, and diff artifact are surfaced through [[src/main/agent-runtimes.ts]] without auto-committing or auto-merging changes. [[tests/codex-runtime.test.ts]] fixes the noninteractive invocation contract.

Local Codex, Claude Code, and Pi adapters expose a cancellable completion contract: `cancel()` starts whole-tree termination and resolves only after the child `close` handler has completed cleanup. [[src/main/agent-runtimes.ts]] therefore keeps a cancelling or timed-out run `running` until that confirmation, then records the requested terminal state; a bounded 15-second wait produces an explicit failed diagnostic rather than falsely reporting a confirmed cancellation. [[tests/agent-runtimes.test.ts]] covers the pending-close timeout race.

`safe_write` snapshots original regular files through [[src/main/workspace-protection.ts#protectWorkspaceFromRemoval]]. Its restore path never follows a symbolic-link target or a symbolic-link parent introduced while the Runtime ran: a replaced file symlink is removed and the protected original restored, while a symlinked parent is refused. This preserves the original workspace without writing through a late path redirection; [[tests/workspace-protection.test.ts]] verifies the replacement-symlink case.

Media IPC treats a local path as a main-process capability. [[src/main/media.ts#isAuthorizedMediaPath]] resolves symlinks and permits only the Agents One temporary-media store or a user-registered project root; [[src/main/ipc/register.ts#registerIpcHandlers]] applies the same guard to read, existence, Save As, and context-menu open operations. An arbitrary absolute path mentioned by a connector is therefore not readable by the renderer, while Gateway artifacts materialized into the temp store and verified local workspace deliveries remain usable.

The independent Task Center executor and shared Task Center types have been retired. [[src/main/task-schedules.ts#startRun]] directly creates one normal `AgentRuntimeRun` with `conversation=true`, writes its id into the Runtime conversation and schedule run, and reconciles the same run through existing Runtime `get`/`cancel` operations. A process-local run that disappears after desktop restart becomes an explicit failed conversation result instead of remaining indefinitely in `running`. The historical `desktop/task-center.json` file is a frozen rollback archive: current code never reads, rewrites, or deletes it, and managed worktrees referenced by that archive are not cleaned automatically.

Desktop scheduled tasks accept enabled local SDK/CLI and remote Gateway v1 Runtimes. [[src/shared/task-schedules.ts#isTaskScheduleRuntimeEligible]] defines the shared Renderer/main-process boundary used when creating, enabling, manually triggering, and polling schedules; unavailable targets remain stored without dispatch. [[src/renderer/src/screens/Schedules/Schedules.tsx#Schedules]] manages both categories in one panel and still does not read or manage the retired Hermes server Cron rules. Remote plans use the existing Gateway v1 conversation path.

Scheduled project affinity persists both the selected folder and its opaque project capability, so editing a schedule can restore its folder while dispatch still validates the capability. Runtime conversations resolve an opaque capability only to its safe display name, and the sidebar canonicalizes legacy path-bound sessions to the registered project before grouping. The schedule editor exposes a per-task 10-minute to 24-hour hard timeout; [[src/main/agent-runtimes.ts#validatedTaskInput]] preserves the finite ceiling and existing cancellation flow rather than allowing unbounded runs.

Mobile schedule lists and execution history use [[src/main/mobile-control/schedule-read.ts#scheduleSummary]] to mask credentials and local paths. Conversation delivery cards separately retain source paths for verification.

Every scheduled execution starts an ordinary Runtime conversation run and stores both ids on the individual schedule run. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]] resumes `activeRuntimeRunId` when the conversation opens, so the same reasoning, tool, progress, cancellation and terminal rendering used by a manually submitted task appears immediately. Terminal reconciliation remains an idempotent background fallback that appends the cleaned final reply or failure when no renderer is open. The start event refreshes the schedule UI and raises the Windows notification at trigger time; completion only refreshes state and does not send a second system notification. Schedule store v5 ignores the retired `activeTaskCenterTaskId`, keeps completed legacy run summaries and pointers intact, and converts legacy queued/running records into a terminal recovery failure so they cannot block edit, delete, or rerun. It never opens the legacy Task Center archive.

Codex, Claude Code, and Pi emit structured lifecycle output, which is valuable diagnostics but poor review text. [[src/shared/runtime-output.ts#summarizeTaskOutput]] extracts the final agent message, WebSocket-to-HTTPS fallback state, and token summary for both main-process scheduled delivery and native task conversations. [[src/renderer/src/screens/Chat/runtimeOutput.test.ts]] covers this shared presentation boundary.

### Claude Code runtime

Claude Code follows the same isolated-task boundary as Codex while keeping process execution and persisted output constrained.

[[src/main/claude-code-runtime.ts]] starts analysis noninteractively with `plan`; implementation uses `acceptEdits` only after an isolated detached worktree has been created under the active profile. On Windows, user-level `claude.cmd` and `claude.ps1` wrappers are resolved to the installed native `claude.exe` so the main process can keep `shell: false`. The Adapter caps and redacts output, limits inherited environment variables, cancels the whole process tree, records worktree/diff artifacts, and filters Claude SessionStart bootstrap events before task output is persisted. With `stream-json --include-partial-messages`, it retains only thinking and tool partial blocks, accumulates `thinking_delta` into bounded live progress, assembles `input_json_delta`, and reconciles each stable tool call ID with the final assistant/tool-result frames so the transcript is complete without duplicates. [[tests/claude-code-runtime.test.ts]] fixes the invocation and filtering contracts; [[tests/agent-runtimes.test.ts]] covers partial reasoning, tool input reconstruction, result naming, and final-frame deduplication.

## App Chrome Helpers

Menu, updater, and context-menu behavior live in focused modules.

Windows uses Electron’s window controls overlay and a themed renderer drag strip. The startup scene reserves the strip rather than drawing underneath it. The main caption uses ordinary title text with a rainbow O; the sidebar and tray completion retain the full wordmark. Both auxiliary surfaces reuse the chat provider avatar, and the toast clips custom photos into a circle. Only the main top-level frame may supply validated RGB theme tokens for its own caption buttons; other platforms and the OS theme preference remain untouched.

[[src/main/app/menu.ts#buildMenu]] owns the application menu, [[src/main/app/updater.ts#setupUpdater]] owns update IPC and electron-updater events, and [[src/main/app/context-menu.ts#showChatContextMenu]] owns the chat right-click menu.

Release builds keep a Help-menu Developer Tools toggle as a production diagnostics escape hatch without changing renderer sandbox or Node isolation.

## IPC Registry

Renderer IPC handlers are isolated from app bootstrap so the registry can be split by domain.

[[src/main/ipc/register.ts#registerIpcHandlers]] currently preserves the existing handler behavior behind one registration function. It receives app-level callbacks for the main window, model-library notifications, connection-config notifications, external URL opening, and active chat abort handles.

## Voice transcription IPC

Speech-to-text IPC keeps remote endpoint selection and optional credentials in the main process, not in the renderer or active chat model.

[[src/main/ipc/register.ts#registerIpcHandlers]] retains `transcribe-audio` for file-upload compatibility and adds sender-bound streaming start/audio/stop channels plus result events. It also exposes a narrow Voice Input settings API: public enabled/URL/key-present status, validated Profile save, and a health-only connection test. New installs are disabled with no default service URL; `AGENTS_ONE_VOICE_ENABLED=1`, `AGENTS_ONE_VOICE_API_URL`, and an optional `AGENTS_ONE_VOICE_API_KEY` (or configured secret provider) enable an explicitly chosen compatible service. [[src/main/voice-stream.ts]] derives the WebSocket stream endpoint and keeps the credential out of the renderer. [[voice-input]] defines PCM capture, recording feedback, and privacy boundary.

## SSH transport (removed)

Hermes SSH tunnel mode was removed (opensource plan D4): remote Hermes now always goes through Gateway v1 (one URL + one token). No-public-IP scenarios are covered by the Gateway v1 outbound Connector mode.

The SSH transport modules (`ssh-remote.ts`, `ssh-tunnel.ts`, `ssh-options.ts`) were deleted, along with the `set-ssh-config` / `test-ssh-connection` / `start-ssh-tunnel` / `stop-ssh-tunnel` / `is-ssh-tunnel-active` IPC handlers, the `HermesRuntimeMode` "ssh" value, and every `conn.mode === "ssh"` branch across main, preload and renderer.

Existing persisted SSH configs are read-only migrated: the old built-in connection (`connectionMode: "ssh"`) is coerced to `remote` and flagged `migratedFromSsh` (ConnectionPane shows a "re-set up on Gateway v1" banner); Agent Runtime configs with `hermes.mode: "ssh"` are coerced to `remote` and marked `needsReauthorization`. Stored `sshConfig` fields are left untouched on disk.

## Effective CLI toolset defaults

Changing one CLI toolset preserves the other effective defaults rather than replacing an implicit configuration with an empty list.

[[src/main/tools.ts#setToolsetEnabled]] starts from [[src/main/tools.ts#getToolsets]] when a platform list is not yet explicit. A configuration without a platform-toolsets block keeps every other default enabled after one toggle; an explicitly empty CLI list remains empty until the user enables a toolset. Existing platform lists and unrelated configuration are preserved.

## Diagnostic credential redaction

Diagnostic text and JSON frames redact credential aliases, URL user information and complete secret values before they reach logs or Runtime event consumers.

[[src/shared/redaction.ts#redactSensitiveText]] handles complete JSON by redacting secret fields and string values while preserving a parseable frame and nonsecret metadata. Other text uses quote-aware and URL-aware replacements, including punctuation inside unquoted values. Nested JSON values at depth 64 are replaced with a redaction marker.

## Native file action authority

Native file menus and default-application opening accept only existing files within a registered workspace, a native-selected workspace or the app media store. Renderer paths do not grant new authority.

### Outside path rejection

An unregistered file cannot create a native menu, reach the clipboard or launch an associated application.

### Linked path rejection

A junction or symlink inside a permitted root cannot expose an outside file through the menu.

### Registered document actions

The actual native menu callbacks retain document opening, bounded content copying and file location for an authorized document.

### Document association limits

Default-application opening allows a fixed set of document, image, audio and video extensions. Executables, scripts, shortcuts, active web files, macro-enabled Office files and unknown types cannot launch through file actions.

Authorized files can still be located in the system file manager.

### Deferred action authority

Each callback rechecks authority when invoked, so a menu opened before project removal cannot retain file access.

### Bounded clipboard reads

Clipboard copying rechecks an opened regular file, limits reads to five MiB and rejects growth or replacement before publishing text.

### Main window admission

Only the current main window's main frame may request the artifact menu; another frame cannot reuse the native action surface.

## Retired plaintext secret readers

The legacy get-env and get-credential-pool channels and preload methods are removed because the current Renderer has no consumers. Main-owned configuration and Runtime code retain their internal credential readers.

Adding a credential through IPC returns only completion, never the updated secret pool. This boundary does not replace audits of other configuration responses, sender validation or production CSP.

## Renderer configuration read scope

The generic get-config IPC reads only four existing UI settings: service tier, reasoning effort, IPv4 preference and proxy configuration. Unknown or malformed paths cannot reach the internal YAML getter.

Trusted Main consumers keep their existing full configuration reader. Proxy values retain their current editing contract; URL credential projection and other response surfaces require separate review.

## Production desktop script policy

Production Renderer HTML and Main response headers permit only same-origin scripts. Inline script and event-handler execution, eval and WebAssembly eval are not enabled.

Only Vite serve and an unpackaged development Main opt into inline scripts for React refresh. An isolated Windows Electron regression verifies that same-origin scripts run while inline scripts and handlers remain blocked; packaged application acceptance stays separate.

CSP resource regressions read the shared production policy and verify its Main header wiring, preserving existing loopback, remote dashboard and packaged asset requirements when policy code moves between modules.

## Desktop configuration integrity

Desktop configuration reads distinguish a missing file from invalid JSON, a non-object root or an I/O failure. Existing damaged state remains untouched, and ordinary writes cannot replace it with an empty fallback.

Writes use the existing same-directory temporary-file replacement and preserve unknown fields in caller read/modify/write updates. Startup validates after restore recovery and migration, before Owner, windows or schedules; failure shows a native recovery path and exits. Locale bootstrap alone may fall back to the default language so it can reach this prompt, while failed saves cannot change in-memory language. Tests inject write/rename/read failures and verify original bytes, recovery instructions and startup ordering.

## IPC sender roles

App IPC requires a live native-owned WebContents, its main frame and the expected application URL. A same-URL window, child frame or navigated page cannot borrow another window's authority.

The current Main window retains normal handlers. Native creation enrolls composer, tray-menu and completion identities with exact query URLs; destruction revokes them. Auxiliary channels are explicit and deny unknown additions, retaining common locale and composer attachment, voice and task flows. Invoke handlers fail before side effects; send listeners ignore denied events, and listener removal maps to the guarded callback. Registration, tray, updater and mobile management use the gate; existing deeper workspace, credential and restore checks remain necessary.

## Renderer proxy URL projection

The Renderer sees only a proxy URL's public scheme, host and port; stored authentication, routing paths, queries and fragments are replaced with retained markers. Internal networking continues to read the original value.

Saving an unchanged projection preserves the current value of that profile. Changed values containing retained markers are rejected before writing; replacement or credential clearing requires an explicit complete value. Settings bind network loads and proxy-save acknowledgements to their profile/request, disable edits until loaded and report failed saves without marking them successful. This projection does not yet define the contracts for model or Runtime endpoint responses.

## Owner transport type contracts

The independent Owner transport and Main bridge describe their existing call, response and stream values with explicit TypeScript types. These declarations preserve the existing wire protocol and authorization checks.

The worker RPC carries unknown results until its caller selects a response type; event streams carry unknown values and download streams carry byte arrays. The ledger client constructor Proxy supplies its shared RPC allowlist, which intentionally merges the public port interface with the class. Tests type partial transport fixtures separately from complete handler requests.

## Tray failure recovery

A failed or destroyed native tray cannot turn closing the main window into an unreachable hidden process.

The tray controller exposes actual availability. Closing without a tray minimizes the visible taskbar window while work is active and uses the existing graceful shutdown when idle; normal tray-backed background work keeps its close-to-tray behavior. A second instance restores the current main window or creates it again if destroyed. Main lifecycle and tray tests cover both native creation outcomes and subsequent recovery.

## One SDK session foundation

One bundles Pi SDK 1.10.0 in its isolated worker. The SDK uses app-owned sessions and model configuration and requires no external Pi CLI.

[[src/main/one-runtime/session.ts#createOneSession]] requires an explicit workspace, app-owned state directory, model endpoint and runtime API key. It disables automatic Pi resource discovery and built-in tools, accepts only explicitly supplied host tools, and stores resumable sessions under the specified directory. Callers must enforce tool authorization and protect credentials; the SDK session alone is not a sandbox. External Pi CLI configuration and sessions remain independent.

The app-owned worker protocol delegates tool requests to a Main-side callback; the worker cannot grant its own permissions. [[src/main/one-runtime/controller.ts#startOneWorker]] manages process exit and cancellation and passes credentials only through its private IPC channel. One's settings, explicit skills, memory, collaboration and file delivery use this boundary; package, visual, cross-machine and mobile acceptance remain separate.

[[src/main/one-runtime/workspace-tools.ts#createOneWorkspaceTools]] adapts the existing task-scoped workspace grant to One file tools. Read-only grants allow listing, reading and bounded search; write grants also allow writing, and deletion requires an explicit Main-side callback and a fresh file checksum. Authorization must be established by its Main caller.

[[src/main/one-runtime/credentials.ts#setOneCredential]] uses an independent per-runtime key in OS-protected desktop secret storage and rejects plaintext fallback. Credential values are Main-only and must not be placed in runtime configuration or renderer responses.

On Windows, the One credential-save IPC waits for [[src/main/one-runtime/windows-secret-ready.ts#waitForWindowsSecretMetadata]] before reporting success. This allows Chromium's OS-crypt metadata to reach the user-data directory after first use; a timeout reports an error instead of silently falling back to plaintext.

One definitions are stored in the separate `oneAgentRuntimes` desktop configuration key. The registry reads experimental shared-array definitions and moves them on its next write; older versions preserve the separate top-level key when updating their own Runtime list. Backup restore disables One and requires new authorization when its endpoint is new, changed, or already requires reauthorization.

[[src/main/one-runtime/workspace-binding.ts#resolveOneConversationWorkspace]] gives projectless conversations separate application-owned workspaces and binds SDK sessions before model dispatch. Model connectivity tests request a harmless real tool call; cached results prevent repeated automatic paid probes.

[[src/main/one-runtime/revision.ts#oneDefinitionRevision]] fingerprints One's model configuration, instructions and selected skill contents. [[src/main/one-runtime/revision.ts#persistOneRunBinding]] saves a prepared Run-to-session binding before worker acknowledgement; Pi then appends matching metadata to its session. A prepared record alone does not prove that Pi persisted a user message or completed the Run.

[[src/main/one-runtime/revision.ts#reconcileOneSessionBinding]] inspects a persisted Pi session tree for a matching binding and descendant user message. Successful Runtime completion requires this check against the agent's session directory and writes a separate committed receipt.

## One session resume reconciliation

Resumed One sessions reconcile earlier persisted input before dispatching a new prompt, keeping task outcome and durable session evidence separate.

[[src/main/one-runtime/worker.ts#start]] reports the current Pi session file to [[src/main/one-runtime/controller.ts#startOneWorker]], which awaits Main's readiness callback before acknowledging the Worker. [[src/main/one-runtime/revision.ts#reconcileEarlierOneBindings]] writes only a separate session-persisted receipt after validating an older prepared binding against that session tree.

### Reconciles an interrupted binding before a resumed prompt is dispatched

Before a resumed One prompt is dispatched, Main reconciles persisted messages from earlier prepared runs in the same session without changing their outcomes.

[[src/main/agent-runtimes.ts]] performs the check, and a post-completion retry covers sessions without an early file path. The receipt does not infer whether the earlier Run succeeded, failed, or should be retried.

[[tests/agent-runtimes.test.ts]] simulates a persisted earlier user message with no completion receipt and verifies that the session-persisted receipt exists before the resumed prompt is appended.

### Waits for Main before dispatching a resumed prompt

The Main-to-Worker ready callback may perform asynchronous validation; the Worker receives ready-ack only after that callback finishes. A failed callback does not acknowledge the prompt.

[[src/main/one-runtime/controller.test.ts]] verifies that the resumed Worker remains paused until Main releases the readiness callback.

### Does not acknowledge a resumed prompt when Main rejects validation

If Main cannot validate or persist the resumed session binding, the Worker must not receive a ready acknowledgement and must not dispatch the prompt.

[[src/main/one-runtime/controller.test.ts]] rejects the Main readiness callback and verifies that the Worker never emits its post-ack event.

[[src/main/one-runtime/skills.ts#loadOneSkills]] loads only explicitly selected user skill documents, without executing their scripts. [[src/main/one-runtime/memory.ts#readOneMemoryFile]] and [[src/main/one-runtime/memory.ts#writeOneMemoryFile]] keep editable One private memory under the current profile and runtime. Project memory uses separate read/write helpers under the same app-owned One namespace, keyed by a hash of the registered project's opaque capability; it never writes into the user's project directory.

A new runtime connection probe is bound to its runtime ID as well as its model connection and credential revision; changing the ID requires a fresh probe.

The settings editor enables One memory changes only after the selected runtime's existing memory has loaded successfully. A delayed or failed read cannot replace a user's in-progress edit or authorize saving an unknown blank value. A failed read can be retried before editing. Clearing saved private memory requires confirmation and writes an empty value only for the selected One runtime; cancelling leaves both the file and editor unchanged.

The One definition editor keeps personal instructions and model/skill choices in a renderer draft until the existing Runtime save succeeds. “Discard changes” rebuilds that draft from the selected saved definition, clears unsaved credentials and probe state, and performs no persistence write; One memory continues to use its separate explicit save action. [[src/renderer/src/components/settings/AgentRuntimesPane.tsx#AgentRuntimesPane]] and its component tests cover the discard path.

[[src/main/one-runtime/shell-tool.ts#executeOneShell]] is exposed only to explicitly confirmed full-access One runs; read-only and automatic modes use scoped workspace tools without arbitrary shell. Cancellation aborts host tools and waits for their cleanup; the process runs with normal user privileges and is not an OS sandbox.

The host shell receives a restricted environment including the PowerShell module search path where available, while unrelated variables such as model credentials are not inherited.

On Windows, a failed or stalled `taskkill` falls back to terminating the direct child and reports unconfirmed cleanup rather than claiming successful cancellation. A bounded cleanup deadline prevents an unresponsive child or inherited pipe from hanging the caller indefinitely.

[[src/main/one-runtime/document-tools.ts#createOneDocumentTools]] provides scoped Word reading and creation with size limits and checksum-based replacement. One uses the existing Main-validated collaboration workspace when assigned to a projectless team, while individual projectless conversations retain private workspaces.

One enables Pi session compaction using the configured model context window; absent an override, 32,768 tokens is a conservative estimate rather than provider metadata. [[src/main/one-runtime/session.ts#createOneSession]] sets the threshold at the first whole token reaching 95% of that window. The SDK uses a strict greater-than comparison, so the reserve is the integer part of 5% plus one token. Native overflow recovery remains separate. External Pi CLI sessions retain their own settings. Session summaries persist in the One session store, automatic summaries may incur model calls, and cancellation must not save a partial summary.

One model presets provide curated quick-fill endpoints for common providers alongside a custom endpoint. Selecting a template fills its API endpoint, example model and protocol; it does not certify connectivity or tool support, so the same real harmless-tool probe remains required before saving. Ark Agent Plan and OpenAI also set their known model-specific context/image defaults; switching provider or model clears stale overrides. The preset identity is derived from endpoint and API type rather than stored as another configuration field. OpenCode Go uses the Go-specific OpenAI Chat Completions endpoint and the bundled OpenCode mark; its starter model is `deepseek-v4.1-flash`. Adding it does not switch or authenticate the active provider automatically.

[[src/main/one-runtime/task-context.ts#oneTaskContext]] supplies a concise One-only context with configured model ID, provider host and current date. Ordinary questions are answered in chat; file creation follows user intent. One user turns no longer carry the general permission boilerplate, ordinary-task/delegation rules or mandatory delivery/hash template. Tool availability and dangerous-operation authorization are enforced by execution, not a repeated workflow prompt. Successful workspace/Word writes are independently verified for file cards even when the answer uses ordinary prose.

[[src/main/one-runtime/web-tools.ts#createOneWebTools]] provides public web search, text-page fetching and up to 16-day city forecasts in read-only and automatic tasks, independently of skills or shell access. Sources and retrieval times are returned; service errors are not fabricated empty results. Public GET access checks every DNS address and redirect, pins the selected address, forwards no host credentials, and bounds duration, body and visible output.

One continues model/tool loops until completion, user cancellation or a real runtime failure, without a platform model-call cap. Platform call counters are not reasoning. Session-scoped models do not change configured defaults.

The One settings form distinguishes skill discovery failure from an empty directory and allows removing selections that are no longer present. Discovery and explicit selection remain documentation-only and do not execute skill scripts.

[[src/main/one-runtime/pdf-extract.ts#extractOnePdf]] parses workspace PDFs in a separate bounded process without model credentials. The worker uses binary IPC, limits pages and text and selects sparse image pages for [[src/main/one-runtime/windows-pdf-ocr.ts#recognizePdfPages]]. Windows renders selected pages in memory and uses the installed OCR language, without a cloud OCR service or shell access for the model. Missing content is reported rather than invented. One also extracts explicitly staged PDF attachments and retains their input hashes; the model receives extracted text as untrusted attachment data.

[[src/main/one-runtime/attachments.ts#prepareOneAttachments]] validates and stages text/PDF/image/ZIP inputs before dispatch, bounds extracted text and treats attachments as data. [[src/main/one-runtime/zip-input.ts#readOneZip]] reads at most 128 standard ZIP entries in memory, with 64 KiB per-file and 128 KiB combined UTF-8 text limits, CRC checks and bounded inflation; it never extracts, installs or executes entries. Unsafe paths, links, encrypted, binary and credential-named files are skipped with explicit status. Mixed inputs retain readable content and report unreadable items individually; an entirely unreadable message fails with the actual filenames/errors. Supported PNG/JPEG/GIF/WebP image signatures determine the model and artifact MIME even when a filename or browser MIME is incorrect; original bytes, names and hashes remain intact, and unknown image signatures are rejected. A cancellable preparation handle prevents PDF parsing from continuing after confirmed cancellation.

One may send explicitly supplied image attachments only when image input is enabled for the configured default model. Staged copies retain input hashes; the SDK session stores image data, while runtime events omit it. Switching model or endpoint clears the setting, and session-only model overrides do not inherit it. Images are sent to the model provider and remain subject to its capabilities.

One supports text steering through its existing live Runtime input entry. Pi consumes a queued update after the current tool calls and before the next model request; the host confirms delivery only after the SDK emits the corresponding user message. Pending confirmations reject on cancellation or worker termination.

### One progressive skill resources

Selected skill descriptions enter the system prompt; full instructions and relative text resources are available through a scoped reader when relevant.

[[src/main/one-runtime/skills.ts#createOneSkillReader]] bounds reads to the selected skill directory and 64 KB, rejects traversal and binary files, and never runs scripts. The full selected instructions still contribute to definition revisions so edits invalidate stale sessions.

### One completion protocol validation

A response consisting only of serialized pseudo tool-call delimiters is an execution failure, not a completed task or permission to execute generated text.

[[src/main/one-runtime/completion.ts#validateOneCompletion]] rejects this malformed completion without creating files or invoking invented tools.

### One native progress presentation

One preserves assistant text accompanying native tool calls as chronological chat commentary, separate from hidden reasoning and the final answer.

Main accepts One usage only from completed model messages and model context events, avoiding transient streaming zeros; subsequent genuine context reductions remain visible. Renderer presents commentary using the assistant identity and timestamp without generating acknowledgements or mandatory progress instructions. Execution trace rows use compact spacing.

### One explicit skill resource loading

One advertises only selected skills in a compact catalog and reads instructions on demand. Missing or unsafe selections are skipped so stale IDs cannot block a run; discovery never executes scripts.

[[src/main/one-runtime/skills.ts#loadOneSkills]] resolves the selected source and reads its SKILL.md within size limits for catalog metadata and revision hashing; up to 128 selected skills and 512 KB of source text are accepted. [[src/main/one-runtime/skills.test.ts]] verifies selected-source behavior, skipped missing entries, and that an adjacent JavaScript file remains inert. [[src/main/one-runtime/skill-copy.ts#copyOneSkillDirectory]] copies a shared user skill into One's runtime-owned `skills/` directory under a `one:` ID; [[src/main/one-runtime/skill-copy.ts#removeOneSkillDirectory]] removes only that copy, leaving the shared source intact for other agents.

One requires the current SHA-256 from a prior read when replacing an existing workspace text or Word file; new files do not require a checksum. This stricter option applies only to One, while existing Gateway clients retain their prior write contract. Workspace search marks results incomplete when bounded, oversized or unreadable inputs are skipped.

One discovers explicitly selectable user skill documents in both `~/.codex/skills` and `~/.agents/skills`. Their stable source-specific IDs distinguish same-named skills and prevent silent fallback when one source disappears; discovery and loading do not execute skill scripts.

One skill discovery reports unsupported names, unsafe files, oversized documents and read errors per item. Invalid entries cannot be newly selected, while an existing invalid selection remains removable. Loading rechecks each file before dispatch.

One worker integration tests exercise interrupted model streams followed by same-session recovery, malformed tool JSON rejected before host execution, and successful reconstruction of split tool arguments. These provider fault cases use a controlled local OpenAI-compatible test server.

One private and project memory path validation rejects live and dangling symbolic links before reading or writing. [[src/main/agent-runtimes.ts#getOneProjectMemory]] and [[src/main/agent-runtimes.ts#saveOneProjectMemory]] revalidate the registered workspace capability at every Main IPC read/write; the settings UI lists only renderer-safe project capabilities. A project memory is injected only when the selected One has memory enabled and a validated project ID is carried by that run; path-only, projectless, revoked-project, and memory-disabled runs do not receive it. The per-run snapshot hash includes the effective project memory without persisting its text in the run-binding receipt. Storage and desktop integration tests cover profile/One/project isolation, capability revocation, safe clear/edit, path-only compatibility, and disabled-memory omission.

### One per-run model call limit

The former fixed model-call cap is retired. One tool loops and summary calls have no platform-enforced request-count ceiling.

The old `oneMaxModelCalls` key is preserved as inert legacy data; it is neither exposed in settings nor forwarded to workers. [[src/main/one-runtime/session.ts#createOneSession]] ignores legacy caps. The SDK regression completes 66 provider requests despite an old cap of one, without rewriting user configuration or history.

### One bounded retries and compaction diagnostics

One retries a transient provider failure at most twice. Retry and compaction diagnostics remain platform metadata and never become model reasoning.

[[src/main/one-runtime/session.ts#createOneSession]] enables only Pi agent-level retries with a bounded delay; provider-level retries stay disabled so request accounting and quota errors remain visible. [[src/main/one-runtime/run-progress.ts#oneSessionProgress]] maps SDK retry, summary-retry and compaction events to bounded Runtime diagnostics, including attempt totals, compaction sequence, token estimates, overflow recovery, and final failure detail. The Worker redacts the configured key before events cross IPC. [[src/main/one-runtime/run-progress.test.ts]] verifies lifecycle mapping; [[src/main/one-runtime/session.test.ts]] exercises real SDK retry events against a local HTTP server.

### One model API protocol selection

One offers four Pi 1.10.0 API protocols, defaults older configurations to Chat Completions, and binds probe results to the model definition they tested.

Supported values are `openai-completions`, `openai-responses`, `anthropic-messages`, and `google-generative-ai`. The selected type flows through probing and worker execution and enters non-default definition revisions. A late probe cannot mark a changed definition healthy.

#### Provider and tool failure diagnostics

The harmless-tool probe reports provider authentication/rate-limit failures without leaking credentials; interrupted streams fail and can resume, and models that skip the probe tool are not marked connected.

[[src/main/one-runtime/probe.ts#probeOneProvider]] turns a failed or no-tool connectivity check into a failed result; [[src/main/one-runtime/worker.ts#safeError]] redacts credentials before errors cross IPC. [[src/main/one-runtime/session.test.ts]] covers 401, 429, 503, interrupted-stream recovery, credential redaction, and a missing probe-tool call.

### One capability probe and persisted snapshot

A healthy One probe returns the integration capability set only after the configured provider completes the actual harmless-tool probe; a failed probe advertises no enabled capabilities.

[[src/main/agent-runtimes.ts#probeAgentRuntime]] persists the capability snapshot against the tested Runtime definition. A later settings change invalidates that snapshot, and a stale asynchronous probe cannot restore it. [[src/main/one-runtime/probe.ts#probeOneProvider]] exercises the provider/tool path. [[tests/agent-runtimes.test.ts]] verifies successful and failed probe declarations and the persisted snapshot.

### One model provider catalog discovery

One keeps model choices scoped to the selected provider endpoint and API protocol, and exposes model capability metadata per provider/model pair.

[[src/main/one-runtime/model-catalog.ts#discoverOneProviderModels]] requests the provider's compatible model-list endpoint using protocol-specific authentication. The model settings UI combines the returned IDs with a small provider-specific starter list; unknown model IDs receive conservative editable metadata instead of guessed capabilities. Known metadata follows ZCode's public catalog and provider documentation, including Ark Agent Plan doubao-seed-2.0-mini at 262,144 context tokens with image input, and remains editable for gateway aliases.

#### Lists models from the selected provider protocol

Model discovery returns bounded, validated IDs from the endpoint and API protocol currently selected in One's model settings.

[[src/main/one-runtime/model-catalog.ts#discoverOneProviderModels]] selects the `/models` route, rejects insecure remote HTTP and redirects, limits the response to 2 MB, and returns deduplicated model IDs. The renderer adds a discovered ID only after the user selects it.

#### Uses API-specific discovery authentication

The model catalog request uses the authentication header expected by the selected protocol without returning the API key to the renderer.

OpenAI-compatible discovery uses a bearer token; Anthropic Messages uses `x-api-key` and `anthropic-version`; Google Generative AI uses `x-goog-api-key`. Tests verify the selected route and headers while credentials remain Main-process inputs.

#### Prefills known model context and input capabilities

Known model IDs populate context length, maximum output, and supported input modalities from the curated model catalog; other IDs remain marked for manual review.

[[src/renderer/src/components/settings/one-model-catalog.ts#inferOneModelMetadata]] applies provider model rules, and the model editor stores changes against the provider/model key. The current catalog includes Ark, Kimi, DeepSeek, GLM, GPT, and Claude entries; it is a curated subset and not a live provider guarantee.

#### Stores multiple providers with provider-scoped credentials

One can keep several provider entries while the active provider remains projected into `endpoint`, `oneApiType`, and `model`, so execution keeps the original single-provider path.

Unconfigured One opens a DeepSeek draft with `deepseek-flash`; existing provider settings are preserved. “Save settings” stores the provider catalog and all edited provider keys, and reports success only after protected credential writes complete. Connection testing uses a transient draft key without saving it. [[src/renderer/src/components/settings/CredentialInput.tsx]] masks saved keys without fetching them. An explicit eye-button action calls [[src/main/agent-runtimes.ts#revealAgentRuntimeCredential]] for a validated runtime/provider; normal lists, diagnostics and status responses remain redacted. Remote Gateway tokens use the same editing control. Reveal responses are discarded on target changes and are never replacement drafts. Auxiliary windows cannot use credential-reveal IPC. Configuration refresh preserves the open task's conversation identity, including a first turn that failed before model setup.

[[src/main/agent-runtimes.ts#runtimeConfigFrom]] validates provider ids, http(s) endpoints, protocols, and model lists, and requires `oneActiveProviderId` to reference a stored entry. [[src/main/agent-runtimes.ts#saveAgentRuntime]] records `oneLegacyProviderId` when a config first gains a provider catalog. [[src/main/one-runtime/credentials.ts#setOneProviderCredential]] stores each provider key in the protected store; `oneCredentialForRuntime` resolves the active provider's key and falls back to the pre-catalog runtime key only for the inherited provider. A requested model that belongs to another configured provider is ignored in favor of the active provider's configured model, while an explicit unknown override is still honored. [[src/renderer/src/components/settings/OneModelProvidersPane.tsx#OneModelProvidersPane]] manages the provider stack, active-model radio, per-provider API keys, and the add-model sheet.

### One AGENTS.md personalization

One creates a missing profile- and runtime-specific `AGENTS.md` from the approved default instructions, migrating legacy personalization without overwriting existing user content.

[[src/main/one-runtime/memory.ts#ensureOneAgentsMdFile]] uses exclusive creation at startup, personalization access and task start. It seeds legacy `oneInstructions` when present, including an explicit empty value, otherwise [[src/main/one-runtime/memory.ts#DEFAULT_ONE_INSTRUCTIONS]]. Existing empty files, custom content and other profiles/runtimes are preserved. [[src/main/one-runtime/memory.ts#readOneAgentsMdFile]] and [[src/main/one-runtime/memory.ts#writeOneAgentsMdFile]] store the bounded file under the selected Agents One profile and One runtime directory. Main revalidates the runtime before IPC reads and writes; One loads this content for each new task without altering connected agents or history.

#### Loads and edits per-One AGENTS.md without changing connected agent instructions

The personalization editor reads and saves one `AGENTS.md` for the selected One runtime, isolated from other profiles and connected runtimes.

`memory.test.ts` verifies missing-only defaults, legacy text, deliberate blanks, readback, size limits, and profile/runtime isolation. `one-default.test.ts` checks that upgrade initialization does not rewrite existing runtime definitions. The default title is the fixed product name `# Agents One`; missing files use the effective display name in the standard identity paragraph. Renaming a One through either appearance settings or its stored definition synchronizes only that identity paragraph, leaving custom rules, deliberate blanks, runtime IDs and conversations intact. Failed config persistence restores the prior instructions.

### One configuration self-inspection and built-in skill

One receives concise workspace and permission facts, with detailed application setup instructions loaded only when needed.

[[src/main/one-runtime/task-context.ts#oneTaskContext]] identifies local SDK execution and the current workspace/mode without adding a generic workflow. [[src/main/one-runtime/runtime-info.ts#createOneRuntimeInfo]] exposes read-only `one_runtime_info`: actual personalization/config paths, shell eligibility, model-tool availability, non-secret MCP connection/filter counts and the current tools. It projects explicit fields instead of serializing configuration, credentials, headers or environment values, and grants no filesystem or shell permissions.

[[src/main/one-runtime/skills.ts#loadOneSkills]] always registers the packaged `builtin:agents-one-configuration` resource alongside user-selected skills. Only its metadata enters the prompt; existing `skill_read` reads its full setup/diagnostic guidance on demand without copying or executing it. The skill describes current UI setup for model/MCP/plugin/skill/voice, user-entered protected credentials and next-task configuration reload. The existing explicit shell/full-access and MCP allowlist/read-only boundaries remain in force; project AGENTS.md discovery is unchanged.

### One plugin import and execution boundary

One imports compatible plugin directories as managed entries and loads only their declared skill documents; plugin scripts, hooks, and commands remain inert.

[[src/main/one-runtime/plugins.ts#inspectOnePlugin]] validates the selected ZCode or Claude-style manifest. [[src/main/one-runtime/plugins.ts#loadOnePluginInstructions]] reads bounded `SKILL.md` files from declared folders only; plugin enable/disable state is persisted on the One runtime, and paths outside the imported folder or through symbolic links are rejected.

#### Imports ZCode plugin skill instructions without running scripts or hooks

An enabled imported plugin contributes its declared `SKILL.md` documents to One's system prompt, while adjacent plugin scripts and hooks are never executed.

`plugins.test.ts` verifies manifest discovery, enabled/disabled behavior, and that a fixture hook remains inert.

### One MCP tool connection and consent

One connects only enabled MCP servers and exposes only tools explicitly allowlisted by the user; analysis and safe-write tasks receive only tools marked read-only, while writes require explicitly confirmed full access.

[[src/main/one-runtime/mcp.ts#connectOneMcpTools]] supports stdio and Streamable HTTP transports, validates tool schemas, bounds tool descriptions/results, and closes transports with the task. MCP credentials stay in OS-protected Main storage; each server's approved tool names are stored with its One configuration.

#### Restricts runtime tools to enabled and explicitly authorized server tools

The runtime bridge filters discovered tools through the server's saved allowlist and the current task permission before registering them with One.

`mcp.test.ts` starts a real local MCP server, calls an authorized read-only tool, and verifies that unapproved or write-only tools do not enter a read task.

### Skill metadata descriptions

Runtime skill discovery reads string name and description values from bounded YAML frontmatter, including folded and literal multiline descriptions.

[[src/main/runtime-skills.ts#discoverRuntimeSkills]] preserves IDs, source and trust metadata, ignores invalid YAML fields without importing code, and never reads body text as frontmatter. One's skill view sorts each installed/available list alphabetically without reordering saved selections.

### Runtime avatar size acceptance

Runtime appearance saves and conversation identity snapshots accept supported image data URLs without a fixed upload byte or string length limit.

The profile editor retains format validation and existing image bytes. Main preserves the existing appearance/config merge and MIME validation, while conversation cleaning keeps large valid avatars across reloads. No existing avatar or history is migrated or rewritten.

### One per-agent skill selection

One can enable or disable discovered user skill documents independently for each local One runtime.

The skills editor persists selected source-specific IDs in `oneSkills`, and One loads only those selected instructions for a new task. Selection does not execute skill scripts.

#### Persists enabled and disabled local skills on One

Saving the skills section stores enabled and disabled skill IDs on the selected One runtime without affecting other connected agents.

`OneAgentConfigurationPane.test.tsx` verifies that selecting and then clearing a local skill persists both states.

## One effective model and extension configuration

One applies saved model and extension settings at every execution boundary; installed skill copies remain independent of shared source directories and enabled selections.

### Installed skill ownership and enabled state

Main enumerates the selected One runtime's private skill copies through the optional runtime id on the existing skill-list IPC; callers without an id retain shared discovery.

[[src/main/agent-runtimes.ts#listOneOwnedSkills]] validates the One identity and lists private copies. [[src/renderer/src/components/settings/OneExtensionsPane.tsx#OneExtensionsPane]] separates installed copies from enabled selections and preserves valid selections when removing missing entries. Re-enabling a copy updates only the selection. [[src/main/one-runtime/skill-copy.ts#copyOneSkillDirectory]] preserves existing private content even if its shared source disappeared. Shared skills are never deleted by One uninstall.

### Effective model limits and text-only execution

An explicitly empty enabled-model list prevents execution, and explicit output-token limits pass through Main, controller IPC and the model request without a hidden proportional cap.

[[src/main/one-runtime/controller.ts#startOneWorker]] forwards the output limit to [[src/main/one-runtime/session.ts#createOneSession]], which validates it against context capacity independently of the automatic compaction threshold. The conservative default still applies when no limit is supplied. Main honors tool-call metadata: text-only models receive no host or MCP tools and use a plain-text connection probe; their capability snapshot does not claim tool or workspace access. Unsupported native video/audio/PDF inputs and structured-output requests are identified in settings rather than presented as functional switches. [[src/main/one-runtime/session.test.ts]] covers the actual HTTP token limit and authorized cross-workspace resume; [[tests/agent-runtimes.test.ts]] covers disabled models, text-only dispatch and private skill enumeration.

### Bounded MCP discovery and cancellation

MCP discovery follows bounded pages, expands local JSON pointers within bounded schemas, reports unsupported tools, and forwards cancellation to request initialization and tool calls.

[[src/main/one-runtime/mcp.ts#connectOneMcpTools]] follows at most 32 distinct cursors and accepts at most 256 discovered tools per server. Local schema references are expanded under depth/node limits; remote references are rejected with a tool-specific diagnostic. Main registers a cancellation handle during MCP preparation before creating a model worker. SDK request signals transmit protocol cancellation, but an external server's already committed side effects cannot be undone by a local cancellation. [[src/main/one-runtime/mcp.test.ts]] uses real local MCP servers to verify pagination, local-reference tools, remote-reference diagnostics, repeated cursor rejection, and cancellation during initialization and calls.

## Remote Gateway run recovery

An acknowledged remote run can be queried after desktop restart through its existing conversation run ID.

[[src/main/remote-gateway-run-index.ts#writeGatewayRunReceipt]] saves a bounded profile-local route fingerprint and run ID. Main checks the current route, enabled Runtime, feature gate and credential before reusing the Gateway Run. Normal app exit lets a recoverable Gateway run continue when it has no local workspace grant or pending cancellation. Backup and restore still attempt to cancel all in-process runs. Recovery does not dispatch another task or recreate local workspace grants. Pending write approvals from a previous desktop process fail closed. When the first recovered snapshot indicates omitted earlier events, the timeline labels the history as partial while still reconciling the final result.
