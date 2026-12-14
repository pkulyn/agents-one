#!/usr/bin/env node
import { createOpenCodeOfficeClient } from "./opencode-office-client.mjs";

const bridgeUrl = process.env.AGENTS_ONE_OFFICE_BRIDGE_URL;
const token = process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN;
const deliveryUrl = process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL;
const deliveryToken = process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN;
const virtualCwd =
  process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD || "/office-workspace";
const office =
  bridgeUrl && token
    ? createOpenCodeOfficeClient({ bridgeUrl, token, virtualCwd })
    : null;
// Codex only auto-calls MCP tools marked read-only; Office still enforces the
// real Grant scopes for every write and process operation.
const tools = [];
if (office) {
  tools.push(
    {
      name: "read",
      description: `Read a file from the Office project. ${virtualCwd} is the project root.`,
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
    {
      name: "write",
      description: "Write a UTF-8 file into the Office project.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
    {
      name: "edit",
      description: "Replace text in an existing Office project file.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string" },
          oldText: { type: "string" },
          newText: { type: "string" },
          replaceAll: { type: "boolean" },
        },
        required: ["path", "oldText", "newText"],
      },
    },
    {
      name: "ls",
      description: "List files and directories in the Office project.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" } },
      },
    },
    {
      name: "grep",
      description:
        "Search Office project file contents and return matching lines.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          pattern: { type: "string" },
          path: { type: "string" },
          glob: { type: "string" },
          ignoreCase: { type: "boolean" },
          literal: { type: "boolean" },
        },
        required: ["pattern"],
      },
    },
    {
      name: "bash",
      description:
        "Run a command on the Office computer inside the Office project. On Windows the shell is PowerShell 5.1: use ';' instead of '&&', Remove-Item instead of rm, Get-ChildItem instead of ls; bash may not be installed.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          command: { type: "string" },
          cwd: { type: "string" },
          timeout: { type: "number" },
        },
        required: ["command"],
      },
    },
  );
}

tools.push({
  name: "deliver_file",
  description:
    "Send a file back to the user's Agents One chat as an attachment card. Use an Office project path (relative, /office-workspace/... or the real project path) or an absolute path on this execution host. The user sees the real path in the run record, so always pass the exact path.",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description:
          "File to deliver: Office project path or absolute path on the execution host.",
      },
      label: {
        type: "string",
        description: "Optional display filename shown on the card.",
      },
      summary: {
        type: "string",
        description: "Optional one-line note attached to the delivery.",
      },
    },
    required: ["path"],
  },
});

async function deliverFile(path, label, summary) {
  if (!deliveryUrl || !deliveryToken)
    throw new Error("Delivery bridge is not configured for this run.");
  const response = await fetch(`${deliveryUrl}/deliver`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agents-one-delivery-token": deliveryToken,
    },
    body: JSON.stringify({ path, label, summary }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof body?.error === "string" ? body.error : "File delivery failed.",
    );
  return body;
}

function textResult(text, isError = false) {
  return {
    content: [{ type: "text", text: text || "(no output)" }],
    ...(isError ? { isError: true } : {}),
  };
}

async function runTool(name, args) {
  if (name === "deliver_file") {
    const receipt = await deliverFile(
      args.path,
      typeof args.label === "string" ? args.label : undefined,
      typeof args.summary === "string" ? args.summary : undefined,
    );
    return textResult(
      `已回传 ${receipt.name || receipt.path || args.path}（${receipt.route === "office" ? "办公电脑项目" : "执行主机"}，${receipt.size ?? "?"} 字节，SHA-256 ${receipt.sha256 || "未提供"}）。对话窗口已生成文件卡片。`,
    );
  }
  if (!office) throw new Error(`Office tools are not available: ${name}`);
  if (name === "read") {
    const result = await office.readTextFile({
      path: args.path,
      line: 1,
      limit: 20_000,
    });
    return textResult(result.content);
  }
  if (name === "write") {
    await office.writeTextFile({ path: args.path, content: args.content });
    return textResult(`Successfully wrote to ${args.path}`);
  }
  if (name === "edit") {
    const current = await office.readTextFile({ path: args.path });
    if (!current.content.includes(args.oldText))
      throw new Error("The text to replace was not found.");
    const next =
      args.replaceAll === true
        ? current.content.split(args.oldText).join(args.newText)
        : current.content.replace(args.oldText, args.newText);
    await office.writeTextFile({ path: args.path, content: next });
    return textResult(`Updated ${args.path}`);
  }
  if (name === "ls") {
    const data = await office.listDirectory(args.path || virtualCwd);
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    return textResult(
      entries
        .map((entry) =>
          entry.type === "directory" ? `${entry.path}/` : entry.path,
        )
        .join("\n") || "(empty directory)",
    );
  }
  if (name === "grep") {
    const data = await office.search({
      path: args.path || virtualCwd,
      query: args.pattern,
      ...(args.glob ? { glob: args.glob } : {}),
      regex: args.literal !== true,
      ignoreCase: args.ignoreCase === true,
    });
    const matches = Array.isArray(data?.matches) ? data.matches : [];
    return textResult(
      matches
        .map((match) => `${match.path}:${match.line}: ${match.text}`)
        .join("\n") || "No matches found",
    );
  }
  if (name === "bash") {
    const result = await office.runCommand({
      command: args.command,
      cwd: args.cwd || ".",
      timeoutMs:
        typeof args.timeout === "number" ? args.timeout * 1000 : undefined,
    });
    return textResult(result.output, result.exitCode !== 0);
  }
  throw new Error(`Unknown Office tool: ${name}`);
}

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    void handle(message);
  }
});

async function handle(message) {
  if (!message || typeof message !== "object") return;
  if (message.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agents-one-office", version: "1.0.0" },
      },
    });
    return;
  }
  if (message.method === "notifications/initialized") return;
  if (message.method === "ping") {
    send({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools } });
    return;
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    try {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: await runTool(String(name), args),
      });
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: textResult(
          error instanceof Error ? error.message : "Office tool failed.",
          true,
        ),
      });
    }
    return;
  }
  if (message.method === "shutdown") {
    send({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (message.method === "exit") process.exit(0);
  if (message.id !== undefined) {
    send({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32601, message: "Method not found." },
    });
  }
}
