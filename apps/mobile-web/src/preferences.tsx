import { createContext, useContext, useEffect, useState } from "react";
import type { Owner } from "./mobile-api";

type Language = "en" | "zh-CN";
type Theme = "system" | "light" | "dark";
const preferenceKey = "agents-one:mobile-web:display:";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(preferenceKey + key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    if (value) window.localStorage.setItem(preferenceKey + key, value);
    else window.localStorage.removeItem(preferenceKey + key);
  } catch {
    // The page still works when browser storage is unavailable.
  }
}

export function aliasKey({ ownerId, spaceId }: Owner): string {
  return JSON.stringify([window.location.origin, ownerId, spaceId]);
}
export function readAlias(binding: string): string {
  return (read(`alias:${binding}`) ?? "").trim().slice(0, 32);
}
export function saveAlias(binding: string, value: string): string {
  const alias = value.trim().slice(0, 32);
  store(`alias:${binding}`, alias);
  return alias;
}

const zh: Record<string, string> = {
  "Read document": "阅读文档",
  "Close document": "收起文档",
  "Loading document…": "正在读取文档…",
  "Preview unavailable. Check the original file on the computer.":
    "无法预览，请在电脑上检查原文件。",
  "Showing the first part only.": "仅展示文档前半部分。",
  "Task is active. Refreshing progress…": "任务正在执行，正在获取最新进度…",
  "Select computer": "选择电脑",
  "Authorized computer": "已授权的电脑",
  "Refresh computer": "刷新电脑",
  "Current computer": "当前电脑",
  "Computer name (optional)": "电脑名称（可选）",
  "Leave blank to use the computer’s original name.": "留空沿用电脑原名。",
  "Save name": "保存名称",
  "System unknown": "系统未知",
  Connected: "在线",
  Unavailable: "不可用",
  "Checking connection": "正在检查连接",
  Settings: "设置",
  General: "常规",
  Display: "显示",
  Language: "界面语言",
  Appearance: "外观",
  System: "跟随系统",
  Light: "浅色",
  Dark: "深色",
  Connection: "连接",
  "This browser": "本浏览器",
  Authorized: "已授权",
  "Sign out": "退出此浏览器",
  "Signing out": "正在退出",
  "Signing out…": "正在退出…",
  "Signing out of this browser does not stop tasks on the computer.":
    "退出浏览器不会停止电脑上的任务。",
  "Retry sign out": "重试退出",
  "Mobile workspace": "手机工作区",
  "Connect to your computer": "连接你的电脑",
  "Connection changed": "连接已更改",
  "On the desktop, approve this browser only if the verification phrase matches.":
    "请在电脑上核对验证短语，仅在一致时批准此浏览器。",
  "The desktop approved this browser. Finish connecting to open your tasks.":
    "电脑已批准此浏览器。完成连接后可以打开任务。",
  "Verification phrase": "验证短语",
  "Checking this browser’s connection…": "正在检查此浏览器的连接…",
  "Use this invitation to ask the desktop to authorize this browser.":
    "使用此邀请向电脑请求批准此浏览器。",
  "The browser session or invitation expired.": "浏览器会话或邀请已失效。",
  "The desktop declined the request.": "电脑拒绝了此请求。",
  "Scan a new QR code or open a new link from Mobile connection on your desktop.":
    "请在电脑的「手机接入」中扫描新二维码或打开新链接。",
  "Open workspace": "打开工作区",
  "Request approval": "请求批准",
  "Check connection": "检查连接",
  Tasks: "任务",
  "New task": "新建任务",
  "Write a message…": "输入消息…",
  "Send new task": "发送并新建任务",
  "Task created. The first message was not sent.":
    "任务已建好，首条消息还没发送。",
  "Execution activity": "执行过程",
  "Tool call": "调用工具",
  "Tool step completed": "工具步骤完成",
  "Recent history": "任务列表",
  "Refresh tasks": "刷新任务列表",
  "Task history is not available on this connection.":
    "此连接无法查看任务历史。",
  "Loading tasks…": "正在加载任务…",
  "Waiting for the computer…": "正在等待电脑连接…",
  "No tasks in this workspace yet.": "此工作区还没有任务。",
  "No project": "未分组",
  "Unknown project": "未知项目",
  Runtime: "智能体",
  "Loading…": "正在加载…",
  "More tasks": "更多任务",
  "Task details": "任务会话",
  "Original task": "原任务",
  "Refresh task": "刷新任务",
  "Loading task…": "正在加载任务…",
  "Run status": "运行状态",
  "Some active run details are not available here.":
    "部分正在运行的任务未提供详细信息。",
  "Current run status is unavailable.": "暂时无法确认当前运行状态。",
  "Task running": "任务执行中",
  queued: "等待执行",
  running: "运行中",
  cancelling: "正在停止",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已停止",
  "timed out": "已超时",
  "review required": "需要审核",
  "reconciliation required": "需要对账",
  active: "进行中",
  "needs attention": "需要关注",
  Messages: "消息",
  "Earlier messages": "更早的消息",
  "No visible messages yet.": "还没有可见消息。",
  You: "你",
  Assistant: "智能体",
  "Task update": "任务更新",
  "Tool summary": "工具摘要",
  Error: "错误",
  "The task was created. Its first message has not been sent. Check execution availability on the computer.":
    "任务已创建，首条消息尚未发送。请在电脑上确认执行是否可用。",
  "This original task is read-only here. There is no compatible execution policy available for continuing it.":
    "此处只能查看原任务，目前没有可用于续接的兼容执行策略。",
  "Start a separate task": "另建任务",
  "Start separately": "独立创建",
  "This creates a separate task on this computer. You can review and send the first message after the task is created.":
    "这会在电脑上创建一个独立任务。创建后可以确认并发送首条消息。",
  "There are no available execution policies for a new task.":
    "没有可用于新建任务的执行策略。",
  "Task title": "任务标题",
  "Select a Runtime": "选择智能体",
  Project: "项目",
  "First message draft (optional)": "首条消息草稿（可选）",
  "Create task": "创建任务",
  "Execution policy": "执行策略",
  "Select a policy": "选择策略",
  "Read-only": "只读模式",
  bytes: "字节",
  Close: "关闭",
  Autonomous: "自主模式",
  "Desktop execution": "桌面执行",
  "Full access": "完全访问",
  Inspect: "检查",
  "Project write": "项目写入",
  "First message": "首条消息",
  "Continue original task": "继续原任务",
  Message: "消息",
  "Continue typing…": "继续输入…",
  Model: "模型",
  "Not provided": "未提供",
  "Input characters": "输入字符数",
  "Context usage not provided": "未提供上下文用量",
  "Context usage": "上下文用量",
  "Estimated context usage": "上下文用量（估算）",
  "Available policies apply to this message only": "可用策略仅适用于这条消息",
  Send: "发送",
  "Send first message": "发送首条消息",
  "Send to original task": "发送至原任务",
  Stop: "停止",
  "Stop run": "停止运行",
  "Run to stop": "要停止的运行",
  "Stop requested": "已请求停止",
  "Send message": "发送消息",
  "Change execution policy": "更改执行策略",
  "Change model": "更改模型",
  "Choose model": "选择模型",
  "Close model picker": "关闭模型选择",
  "Available models": "可用模型",
  "Search models": "搜索模型",
  "Loading models…": "正在加载模型…",
  "Could not read available models": "暂时无法读取可用模型",
  "No matching models": "没有匹配的模型",
  Vision: "视觉",
  "Sending to the computer…": "正在发送至电脑…",
  "Applied by the computer. Check the task for run status.":
    "电脑已应用此操作。请在任务中查看运行状态。",
  "Accepted by the computer. Waiting for confirmation.":
    "电脑已接受此操作，正在等待确认。",
  "The result is not confirmed. Keep this tab open and check the original receipt; nothing will be sent again automatically.":
    "结果尚未确认。请保留此标签页并核对原回执，不会自动重新发送。",
  "Message sent. Waiting for the agent…": "消息已发出，等待智能体回复…",
  "Still checking whether the message was sent. Please do not send it again.":
    "正在确认消息是否发出，请勿重复发送。",
  "Still checking the result…": "正在确认操作结果…",
  "Reconnecting…": "正在恢复连接…",
  "Refreshing conversation…": "正在更新会话…",
  Thinking: "思考",
  Working: "处理中",
  "Waiting for the connection to recover…": "等待连接恢复…",
  "Tool calls": "工具调用",
  "Check receipt": "核对回执",
  "Recent actions in this tab": "本标签页的近期操作",
  applied: "已应用",
  "not applied": "未应用",
  "Only the first pages of execution choices are shown.":
    "仅显示前几页执行选项。",
  "Execution choices could not be refreshed.": "无法刷新执行选项。",
  "The computer’s connection changed. Reopen this page to check it. No action was moved to another computer.":
    "电脑连接已更改。请重新打开此页确认，操作不会转移到其它电脑。",
  "The desktop did not approve this browser. Get a new link from the desktop to try again.":
    "电脑未批准此浏览器。请从电脑获取新链接后重试。",
  "This browser is no longer authorized. Get a new link from the desktop.":
    "此浏览器已不再获授权。请从电脑获取新链接。",
  "This page of results expired. Refresh to load the latest history.":
    "此页结果已失效。请刷新并加载最新历史。",
  "The connection was interrupted. Try again after it reconnects.":
    "连接已中断。请在恢复连接后重试。",
  "The connection is busy. Waiting briefly before refreshing again.":
    "连接繁忙，稍后将重新刷新。",
  "The title or message does not fit the computer’s limits.":
    "标题或消息不符合电脑的限制。",
  "This invitation is no longer valid. Get a new link from the desktop.":
    "此邀请已失效。请从电脑获取新链接。",
  "The computer is not reachable. Your tasks may still be running.":
    "无法连接电脑，任务可能仍在运行。",
  "This browser could not verify the response from the computer.":
    "此浏览器无法验证电脑的响应。",
  "The project binding has changed. Refresh the task before continuing.":
    "项目绑定已更改。请刷新任务后继续。",
  "This action is not available remotely. Check the desktop for details.":
    "当前无法远程执行此操作。请在电脑上查看详情。",
  "The task changed on the computer. Review the refreshed task before sending again.":
    "电脑上的任务已更改。请确认刷新后的任务再发送。",
  "This browser’s access was revoked. Get a new link from the desktop.":
    "此浏览器的权限已撤销。请从电脑获取新链接。",
  "This task already has an active run.": "此任务已有正在运行的操作。",
  "This browser does not have permission for that action.":
    "此浏览器无权执行该操作。",
  "The computer no longer allows that execution policy.":
    "电脑已不再允许使用该执行策略。",
  "Could not complete this request. Check the connection and try refreshing.":
    "无法完成请求。请检查连接并尝试刷新。",
  "Tasks run on your computer, not in this browser.":
    "任务在电脑上运行，而不在此浏览器运行。",
};

interface Preferences {
  language: Language;
  theme: Theme;
  dark: boolean;
  setLanguage: (value: Language) => void;
  setTheme: (value: Theme) => void;
  t: (text: string) => string;
}
const Context = createContext<Preferences>(null!);
export const usePreferences = (): Preferences => useContext(Context);

export function PreferencesProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = read("language");
    return saved === "zh-CN" || saved === "en"
      ? saved
      : /^zh\b/i.test(navigator.language)
        ? "zh-CN"
        : "en";
  });
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = read("theme");
    return saved === "light" || saved === "dark" ? saved : "system";
  });
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
  );
  const dark = theme === "dark" || (theme === "system" && systemDark);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    const changed = (): void => setSystemDark(query?.matches ?? false);
    query?.addEventListener("change", changed);
    return () => query?.removeEventListener("change", changed);
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [language, dark]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const resize = (): void => {
      if (
        viewport.scale === 1 &&
        Math.round(viewport.height) < window.innerHeight
      )
        root.style.setProperty("--viewport-height", `${viewport.height}px`);
      else root.style.removeProperty("--viewport-height");
    };
    resize();
    viewport.addEventListener("resize", resize);
    window.addEventListener("resize", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      window.removeEventListener("resize", resize);
      root.style.removeProperty("--viewport-height");
    };
  }, []);
  return (
    <Context.Provider
      value={{
        language,
        theme,
        dark,
        setLanguage: (value) => {
          store("language", value);
          setLanguage(value);
        },
        setTheme: (value) => {
          store("theme", value);
          setTheme(value);
        },
        t: (text) =>
          language === "zh-CN" && Object.hasOwn(zh, text) ? zh[text] : text,
      }}
    >
      {children}
    </Context.Provider>
  );
}
