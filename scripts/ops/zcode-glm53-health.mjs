// Local deployment checks for the two native GLM combos. Run from the OmniRoute checkout.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

const repo = process.cwd();
const require = createRequire(join(repo, "package.json"));
const Database = require("better-sqlite3");
const { NativeZcodeHostClient } = await import(
  pathToFileURL(join(repo, "open-sse/executors/zcode/nativeHostClient.ts"))
);
const data = join(homedir(), ".omniroute");
const db = new Database(join(data, "storage.sqlite"), { readonly: true, fileMustExist: true });
const base = "http://127.0.0.1:20128";
const admin = parseEnv(await readFile(join(data, ".env"), "utf8")).OMNIROUTE_API_KEY;
const consumer = (
  await readFile(join(homedir(), ".config/llm-keys/opencode-100.key"), "utf8")
).trim();
const now = Date.now();
const hour = 3600000;

async function management(path, update) {
  const response = await fetch(base + path, {
    method: update ? "PUT" : "GET",
    headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
    body: update ? JSON.stringify(update) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  assert(response.ok, "management HTTP " + response.status);
  return response.json();
}

async function entitlement(account) {
  const mode = "start-plan";
  const provider = "account:" + account.family + "-" + mode;
  // Prefer the very same Start worker used for inference. After a cold start the
  // management endpoint can start the account's isolated quota host on demand.
  for (const suffix of [":plain-start", ""]) {
    if (!suffix) {
      const usage = await management("/api/usage/" + encodeURIComponent(account.id));
      const group = usage.quotaGroups?.find((g) => g.plan === "start" && g.status === "available");
      const quota = group?.quotas?.tokens;
      if (Number.isFinite(quota?.remaining) && Date.parse(group.observedAt) >= now - hour) {
        return quota.remaining > 0 ? "available" : "exhausted";
      }
    }
    const hash = createHash("sha256")
      .update(account.id + suffix)
      .digest("hex");
    const client = new NativeZcodeHostClient({
      serverRoot: join(data, "zcode-native", hash, ".zcode/server"),
      startupTimeoutMs: 3000,
      requestTimeoutMs: 8000,
    });
    try {
      await client.start();
      const snapshot = await client.call("usage-stats", "getEntitlementSnapshot", [
        {
          preferredProviderId: provider,
          requirePreferredProvider: true,
          accountAccess: { accountType: account.family, mode },
        },
      ]);
      if (!snapshot.authenticated || !(snapshot.generatedAt >= now - hour)) continue;
      if (["no_plan", "not_configured"].includes(snapshot.unavailableReason)) {
        return snapshot.unavailableReason;
      }
      if (snapshot.provider?.id !== provider || snapshot.unavailableReason) continue;
      const limit = snapshot.quota?.limits?.find(
        (q) => q.meter === "model_usage" && q.unitType === "token"
      );
      if (Number(limit?.unit) > 0 && Number.isFinite(limit?.usage)) {
        return limit.usage < Number(limit.unit) ? "available" : "exhausted";
      }
    } catch {
      // A stopped worker is unknown. Never interpret its PID as provider readiness.
    } finally {
      await client.close().catch(() => {});
    }
  }
  return "unknown";
}

// Both models use the same account entitlement but need their own successful model call.
const snapshots = new Map();
function sharedEntitlement(account) {
  const key = account.family + ":" + account.id;
  if (!snapshots.has(key)) snapshots.set(key, entitlement(account));
  return snapshots.get(key);
}

async function checkCombo(targetModel, folder) {
  const state = join(data, "control-plane", folder);
  const policy = JSON.parse(await readFile(join(state, "policy.json"), "utf8"));
  assert.equal(policy.name, "opencode-" + targetModel + "-native-api");
  const route = "/api/combos/" + encodeURIComponent(policy.id);
  const memoPath = join(state, "health.json");
  let previous;
  try {
    previous = JSON.parse(await readFile(memoPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    previous = {};
  }

  // The model endpoint is authoritative. A reply from a cache, a wildcard mapping or
  // direct GLM must never qualify a Start account or count as a healthy Max route.
  async function completion(model, account, expectedProvider, combo) {
    const correlation = "glm53-health-" + randomUUID();
    const marker = "OK-" + randomUUID().slice(0, 8);
    const response = await fetch(base + "/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: "Bearer " + consumer,
        "content-type": "application/json",
        "x-correlation-id": correlation,
        ...(combo ? {} : { "x-omniroute-connection": account }),
      },
      body: JSON.stringify({
        model,
        stream: false,
        max_tokens: 1024,
        messages: [{ role: "user", content: "Reply only with " + marker }],
      }),
      signal: AbortSignal.timeout(70000),
    });
    const reply = await response.json();
    const valid = response.ok && reply.choices?.[0]?.message?.content?.trim() === marker;
    if (valid) {
      const logged = db.prepare(
        "SELECT duration FROM call_logs WHERE correlation_id=? AND provider=? AND connection_id=?" +
          " AND model=? AND status=200 AND cache_source='upstream' AND combo_name IS ?"
      );
      for (let i = 0; i < 10; i++) {
        const row = logged.get(
          correlation,
          expectedProvider,
          account,
          targetModel,
          combo ? policy.name : null
        );
        if (row) return { ok: true, correlation, duration: row.duration };
        await wait(250);
      }
    }
    return { ok: false, correlation, status: response.status };
  }

  const combo = await management(route);
  function identity(step) {
    return { id: step.id, model: step.model, connectionId: step.connectionId };
  }
  assert.equal(combo.name, policy.name);
  assert.equal(combo.strategy, "priority");
  const startPrefix = targetModel === "glm-5.3-flash" ? "glm53-flash-start-" : "glm53-start-";
  const isStart = (step) => step.id.startsWith(startPrefix);
  const tail = combo.models.filter((step) => !isStart(step));
  assert.deepEqual(
    tail.map(identity),
    policy.tail.map(identity),
    "combo targets changed by operator"
  );
  const start = [];
  const accounts = {};
  const active = db.prepare(
    "SELECT id FROM provider_connections WHERE provider='zcode' AND is_active=1 AND id=?"
  );
  for (const account of policy.accounts) {
    if (!active.get(account.id)) continue;
    const provider = account.family === "zai" ? "zcode-start" : "zcode-cn-start";
    const model = provider + "/" + targetModel;
    const prior = previous.accounts?.[account.id] || {};
    let availability = "unknown";
    try {
      availability = await sharedEntitlement(account);
    } catch {
      /* Retry on next run. */
    }
    const record = { availability };
    accounts[account.id] = record;
    if (!["available", "unknown"].includes(availability)) continue;
    // An ambiguous snapshot gets a bounded real probe, not permanent exclusion.
    let last = prior.probe;
    if (last?.ok) {
      const failed = db
        .prepare(
          "SELECT 1 FROM call_logs WHERE combo_name=? AND connection_id=? AND provider=?" +
            " AND model=? AND status>=400 AND status<>499 AND timestamp>? LIMIT 1"
        )
        .get(policy.name, account.id, provider, targetModel, new Date(last.at).toISOString());
      if (failed) last = undefined;
    }
    const ttl = last?.ok ? hour : availability === "unknown" ? hour : hour / 2;
    if (last && now - last.at < ttl && prior.availability === availability) {
      record.probe = last;
    } else {
      try {
        record.probe = { at: now, ...(await completion(model, account.id, provider, false)) };
      } catch {
        record.probe = { at: now, ok: false };
      }
    }
    if (record.probe.ok) {
      start.push({
        id: startPrefix + account.id,
        kind: "model",
        providerId: provider,
        model,
        connectionId: account.id,
        weight: 1,
      });
    }
  }
  const models = [...start, ...tail];
  const changed = !isDeepStrictEqual(models.map(identity), combo.models.map(identity));
  if (changed) {
    assert.equal((await management(route)).updatedAt, combo.updatedAt, "concurrent combo edit");
    await management(route, { models });
    assert.deepEqual((await management(route)).models.map(identity), models.map(identity));
  }
  async function save(report) {
    const temp = memoPath + "." + process.pid;
    await writeFile(temp, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    await rename(temp, memoPath);
  }
  const report = {
    checkedAt: new Date(now).toISOString(),
    targetModel,
    accounts,
    changed,
    eligibleStart: start.length,
  };
  await save(report);
  const first = models[0];
  const recent = db
    .prepare(
      "SELECT timestamp, provider, connection_id, status, duration, cache_source, has_content FROM call_logs" +
        " WHERE combo_name=? AND status<>499 AND (model=? OR status>=400)" +
        " AND timestamp>=? ORDER BY timestamp DESC LIMIT 1"
    )
    .get(policy.name, targetModel, new Date(now - hour).toISOString());
  const recentMatch =
    recent?.status === 200 &&
    recent.has_content === 1 &&
    recent.cache_source === "upstream" &&
    recent.provider === first.providerId &&
    recent.connection_id === first.connectionId;
  report.consumer =
    recentMatch && !changed && !process.argv.includes("--verify")
      ? { ok: true, recent }
      : targetModel === "glm-5.3-flash" &&
          first.providerId === "zcode-individual" &&
          !process.argv.includes("--verify")
        ? { ok: null, recent }
        : await completion(policy.name, first.connectionId, first.providerId, true);
  await save(report);
  console.log(
    JSON.stringify({
      checkedAt: report.checkedAt,
      combo: policy.name,
      eligibleStart: start.length,
      changed,
      provider: first.providerId,
      consumer: report.consumer,
    })
  );
  if (report.consumer.ok === false) process.exitCode = 1;
}

const checks = [checkCombo("glm-5.3-flash", "glm53-flash-native-20261122")];
if (!process.argv.includes("--flash-only")) {
  checks.push(checkCombo("glm-5.3", "glm53-native-20261122"));
}
for (const result of await Promise.allSettled(checks)) {
  if (result.status === "rejected") {
    console.error("ZCode combo check failed:", result.reason.message);
    process.exitCode = 1;
  }
}
