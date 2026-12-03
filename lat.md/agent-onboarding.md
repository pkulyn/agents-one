# Agent Onboarding

新增智能体采用仅影响 Renderer 的三步向导，将 One 模型 API 配置与本地和远程智能体接入并列呈现，而不改变既有 Runtime 保存、凭据存储或连接探测契约。

## Agent management modes

The agent manager uses one workspace with three destinations: built-in One settings, local agent access and management, and paired-device agent detail.

The configuration destination lists only `kind: one` runtimes and uses a dedicated ZCode-inspired workspace: model settings (a provider stack with provider-scoped credentials and an active-model switch), personalization, memory, and per-agent skills. The selected default remains `config.model`, the only model sent to One execution; optional `oneModels` stores non-secret provider choices. The agent selector shows the readiness state instead of the internal runtime id. Profile editing changes the display name, accent color, and an optional avatar image (PNG, JPG, WebP, or GIF, with no fixed upload byte limit and stored as a validated data URL) without altering runtime identity or transport. Skills have their own configuration destination immediately above Plugins & extensions. Plugins and MCP servers share extension tabs; skill lists keep counts, search and row switches, sorted alphabetically by name. Skills are split into One-installed and available-to-add groups: enabling copies the shared skill into One's own directory, and deleting removes only that copy, leaving skills used by other agents untouched. Personalization shows the actual AGENTS.md in an editable document view (with a starter draft when the file is empty), and memory lists personal and project entries with search, inline editing, and a workspace-memory switch. The model settings page keeps every provider visible in a horizontal selector above the active provider's form, with connection testing and saving below the model list. Each tab keeps its existing data contract and IPC path.

The main workspace is master-detail for paired devices only. The sidebar lists `本机` agents (built-in One first, then local CLI providers) and one group per connected device. Clicking One opens the built-in settings page; clicking a local CLI opens the local access and management page; clicking a paired-device provider keeps the right-hand detail. The detail shows the execution path (`agent runs on` versus the Office device that owns project, terminal, and builds), capabilities and probe status, the provider model list, and the Connect connection, with `编辑资料`, `对话`, `管理设备`, and `撤销设备` actions. Web-agent runtimes are omitted from this workspace while their opt-in execution module remains; they will be removed in a later product change. New surfaces use app-wide theme tokens so their selected, hover, and provider states remain legible in each supported theme. See [[src/renderer/src/screens/Agents/Agents.tsx#Agents]], [[src/renderer/src/screens/Agents/AgentWorkspaceView.tsx#AgentWorkspaceView]], [[src/renderer/src/components/settings/OneAgentConfigurationPane.tsx#OneAgentConfigurationPane]], [[src/renderer/src/components/settings/OneModelProvidersPane.tsx#OneModelProvidersPane]], and [[src/renderer/src/components/settings/OnePluginMcpPane.tsx#OnePluginMcpPane]].

### Local agent page

本机 CLI 智能体的接入与管理是独立整页；它直接编辑可执行文件、启动参数和超时，并提供检测、停用与移除。

[[src/renderer/src/screens/Agents/LocalAgentManagementView.tsx#LocalAgentManagementView]] reuses the existing Runtime draft/template helpers from [[src/renderer/src/components/settings/AgentRuntimesPane.tsx#runtimeTemplate]] and [[src/renderer/src/components/settings/AgentRuntimesPane.tsx#draftFromRuntime]], so saving preserves adapter identity and credentials. The page starts in edit mode from a local row, or in new mode from `接入本地智能体`; new mode lists local CLI adapter kinds, fills the detected executable, and requires name, ID and executable before saving. Model selection and execution permission stay in the conversation instead of being duplicated in this page. [[src/renderer/src/screens/Agents/LocalAgentManagementView.test.tsx]] covers edit/save/probe/remove and new-draft save.

## Three-step flow

第一步可选择配置内置 One 智能体，或按运行位置选择本地和远程智能体；第二步配置头像、颜色、可自定义名称、智能体 ID 和接入类型；第三步才展示连接所需字段。One 已随应用内置，配置模型供应商、API 地址、模型 ID 和 API Key 后即可使用内置工具与执行能力。多个 One Runtime 使用独立 ID 和凭据；默认 ID 会避让已有项，重复 ID 会在探测与保存前阻止。已接入智能体仍使用原有管理表单，不进入该向导。

One 在独立的智能体配置页中管理；接入工作台仍把 One 列在本机分组，单击后直接进入配置页，不把 One 当作可撤销的已连接设备。任务对话时，One 与已接入 Runtime 仍是由用户选择的平行对象，One 不默认调度其他 Runtime，见 [[sidebar-navigation#Parallel Runtime selection]]。One 类型使用独立 SVG 标识，本地接入项使用带终端与状态提示的 SVG 标识。

## Minimal connection data

本地智能体只要求可执行文件；新建本地智能体流程不展示模型覆盖、旧版默认 Agent 和 ACP 参数，已有配置仍可兼容读取。远程智能体统一使用 Gateway v1。受控工作区网关地址和 Token 属于高级兼容配置，不属于推荐配对流程的必填项。

## Remote connection profiles

远程接入先选择校验码配对或自托管 Gateway，两种信任模型使用独立表单、状态和诊断语义。

校验码配对是普通用户的推荐路径，由 Agents One Connect 管理一次性短码、设备身份和 Connector 隧道。自托管 Gateway 是高级路径，由用户填写 HTTPS Gateway v1 地址和 Token；未经过 Connect 的直连 Runtime 只能显示“手动直连”，不得显示“已配对”。公共远程协议见 `docs/AGENTS_ONE_REMOTE_GATEWAY_V1.md`。

Connector-first 配对现在先做无凭据预览：展示设备指纹摘要、Runtime/能力元数据和过期时间，用户确认后才消费校验码并分发隔离 Token。取消预览不会创建本地 Runtime；预览不得返回任何 Token 或私钥。添加设备是主工作台上的弹窗，Connect 与 SSH 两种方式并列；SSH 字段按原设计保留但当前版本未启用反向隧道后端，不能伪装成可用路径。[[src/renderer/src/screens/Agents/AddDeviceDialog.tsx#AddDeviceDialog]] wires the Connect preview and completion flow, while [[src/renderer/src/screens/Agents/AddDeviceDialog.test.tsx]] covers code normalization, custom Connect endpoint, preview/save, and the explicit SSH unavailable state.

### Split Connect and Gateway addresses

Connect pairing and Gateway v1 task traffic may use separate HTTPS hosts, so the pairing dialog lets the user supply a custom Connect service address for preview and previews the claimed device before saving.

#### Saves the configured Gateway separately

After Connect code pairing, each Runtime keeps the configured Gateway task endpoint while its Connect tunnel endpoint remains the pairing service returned by Connect.

#### Requires the Gateway address in the pairing wizard

The verification-code wizard rejects claiming, preview confirmation, and local pairing initiation while the Gateway 地址 field is empty; the silent fallback is unreachable for separately hosted deployments like the official cloud.

#### Preserves same-origin pairing deployments

Non-wizard save paths keep the prior same-origin fallback in [[src/main/agents-one-connect.ts#gatewayEndpointForConnectPairing]] so direct claim flows and already-saved same-origin Runtimes stay readable.

### Remote device grouping

Connected remote Runtimes are grouped by the non-secret Connect device identity so providers from one host remain understandable as one paired device.

[[src/renderer/src/screens/Agents/AgentWorkspaceView.tsx#AgentWorkspaceView]] groups records sharing `config.connect.deviceId`, shows the device display name (or a shortened id) with its online state, and keeps each provider's own selection and actions. Legacy records without a device id still appear under a readable group rather than disappearing. [[src/renderer/src/screens/Agents/deviceGroups.ts#groupRemoteRuntimesByDevice]] retains the pure grouping contract used by its focused tests. [[src/renderer/src/screens/Agents/deviceGroups.test.ts]] and [[src/renderer/src/screens/Agents/Agents.test.tsx]] cover grouping, legacy records, and rendered device headings.

### Native identity and labels

工作台显示各智能体自己的版本和官方标识，不再把适配器版本当成供应商版本。

[[src/shared/agent-runtimes.ts#AgentRuntimeProbe]] carries `nativeVersion` separately from the Host/plugin version. Local probes run the configured CLI's `--version` through [[src/main/native-cli-version.ts#detectNativeCliVersion]]; remote probes receive the selected provider's version from the Host `/capabilities` response, where adapters expose `nativeVersion` without changing adapter identity. One uses the Agents One app version. UI surfaces omit the version when a provider does not report one rather than substituting `1.0.0`.

[[src/renderer/src/components/common/AgentAvatar.tsx#AgentAvatar]] maps local Pi, Codex, Claude Code, OpenCode and Antigravity to official marks; paired Pi deliberately uses the design's π letter to distinguish it from the local installation. Custom Runtime avatars still win. [[src/renderer/src/screens/Agents/AgentProfileEditorDialog.tsx#AgentProfileEditorDialog]] is shared by One, local CLI and paired agents, so local Pi can change its name and avatar from its management page. The identity-colour picker now defaults to transparent and offers ten unique accent hues; the task list renders the mark without a coloured plate. The remote-agent detail pane no longer shows the “agent runs on / project runs on” summary, because the execution target is already presented in the conversation toolbar. [[src/renderer/src/screens/Agents/DeviceRenameDialog.tsx#DeviceRenameDialog]] and [[src/main/connect-device-registry.ts#renameConnectDevice]] update only the local device label; pairing identity, credentials and Runtime definitions stay untouched. The Add device dialog's device name is the same registry label.

### Model list and preferences

每个非 One 智能体详情从执行设备读取模型目录，并以列表呈现启用状态和顺序；开关与排序只写入桌面本地偏好，不改 Runtime 配置。

[[src/main/agent-runtimes.ts#listAgentRuntimeModels]] reuses the same catalogue path as the conversation model picker. Remote Runtimes only use the paired Host's `/models` catalogue and never borrow the local adapter's models; when the Host cannot report a catalogue the configured default remains the fallback. [[src/renderer/src/screens/Agents/runtimeModelPreferences.ts#applyRuntimeModelPreferences]] scopes preferences by runtime id and paired device identity, keeps at least one model enabled in the UI, and keeps the active model visible even when it is disabled. [[src/renderer/src/screens/RuntimeChat/RuntimeChat.tsx#RuntimeChat]] applies the same order and filter when opening the model picker, so a hidden model does not appear in conversations. The model list deliberately omits project, execution-permission, and per-task call settings, which stay in the conversation composer. [[src/renderer/src/screens/Agents/runtimeModelPreferences.test.ts]], [[src/renderer/src/screens/Agents/AgentWorkspaceView.test.tsx]], and [[src/renderer/src/screens/Agents/Agents.test.tsx]] cover ordering, device isolation, malformed storage, toggling, the last-enabled guard, local/remote navigation, and profile editing.

## Existing local Hermes installation

本地 Hermes 复用现有内置 Runtime 和安装校验能力，产品只补齐已有安装的发现、选择、采用和刷新流程。

采用已有安装不得创建第二套 Hermes Adapter 或覆盖用户自建 Runtime；候选会展示来源、版本、可执行文件、配置和本地 API 状态。路径无效时不写配置，采用成功后用户可选择立即重载或在下次启动时使用所选 Hermes Home。

## Timeout presentation

底层 Runtime 继续以 `timeoutMs` 保存，界面以秒显示和编辑，本地和远程类型默认均为 300 秒。该值限制连接检测与对话请求的等待时间，超过后向用户呈现连接异常。

已退役的网页智能体不再作为接入类型，见 [[web-agent-runtime]]。

## Local catalogue and sign-in indicators

Local management shows the saved Runtime’s own catalogue and pins its confirmed default first, without writing model preferences or native settings. Pi’s native global default is read as provider/model metadata only.

Remote sign-in is distinct from Gateway availability. Both detail and sidebar prefer the current probe, distinguish an unsuccessful check from an absent native report, and never infer authentication from a callable badge.
