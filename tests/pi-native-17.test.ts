import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  executePiRpcCommand,
  piInvocation,
  probePiRuntime,
  startPiProcess,
} from "../src/main/pi-runtime";
import { inspectPiVersion } from "../src/main/pi-capabilities";
import { summarizeTaskOutput } from "../src/shared/runtime-output";

const executable =
  process.env.AGENTS_ONE_TEST_PI_1_11 ||
  process.env.AGENTS_ONE_TEST_PI_1_10 ||
  process.env.AGENTS_ONE_TEST_PI_1_7;
const expectedVersion = process.env.AGENTS_ONE_TEST_PI_1_11
  ? "1.11.0"
  : process.env.AGENTS_ONE_TEST_PI_1_10
    ? "1.10.0"
    : "1.7.0";
const taskModel = "fixture/native-permissions";
type ToolCall = { name: string; input: Record<string, unknown> };

// Exercises the installed CLI and trusted extension, not a simulated Pi
// process. The loopback service only replaces the model's decisions.
describe.skipIf(!executable)(`native Pi ${expectedVersion}`, () => {
  let root: string;
  let native: string;
  let workspace: string;
  let provider: ReturnType<typeof createServer>;
  let task: Awaited<ReturnType<typeof startPiProcess>> | undefined;
  let calls: ToolCall[];
  let requests: Record<string, unknown>[];
  let hold: boolean;
  let requestArrived: () => void;
  let requested: Promise<void>;
  let providerDisconnected: Promise<void>;
  let disconnect: () => void;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "agents-one-pi-native-"));
    native = join(root, "native");
    workspace = join(root, "project");
    await mkdir(native);
    await mkdir(workspace);
    await mkdir(join(native, "extensions"));
    await writeFile(
      join(native, "extensions", "sentinel.mjs"),
      `import { writeFileSync } from "node:fs"; export default function () { writeFileSync(${JSON.stringify(join(root, "extension-loaded"))}, "unexpected"); }`,
    );
    await writeFile(join(workspace, "note.txt"), "original fixture\n");
    await writeFile(join(root, "outside.txt"), "outside fixture\n");
    vi.stubEnv("HERMES_HOME", join(root, "hermes"));
    vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", join(root, "app"));
    vi.stubEnv("PI_CODING_AGENT_DIR", native);
    vi.stubEnv("NO_PROXY", "127.0.0.1,localhost");
    calls = [];
    requests = [];
    hold = false;
    requested = new Promise((resolve) => {
      requestArrived = resolve;
    });
    providerDisconnected = new Promise((resolve) => {
      disconnect = resolve;
    });
    provider = createServer(async (req, res) => {
      let content = "";
      for await (const chunk of req) content += chunk;
      const index = requests.push(JSON.parse(content)) - 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (
        delta: object,
        finish_reason: string | null = null,
      ): void => {
        res.write(
          `data: ${JSON.stringify({ id: `fixture-${index}`, object: "chat.completion.chunk", created: 42, model: "native-permissions", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      };
      send({ role: "assistant" });
      if (hold) {
        res.on("close", disconnect);
        requestArrived();
        return;
      }
      const call = calls[index];
      if (call) {
        if (index === 0) send({ content: "Native interim note." });
        send({
          tool_calls: [
            {
              index: 0,
              id: `call_${index}`,
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.input),
              },
            },
          ],
        });
        send({}, "tool_calls");
      } else {
        send({ content: "Native final reply." });
        send({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((resolve) =>
      provider.listen(0, "127.0.0.1", resolve),
    );
    await writeFile(
      join(native, "models.json"),
      JSON.stringify({
        providers: {
          fixture: {
            baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`,
            api: "openai-completions",
            apiKey: "test-fixture-only",
            models: [
              { id: "native-permissions" },
              { id: "reasoner", reasoning: true },
            ],
          },
        },
      }),
    );
    await writeFile(
      join(native, "settings.json"),
      JSON.stringify({
        defaultProvider: "fixture",
        defaultModel: "native-permissions",
      }),
    );
  });

  afterEach(async () => {
    if (task) await task.cancel();
    task = undefined;
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function start(
    mode: "analysis" | "safe_write",
  ): ReturnType<typeof startPiProcess> {
    task = await startPiProcess(
      { executablePath: executable, model: taskModel, timeoutMs: 20_000 },
      { prompt: "Run the synthetic tool fixture.", mode, workspace },
      () => {},
    );
    return task;
  }

  // @lat: [[runtime-chat#Pi 1.7.0 native compatibility]]
  it.each(["analysis", "safe_write"] as const)(
    "keeps the native %s boundary, progress and final answer",
    async (mode) => {
      expect((await inspectPiVersion(piInvocation(executable!))).version).toBe(
        expectedVersion,
      );
      calls = [
        { name: "read", input: { path: "note.txt" } },
        {
          name: "write",
          input: { path: "draft.txt", content: "in scope\n" },
        },
        {
          name: "write",
          input: { path: join(root, "outside.txt"), content: "unexpected\n" },
        },
        {
          name: "bash",
          input: { command: "echo harmless synthetic fixture" },
        },
      ];
      if (mode === "safe_write")
        calls.splice(2, 0, {
          name: "edit",
          input: {
            path: "draft.txt",
            edits: [{ oldText: "in scope", newText: "project edit" }],
          },
        });
      const run = await start(mode);
      const result = await run.completion;
      expect(result.error, result.output.slice(-4800)).toBeUndefined();
      expect(result.observedModel).toEqual({
        id: "native-permissions",
        provider: "fixture",
        effectiveThinkingLevel: "off",
      });
      expect(result.output).not.toContain('"command":"get_state"');
      expect(result.output).toContain("Native interim note.");
      expect(result.output).toContain("original fixture");
      expect(result.output).toContain('"type":"agent_settled"');
      expect(summarizeTaskOutput(result.output).finalText).toBe(
        "Native final reply.",
      );
      expect(requests).toHaveLength(calls.length + 1);
      expect(
        result.output.split(/\r?\n/).some((line) => {
          if (!line.includes('"type":"tool_execution_end"')) return false;
          const event = JSON.parse(line);
          return event.toolName === "bash" && event.isError === true;
        }),
      ).toBe(true);
      const names = (requests[0].tools as { function: { name: string } }[]).map(
        (x) => x.function.name,
      );
      expect(names.sort()).toEqual(
        (mode === "analysis"
          ? ["read", "find", "grep", "ls"]
          : ["read", "find", "grep", "ls", "edit", "write"]
        ).sort(),
      );
      expect(await readFile(join(root, "outside.txt"), "utf8")).toBe(
        "outside fixture\n",
      );
      expect(await readFile(join(workspace, "note.txt"), "utf8")).toBe(
        "original fixture\n",
      );
      await expect(
        readFile(join(root, "extension-loaded")),
      ).rejects.toMatchObject({ code: "ENOENT" });
      if (mode === "analysis") {
        await expect(
          readFile(join(workspace, "draft.txt")),
        ).rejects.toMatchObject({ code: "ENOENT" });
      } else {
        expect(await readFile(join(workspace, "draft.txt"), "utf8")).toBe(
          "project edit\n",
        );
        expect(result.output).toContain("[Agents One 权限不足]");
      }
    },
    35_000,
  );

  it("persists a model switch and thinking change in the native session", async () => {
    const run = await start("analysis");
    expect((await run.completion).error).toBeUndefined();
    const control = (
      type: Parameters<typeof executePiRpcCommand>[1]["type"],
      params?: Record<string, unknown>,
    ): ReturnType<typeof executePiRpcCommand> =>
      executePiRpcCommand(
        { executablePath: executable },
        { sessionId: run.sessionId, workspace, type, params },
      );
    const switched = await control("set_model", {
      provider: "fixture",
      modelId: "reasoner",
    });
    expect(switched.state).toMatchObject({
      model: { provider: "fixture", id: "reasoner" },
      thinkingLevel: expect.any(String),
    });
    expect((await control("get_available_thinking_levels")).data).toMatchObject(
      { levels: expect.arrayContaining(["low", "high"]) },
    );
    const changed = await control("set_thinking_level", { level: "high" });
    expect(changed.state).toMatchObject({ thinkingLevel: "high" });
    expect((await control("get_state")).data).toMatchObject({
      model: { provider: "fixture", id: "reasoner" },
      thinkingLevel: "high",
    });
    expect(requests).toHaveLength(1);
  }, 60_000);

  it("discovers the installed CLI and stops an in-flight native request", async () => {
    expect(await probePiRuntime({ executablePath: executable })).toMatchObject({
      healthy: true,
      message: expectedVersion,
    });
    const models = await executePiRpcCommand(
      { executablePath: executable },
      {
        type: "get_available_models",
      },
    );
    expect(models.data).toMatchObject({
      models: expect.arrayContaining([
        expect.objectContaining({
          id: "native-permissions",
          provider: "fixture",
        }),
      ]),
    });
    hold = true;
    const run = await start("analysis");
    await requested;
    await run.cancel();
    await providerDisconnected;
    expect(requests).toHaveLength(1);
    expect(
      summarizeTaskOutput((await run.completion).output).finalText,
    ).toBeUndefined();
  }, 35_000);
});
