import { BrowserWindow, dialog } from "electron";

/** Ask the Office user before a remote Agent runs one terminal command. */
export async function promptOfficeCommandApproval(
  runtimeName: string,
  command: string,
  cwdAlias: string,
): Promise<boolean> {
  const window =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const options = {
    type: "warning" as const,
    title: "确认办公端命令",
    message: `${runtimeName} 请求在办公项目内执行命令`,
    detail: `目录：${cwdAlias || "."}\n\n命令：\n${command.slice(0, 4_000)}\n\n此确认仅用于本次命令；拒绝后远程智能体会收到失败结果。`,
    buttons: ["允许本次命令", "拒绝"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const result = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options);
  return result.response === 0;
}
