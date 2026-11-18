import test from "node:test";
import assert from "node:assert/strict";
import { convertUsageToQuotaInfo } from "../../open-sse/services/genericQuotaFetcher.ts";
import { evaluateQuotaCutoff } from "../../open-sse/services/quotaPreflight.ts";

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
