import test from "node:test";
import assert from "node:assert/strict";

import { REGISTRY } from "../../open-sse/config/providers/index.ts";
import { getExecutor } from "../../open-sse/executors/index.ts";
import { GlmExecutor } from "../../open-sse/executors/glm.ts";

const profiles = [
  {
    id: "zai-start",
    region: "international",
    baseUrl: "https://api.z.ai/api/coding/paas/v4/chat/completions",
  },
  {
    id: "zai-individual",
    region: "international",
    baseUrl: "https://api.z.ai/api/coding/paas/v4/chat/completions",
  },
  {
    id: "bigmodel-start",
    region: "china",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4/chat/completions",
  },
  {
    id: "bigmodel-individual",
    region: "china",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4/chat/completions",
  },
] as const;

test("Z.ai and BigModel Start/Individual are separate regional API-key profiles", async () => {
  for (const profile of profiles) {
    const entry = REGISTRY[profile.id];
    assert.ok(entry, `${profile.id} must have its own provider registry entry`);
    assert.equal(entry.id, profile.id);
    assert.equal(entry.executor, "glm");
    assert.equal(entry.authType, "apikey");
    assert.equal(entry.authHeader, "bearer");
    assert.equal(entry.baseUrl, profile.baseUrl);

    const executor = await getExecutor(profile.id);
    assert.ok(executor instanceof GlmExecutor, `${profile.id} must use the GLM executor`);
    assert.equal(executor.buildUrl("glm-5.3", true), `${profile.baseUrl}`);
  }

  assert.notEqual(REGISTRY["zai-start"], REGISTRY["zai-individual"]);
  assert.notEqual(REGISTRY["bigmodel-start"], REGISTRY["bigmodel-individual"]);
});
