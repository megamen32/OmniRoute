import assert from "node:assert/strict";
import test from "node:test";
import { resolveZCodeApiProvider } from "../../src/sse/handlers/chat/zcodeApiProvider.ts";

for (const [requested, target, expected] of [
  ["zcode", "zcode", "zcode-individual"],
  ["zc", "zc", "zcode-individual"],
  ["zcode", "zcode-cn-individual", "zcode-cn-individual"],
  ["zcode-individual", "zcode-individual", "zcode-individual"],
  ["zcode-cn-individual", "zcode-cn-individual", "zcode-cn-individual"],
  ["glm", "glm", "glm"],
] as const) {
  test(`API route ${requested} / ${target} selects only ${expected}`, () => {
    assert.deepEqual(resolveZCodeApiProvider(requested, target), {kind: "route", provider: expected});
  });
}

for (const [requested, target] of [
  ["zcode-start", "zcode-start"],
  ["zc-start", "zc-start"],
  ["zcode-cn-start", "zcode-cn-start"],
  ["zc-cn-start", "zc-cn-start"],
  ["zcode-start", "zcode-individual"],
  ["zcode", "zcode-start"],
] as const) {
  test(`API rejects Start: ${requested} / ${target}`, () => {
    assert.deepEqual(resolveZCodeApiProvider(requested, target), {kind: "app-only"});
  });
}
