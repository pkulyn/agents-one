import assert from "node:assert/strict";
import test from "node:test";
import { createWarmPool } from "../src/adapters/warm-pool.mjs";

test("concurrent cold runs releasing the same key dispose the superseded process", async () => {
  const disposed = [];
  const pool = createWarmPool();
  pool.release("same", { dispose: () => disposed.push("first") });
  pool.release("same", { dispose: () => disposed.push("second") });
  await Promise.resolve();
  assert.deepEqual(disposed, ["first"]);
  assert.equal(pool.size(), 1);
  await pool.disposeAll();
  assert.deepEqual(disposed, ["first", "second"]);
});
