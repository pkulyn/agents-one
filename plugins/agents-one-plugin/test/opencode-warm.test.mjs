import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { after } from "node:test";
import { createOpenCodeAcpAdapter as createAdapter } from "../src/adapters/opencode-acp.mjs";
import { trackAdapters } from "./helpers/track-adapters.mjs";

const { factory: createOpenCodeAcpAdapter, disposeAll } =
  trackAdapters(createAdapter);
after(disposeAll);

const program = [
  "const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});",
  "if(process.env.AGENTS_ONE_TEST_SPAWN_LOG)fs.appendFileSync(process.env.AGENTS_ONE_TEST_SPAWN_LOG,'spawn\\n');",
  "const send=(v)=>process.stdout.write(JSON.stringify(v)+'\\n');",
  "rl.on('line',(line)=>{const m=JSON.parse(line);",
  "if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{}}}}});",
  "else if(m.method==='session/new')send({id:m.id,result:{sessionId:'native-opencode-session'}});",
  "else if(m.method==='session/resume'){if(m.params.sessionId!=='native-opencode-session'){send({id:m.id,error:{code:-32000,message:'wrong provider session'}});return;}send({id:m.id,result:{}});}",
  "else if(m.method==='session/prompt'){send({method:'session/update',params:{sessionId:m.params.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ANSWER'}}}});send({id:m.id,result:{stopReason:'end_turn'}});}",
  "else if(m.id!==undefined)send({id:m.id,result:{}});",
  "});",
].join("");

function context(events) {
  return {
    emit: (event) => events.push(event),
    publishArtifact: async () => ({ id: "artifact" }),
    authorizeTool: async () => true,
  };
}

async function waitFor(adapter, id, predicate) {
  for (let n = 0; n < 300; n++) {
    const result = await adapter.getRun(id);
    if (predicate(result)) return result;
    await delay(10);
  }
  assert.fail("OpenCode run did not settle");
}

function spawnCount(log) {
  return existsSync(log)
    ? readFileSync(log, "utf8").trim().split("\n").length
    : 0;
}

test("OpenCode reuses a warm ACP process for a continuation turn", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "opencode-warm-"));
  const log = join(workspace, "spawns.log");
  process.env.AGENTS_ONE_TEST_SPAWN_LOG = log;
  const adapter = createOpenCodeAcpAdapter({
    executablePath: process.execPath,
    acpArgs: ["-e", program],
    workspaceRoot: workspace,
    allowedEnv: ["AGENTS_ONE_TEST_SPAWN_LOG"],
  });
  try {
    const events = [];
    const first = await adapter.startRun(
      { input: { text: "one" } },
      context(events),
    );
    const firstRun = await waitFor(
      adapter,
      first.vendorRunId,
      (run) => run.status !== "running",
    );
    assert.equal(firstRun.status, "succeeded", firstRun.error);
    assert.equal(firstRun.sessionId, "native-opencode-session");

    const second = await adapter.startRun(
      { input: { text: "two" }, sessionId: firstRun.sessionId },
      context(events),
    );
    const secondRun = await waitFor(
      adapter,
      second.vendorRunId,
      (run) => run.status !== "running",
    );
    assert.equal(secondRun.status, "succeeded", JSON.stringify(secondRun));
    assert.equal(secondRun.sessionId, firstRun.sessionId);
    assert.equal(spawnCount(log), 1, "the continuation must reuse the process");

    // A new conversation must never inherit another session's process.
    const third = await adapter.startRun(
      { input: { text: "three" } },
      context(events),
    );
    const thirdRun = await waitFor(
      adapter,
      third.vendorRunId,
      (run) => run.status !== "running",
    );
    assert.equal(thirdRun.status, "succeeded", thirdRun.error);
    assert.equal(spawnCount(log), 2, "a new session must cold-start");
  } finally {
    delete process.env.AGENTS_ONE_TEST_SPAWN_LOG;
  }
});
