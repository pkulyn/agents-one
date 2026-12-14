# Office Workspace Bridge

Office 工作区桥把“智能体执行设备”和“项目文件所在设备”分开：远程 Runtime 只能在一个已授权的办公项目内排队操作，Office 始终负责验权、真实执行和回执。

## Grant and permission scopes

Grant 必须绑定 provider/consumer 设备、Runtime、任务、Run、项目和显式 scope；权限标签只生成上限，不是运行时授权。

[[src/shared/office-workspace.ts#officeWorkspaceScopesForPermission]] maps `analysis` to read and structured Git read, `safe_write` to file write plus Git, and `full_access` to all scopes including delete and process execution. Empty scopes, foreign device identities, wrong Run, expired Grants and scope escalation fail closed. [[src/main/office-workspace/grant-service.ts#OfficeWorkspaceGrantService]] issues and resolves live Grants, revokes before notifying process listeners, and removes every Grant for a completed Run without touching another Run. [[src/shared/office-workspace.test.ts]] and [[src/main/office-workspace/grant-service.test.ts]] cover the contract, identity binding, scope narrowing, expiry and revocation.

## Atomic project files

File operations reuse the existing project-relative path resolver and reject traversal, symlinks and foreign Grants.

[[src/main/office-workspace/file-service.ts#OfficeWorkspaceFileService]] implements list, read, search, write, move and confirmed delete. Every replacement reads the existing checksum, requires an expected hash before replacing an existing file, writes a private same-directory temporary file, flushes it, and atomically renames it through [[src/main/office-workspace/atomic-write.ts#atomicReplaceWorkspaceFile]]. A stale write or changed file never becomes a partial replacement. Search accepts a bounded query and/or project glob, can return matching file lines for Pi grep, and never follows links or scans `.git`. [[src/main/office-workspace/file-service.test.ts]] verifies atomic output, stale-write rejection, traversal, scope denial, deletion confirmation, search boundaries, glob filtering, line matches and expired/foreign Grants.

## Explicit deliveries

A Runtime can ask the Office to hand one existing project file to the chat without transferring its bytes through the tunnel.

An explicit delivery records a bounded, separate receipt outside rollback history. Opening a saved command-generated file requires its original project, run, relative path, size and SHA-256, with fresh validation of the bytes. Pi text inputs and all Gateway PDF attachments use the staged attachment parser, not a same-named Office file. Explicit PDFs allow 50 MiB per file, 100 MiB per batch subject to staging quotas, 100 pages per file and 256 KiB extracted text. Only extracted data, not the PDF binary, goes to the remote model. Raw uploads and workspace read grants retain independent limits.

`workspace.deliver` reuses the read scope and the same project-relative resolver, rejects foreign or expired Grants, links and oversized files, then returns the relative path, the real absolute path, display name, MIME type, byte count and SHA-256. [[src/main/office-workspace/file-service.ts#OfficeWorkspaceFileService]] reports the delivery through `onDeliver`, and [[src/main/agent-runtimes.ts#hydrateAgentsOneRemoteGatewayArtifacts]] merges those receipts with observed Office writes so the reply shows a delivery card that opens the real document. Binary reads for declared deliverables request `encoding: "base64"`, which keeps PDF, Word and Excel bytes intact. Absolute tool paths are accepted only when they resolve inside the Grant root; everything else is denied.

## File snapshots and rollback

Every remote write or confirmed delete first stores a private pre-change copy so the Office user can inspect and restore the project file.

[[src/main/office-workspace/snapshot-service.ts#OfficeWorkspaceSnapshotStore]] keeps a bounded per-workspace index and content-addressed blobs under the user's private data directory, never inside the project or the Gateway state. A snapshot records the relative path, operation, before/after SHA-256, size, Grant and task ids. Rollback rejects a file whose current hash no longer matches the recorded after-state, snapshots the current bytes before restoring, and can therefore be undone. A new file is removed on rollback; a deleted file is recreated from its snapshot. The renderer reads relative metadata and rolls back only through explicit confirmation in [[src/renderer/src/screens/RuntimeChat/OfficeFileHistoryDialog.tsx#OfficeFileHistoryDialog]]. [[src/main/office-workspace/snapshot-service.test.ts]] covers write/delete restoration, new-file removal, changed-file rejection and snapshot retention bounds.

## Office process executions

Terminal, Git, test and build operations run only on the Office host under an execution record, never as a Connect-side command.

[[src/main/office-workspace/process-service.ts#OfficeWorkspaceProcessService]] validates the process scope, project-relative cwd, command size, timeout and per-Grant concurrency before spawning a bounded child process. When the Grant's approval policy is `command`, it asks the Office user through [[src/main/office-workspace/command-approval.ts#promptOfficeCommandApproval]] before every execution and returns a denial without spawning on refusal. Output is retained in ordered chunks with a cursor and truncation flag; stdout and stderr hashes plus exit code, cwd alias, command digest and status form the ExecutionReceipt. Cancellation terminates the Windows process tree or detached POSIX process group and preserves the explicit cancellation reason. The Office Windows environment retains native executable classification (`PATHEXT`), so a foreground executable stays attached to the shell and can be stopped. [[src/main/office-workspace/process-service.test.ts]] verifies cwd execution, scope denial, command-level approval and denial, cancellation and foreign/escaped requests.

## Host queue and pull contract

The WinPC Host only queues bounded requests and receipts; Office pulls them over the authenticated Gateway route and executes on its own device.

`plugins/agents-one-plugin/src/workspace-bridge.mjs#createWorkspaceBridge` binds each queue to a Grant, Run and Runtime, deduplicates idempotency keys, leases one request at a time, requeues expired leases, stores results for retry queries, and clears state on revoke. The Gateway persists the bounded queue snapshot with its existing Host state and restores Grants, pending/in-flight requests, idempotency keys and completed results on startup, skipping expired Grants and preserving lease recovery. `plugins/agents-one-plugin/src/remote-gateway-plugin.mjs` exposes Grant registration, `/pull`, result submission, single-result lookup and revoke, with Runtime-scoped routing. The Connect, Connector loopback and shared tunnel path validators now allow the same pull and single-result shapes. `workspace-bridge.test.mjs` and `workspace-routes.test.mjs` cover queue state, idempotency, lease recovery, revocation, Runtime mismatch, HTTP routes and Host restart restoration.

## Office pull execution

The Office scheduler reuses the same persistent Connect route as Run traffic, validates each Host request, executes it locally and always returns a receipt or failure result.

`src/main/office-workspace/pull-scheduler.ts` runs one sequential loop per Grant, backs off after transport errors and stops when the Grant expires. [[src/main/office-workspace/connect-transport.ts#ConnectOfficeWorkspacePullTransport]] retries result delivery for up to 30 seconds and verifies the stored request result through the Host's single-result lookup when a POST response is lost. It never re-executes the Office operation; if delivery still fails, the scheduler stops so the Host lease/result receipt remains the only completion proof. [[src/main/office-workspace/executor.ts#OfficeWorkspaceExecutor]] dispatches file and process requests to the Office services; structured Git remains explicitly unsupported until implemented. [[src/main/office-workspace/connect-transport.ts#parseOfficeWorkspacePullBody]] rejects foreign Grants, unsupported operations and malformed envelopes before execution, while [[src/main/connect-tunnel-client.ts#ConnectTunnelClient]] multiplexes the request over the shared Connect WebSocket. [[src/main/office-workspace/pull-integration.test.ts]] runs an actual HTTP Host queue, Office transport and write service together, proving the pulled request changes Office bytes and stores a successful Host result.

## Remote Run lifecycle

When a remote Pi task selects a desktop project, Main probes the Gateway before dispatch and uses the Office bridge only when that capability is advertised.

`src/main/agent-runtimes.ts` creates a Grant scoped to the task, Run, Runtime and workspace, registers it on the Host, starts a file/process executor with the pull scheduler, and includes the Grant id/scopes in the Run input. Pi receives the corresponding bridge binding; other remote runtimes keep the legacy outbound Workspace Grant path. Probe metadata round-trips through the runtime registry: [[src/main/agent-runtimes.ts#runtimeCapabilitySnapshotFrom]] preserves the versioned `officeWorkspace` protocol, operations and limits, so reopening the client does not silently turn an Office-capable Runtime back into an evidence-bundle-only Runtime. On terminal outcome or local cancellation Main stops the Office scheduler and revokes local authority immediately, disposes Office processes and revokes the Host Grant. A remote acknowledgement is not required to stop local commands; an approval answered after cancellation cannot start a process. `tests/agent-runtimes.test.ts` verifies grant registration, `office-workspace:` Run binding, Office capability snapshot persistence and revoke; old long-timeout Workspace tests remain as the fallback regression.

## Pi grant-bound tool routing

WinPC Pi is the first adapter that advertises the Office bridge and routes read, write, edit, ls and bash through it.

Native Pi may expand project-relative tool paths against the Host process cwd or add a drive to `/office-workspace`. Both are aliases, not Host file access. The Office queue rechecks the resulting relative path against the active Grant. Each Pi ls invocation reuses one authorized directory listing for child types.

The Host advertises `officeWorkspaceBridge` only when the selected adapter declares `officeWorkspace: true`. The Pi adapter accepts `full_access` only when the Run carries an Office Grant with process scope; it starts a random-token loopback bridge and launches Pi with built-in tools disabled plus a `pi-office-workspace` extension. That extension replaces read/write/edit/ls/grep/find/bash operations, maps `/office-workspace` paths to project-relative paths, and sends each operation through the Host queue. Tool events carry an `office` marker, which the transcript renders as an Office badge so local and Office execution stay visually distinct. Grep and find use the Office search operation, so they only read the approved project. Office process output is returned as an NDJSON chunk stream and surfaces as Pi tool updates while the command is still running. Successful Office writes retain their exact bytes in the bridge; after the turn the adapter also parses declared `[交付物]` paths, reads them back from Office, verifies the declared SHA-256 and publishes project-relative artifacts. This covers files created by the write tool or by a verified Office build/terminal command. The system prompt explains that `/office-workspace` is an alias for the Office project root and that an Office shell `pwd` may print the real Office path. Without a Grant, `full_access` fails before Pi starts. Tests cover bridge path isolation, token checks, queue-routed file writes and artifacts, declared-path SHA verification, search/find routing, Office tool markers, streamed process output and the no-Grant rejection.

## Claude grant-bound tool routing

Claude Code is the second remote provider that can edit the Office project through an in-process SDK MCP server instead of its Windows-side tools.

When a Claude Run carries an Office Grant, `claude-agent-sdk.mjs#createClaudeAgentSdkAdapter` starts the same token-protected Office bridge, removes all built-in file and shell tools, and exposes only read/ls/grep plus the write/edit/process tools allowed by the Grant. `claude-office-tools.mjs#createClaudeOfficeTools` implements those MCP tools against the Office queue, publishes successful writes as project-relative artifacts, and marks tool events as Office-sourced. Full access requires a Grant. Office mode loads the user's Claude settings so its existing authentication remains available; the Host still restricts MCP servers and tool authority.

## OpenCode grant-bound ACP routing

OpenCode is the third provider and uses both ACP client file/terminal requests and an injected MCP server so its built-in tools never write the WinPC workspace.

With an Office Grant, `opencode-acp.mjs` advertises ACP `fs/read_text_file`, `fs/write_text_file` and terminal capabilities, while `opencode-office-client.mjs` maps them to Office file and process operations. The child receives an `OPENCODE_CONFIG_CONTENT` config that disables built-in bash/edit/write/read/grep/glob/list/patch tools and adds the Office MCP server backed by `opencode-office-mcp.mjs`. Tool events carry the Office marker, writes publish project-relative artifacts, and the bridge closes with the run. Without a Grant the adapter keeps its original local behavior.

## Codex Office MCP routing

Codex is the fourth provider and uses an Office MCP server injected through the native thread config.

When an Office Grant is present, `codex-app-server.mjs` starts the Office bridge, adds `mcp_servers.office` to the thread config, and runs the native turn in a workspace-write sandbox with `on-request` approvals. Office tool permissions are granted for the turn while real write/process authority stays with the Office Grant. The adapter publishes Office writes as artifacts and marks MCP tool events as Office-sourced. Because Codex only auto-exposes MCP tools annotated read-only, the shared MCP server marks its tools read-only for Codex's approval layer; Office still rejects any operation outside the Grant scopes. Codex full_access without an Office Grant fails before the turn.

## Antigravity Office MCP routing

Antigravity is the fifth provider and follows the T3 Code pattern of passing an MCP server through ACP `session/new`.

`antigravity-acp.mjs` starts the Office bridge, injects the shared stdio Office MCP server into the ACP session's `mcpServers`, and instructs the model to use `office_*`/`mcp_office_*` tools. Its built-in tools stay local to the Execution Device, while real file and process authority remains with the Office Grant. The adapter publishes verified project-relative artifacts and marks Office tool events. Without a Grant it keeps the original local ACP behavior.

## Remote models, native auth and quota windows

The Execution Device owns the model catalogue, provider login state and quota windows; the Office registry only displays normalized, bounded snapshots.

The Gateway `GET /models` route selects by Runtime id and calls the adapter's `listModels`. Pi, Claude, OpenCode, Codex and Antigravity return their native selectable ids so the shared Runtime model picker can start Runs with an explicit model. Probe capabilities also carry `nativeAuth` and `usageLimits`: Pi runs `auth check`, Claude reads SDK account/usage controls, OpenCode reads its Go usage API and credential presence, Codex calls `account/read` plus `account/rateLimits/read`, and Antigravity checks `agy models` for a working sign-in. [[src/main/agent-runtimes.ts#runtimeCapabilitySnapshotFrom]] and [[src/main/agents-one-remote-gateway.ts#capabilitiesFrom]] preserve these snapshots across reloads. The execution-target popover keeps provider sign-in separate from the Connect credential and shows each quota window with its reset time.

## Paired devices and revocation

The Agents access view keeps a small local device registry and merges it with live Connect status, so deleting a Runtime does not erase the device identity.

`connect-device-registry.ts` stores only non-secret fields in the `agentsOneConnectDevices` key of `desktop.json` using read-modify-write, preserving unknown keys. Each pairing materializes every advertised Runtime and records the device once. The device page lists online/offline/unknown/revoked state, Connector version, fingerprint, last-seen time and Runtime names; a desktop-scoped Runtime token can revoke a device through the Connect service, after which every local mapping is marked as needing re-authorization. [[src/renderer/src/screens/Agents/Agents.tsx#Agents]] renders this panel inside the existing access-management view. Server and registry tests cover desktop-token revocation, unknown-key preservation, and the built client was checked at 1440 and 720 widths.

## Bridge status

The pilot now contains the Host queue, persistent multiplexed Connect client, Office pull scheduler, Grant-bound Pi tool routing and Product Main wiring.

A real WinPC Pi run over a direct SSH-forwarded test Host created `office-proof.txt` in a synthetic Office project with exact content `OFFICE-BRIDGE-20261129`; the Office-side bash receipt returned the Office project path. A second run against SDK 0.1.6 confirmed that `/office-workspace/office-proof.txt` maps to the project root and that Office output appears in Pi tool results. A real three-role collaboration then used two WinPC Pi Runtimes over the same isolated Host and an Office desktop project: the coordinator planned, the implementer created `collab-proof.txt` through the Office `write` tool, the tester verified the published artifact, and the task ended `succeeded` with SHA-256 `994e7634…4646f64` and exact content `COLLAB-OFFICE-20261129`. A separate real Claude Code run over an isolated Host created `claude-proof.txt` with exact content `CLAUDE-OFFICE-20261129`, ran Office `pwd` and `cat` through the MCP bash tool, published the artifact and ended `succeeded`. Real OpenCode and Codex runs each created `opencode-proof.txt` / `codex-proof.txt` with exact `OPENCODE-OFFICE-20261129` / `CODEX-OFFICE-20261129`, read them back through Office bash, published artifacts and ended `succeeded`. The tests used isolated Host ports/state and synthetic data, not the deployed public Connect service; temporary Hosts, tokens and remote test directories were removed afterwards.

It is not released or deployed: public Connect has not received the new routes. Atomic file snapshots/rollback, per-command approval and the five-provider Office routing are implemented and exercised against isolated Hosts; multi-machine collaboration uses the existing DAG.

## Delivery verification and budgets

An explicit delivery is verified twice: once when the Runtime asks for it and again before it becomes a chat card.

[[src/main/office-workspace/delivery-evidence.ts#reverifyOfficeDeliveries]] re-reads each recorded delivery and reports files that changed afterwards, so a card can never present a stale digest as current evidence. [[src/main/office-workspace/file-service.ts#hashFileSync]] hashes in bounded chunks, and a binary read uses the delivery budget instead of the much smaller tool read limit, so a large PDF or Word file can be verified without loading it into memory. Explicit deliveries are capped per Run.

## Long-poll Grant queue

The Host queue answers an idle pull immediately with `retryAfterMs`, so a remote tool call used to wait for the desktop's next poll tick.

`plugins/agents-one-plugin/src/workspace-bridge.mjs#pullLong` holds an idle pull until a request is enqueued or the hold expires, and `waitForResult` resolves one request as soon as the Office side submits its receipt. Grant revocation/expiry or a local abort releases the affected waiter without claiming further work. [[src/main/office-workspace/connect-transport.ts#ConnectOfficeWorkspacePullTransport]] raises its request timeout above the hold so a long poll is not cancelled mid-wait.
