import test from "node:test";
import assert from "node:assert/strict";
import { convertUsageToQuotaInfo } from "../../open-sse/services/genericQuotaFetcher.ts";
import { evaluateQuotaCutoff } from "../../open-sse/services/quotaPreflight.ts";
import { checkFallbackError } from "../../open-sse/services/accountFallback.ts";
import { looksLikeQuotaExhausted } from "../../src/shared/utils/classify429.ts";

const resetAt = "2099-01-01T00:00:00.000Z";

const usage = {
  quotaGroups: [
    {
      plan: "start",
      status: "available",
      quotas: {
        tokens: { used: 100, total: 100, remaining: 0, remainingPercentage: 0, resetAt },
      },
    },
    {
      plan: "individual",
      status: "available",
      quotas: {
        session: { used: 10, total: 100, remaining: 90, remainingPercentage: 90, resetAt },
        weekly: { used: 20, total: 100, remaining: 80, remainingPercentage: 80, resetAt },
      },
    },
  ],
};

test("ZCode Start quota groups block an exhausted account before dispatch", () => {
  const quota = convertUsageToQuotaInfo(usage, { provider: "zcode-start" });
  assert.ok(quota);
  assert.equal(quota.windows?.tokens?.percentUsed, 1);
  assert.equal(evaluateQuotaCutoff(quota).proceed, false);
});

test("ZCode Individual quota groups keep a healthy account eligible", () => {
  const quota = convertUsageToQuotaInfo(usage, { provider: "zcode-individual" });
  assert.ok(quota);
  assert.equal(quota.windows?.session?.percentUsed, 0.1);
  assert.equal(quota.windows?.weekly?.percentUsed, 0.2);
  assert.equal(evaluateQuotaCutoff(quota).proceed, true);
});

test("ZCode tariff quota errors become durable quota exhaustion", () => {
  for (const message of [
    "ZCode tariff quota or rate limit reached",
    "ZCode Start quota is exhausted or unavailable for this account; trying another account.",
  ]) {
    assert.equal(looksLikeQuotaExhausted(message), true);
    const decision = checkFallbackError(429, message, 0, "glm-5.3-flash", "zcode-start");
    assert.equal(decision.reason, "quota_exhausted");
    assert.equal(decision.cooldownMs >= 60 * 60 * 1000, true);
  }
});
