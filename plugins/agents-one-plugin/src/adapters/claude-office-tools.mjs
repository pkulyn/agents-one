import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

async function loadZod() {
  try {
    const module = await import("zod");
    return module.z ? module : module.default;
  } catch {
    const sdkPath = fileURLToPath(
      import.meta.resolve("@anthropic-ai/claude-agent-sdk"),
    );
    return createRequire(sdkPath)("zod");
  }
}

function textResult(text, isError = false) {
  return {
    content: [{ type: "text", text: text || "(no output)" }],
    ...(isError ? { isError: true } : {}),
  };
}

/**
 * In-process MCP tools for Claude Code. They call the same token-protected
 * Office bridge as Pi, so Office keeps path, scope and process authority.
 */
export async function createClaudeOfficeTools({
  sdk,
  officeUrl,
  token,
  scopes,
  virtualCwd = "/office-workspace",
}) {
  if (!officeUrl || !token) throw new Error("Claude Office bridge is missing.");
  const zod = await loadZod();
  const z = zod.z || zod;

  async function call(action, args) {
    const response = await fetch(`${officeUrl}/call`, {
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

  async function exec(command, cwd, timeout) {
    const response = await fetch(`${officeUrl}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agents-one-office-token": token,
      },
      body: JSON.stringify({ args: { command, cwd, timeout } }),
    });
    if (!response.ok)
      throw new Error(`Office process failed (${response.status}).`);
    let output = "";
    let exitCode = 1;
    for (const line of (await response.text()).split("\n")) {
      if (!line.trim()) continue;
      const frame = JSON.parse(line);
      if (frame.type === "data") output += frame.data;
      else if (frame.type === "exit") exitCode = frame.exitCode;
      else if (frame.type === "error") throw new Error(frame.message);
    }
    return { output: output.slice(-512 * 1024), exitCode };
  }

  const tools = [
    sdk.tool(
      "read",
      `Read a file from the Office project. ${virtualCwd} is the project root.`,
      { path: z.string() },
      async ({ path }) => textResult(await call("read", { path })),
    ),
    sdk.tool(
      "ls",
      "List files and directories in the Office project.",
      { path: z.string().optional() },
      async ({ path }) => {
        const data = await call("list", { path: path || virtualCwd });
        const entries = Array.isArray(data?.entries) ? data.entries : [];
        return textResult(
          entries
            .map((entry) =>
              entry.type === "directory" ? `${entry.path}/` : entry.path,
            )
            .join("\n") || "(empty directory)",
        );
      },
    ),
    sdk.tool(
      "grep",
      "Search Office project file contents and return matching lines.",
      {
        pattern: z.string(),
        path: z.string().optional(),
        glob: z.string().optional(),
        ignoreCase: z.boolean().optional(),
        literal: z.boolean().optional(),
      },
      async ({ pattern, path, glob, ignoreCase, literal }) => {
        const data = await call("search", {
          path: path || virtualCwd,
          query: pattern,
          ...(glob ? { glob } : {}),
          regex: literal !== true,
          ignoreCase: ignoreCase === true,
          contentMatches: true,
          limit: 100,
        });
        const matches = Array.isArray(data?.matches) ? data.matches : [];
        return textResult(
          matches
            .map((match) => `${match.path}:${match.line}: ${match.text}`)
            .join("\n") || "No matches found",
        );
      },
    ),
  ];

  if (scopes.includes("workspace.write")) {
    tools.push(
      sdk.tool(
        "write",
        "Write a UTF-8 file into the Office project.",
        { path: z.string(), content: z.string() },
        async ({ path, content }) => {
          await call("write", { path, content, encoding: "utf8" });
          return textResult(`Successfully wrote to ${path}`);
        },
      ),
      sdk.tool(
        "edit",
        "Replace text in an existing Office project file.",
        {
          path: z.string(),
          oldText: z.string(),
          newText: z.string(),
          replaceAll: z.boolean().optional(),
        },
        async ({ path, oldText, newText, replaceAll }) => {
          const current = String(await call("read", { path }));
          if (!current.includes(oldText))
            throw new Error("The text to replace was not found.");
          const next =
            replaceAll === true
              ? current.split(oldText).join(newText)
              : current.replace(oldText, newText);
          await call("write", { path, content: next, encoding: "utf8" });
          return textResult(`Updated ${path}`);
        },
      ),
    );
  }

  if (scopes.includes("process.execute")) {
    tools.push(
      sdk.tool(
        "bash",
        "Run a command on the Office computer inside the Office project.",
        {
          command: z.string(),
          cwd: z.string().optional(),
          timeout: z.number().optional(),
        },
        async ({ command, cwd, timeout }) => {
          const result = await exec(command, cwd || ".", timeout);
          return textResult(result.output, result.exitCode !== 0);
        },
      ),
    );
  }

  const server = sdk.createSdkMcpServer({
    name: "office",
    version: "1.0.0",
    instructions:
      "All file and shell tools operate on the Office project. /office-workspace is the project root alias. Do not use host-local paths.",
    tools,
  });
  return {
    server,
    allowedTools: tools.map((definition) => `mcp__office__${definition.name}`),
  };
}
