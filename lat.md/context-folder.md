# Linked working folder

A conversation can be bound to a working folder (issue #27) — a desktop-only binding that scopes the agent's work. It is sent to the agent per message as a system message, and persisted per session so re-opening a conversation restores its folder.

## Desktop-only persistence

The folder isn't part of hermes-agent's session schema, so it lives in a desktop-owned table in the active profile's `state.db`, keyed by `session_id`.

[[src/main/session-context-folder-store.ts]] holds `desktop_session_context_folders` (mirroring [[src/main/session-continuation-store.ts]]): [[src/main/session-context-folder-store.ts#setSessionContextFolder]] upserts or, for a null folder, deletes the row; [[src/main/session-context-folder-store.ts#getSessionContextFolder]] reads it. The row is dropped with the rest of a session's data in [[src/main/sessions.ts#deleteSessionRows]] so a deleted session leaves no orphan binding.

## Restore and save in the chat

The chat loads the stored folder when resuming a session and saves it whenever it changes, once the conversation has a gateway session id.

In [[src/renderer/src/screens/Chat/Chat.tsx#Chat]] a load effect fetches the folder for `initialSessionId` on mount; a save effect writes `contextFolder` via `setSessionContextFolder` on every change. The save is gated on a "loaded" ref so the initial null can't overwrite a resumed session's stored folder before the load resolves. A brand-new chat saves once its session id resolves after the first message, binding the pre-selected folder to the new session.

## Recent folders dropdown

The context folder picker displays recently used project folders first, allowing quick selection across sessions without opening the OS folder dialog.

[[src/renderer/src/screens/Chat/ContextFolderChip.tsx#ContextFolderChip]] presents a dropdown menu populated by [[src/main/session-context-folder-store.ts#getRecentSessionContextFolders]] via the `list-recent-session-context-folders` IPC channel, combining distinct database folder bindings with cached session paths.

The dropdown's recent/empty/open-folder labels follow the application locale; stored workspace names and paths remain unchanged user data.

## Resizable tree panel

The context-folder tree panel uses a compact header and can be resized from its left edge, mirroring the in-app browser panel.

[[src/renderer/src/screens/Chat/WorktreePanel.tsx#WorktreePanel]] uses the same 16px [[src/renderer/src/components/FileTypeIcon.tsx#FileTypeIcon]] assets as inline delivery links for files and retains folder disclosure controls. It stores its width in `localStorage` under `hermes:worktreePanelWidth`, clamps it between a usable minimum and the available chat width, and updates it through a pointer-drag handle styled by `.worktree-resize-handle`.

Local Codex, Claude Code, and Pi conversations reuse the same panel in [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx]]. Their folder-tree button therefore opens the selected project on the right, preserves file viewing and resizing, and launches [[src/main/ipc/register.ts]] `open-terminal` in that exact folder. Remote Runtime paths are not passed to the local tree panel.

## Remote folder picker

Remote chats use an in-app picker so users do not accidentally select a local macOS folder for a remote session.

[[src/renderer/src/screens/Chat/RemoteFolderPicker.tsx#RemoteFolderPicker]] provides a scrollable folder list, horizontally scrollable breadcrumbs, manual path entry, Escape-to-close, and arrow/Enter keyboard navigation. [[src/main/ipc/register.ts#registerIpcHandlers]] returns no listing for Remote Gateway mode until the backend exposes a directory-list endpoint, so the picker still allows typed remote paths.

## Muted tree icons

The tree keeps file-type icon shapes but normalizes their colors so the explorer reads quietly in the chat sidebar.

The `@wesbos/code-icons` SVGs render inside `.worktree-file-icon-wrapper`; CSS overrides inline fills/strokes to `currentColor` while preserving `fill:none` outlines, and folder icons use the same low-opacity white tone.

## File browser toolbar control

The context-folder file browser toggle uses the shared 34×34px toolbar button, with an 18px folder-and-magnifier icon and accessible pressed state. Its larger hit target is independent from choosing or clearing the conversation folder.

## Local document preview

The desktop project file viewer renders PDF pages and modern Word, Excel, and PowerPoint content locally. The toolbar opens the original file with the Windows default application on demand.

[[src/main/ipc/workspace-document-preview.ts#readWorkspaceDocument]] reads only supported formats through the authorized workspace-relative path and caps raw bytes. [[src/renderer/src/screens/Chat/WorkspaceDocumentPreview.tsx]] paginates PDF and slide content and switches worksheets. Office package expansion is bounded, external relationships are ignored, and document content becomes text, tables, or embedded raster images. Older, encrypted, oversized, and unreadable documents show a fallback without interpreting binary data as text.

## Read-only project branch

[[src/main/ipc/project-branch.ts#readProjectBranch]] resolves the exact local root through [[src/main/workspace-authority.ts#resolveAuthorizedChatWorkspace]]. An ID never falls back to the supplied path. The result contains only a branch name or short detached commit, a detached flag and a dirty flag.

The probe requires a standard SHA-1 repository at the project root. On Windows the stable `Git/cmd/git.exe` launcher avoids depending on the internal MinGW or UCRT layout. A fixed Git executable reads the index and objects through isolated temporary metadata with optional locks disabled. Repository config, hooks, external filters, global settings and submodule status are excluded. Dirty status therefore describes ordinary staged, unstaged and untracked files, not custom filter behavior. Missing Git, gitfiles, invalid metadata or failed probes yield no badge. Duplicate probes share a request; at most two Git processes run with a 2.5 second timeout and 1 MiB output limit. [[tests/project-branch.test.ts]] covers authorization, detached and packed refs, dirty state and inert external commands.

## Registered project update authority

Project metadata updates can rename or pin existing registrations, but cannot create new filesystem authority.

[[src/main/project-folders.ts#updateProjectFolder]] resolves an opaque id against the stored registry. An unknown id never falls back to a supplied path. Legacy path-only updates can match an existing registration, preserving older callers without minting new workspace roots. Malformed input leaves the registry unchanged.

## Chat execution root authority

The legacy chat IPC validates an execution directory before starting the Gateway, cancelling an existing Run or dispatching a message. Invalid selection fails explicitly rather than silently becoming a no-project task.

### Unauthorized legacy root

A Renderer-provided directory is usable only when the exact existing root was registered or selected through the native chooser.

### Opaque workspace identity

An opaque workspace ID resolves through the existing Main registry. An unknown or malformed ID cannot fall back to a caller path or default execution.

### Registered root compatibility

A valid project ID takes precedence over the legacy path, and an existing registered root remains usable without a new chooser interaction.

### Exact selected root

A child directory needs its own native selection or registration; a junction to an outside directory does not inherit permission from its parent.

### No-project context

An omitted or blank legacy directory retains the normal Runtime no-project behavior and does not create new filesystem authority.

### Revoked project root

A removed project registration cannot supply a working directory to the next chat request. Existing history and configuration are not rewritten by validation.
