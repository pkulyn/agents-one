import { randomUUID } from "node:crypto";

function shellQuote(value, windows) {
  const string = String(value);
  return windows
    ? `'${string.replace(/'/g, "''")}'`
    : `'${string.replace(/'/g, `'\\''`)}'`;
}

function terminalCommand(request, windows) {
  const args = Array.isArray(request.args)
    ? request.args.filter((item) => typeof item === "string")
    : [];
  return [
    "&",
    shellQuote(request.command, windows),
    ...args.map((arg) => shellQuote(arg, windows)),
  ]
    .join(" ")
    .replace(/^& /, windows ? "& " : "");
}

function outputText(value) {
  return typeof value === "string" ? value : "";
}

/**
 * ACP client file/terminal operations backed by the Office Workspace Bridge.
 * The Office device still owns containment, scopes and process trees.
 */
export function createOpenCodeOfficeClient({
  bridgeUrl,
  token,
  virtualCwd = "/office-workspace",
}) {
  if (!bridgeUrl || !token)
    throw new Error("OpenCode Office bridge is missing.");
  const terminals = new Map();
  const windows = process.platform === "win32";

  async function call(action, args) {
    const response = await fetch(`${bridgeUrl}/call`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agents-one-office-token": token,
      },
      body: JSON.stringify({ action, args }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        typeof body?.error === "string"
          ? body.error
          : "Office workspace call failed.",
      );
    return body?.data;
  }

  function terminalOrThrow(sessionId, terminalId) {
    const terminal = terminals.get(terminalId);
    if (!terminal || terminal.sessionId !== sessionId)
      throw new Error("ACP terminal is unavailable.");
    return terminal;
  }

  async function readOutput(terminal, maxBytes = 64 * 1024) {
    if (terminal.exitStatus) return;
    const result = await call("process.output", {
      executionId: terminal.executionId,
      cursor: terminal.cursor,
      maxBytes,
    });
    const data =
      result?.data && typeof result.data === "object"
        ? result.data
        : result && typeof result === "object"
          ? result
          : {};
    const chunk = outputText(data.chunks);
    if (chunk) {
      terminal.output = (terminal.output + chunk).slice(-4 * 1024 * 1024);
      terminal.truncated =
        terminal.truncated || terminal.output.length >= 4 * 1024 * 1024;
    }
    terminal.cursor =
      typeof data.nextCursor === "number" ? data.nextCursor : terminal.cursor;
    terminal.truncated = terminal.truncated || data.truncated === true;
    const receipt = result?.receipt ?? data.receipt;
    if (receipt && receipt.status !== "running") {
      terminal.exitStatus = {
        ...(typeof receipt.exitCode === "number"
          ? { exitCode: receipt.exitCode }
          : {}),
        ...(typeof receipt.signal === "string"
          ? { signal: receipt.signal }
          : {}),
      };
    }
  }

  return {
    async readTextFile({ path, line, limit }) {
      const content = outputText(await call("read", { path }));
      if (line === undefined && limit === undefined) return { content };
      const lines = content.replace(/\r\n/g, "\n").split("\n");
      const start = Math.max(1, Number(line) || 1) - 1;
      const count =
        Number.isFinite(Number(limit)) && Number(limit) > 0
          ? Math.min(Math.floor(Number(limit)), 20_000)
          : lines.length - start;
      return { content: lines.slice(start, start + count).join("\n") };
    },

    async writeTextFile({ path, content }) {
      await call("write", { path, content: String(content ?? "") });
      return {};
    },

    async listDirectory(path) {
      return call("list", { path: path || virtualCwd });
    },

    async search(args) {
      return call("search", {
        path: args.path || virtualCwd,
        query: String(args.query ?? ""),
        ...(args.glob ? { glob: args.glob } : {}),
        regex: args.regex === true,
        ignoreCase: args.ignoreCase === true,
        contentMatches: true,
        limit: 100,
      });
    },

    async runCommand({ command, cwd, timeoutMs }) {
      const started = await call("process.start", {
        command: String(command || ""),
        cwd: cwd || ".",
        shell: windows ? "powershell" : "bash",
        timeoutMs: Math.max(
          1_000,
          Math.min(Number(timeoutMs) || 15 * 60_000, 15 * 60_000),
        ),
      });
      const executionId = started?.executionId;
      if (typeof executionId !== "string")
        throw new Error("Office did not return an execution id.");
      let cursor = 0;
      let output = "";
      for (;;) {
        const result = await call("process.output", {
          executionId,
          cursor,
          maxBytes: 64 * 1024,
        });
        const chunk = outputText(result?.chunks);
        if (chunk) output = (output + chunk).slice(-4 * 1024 * 1024);
        cursor =
          typeof result?.nextCursor === "number" ? result.nextCursor : cursor;
        const receipt = result?.receipt;
        if (!receipt || receipt.status !== "running") {
          return {
            output,
            exitCode:
              typeof receipt?.exitCode === "number" ? receipt.exitCode : 1,
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },

    async createTerminal(request) {
      const command = terminalCommand(request, windows);
      if (!command.trim()) throw new Error("ACP terminal command is empty.");
      const envAllowlist = {};
      if (Array.isArray(request.env)) {
        for (const entry of request.env) {
          if (
            entry &&
            typeof entry.name === "string" &&
            /^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.name) &&
            typeof entry.value === "string"
          )
            envAllowlist[entry.name] = entry.value;
        }
      }
      const result = await call("process.start", {
        command,
        cwd: request.cwd || ".",
        shell: windows ? "powershell" : "bash",
        timeoutMs: 15 * 60_000,
        ...(Object.keys(envAllowlist).length ? { envAllowlist } : {}),
      });
      const executionId = result?.executionId;
      if (typeof executionId !== "string")
        throw new Error("Office did not return an execution id.");
      const terminalId = `acp-terminal-${randomUUID()}`;
      terminals.set(terminalId, {
        sessionId: request.sessionId,
        executionId,
        cursor: 0,
        output: "",
        truncated: false,
        exitStatus: undefined,
      });
      return { terminalId };
    },

    async terminalOutput(request) {
      const terminal = terminalOrThrow(request.sessionId, request.terminalId);
      await readOutput(terminal);
      return {
        output: terminal.output,
        truncated: terminal.truncated,
        ...(terminal.exitStatus ? { exitStatus: terminal.exitStatus } : {}),
      };
    },

    async waitForTerminalExit(request) {
      const terminal = terminalOrThrow(request.sessionId, request.terminalId);
      while (!terminal.exitStatus) {
        await readOutput(terminal);
        if (!terminal.exitStatus)
          await new Promise((resolve) => setTimeout(resolve, 120));
      }
      return terminal.exitStatus;
    },

    async killTerminal(request) {
      const terminal = terminalOrThrow(request.sessionId, request.terminalId);
      if (!terminal.exitStatus) {
        await call("process.cancel", { executionId: terminal.executionId });
        await readOutput(terminal);
      }
      return {};
    },

    async releaseTerminal(request) {
      const terminal = terminalOrThrow(request.sessionId, request.terminalId);
      if (!terminal.exitStatus) {
        await call("process.cancel", {
          executionId: terminal.executionId,
        }).catch(() => undefined);
      }
      terminals.delete(request.terminalId);
      return {};
    },
  };
}
