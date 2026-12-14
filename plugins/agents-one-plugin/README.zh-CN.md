# Agents One Plugin SDK（预览版）

这是 Agents One 的独立接入插件套件。它把不同智能体的原生运行过程转换成统一的 Gateway v1 与 Agent Event Stream v1，保留原生模型与工具，并将桌面选择的权限模式传到执行端。

## 两类插件

| 场景                                        | 使用组件            | 安装位置                |
| ------------------------------------------- | ------------------- | ----------------------- |
| Hermes、OpenClaw、其他远程 Agent            | `gateway`           | 远程 Agent/Relay 服务器 |
| Codex、Claude Code、Pi 等本地 CLI           | `cli`               | 运行 CLI 的本机         |
| 多个远程 CLI Runtime（首个为 OpenCode ACP） | `host` + `opencode` | 远程 CLI 主机           |

远程 Agent 对 Agents One 只暴露一个 Gateway 地址和一个 Token。CLI Adapter 不使用 Gateway Token，也不会通过远程服务转发本地命令。

## 快速验证

```powershell
cd plugins/agents-one-plugin
node ./bin/verify.mjs
node --test ./test/*.test.mjs
```

## 安装与升级

当前源码版本为 0.1.14，包仍为 private，未发布到公共 npm 注册表。可从同一源码版本打包为 tarball，再安装到自己维护的 Gateway 工程：

```powershell
cd <repo>\plugins\agents-one-plugin
npm.cmd pack
# 将生成的 tgz 复制到你的 Gateway 工程目录，再在该目录执行：
npm.cmd install .\agents-one-plugin-sdk-0.1.14.tgz
```

`agents-one-plugin.manifest.json` 声明该包支持的协议与安全约束。升级插件后应重新执行 `agents-one-plugin-verify`、插件自身回归和目标智能体的真实对话/工具/工作区验收；只有破坏性协议变更才升级到 v2。

## 远程 Gateway 宿主

以下为需要接入真实 Agent API 的集成示例，不是通用 Hermes/OpenClaw 一键启动器。应由远程服务维护者实现原生运行、取消、会话和产物接口；普通模型 API 不能直接代替 Gateway v1。

```js
import { createRemoteGatewayPlugin } from "@agents-one/plugin-sdk/gateway";

const plugin = createRemoteGatewayPlugin({
  agent: { id: "hers-home", kind: "hermes", displayName: "Hers" },
  token: process.env.AGENTS_ONE_GATEWAY_TOKEN,
  statePath: process.env.AGENTS_ONE_HOST_STATE,
  adapter: {
    capabilities: {
      eventStream: {
        reasoningSummaries: true,
        toolEvents: true,
        modelMetadata: true,
        usageMetadata: true,
      },
    },
    async startRun(input, { emit, publishArtifact }) {
      // 立即创建/派发原生 run；不要等待长任务结束。
      emit({
        id: "evt_started",
        type: "reasoning.summary",
        data: { reasoningSummary: "正在理解任务。" },
      });
      // Connector 应把 publishArtifact 包装成远端智能体可调用的原生工具。
      // 工具读取受控输出目录中的文件后，把真实 bytes 交给此回调；
      // SDK 会登记产物、发送 artifact.created，并提供 GET /artifacts/:id。
      await publishArtifact({
        name: "example.png",
        mime: "image/png",
        bytes: await readApprovedOutputFile(),
      });
      return { vendorRunId: "upstream-run-id", status: "running" };
    },
    async getRun(vendorRunId, record) {
      // 从原生服务读取增量事件，并返回运行状态。
      return { status: "running", events: [] };
    },
    async uploadArtifact(input) {
      // 可选：将 input.bytes（或 contentBase64）保存到受控 Artifact 存储。
      // 返回 id/name/mime/size/sha256；实现后 capabilities.artifacts.upload 自动为 true。
      return {
        id: `artifact_${crypto.randomUUID()}`,
        name: input.name,
        mime: input.mime,
        size: input.size,
        sha256: input.sha256,
      };
    },
    async getArtifact(artifactId) {
      // 可选：按不可变 id 读取输出产物，并返回 contentBase64 或 bytes。
      // 桌面端会在主进程校验大小与 SHA-256 后再进入对话界面。
      return artifactStore.get(artifactId);
    },
  },
});
await plugin.listen(8787, "127.0.0.1");
```

`capabilities.eventStream` 必须描述 Adapter 启动时已经实现的真实能力。SDK 不会根据近期运行自动打开这些标志；未实现或无法持续上报的字段应省略，不能为了通过连接测试而声明为 `true`。

`publishArtifact` 是 Connector 侧的发布能力，不会凭空变成模型工具。Hers/Hermes Connector 必须把它注册为智能体可调用的结构化工具，并只允许读取该次运行的受控输出目录。仅在最终答复里打印 `artifact.created` JSON、`MEDIA:` 文件名或远端绝对路径，不代表文件已上传，桌面端也无法据此显示图片。

可从 `@agents-one/plugin-sdk/hermes` 导入 `createAgentsOneArtifactTool({ publishArtifact, readOutput })` 生成通用工具定义；`readOutput(path)` 必须由 Connector 实现，并拒绝本次运行受控输出目录之外的路径。

使用反向代理或出站 Relay 将该服务安全暴露为 Gateway v1 地址。不要将 `AGENTS_ONE_GATEWAY_TOKEN` 写入项目文件或 Agent 提示词。用于生产或发布验收的 Gateway 必须给 `statePath` 传入稳定、可写且不含凭据的绝对路径；未配置时 Run journal 只存在于内存，进程重启后无法满足“不丢 Run”的 Gateway v1 门禁。

## 通用 Remote CLI Host 与 OpenCode ACP

公共底座不为每个 CLI 重复实现 Gateway、配对和 Relay。`host` 将多个 Runtime 注册到同一个 Gateway v1，并用请求中的 `runtimeId` 选择 Adapter；Connector 侧使用同一份多 Runtime 凭据和 `--runtime-adapters` 映射。

```js
import { createRemoteCliHost } from "@agents-one/plugin-sdk/host";
import { createOpenCodeAcpAdapter } from "@agents-one/plugin-sdk/opencode";

const host = createRemoteCliHost({
  token: process.env.AGENTS_ONE_GATEWAY_TOKEN,
  statePath: process.env.AGENTS_ONE_HOST_STATE,
  runtimes: [
    {
      runtimeId: "opencode-main",
      displayName: "OpenCode",
      kind: "opencode",
      adapterId: "opencode-acp",
      adapterVersion: "0.1.0",
      // 生产 Host 应只允许来自本地注册表且通过信任校验的 Adapter。
      // requireAdapterManifest 会拒绝没有 manifest 的实现。
      adapter: createOpenCodeAcpAdapter({
        executablePath: "opencode",
        workspaceRoot: process.env.AGENTS_ONE_WORKSPACE,
        // 只把明确列入白名单的 Provider 环境变量传给子进程；
        // 默认不会把 Host 的完整环境复制给 OpenCode。
        allowedEnv: ["OPENAI_API_KEY"],
      }),
    },
  ],
  trustedAdapterIds: ["opencode-acp"],
  requireAdapterManifest: true,
});
await host.listen(8787, "127.0.0.1");
```

OpenCode 适配器的 `promptTimeoutMs` 可由 Host 管理员设置；默认 300000 毫秒，最大 3600000 毫秒。该时限仅影响模型任务，握手仍使用独立短时限。

Host 默认只监听 Loopback；`statePath` 用于原子持久化 Run、幂等键、Provider sessionId 和事件快照，本地开发可省略，但生产和发布验收必须配置。Host 重启时未完成 Run 会在下一次查询时进入终态对账：可恢复的 Adapter 可实现 `reconcileRun(vendorRunId, record, context)` 返回 Provider 终态/事件；无法恢复时会产生带 `host_restart_reconciliation_required` 的明确失败终态，不会伪造成功。公网暴露应由受信任的 HTTPS Gateway/反向代理承担，不能把 Loopback Host 直接绑定到公网。

OpenCode Adapter 通过 ACP JSON-RPC 启动受控 CLI，保留真实模型与用量，分别上报 `assistant.*`、`reasoning.summary`、`tool.*` 和 `artifact.created`；它不会把最终答复写进思考事件，也不会接受未经 Host 配置的 Shell 命令或工作区路径。Pi、Codex、Claude Code 的远程 Adapter 复用该 Host 契约，按后续阶段单独交付。

### 家中主机配置入口

用户级启动使用 `bin/remote-cli-host.mjs`。在家中准备 JSON 配置并通过受保护的启动环境提供 `AGENTS_ONE_HOST_TOKEN`。`statePath` 与每个 Runtime 的 `workspaceRoot` 使用家中主机上的绝对路径。

```json
{
  "version": 1,
  "port": 8787,
  "statePath": "/home/example/agents-one-host/state.json",
  "runtimes": [
    {
      "runtimeId": "home-codex",
      "displayName": "Codex",
      "kind": "codex",
      "options": {
        "workspaceRoot": "/home/example/test-repo",
        "allowWorkspaceWrites": true
      }
    }
  ]
}
```

```powershell
node plugins/agents-one-plugin/bin/remote-cli-host.mjs probe ./home-host.json home-codex
node plugins/agents-one-plugin/bin/remote-cli-host.mjs serve ./home-host.json
```

Host 只监听 `127.0.0.1`。可在同一份配置中加入 `opencode`、`codex`、`claude-code` 和 `pi`，分别填写 Runtime ID、工作区和本机可执行文件。Pi 需要独立且绝对的 `sessionDirectory`，Claude Code 需要同环境可访问的 `@anthropic-ai/claude-agent-sdk` 包。运行前在家中完成原生登录，再逐个 `probe`。供应商所需的显式环境变量使用 `allowedEnv` 名称清单。Host 启动 JSON 输出的 Runtime ID、kind 和 adapterId 可用于 Connector 配对清单。

Hers 可继续通过自己的 Loopback Gateway 接到同一个 Connector，其他 Runtime 路由至此 Host。先在隔离桌面进程为需要的适配器显式启用 `AGENTS_ONE_REMOTE_OPENCODE_V1`、`AGENTS_ONE_REMOTE_CODEX_APP_SERVER_V1`、`AGENTS_ONE_REMOTE_CLAUDE_AGENT_SDK_V1` 或 `AGENTS_ONE_REMOTE_PI_RPC_V1`。

## 权限模式与删除确认

桌面会在 `execution.permissionMode` 传递 `analysis`、`safe_write` 或 `full_access`，同时保留旧版 `execution.permission` 的 read/write 字段。自动模式允许读取、查询、创建和编辑，删除需要本次确认；完全访问不要求项目目录，删除无需再次确认。完全访问作用于远端执行主机，桌面文件仍通过单独的文件访问通道交接。

自定义 Adapter 应在每次原生工具执行前等待 `context.authorizeTool(toolName, toolInput)` 的布尔结果，拒绝时不执行该操作。SDK 将待确认删除暴露在 Run 的 `permissionRequests` 中，桌面通过认证的 `POST /runs/{runId}/permissions/{requestId}` 返回 `{ allowed: boolean }`。请求绑定当前 Run；取消、终态和 Host 关闭都会撤销未完成授权，决策不升级成持续授权。OpenCode ACP Adapter 已接入该回调。

使用 Connect 中继时，远端 SDK 和 Connect 服务都需要更新到包含此权限通道的源码；仅更新桌面或提示词不能替代第三方服务中的原生工具拦截。旧服务继续遵守其实际能力与授权边界。

## 本地 CLI Adapter

```js
import { createCliAdapter } from "@agents-one/plugin-sdk/cli";
import { mapCliJsonlEvent } from "./examples/cli-jsonl-adapter.mjs";

const adapter = createCliAdapter({
  command: "pi",
  args: ["--json"],
  cwd: process.cwd(),
  mapEvent: mapCliJsonlEvent,
});
const result = await adapter.run({ input: "分析当前项目", runId: "run_123" });
```

CLI 的原始事件格式由对应 mapper 负责。没有结构化事件时，保留原始记录，不得伪造思考或工具调用。

CLI Adapter 只以参数数组启动进程，不调用 Shell，也不替换 CLI 的工具、模型或工作区权限。默认诊断日志会遮蔽凭据（Token/Cookie/密码），但保留真实文件路径，因为接入的是用户自己的设备，桌面需要用这些路径核对与后续管理文档；不要将原始 stdout、stderr 或环境变量直接回传给桌面 UI。

## 契约与安全

- 远程侧遵循 `docs/AGENTS_ONE_REMOTE_GATEWAY_V1.md`。
- 事件字段遵循 `docs/AGENT_EVENT_STREAM_V1.md`。
- 插件实现与验收要求见 `docs/AGENT_EVENT_STREAM_PLUGIN_GUIDE.md`。
- 只上传用户可理解的推理摘要，禁止原始思维链、Token、Cookie、环境变量及完整敏感文件内容。文件路径按用户要求保留真实值。
- 真实文件、代码变更和测试报告才是 artifact；普通最终答复不是 artifact。
- Host 管理的 CLI Adapter 默认注入 `deliver_file` 工具：办公项目文件走桌面 `workspace.deliver` 直接生成真实路径卡片，执行主机上的文件由 Host 发布为 artifact 后下载为卡片。适配器只负责把该工具暴露给模型，不应自行粘贴整篇文档。
- 若需要桌面端“上传附件”，适配器必须实现 `uploadArtifact(input, context)`；SDK 会暴露 `POST /artifacts`，并在 `/runs` 的 `input.artifactIds` 中传入不可变附件 ID。
- 若需要桌面端显示远端生成的图片/文件，适配器可实现 `getArtifact(artifactId, context)`，或使用运行上下文的 `publishArtifact`；SDK 会暴露 `GET /artifacts/{artifactId}`，返回元数据及 `contentBase64`。
- SDK v0.1.2 支持通过 `startRun` 上下文中的 `publishArtifact({ name, mime, bytes })` 发布输出文件；它会自动计算 SHA-256、登记运行产物、写入 `artifact.created` 并提供下载接口。Connector 仍须把该回调接入远端智能体的真实工具系统。
- SDK v0.1.2 只声明 Adapter 在 `capabilities.eventStream` 中明确启用的增强能力，并在追加 provider 事件后再生成 `run.completed` / `run.failed`；Adapter 不再需要直接操作 `record.journal` 或拦截 `/capabilities`。
- SDK v0.1.5 延续数字 sequence 或稳定事件 ID 的 SSE 恢复和代理连接兼容；首轮即向 Adapter 传递 Gateway conversationId，持久化 Run 记录用于后续恢复 Provider sessionId。两种身份须分开，不能把 Gateway ID 当成 OpenCode ACP sessionId。OpenCode 优先使用 `session/resume`，也兼容 `loadSession` 和空恢复响应，加载历史不重复输出旧消息。远端维护者需升级 SDK、保留 `statePath` 并重启自身服务，再复测真实四轮和重启续接；桌面更新不会自动升级远端插件。
- 为显示真实模型和上下文占用，适配器应在 `getRun` 或事件的 `data.model`、`data.usage` 中返回 `model_name`/`modelId`、`context_window_tokens`、`context_used` 等真实字段，不要猜测或伪造。

### Hermes 原生审批桥

已有 Hermes API 审批机制的接入，可使用 `@agents-one/plugin-sdk/hermes-approval` 的 `createHermesApprovalForwarder({ respond, stop })`。适配器创建 Run 后，调用 `bind(sdkRunId, { vendorRunId, runtimeId }, context.authorizeTool)`；Connector 为每次原生 `approval.request` 分配唯一 `approvalRequestId`，适配器用 `forward(sdkRunId, { approvalRequestId, command })` 转交本轮策略。

`respond` 必须把相同原生 Run 和 request ID 发回 Connector。Connector 验证该请求仍是本 Run 唯一待处理审批、原生状态仍为 `waiting_for_approval` 后，才向原生接口发送 `once` 或 `deny`。取消或终态调用 `revoke(sdkRunId)`。重复事件不会重复确认，多个无法区分的原生审批会调用 `stop` 终止 Run；不能把一次授权提升为会话或永久授权。原生 API、适配器、Connector 三层都需支持该流程；只更新桌面无法替代远端升级。

### Hermes Smart 审批的本轮优先级

仅转发 `approval.request` 还不够：原生 Smart、YOLO 或永久白名单可能在发事件前自动放行删除。`examples/hermes_run_permissions.py` 提供独立的本轮前置策略，可安装为原生 `agent/agents_one_permissions.py`。接入层应把明确模式传入原生 API 的 `agents_one_permission_mode`，API 在本次专用 agent 上设置同名私有属性 `_agents_one_permission_mode`；原生 executor 在已有的串行 `_resolve_pre_tool_block` 内、其他策略前调用 `tool_permission_block(agent, function_name, final_args)`，返回字符串时阻止执行。标记请求的钩子加载或检查异常也必须阻止执行。

该函数对删除直接使用本 Run 已绑定的 Gateway 决策回调，只接受 `resolved=True` 且 `choice=once`，不调用 Smart，不写会话或永久授权。无标记的其他客户端立即返回原有流程；不能全局修改 `approvals.mode` 来代替本轮策略。原生私有接口需核对实际版本和源码，并验证回调绑定、取消、并发和拒绝后文件保留；示例面向具备 `_await_gateway_decision` 等接口的原生 Hermes 接入。
