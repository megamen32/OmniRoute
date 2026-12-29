import test from "node:test";
import assert from "node:assert/strict";
import { testOAuthConnection } from "../../src/app/api/providers/[id]/test/route.ts";

test("native ZCode profiles skip the generic OAuth credential probe", async () => {
  const result = await testOAuthConnection({
    provider: "zcode-cn-individual",
    accessToken: "oauth-token",
  });
  assert.equal(result.valid, false);
  assert.equal(result.skipped, true);
  assert.equal(result.error, "Provider test not supported");
  assert.equal(result.diagnosis?.code, "unsupported");
});
