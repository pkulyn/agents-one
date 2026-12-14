# Changelog

Notable changes to Agents One are recorded here. Versions follow Semantic Versioning.

## [Unreleased]

Further Runtime and platform compatibility work is tracked in [known issues](KNOWN_ISSUES.md).

## [1.3.0] - 2026-12-14

- Pair a phone browser by QR code to continue conversations, watch desktop tasks and read verified document text without installing an app.
- Give a remote agent task-scoped access to a desktop project. Deliver files with source and integrity information, including files produced on the remote host.
- Extract text from attached PDFs up to 50 MiB each and recognize scanned pages locally on Windows. Authorized extracted text is shared with the selected agent.
- Improved progress delivery, tool history, cancellation and reconnection. Fixed duplicate replies, stale cards and incorrect Office labels. One embeds Pi SDK 1.10.0; local Pi 1.10.0 is supported.

## [1.2.0] - 2026-12-04

- Pair by device rather than configuring each remote agent separately.
- Directed collaboration follow-ups target the selected role. Review handoffs wait for a committed final answer, and native Pi can show progress before the final reply.
- Verified project deliveries open the project original; simply mentioning an existing file no longer creates a delivery card.
- Added One’s OpenCode Go preset and Windows support for local Pi 1.7.0. Remote Pi and Antigravity adapters can provide additional native telemetry when supported by their Host.
- Improved model and reasoning controls, execution and discussion feedback, themed Windows caption, notification avatars, and live transcript following.
- Windows x64 only: unsigned installer and portable ZIP with manual updates, SHA-256 verification and source identity. The Android preview remains independently versioned.

## [1.0.0] - 2026-11-13

The first major release brings One, a built-in local agent, to the shared Agents One workspace.

### Added

- One, powered by the Pi agent SDK, with independent provider/API configuration, model capability metadata and session controls.
- Public web search, page reading, weather, project file tools, Word/PDF reading, Word creation and image input with compatible models.
- Editable per-One AGENTS.md, private/project memory, standalone skill management, plugins and MCP configuration.
- Explicitly confirmed live steering and queued follow-ups, native progress commentary and compact execution traces.
- A compact model/reasoning picker with remembered thinking preference, Medium default and Max mapped to native model support.

### Improved

- Thin harness behavior: preserve native agent capabilities and replies without mandatory deliverable formats or generic workflow instructions.
- Provider-scoped models, tool failure reporting, session recovery, document delivery and context usage presentation.
- One profile editing, custom avatars, skill descriptions and alphabetical ordering, and compact document cards.
- Bilingual product README, a current startup capture, product film, verified status badges and official website links.

### Distribution

- Windows x64 installer and portable EXE, with SHA-256 checksums and independently fetchable source identity.
- Windows packages remain unsigned; updates are manual. Android stays on its separate development release.
- Model/provider compatibility, remote adapters and cross-version recovery retain the boundaries in [known issues](KNOWN_ISSUES.md).

## [0.1.2] - 2026-11-04

### Added

- Explicit ordinary/collaboration task modes, platform task dispatch, role presets and compact live collaboration progress.
- Native running text updates for Codex App Server, verified OpenCode 1.19 ACP and Pi RPC, plus ordered follow-ups after the current turn.
- Shared Word (.docx) attachment extraction and distinct file-format icons.
- Completed execution traces fold into a compact summary with a timeline.

### Fixed

- Preserve initial Pi reasoning in long histories.
- Show collaboration execution in the conversation, inherit task permissions, cancel active branches and hide progress after completion.
- Report model/provider failures clearly, try configured alternatives for eligible OpenCode model failures, and consolidate localized cancellation/timeout notices.
- Keep a task running when native input is rejected or unavailable; preserve the submitted text and explain the result.
- Ignore stale Codex completion notifications batched with turn startup and await process cleanup before cancellation returns.

### Distribution

- Windows x64 installer and portable packages remain unsigned and use manual updates. Native input compatibility varies by Runtime version; see [known issues](KNOWN_ISSUES.md).

## [0.1.1] - 2026-10-31

### Added and fixed

- Clickable delivered documents, file cards, Open With, Save As and path-copy actions.
- Inline delivered images and actual revision summaries and diffs.
- Per-deletion approval in automatic mode and projectless full access.
- Keep active ordinary local tasks running beyond five minutes and warn after ten minutes of inactivity.
- Manual GitHub version checks in Settings.

## [0.1.0] - 2026-10-28

### Added

- Unified conversations, tasks, schedules, projects, artifacts, archive, backup and restore.
- Local Pi, Codex, Claude Code and OpenCode adapters, Remote Gateway v1 and the plugin SDK.
- Windows x64 installer and portable packages, source receipts, SHA-256 checksums and third-party notices.

### Fixed

- Packaged task cancellation and subsequent conversation persistence.
- Closing to the notification area, second-instance window recovery and the Windows process display name, Agents One.
- Tray gestures: single left click opens the main window; double left click opens or closes the quick composer.

### Security

- Read-only and automatic modes restrict native tools and reject unsupported opaque terminal execution.
- Private application/configuration directories cannot be selected as restricted Runtime workspaces.
- Sender-bound IPC, workspace, artifact, navigation and backup/restore checks.
- Web providers remain default-off experiments. Unsigned builds keep automatic updates disabled.

### Validation and limitations

- Windows household core acceptance passed, including installer startup, native OpenCode tasks, permissions, cancellation, tray recovery and same-version project-registration backup/restore. The final tray gesture change has additional focused automated regression coverage.
- Cross-version upgrades and downgrades, every Runtime/model combination, macOS and Linux remain unqualified. See [known issues](KNOWN_ISSUES.md).

[Unreleased]: https://github.com/pkulyn/agents-one/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/pkulyn/agents-one/releases/tag/v1.3.0
[1.2.0]: https://github.com/pkulyn/agents-one/releases/tag/v1.2.0
[1.0.0]: https://github.com/pkulyn/agents-one/releases/tag/v1.0.0
[0.1.2]: https://github.com/pkulyn/agents-one/releases/tag/v0.1.2
[0.1.1]: https://github.com/pkulyn/agents-one/releases/tag/v0.1.1
[0.1.0]: https://github.com/pkulyn/agents-one/releases/tag/v0.1.0
