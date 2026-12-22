import assert from "node:assert/strict";
import test from "node:test";
import { createChatPipelineHarness } from "./_chatPipelineHarness.ts";

const harness = await createChatPipelineHarness("zcode-api-combo-start");
const providers = await import("../../src/lib/db/providers.ts");
const combos = await import("../../src/lib/db/combos.ts");
const keys = await import("../../src/lib/db/apiKeys.ts");
const { ZcodeExecutor } = await import("../../open-sse/executors/zcode.ts");
const { POST } = await import("../../src/app/api/v1/chat/completions/route.ts");
test.after(() => harness.cleanup());

test("HTTP combos skip app-only Start and dispatch only the authorized paid route", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async () => { throw new Error("external HTTP is disabled"); });
  t.mock.method(ZcodeExecutor.prototype, "execute", async function (this: ZcodeExecutor) {
    calls.push(this.provider);
    return {
      response: Response.json({
        id: "stub-completion",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "paid stub" }, finish_reason: "stop" }],
      }),
      url: "http://localhost/stub",
      headers: {},
      transformedBody: {},
    };
  });

  const account = await providers.createProviderConnection({
    provider: "zcode",
    authType: "oauth",
    name: "Synthetic paid account",
    accessToken: "fixture-not-a-token",
    providerSpecificData: { family: "zai", userId: "fixture" },
    isActive: true,
  });
  const explicit = "zcode-app-only-then-paid";
  const legacy = "zcode-legacy-paid";
  await combos.createCombo({
    name: explicit,
    strategy: "priority",
    models: ["zc-start/glm-5.3-flash", "zc-individual/glm-5.3-flash"],
  });
  await combos.createCombo({
    name: legacy,
    strategy: "priority",
    models: ["zc/glm-5.3-flash"],
  });
  const key = await keys.createApiKey("Combo route fixture", "zcode-api-combo-start");
  await keys.updateApiKeyPermissions(key.id, {
    allowedModels: [explicit, legacy, "zc-start/glm-5.3-flash"],
    allowedConnections: [account.id],
  });
  const request = (model: string) => POST(harness.buildRequest({
    authKey: key.key,
    body: { model, stream: false, messages: [{ role: "user", content: "reply" }] },
  }));

  const refused = await request("zc-start/glm-5.3-flash");
  assert.equal(refused.status, 403, await refused.text());
  assert.deepEqual(calls, []);

  for (const [i, name] of [explicit, legacy].entries()) {
    const response = await request(name);
    const body = await response.text();
    assert.equal(response.status, 200, body);
    assert.ok(body.includes("paid stub"), body);
    assert.deepEqual(calls, Array(i + 1).fill("zcode-individual"));
  }
});
