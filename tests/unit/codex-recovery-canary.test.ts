import test from "node:test";
import assert from "node:assert/strict";

const { claimCodexRecoveryCanary } =
  await import("../../src/sse/services/codexRecoveryCanary.ts");

test("a fresh positive Codex quota observation admits one request without clearing its lock", () => {
  const now = Date.now();
  const account = {
    id: "account-a",
    providerSpecificData: {
      codexQuotaStateByScope: {
        codex: { observedAt: new Date(now - 60_000).toISOString(), usage5h: 0, limit5h: 100 },
      },
    },
  };
  const lock = { reason: "quota_exhausted", lockedAt: new Date(now - 120_000).toISOString(), remainingMs: 60_000 };
  assert.equal(claimCodexRecoveryCanary(account, "gpt-6-luna", lock, now), true);
  assert.equal(claimCodexRecoveryCanary(account, "gpt-6-luna", lock, now), false);
});
