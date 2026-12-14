import { join } from "node:path";
import {
  createBashTool,
  createEditTool,
  createFindTool,
  createLsTool,
  createReadTool,
  createWriteTool,
} from "@earendil-works/pi-coding-agent";

const bridgeUrl = process.env.AGENTS_ONE_OFFICE_BRIDGE_URL;
const bridgeToken = process.env.AGENTS_ONE_OFFICE_BRIDGE_TOKEN;
const deliveryUrl = process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL;
const deliveryToken = process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN;
const virtualCwd =
  process.env.AGENTS_ONE_OFFICE_VIRTUAL_CWD || "/office-workspace";
const realRoot = process.env.AGENTS_ONE_OFFICE_REAL_ROOT || "";
const localCwd = process.cwd();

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

function createDeliverTool() {
  return {
    name: "deliver_file",
    label: "deliver_file",
    description:
      "Send a file back to the user's Agents One chat as an attachment card. Use an Office project path (relative, /office-workspace/... or the real project path) or an absolute path on this execution host.",
    promptSnippet: "Send a file to the user's chat as a card",
    parameters: {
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
      additionalProperties: false,
    },
    async execute(_toolCallId, input) {
      const receipt = await deliverFile(
        input.path,
        typeof input.label === "string" ? input.label : undefined,
        typeof input.summary === "string" ? input.summary : undefined,
      );
      return {
        content: [
          {
            type: "text",
            text: `已回传 ${receipt.name || receipt.path || input.path}（${receipt.route === "office" ? "办公电脑项目" : "执行主机"}，${receipt.size ?? "?"} 字节，SHA-256 ${receipt.sha256 || "未提供"}）。对话窗口已生成文件卡片。`,
          },
        ],
      };
    },
  };
}

async function callOffice(action, args, signal) {
  if (!bridgeUrl || !bridgeToken)
    throw new Error("Office workspace bridge is not configured.");
  const response = await fetch(`${bridgeUrl}/call`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agents-one-office-token": bridgeToken,
    },
    body: JSON.stringify({ action, args }),
    signal,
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

function remoteReadOperations() {
  return {
    readFile: async (path) => Buffer.from(await callOffice("read", { path })),
    access: (path) => callOffice("access", { path }).then(() => undefined),
    detectImageMimeType: async () => null,
  };
}

function remoteWriteOperations() {
  return {
    writeFile: (path, content) =>
      callOffice("write", { path, content }).then(() => undefined),
    mkdir: async () => undefined,
  };
}

function remoteEditOperations() {
  const read = remoteReadOperations();
  const write = remoteWriteOperations();
  return {
    readFile: read.readFile,
    access: read.access,
    writeFile: write.writeFile,
  };
}

function remoteBashOperations() {
  return {
    exec: async (command, cwd, options) => {
      if (!bridgeUrl || !bridgeToken)
        throw new Error("Office workspace bridge is not configured.");
      const response = await fetch(`${bridgeUrl}/exec`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-agents-one-office-token": bridgeToken,
        },
        body: JSON.stringify({
          args: { command, cwd, timeout: options.timeout },
        }),
        signal: options.signal,
      });
      if (!response.ok || !response.body)
        throw new Error(
          `Office workspace process failed (HTTP ${response.status}).`,
        );
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let exitCode = 1;
      let settled = false;
      const consume = (line) => {
        if (!line.trim()) return;
        const frame = JSON.parse(line);
        if (frame.type === "data" && typeof frame.data === "string")
          options.onData(Buffer.from(frame.data, "utf8"));
        else if (frame.type === "exit") {
          exitCode = typeof frame.exitCode === "number" ? frame.exitCode : 1;
          settled = true;
        } else if (frame.type === "error")
          throw new Error(
            typeof frame.message === "string"
              ? frame.message
              : "Office workspace process failed.",
          );
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) consume(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) consume(buffer);
      if (!settled)
        throw new Error("Office workspace process ended without an exit code.");
      return { exitCode };
    },
  };
}

function remoteLsOperations() {
  // Pi stats the directory, then each child. workspace.list already returns
  // child types. Scope this cache to one invocation, never to a session.
  const types = new Map();
  let listing;
  async function list(path) {
    if (!listing) {
      listing = callOffice("list", { path }).then(({ entries }) => {
        types.set(path, "directory");
        return entries.map((entry) => {
          const name = entry.path.split("/").at(-1);
          types.set(join(path, name), entry.type);
          return name;
        });
      });
    }
    return listing;
  }
  return {
    exists: async (path) => {
      await list(path);
      return true;
    },
    stat: async (path) => {
      await list(path);
      return { isDirectory: () => types.get(path) === "directory" };
    },
    readdir: list,
  };
}

function remoteFindOperations() {
  return {
    exists: (path) => callOffice("exists", { path }),
    glob: async (pattern, cwd, options) => {
      const data = await callOffice("search", {
        path: cwd,
        glob: pattern,
        limit: options.limit,
      });
      return Array.isArray(data?.entries)
        ? data.entries
            .filter((entry) => entry?.type === "file")
            .map((entry) => entry.path)
            .filter((entry) => typeof entry === "string")
        : [];
    },
  };
}

function createOfficeGrepTool() {
  return {
    name: "grep",
    label: "grep",
    description:
      "Search Office project file contents for a pattern. Returns matching lines with project paths and line numbers.",
    promptSnippet: "Search Office file contents for patterns",
    parameters: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Search pattern (regex or literal string)",
        },
        path: {
          type: "string",
          description:
            "Directory or file to search (default: current directory)",
        },
        glob: {
          type: "string",
          description: "Filter files by glob pattern, e.g. '*.ts'",
        },
        ignoreCase: {
          type: "boolean",
          description: "Case-insensitive search (default: false)",
        },
        literal: {
          type: "boolean",
          description:
            "Treat pattern as literal string instead of regex (default: false)",
        },
        limit: {
          type: "number",
          description: "Maximum number of matches to return (default: 100)",
        },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
    async execute(_toolCallId, input, signal) {
      const limit =
        typeof input.limit === "number" && Number.isFinite(input.limit)
          ? Math.max(1, Math.min(Math.floor(input.limit), 500))
          : 100;
      const data = await callOffice(
        "search",
        {
          path: input.path || virtualCwd,
          query: input.pattern,
          ...(typeof input.glob === "string" && input.glob.trim()
            ? { glob: input.glob }
            : {}),
          regex: input.literal !== true,
          ignoreCase: input.ignoreCase === true,
          contentMatches: true,
          limit,
        },
        signal,
      );
      const matches = Array.isArray(data?.matches)
        ? data.matches.filter(
            (match) =>
              typeof match?.path === "string" &&
              typeof match?.line === "number" &&
              typeof match?.text === "string",
          )
        : [];
      if (matches.length === 0)
        return { content: [{ type: "text", text: "No matches found" }] };
      return {
        content: [
          {
            type: "text",
            text: matches
              .map((match) => `${match.path}:${match.line}: ${match.text}`)
              .join("\n"),
          },
        ],
      };
    },
  };
}

export default function officeWorkspaceExtension(pi) {
  const read = createReadTool(localCwd, { operations: remoteReadOperations() });
  const write = createWriteTool(localCwd, {
    operations: remoteWriteOperations(),
  });
  const edit = createEditTool(localCwd, {
    operations: remoteEditOperations(),
  });
  const bash = createBashTool(localCwd, {
    operations: remoteBashOperations(),
  });
  const ls = createLsTool(localCwd);
  const find = createFindTool(localCwd, {
    operations: remoteFindOperations(),
  });
  const grep = createOfficeGrepTool();
  pi.registerTool({
    ...read,
    async execute(...args) {
      return read.execute(...args);
    },
  });
  pi.registerTool({
    ...write,
    async execute(...args) {
      return write.execute(...args);
    },
  });
  pi.registerTool({
    ...edit,
    async execute(...args) {
      return edit.execute(...args);
    },
  });
  pi.registerTool({
    ...bash,
    async execute(...args) {
      return bash.execute(...args);
    },
  });
  pi.registerTool({
    ...ls,
    async execute(...args) {
      return createLsTool(localCwd, {
        operations: remoteLsOperations(),
      }).execute(...args);
    },
  });
  pi.registerTool({
    ...find,
    async execute(...args) {
      return find.execute(...args);
    },
  });
  pi.registerTool(grep);
  // Only advertise delivery when this Run actually has a delivery bridge.
  if (deliveryUrl && deliveryToken) pi.registerTool(createDeliverTool());
  pi.on("before_agent_start", async (event) => {
    return {
      systemPrompt: event.systemPrompt.replace(
        `Current working directory: ${localCwd}`,
        `Current working directory: ${virtualCwd} (Office project via Agents One Workspace Bridge). ${virtualCwd} is an alias for the Office project root${realRoot ? ` (${realRoot})` : ""}: ${virtualCwd}/name and name are the same project file. Shell commands run on the Office device, so pwd prints the real Office project path; that is expected, not a mount error. The user wants real paths in tool calls and answers, and files returned with deliver_file instead of pasted as full text.`,
      ),
    };
  });
}
