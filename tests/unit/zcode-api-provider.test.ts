import assert from "node:assert/strict";
import test from "node:test";
import { isZCodeAppOnlyTarget, resolveZCodeApiProvider } from "../../src/sse/handlers/chat/zcodeApiProvider.ts";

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

test("explicit app-only targets cannot be masked by a paid override", () => {
  assert.equal(isZCodeAppOnlyTarget("zc-start/glm-5.3-flash", "zcode-individual"), true);
  assert.equal(isZCodeAppOnlyTarget("zc-cn-start/glm-5.4"), true);
  assert.equal(isZCodeAppOnlyTarget("zcode/glm-5.3-flash", "zcode-start"), true);
});

test("BigModel paid, GLM, and the legacy generic address are not app-only", () => {
  assert.equal(isZCodeAppOnlyTarget("zcode-cn-individual/glm-5.4"), false);
  assert.equal(isZCodeAppOnlyTarget("glm/glm-5.3-flash"), false);
  assert.equal(isZCodeAppOnlyTarget("zcode/glm-5.3-flash"), false);
});
