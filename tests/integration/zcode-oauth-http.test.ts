import test from "node:test";
import assert from "node:assert/strict";
import { createChatPipelineHarness } from "./_chatPipelineHarness.ts";

process.env.STORAGE_ENCRYPTION_KEY = "test-only-zcode-http-encryption-key";
const harness = await createChatPipelineHarness("zcode-oauth-http");
const db = await import("../../src/lib/db/providers.ts");
const route = await import("../../src/app/api/v1/chat/completions/route.ts");
const originalFetch = globalThis.fetch;
test.after(async () => {
  globalThis.fetch = originalFetch;
  await harness.cleanup();
});

test("encrypted Z-code account reaches the real HTTP path with its own Start JWT", async () => {
  const accounts = [];
  for (const family of ["zai", "bigmodel"]) {
    accounts.push(
      await db.createProviderConnection({
        provider: "zcode",
        authType: "oauth",
        name: family,
        accessToken: `access-${family}`,
        idToken: `jwt-${family}`,
        providerSpecificData: { family, userId: family },
      })
    );
  }
  const captured: Array<{ url: string; authorization: string | null }> = [];
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    assert.equal(target, "https://zcode.z.ai/api/v1/zcode-plan/anthropic/v1/messages");
    captured.push({ url: target, authorization: new Headers(init?.headers).get("authorization") });
    return Response.json({
      id: "msg",
      type: "message",
      role: "assistant",
      model: "GLM-5.3-Flash",
      content: [{ type: "text", text: "fixture-ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 2, output_tokens: 1 },
    });
  };
  for (const [i, family] of ["zai", "bigmodel"].entries()) {
    const request = harness.buildRequest({
      headers: { "x-omniroute-connection": accounts[i].id },
      body: {
        model: "zc/glm-5.3-flash",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      },
    });
    const response = await route.POST(request);
    const json = await response.json();
    assert.equal(response.status, 200);
    assert.equal(json.choices[0].message.content, "fixture-ok");
    assert.equal(captured[i]?.authorization, `Bearer jwt-${family}`);
  }
  assert.equal(captured.length, 2);
});
