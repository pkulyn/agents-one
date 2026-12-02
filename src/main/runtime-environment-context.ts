import {
  deriveAgentTransport,
  type AgentRuntimeDefinition,
} from "../shared/agent-runtimes";
import {
  manifestForAdapterId,
  manifestForRuntimeKind,
} from "../shared/runtime-adapters";
import { RUNTIME_QUESTION_INSTRUCTION } from "../shared/runtime-question";
import type { RuntimeTaskMode } from "../shared/runtime-permissions";
import { listConnectDeviceRegistry } from "./connect-device-registry";

export { RUNTIME_QUESTION_INSTRUCTION } from "../shared/runtime-question";

export interface RuntimeEnvironmentOptions {
  mode: RuntimeTaskMode;
  /** The desktop request carries a project selection for this turn. */
  hasWorkspace: boolean;
}

const MODE_SUMMARY: Record<RuntimeTaskMode, string> = {
  analysis:
    "只读：可以读取、列举、搜索和查询；不能创建、修改、移动或删除文件，也不能执行会产生写入副作用的操作。",
  safe_write:
    "自动：可以读取、查询、创建和编辑文件，也可使用终端、脚本、MCP 和文档工具；删除前必须请求本次确认。",
  implementation:
    "隔离工作区：修改仅在隔离工作区生效，不得把隔离工作区中的改动声称为用户原项目已修改。",
  full_access:
    "完全访问：可使用执行设备上的原生完整权限；删除不再二次确认。权限范围是本轮执行设备，不是 Agents One 客户端所在电脑。",
};

function productName(runtime: AgentRuntimeDefinition): string {
  return (
    manifestForAdapterId(runtime.adapterId)?.displayName ||
    manifestForRuntimeKind(runtime.kind)?.displayName ||
    runtime.name
  );
}

function transportLabel(runtime: AgentRuntimeDefinition): string {
  const transport = deriveAgentTransport(runtime);
  if (transport === "local-cli") return "本地 CLI";
  if (transport === "local-sdk") return "本地 SDK";
  if (transport === "local-api") return "本地 API";
  if (transport === "local-web") return "本机浏览器";
  if (runtime.location === "remote") return "远端 Gateway v1";
  return "本地运行时";
}

function remoteDeviceLabel(runtime: AgentRuntimeDefinition): string {
  const deviceId = runtime.config.connect?.deviceId?.trim();
  if (deviceId) {
    const device = listConnectDeviceRegistry().find(
      (item) => item.deviceId === deviceId && !item.revokedAt,
    );
    if (device?.displayName) return `远端设备「${device.displayName}」`;
  }
  return runtime.config.connect
    ? "远端设备（Agents One Connect）"
    : "远端执行主机（用户自建的 Agents One Gateway）";
}

/**
 * One truthful identity/environment preface for every non-One Runtime.
 *
 * It is generated in Main, not the Renderer, so a remote or local agent can
 * never be told two different stories about where it is running. The text
 * deliberately separates the agent's own device from the Agents One desktop
 * client and any project shared through a Workspace Grant.
 */
export function runtimeEnvironmentContext(
  runtime: AgentRuntimeDefinition,
  options: RuntimeEnvironmentOptions,
): string {
  if (runtime.kind === "one") return "";
  const product = productName(runtime);
  const displayName = runtime.name?.trim();
  const local = runtime.location === "local";
  const location = local ? "本机" : remoteDeviceLabel(runtime);
  const clientLocation = local
    ? "与 Agents One 客户端同一台电脑"
    : "Agents One 桌面客户端所在的另一台设备（或另一套桌面进程）";
  const workspace = options.hasWorkspace
    ? local
      ? "本轮已关联一个本机项目；该项目目录就在你的执行设备上，可以在授权范围内直接使用。"
      : "桌面客户端已请求把该项目通过 Workspace Grant 暴露给你；是否建立、虚拟路径和操作范围以随后出现的工作区段落为准。没有该段落时，不要假设已经获得项目访问。"
    : local
      ? "本轮未关联项目；按运行时原生可用范围工作，不要声称读取了不存在的项目。"
      : "本轮未关联桌面项目；你只能在执行设备原生可用范围内工作。不要要求用户为执行设备上的任务关联桌面项目。";

  return [
    "[Agents One 接入环境]",
    `- 产品身份：你是 ${product}${
      displayName && displayName !== product
        ? `（本会话显示名「${displayName}」）`
        : ""
    }，由 Agents One 桌面客户端通过${transportLabel(runtime)}接入。介绍自己时使用 ${product} 的产品身份，不要自称 Agents One 内置智能体，也不要冒充其他产品；用户要求比较其他产品时可以正常提及名称。`,
    `- 运行位置：${location}，${clientLocation}。你的进程、原生工具、终端和绝对路径都属于执行设备；Agents One 客户端负责会话、界面和任务派发，不是你的运行环境。`,
    `- 工作范围：${workspace}`,
    `- 本轮权限：${MODE_SUMMARY[options.mode] || MODE_SUMMARY.analysis}`,
    "- 模型信息：若用户询问模型或供应商，只使用运行时实际上报的模型标识；无法确认时明确说明。不要从环境变量、配置文件或记忆推断，也不要输出任何凭据。",
    "- 数据边界：不要尝试读取 Agents One 客户端的配置、凭据或数据目录；它们不在本轮执行授权内，也不是你的工作目录。",
    "- 任务边界：当前是 Agents One 普通任务，由你独立完成；不得通过 Shell、CLI、脚本或工具启动其他智能体。需要协作时由用户在任务模式中切换。",
    "[Agents One 交付物格式]",
    "当你创建或修改了用户需要的文件时，在回复末尾声明交付物；客户端会将其显示为可打开/下载的卡片：",
    "[交付物]",
    "路径：<文件路径；关联办公项目时可写 /office-workspace/文件名>",
    "SHA-256：<可选；有则必须与实际文件一致>",
    "变更摘要：<一句话>",
    "不要只在正文里贴路径或链接来代替该声明。",
    RUNTIME_QUESTION_INSTRUCTION,
  ].join("\n");
}
