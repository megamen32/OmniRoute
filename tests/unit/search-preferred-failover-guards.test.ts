import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";

/**
 * Guards for the opt-in preferred search-provider order: preference must rank
 * candidates without widening auto-selection's stored-URL / cleartext-token
 * exclusions, a refused candidate URL must fail one attempt instead of escaping
 * the chain, the shared timeout budget bounds every attempt, and billable
 * attempts that are not returned still reach the per-key cost ledger.
 */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-preferred-guards-"));
process.env.DATA_DIR = dataDir;
process.env.API_KEY_SECRET = "preferred-guards-test-secret";
process.env.DISABLE_SQLITE_AUTO_BACKUP = "true";

const core = await import("../../src/lib/db/core.ts");
const providersDb = await import("../../src/lib/db/providers.ts");
const settingsDb = await import("../../src/lib/db/settings.ts");
const apiKeysDb = await import("../../src/lib/db/apiKeys.ts");
const costLedger = await import("../../src/lib/db/costLedger.ts");
const costRules = await import("../../src/domain/costRules.ts");
const batchWriter = await import("../../src/lib/spend/batchWriter.ts");
const { closeCallLogSaves } = await import("../../src/lib/usage/callLogs.ts");
const { getSearchProvider, admitsAutoCandidate, isOperatorConfiguredPrimary } =
  await import("../../open-sse/config/searchRegistry.ts");
const { handleSearch } = await import("../../open-sse/handlers/search.ts");
const { executeWebSearch } = await import("../../src/lib/search/executeWebSearch.ts");
const searchRoute = await import("../../src/app/api/v1/search/route.ts");

const hit = { title: "Official docs", url: "https://example.com/docs", snippet: "Documentation" };
const originalFetch = globalThis.fetch;
let sequence = 0;

async function seed(provider: string, extra: Record<string, unknown> = {}) {
  return providersDb.createProviderConnection({
    provider,
    authType: "apikey",
    name: `${provider}-${Math.random().toString(16).slice(2, 8)}`,
    apiKey: "test-key",
    isActive: true,
    testStatus: "active",
    providerSpecificData: {},
    ...extra,
  });
}

async function seedSearxng(
  baseUrl: string,
  apiKey: string | null = null,
  extra: Record<string, unknown> = {}
) {
  return seed("searxng-search", {
    authType: "none",
    apiKey,
    providerSpecificData: { baseUrl, ...extra },
  });
}

async function routeSearch(query: string) {
  const response = await searchRoute.POST(
    new Request("http://localhost/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: `${query} ${++sequence}`, search_type: "web" }),
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

// The ledger append is fire-and-forget behind an async pricing lookup; yield
// event-loop turns until the expected rows land.
async function ledgerRows(apiKeyId: string, expected: number) {
  for (let i = 0; i < 500; i++) {
    const rows = costLedger.listLedgerEntries(apiKeyId);
    if (rows.length >= expected) return rows;
    await nextTurn();
  }
  return costLedger.listLedgerEntries(apiKeyId);
}

test.beforeEach(() => {
  globalThis.fetch = originalFetch;
  core.resetDbInstance();
  batchWriter.resetSpendBatchWriterForTests();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
});

test.after(async () => {
  globalThis.fetch = originalFetch;
  await closeCallLogSaves(500);
  batchWriter.resetSpendBatchWriterForTests();
  core.resetDbInstance();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("a listed provider still has to pass isOperatorConfiguredPrimary", () => {
  const searxng = getSearchProvider("searxng-search");
  assert.ok(searxng);

  const remoteCleartextToken = {
    apiKey: "searxng-secret",
    providerSpecificData: { baseUrl: "http://10.20.30.40:8888" },
  };
  assert.equal(isOperatorConfiguredPrimary(searxng, remoteCleartextToken), false);
  assert.equal(admitsAutoCandidate(searxng, remoteCleartextToken, ["searxng-search"]), false);
  assert.equal(admitsAutoCandidate(searxng, remoteCleartextToken), false);

  // Tokenless internal HTTP, loopback HTTP and HTTPS stay eligible.
  assert.equal(
    admitsAutoCandidate(searxng, { providerSpecificData: { baseUrl: "http://10.20.30.40:8888" } }, [
      "searxng-search",
    ]),
    true
  );
  assert.equal(
    admitsAutoCandidate(
      searxng,
      { apiKey: "searxng-secret", providerSpecificData: { baseUrl: "http://127.0.0.1:9191" } },
      ["searxng-search"]
    ),
    true
  );
  assert.equal(
    admitsAutoCandidate(
      searxng,
      {
        apiKey: "searxng-secret",
        providerSpecificData: { baseUrl: "https://search.example.com" },
      },
      ["searxng-search"]
    ),
    true
  );

  // A URL the handler would refuse, and the catalog default, never become the pick
  // even when the provider is listed in the order.
  assert.equal(
    admitsAutoCandidate(
      searxng,
      { apiKey: "searxng-secret", providerSpecificData: { baseUrl: "not a url" } },
      ["searxng-search"]
    ),
    false
  );
  assert.equal(
    isOperatorConfiguredPrimary(searxng, {
      apiKey: "searxng-secret",
      providerSpecificData: { baseUrl: "not a url" },
    }),
    false
  );
  assert.equal(admitsAutoCandidate(searxng, {}, ["searxng-search"]), false);
  assert.equal(isOperatorConfiguredPrimary(searxng, {}), false);

  // Fixed-host fallback-only providers are admitted by preference alone.
  const keenable = getSearchProvider("keenable-search");
  assert.ok(keenable);
  assert.equal(admitsAutoCandidate(keenable, {}, ["keenable-search"]), true);
  assert.equal(admitsAutoCandidate(keenable, {}), false);
});

test("a preferred tokened SearXNG on remote plain HTTP is never selected", async () => {
  await seed("brave-search");
  await seedSearxng("http://10.20.30.40:8888", "searxng-secret");
  await settingsDb.updateSettings({ searchProviderOrder: ["searxng-search", "brave-search"] });

  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return Response.json({ web: { results: [hit] } });
  };

  const tool = await executeWebSearch({ query: "preferred remote cleartext token" });
  assert.equal(tool.data.provider, "brave-search");

  const route = await routeSearch("preferred remote cleartext token route");
  assert.equal(route.status, 200);
  assert.equal(route.body.provider, "brave-search");
  assert.ok(
    !urls.some((url) => url.startsWith("http://10.20.30.40")),
    "a preferred SearXNG must not receive its stored token over plain HTTP"
  );
});

test("a refused base URL on a later preferred attempt keeps the earlier outcome", async () => {
  const hosts: string[] = [];
  globalThis.fetch = async (url) => {
    hosts.push(new URL(String(url)).hostname);
    return Response.json({ results: [] });
  };

  const result = await handleSearch({
    query: "refused caller override",
    provider: "searxng-search",
    maxResults: 2,
    searchType: "web",
    credentials: { providerSpecificData: { baseUrl: "http://127.0.0.1:9191" } },
    // Ollama refuses a caller base URL, so resolving its attempt throws.
    providerOptions: { baseUrl: "https://public.example.org" },
    preferredAlternates: [{ provider: "ollama-search", credentials: { apiKey: "test-key" } }],
    preferredMode: true,
  });

  assert.equal(result.success, true);
  assert.deepEqual(result.data?.results, []);
  assert.deepEqual(hosts, ["127.0.0.1"]);
});

test("a billable empty attempt that is not returned still reaches the cost ledger", async () => {
  const key = await apiKeysDb.createApiKey("preferred cost key", "test-machine");
  await seedSearxng("http://127.0.0.1:9091/adapter", null, { trustReportedCost: true });
  await seed("tavily-search");
  await settingsDb.updateSettings({ searchProviderOrder: ["searxng-search", "tavily-search"] });

  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === "127.0.0.1") {
      return Response.json({
        results: [],
        usage: { search_cost_usd: 0.25, request_id: "discarded-preferred-1" },
      });
    }
    return Response.json({ results: [hit] });
  };

  const { data } = await executeWebSearch({ query: "discarded preferred cost", apiKeyId: key.id });
  assert.equal(data.provider, "tavily-search");
  assert.equal(data.usage.search_cost_usd, 0.008);

  const rows = await ledgerRows(key.id, 2);
  assert.deepEqual(
    rows.map((row) => [row.provider, row.amountUsd]).sort(),
    [
      ["searxng-search", 0.25],
      ["tavily-search", 0.008],
    ].sort()
  );
  assert.equal(costRules.getCostSummary(key.id).totalCostToday, 0.258);
});

test("the shared budget does not dispatch an attempt it cannot bound", async () => {
  const hosts: string[] = [];
  globalThis.fetch = async (url, init) => {
    const host = new URL(String(url)).hostname;
    hosts.push(host);
    if (host !== "ollama.com") {
      await new Promise<void>((_, reject) => {
        const abort = () => reject(new DOMException("Test request aborted", "AbortError"));
        if (init?.signal?.aborted) abort();
        else init?.signal?.addEventListener("abort", abort, { once: true });
      });
    }
    // The first attempt spends most of the budget, then fails retriably.
    await new Promise((resolve) => setTimeout(resolve, 700));
    return Response.json({ error: "unavailable" }, { status: 503 });
  };

  const result = await handleSearch({
    query: "shared budget floor",
    provider: "ollama-search",
    maxResults: 2,
    searchType: "web",
    credentials: { apiKey: "test-key" },
    preferredAlternates: [{ provider: "tavily-search", credentials: { apiKey: "test-key" } }],
    preferredMode: true,
    timeoutMs: 1000,
  });

  assert.equal(result.success, false);
  assert.equal(result.status, 503);
  assert.deepEqual(hosts, ["ollama.com"]);
});

test("preferred mode keeps the first failure when the last-resort alternate is empty", async () => {
  await seed("ollama-cloud");
  await settingsDb.updateSettings({ searchProviderOrder: ["ollama-search"] });
  const hosts: string[] = [];
  globalThis.fetch = async (url) => {
    const host = new URL(String(url)).hostname;
    hosts.push(host);
    if (host === "ollama.com") return Response.json({ error: "unavailable" }, { status: 503 });
    return Response.json({ results: [] });
  };

  const route = await routeSearch("preferred last resort");
  assert.equal(route.status, 503);
  assert.deepEqual(hosts, ["ollama.com", "context7.com"]);
});

test("each preferred candidate receives its own max_results cap", async () => {
  const bodies: Record<string, Record<string, unknown>> = {};
  globalThis.fetch = async (url, init) => {
    const host = new URL(String(url)).hostname;
    if (typeof init?.body === "string") bodies[host] = JSON.parse(init.body);
    if (host === "google.serper.dev") return Response.json({ organic: [] });
    return Response.json({ results: [hit] });
  };

  const result = await handleSearch({
    query: "per candidate max results",
    provider: "serper-search",
    maxResults: 50,
    searchType: "web",
    credentials: { apiKey: "test-key" },
    preferredAlternates: [{ provider: "ollama-search", credentials: { apiKey: "test-key" } }],
    preferredMode: true,
  });

  assert.equal(result.success, true);
  assert.equal(result.data?.provider, "ollama-search");
  assert.equal(bodies["ollama.com"]?.max_results, 10);
});

test("hosted search applies timeout settings only when a provider order is configured", async () => {
  await seed("ollama-cloud");
  const delayed = (delayMs: number, body: unknown) => (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json(body)), delayMs);
      init?.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Test request aborted", "AbortError"));
        },
        { once: true }
      );
    });

  // No order: the stored timeout settings stay out of hosted search.
  await settingsDb.updateSettings({
    searchTimeoutMs: 1000,
    searchProviderTimeoutsMs: { "ollama-search": 1000 },
  });
  globalThis.fetch = delayed(1200, { results: [hit] }) as typeof fetch;
  const { data } = await executeWebSearch({ query: "hosted timeout without order" });
  assert.equal(data.provider, "ollama-search");
  assert.equal(data.results.length, 1);

  // With an order: the same settings bound the request.
  await settingsDb.updateSettings({ searchProviderOrder: ["ollama-search"] });
  globalThis.fetch = delayed(1500, { results: [hit] }) as typeof fetch;
  await assert.rejects(executeWebSearch({ query: "hosted timeout with order" }));
});
