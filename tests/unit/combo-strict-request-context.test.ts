import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filterTargetsByStrictRequestContext } from "../../open-sse/services/combo/strictRequestContext.ts";
import { comboRuntimeConfigSchema } from "../../src/shared/validation/schemas/combo.ts";
import { saveModelsDevCapabilities, clearModelsDevCapabilities } from "../../src/lib/modelsDevSync.ts";
import { resetDbInstance } from "../../src/lib/db/core.ts";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "combo-strict-context-"));
process.env.DATA_DIR = dataDir;
const free = "test-free/context";
const large = "test-large/context";
function target(modelStr: string, provider: string) {
  return { kind: "model" as const, stepId: modelStr, executionKey: modelStr, modelStr,
    provider, providerId: provider, connectionId: null, weight: 1, label: null };
}
function spec(context: number) {
  return { tool_call: true, reasoning: false, attachment: false, structured_output: true,
    temperature: true, modalities_input: '["text"]', modalities_output: '["text"]',
    knowledge_cutoff: null, release_date: null, last_updated: null, status: null, family: null,
    open_weights: false, limit_context: context, limit_input: null, limit_output: 32_000,
    interleaved_field: null };
}
test.beforeEach(() => {
  clearModelsDevCapabilities();
  saveModelsDevCapabilities({ "test-free": { context: spec(200_000) }, "test-large": { context: spec(1_000_000) } });
});
test.after(() => {
  resetDbInstance();
  clearModelsDevCapabilities();
  delete process.env.DATA_DIR;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("strict request-context routing is opt-in and keeps the first target that fits the request", () => {
  assert.equal(comboRuntimeConfigSchema.safeParse({ strictRequestContextRouting: true }).success, true);
  const log = { info() {}, warn() {}, error() {}, debug() {} };
  const small = filterTargetsByStrictRequestContext(
    [target(free, "test-free"), target(large, "test-large")],
    { messages: [{ role: "user", content: "hello" }], max_tokens: 8_000 }, log, true
  );
  assert.deepEqual(small.targets.map((item) => item.modelStr), [free, large]);
  const big = filterTargetsByStrictRequestContext(
    [target(free, "test-free"), target(large, "test-large")],
    { messages: [{ role: "user", content: "x".repeat(230_000 * 4) }], max_tokens: 8_000 }, log, true
  );
  assert.deepEqual(big.targets.map((item) => item.modelStr), [large]);
});
