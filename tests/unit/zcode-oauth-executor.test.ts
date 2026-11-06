import test from "node:test";
import assert from "node:assert/strict";

test("individual OAuth selection never silently falls back to Start for unsupported region", async (t) => {
  const { ZcodeExecutor } = await import("../../open-sse/executors/zcode.ts");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({});
  });
  const result = await new ZcodeExecutor({
    provider: "zcode-individual",
    providerId: "account:zai-individual-coding-plan",
  }).execute({
    model: "glm-5.3-flash",
    body: { messages: [{ role: "user", content: "hi" }] },
    stream: false,
    credentials: {
      accessToken: "oauth",
      idToken: "start-jwt",
      connectionId: "a",
      providerSpecificData: { family: "zai" },
    },
  });
  assert.equal(("response" in result ? result.response : result).status, 401);
  assert.equal(calls, 0);
});

test("each ZCode Start account sends its own ZCode JWT and identity", async (t) => {
  const { ZcodeExecutor } = await import("../../open-sse/executors/zcode.ts");
  const calls: { url: string; authorization: string | null; device: string }[] = [];
  t.mock.method(globalThis, "fetch", async (input: unknown, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body));
    const metadata = JSON.parse(body.metadata.user_id);
    assert.equal(metadata.session_id, "");
    assert.equal(
      new Headers(init.headers).get("x-api-key"),
      new Headers(init.headers).get("authorization")?.replace(/^Bearer /, "")
    );
    calls.push({
      url: String(input),
      authorization: new Headers(init.headers).get("authorization"),
      device: metadata.device_id,
    });
    return Response.json({
      id: "msg",
      type: "message",
      role: "assistant",
      model: "GLM-5.3-Flash",
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
  const executor = new ZcodeExecutor();
  for (const [family, userId] of [
    ["zai", "a"],
    ["bigmodel", "b"],
  ]) {
    const result = await executor.execute({
      model: "glm-5.3-flash",
      body: { messages: [{ role: "user", content: "hi" }] },
      stream: false,
      credentials: {
        accessToken: `oauth-${userId}`,
        idToken: `start-jwt-${userId}`,
        connectionId: userId,
        providerSpecificData: { family, userId },
      },
    });
    assert.equal(("response" in result ? result.response : result).status, 200);
  }
  assert.match(calls[0].device, /^[0-9a-f-]{36}$/);
  assert.equal(calls[0].device, calls[1].device);
  assert.notEqual(calls[0].device, "a");
  assert.notEqual(calls[1].device, "b");
  assert.deepEqual(
    calls.map(({ device: _device, ...call }) => call),
    [
      {
        url: "https://zcode.z.ai/api/v1/zcode-plan/anthropic/v1/messages",
        authorization: "Bearer start-jwt-a",
      },
      {
        url: "https://zcode.z.ai/api/v1/zcode-plan/anthropic/v1/messages",
        authorization: "Bearer start-jwt-b",
      },
    ]
  );
});

test("reports the provider security refusal without calling it quota exhaustion", async (t) => {
  const { ZcodeExecutor } = await import("../../open-sse/executors/zcode.ts");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { code: 3012, msg: "request has been blocked due to unusual activity." },
      { status: 405 }
    )
  );
  const result = await new ZcodeExecutor().execute({
    model: "glm-5.3-flash",
    body: { messages: [{ role: "user", content: "hi" }] },
    stream: false,
    credentials: { accessToken: "oauth", idToken: "jwt", connectionId: "a" },
  });
  assert.ok(result instanceof Response);
  assert.equal(result.status, 405);
  const body = await result.text();
  assert.match(body, /3012/);
  assert.match(body, /unusual activity/);
});

test("preserves a provider's diagnostic msg and numeric code", async (t) => {
  const { ZcodeExecutor } = await import("../../open-sse/executors/zcode.ts");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: 3001, msg: "authorization expired" }, { status: 401 })
  );
  const result = await new ZcodeExecutor().execute({
    model: "glm-5.3-flash",
    body: { messages: [{ role: "user", content: "hi" }] },
    stream: false,
    credentials: { accessToken: "oauth", idToken: "jwt", connectionId: "a" },
  });
  assert.ok(result instanceof Response);
  const body = await result.text();
  assert.match(body, /3001/);
  assert.match(body, /authorization expired/);
});
