// Owner explicitly allows only the internal caller MCP and one empty technical project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, readlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";

const runId = randomUUID();
const stateRoot = resolve(".build/zcode-start-internal-bridge-20261111/" + runId);
const reportRoot = resolve("_tasks/research/2026-11-10-zcode-timeouts");
const summaryPath = join(reportRoot, "start-internal-bridge-" + runId + ".json");
const runtime =
  "/home/roomhacker/.omniroute/zcode-native-runtime/releases/1b5efb1017a0dcb306cb6cb20cde5676ceb6e0f38b16ad71cad1310953e096fb";
const providerId = "account:zai-start-plan";
const connectionId = "9381af1f-793f-4de8-971b-1ddb672c2fc1";
const accountDirectory = join(stateRoot, createHash("sha256").update(connectionId).digest("hex"));
const began = Date.now();
const secrets = new Set();
const observedChildren = new Set();
const results = [];
const summary = {
  runId,
  stateRoot,
  providerId,
  mode: "tool-result-nonce",
  startedAt: new Date().toISOString(),
  outcome: "pending",
  saveProjectRpcCount: 0,
  saveProjectInterceptCount: 0,
  createSessionRpcCount: 0,
  sendPromptRpcCount: 0,
  managerClosed: false,
  nativeCleanupAcknowledged: false,
  results,
};
const record = (phase, data = {}) =>
  results.push({ phase, elapsedMs: Date.now() - began, ...data });
const controller = new AbortController();
const stop = () => controller.abort(new Error("Bounded canary stopped"));
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
const hardTimer = setTimeout(stop, 330000);
let manager, bridge, registry, hostPid, watcher;
const clients = new Set();
function safeError(error) {
  let text = String(error?.message || error || "Unknown error").slice(0, 12000);
  for (const secret of secrets) if (secret) text = text.split(secret).join("[redacted]");
  return text
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[jwt]")
    .replace(/[A-Za-z0-9_+/=-]{48,}/g, "[opaque]")
    .slice(0, 600);
}
async function counts(phase) {
  const file = join(accountDirectory, ".zcode/v2/tasks-index.sqlite");
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const value = {};
    for (const table of ["projects", "tasks"]) {
      const exists = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
        .get(table);
      value[table] = exists ? db.prepare("SELECT COUNT(*) n FROM " + table).get().n : null;
    }
    record(phase, { indexPresent: true, counts: value });
  } catch (error) {
    record(phase, { indexPresent: false, reason: safeError(error) });
  } finally {
    db?.close();
  }
}
async function collectChildren() {
  if (!hostPid) return;
  const parents = new Map();
  for (const name of await readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = await readFile("/proc/" + name + "/stat", "utf8");
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      parents.set(Number(name), Number(rest[1]));
    } catch {}
  }
  const own = new Set([hostPid]);
  for (let changed = true; changed;) {
    changed = false;
    for (const [pid, parent] of parents)
      if (own.has(parent) && !own.has(pid)) {
        own.add(pid);
        observedChildren.add(pid);
        changed = true;
      }
  }
}
async function logFacts() {
  const files = [];
  async function walk(dir, depth = 0) {
    if (depth > 9) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (/\.(?:jsonl|log)$/.test(entry.name)) files.push(path);
    }
  }
  await walk(accountDirectory);
  const facts = [];
  for (const file of files) {
    const data = await readFile(file, "utf8");
    for (const line of data.split("\n")) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const event = String(row.event || "");
      if (
        !/mcp|model\.request\.(?:started|completed|failed)|runtime_config|startup\.completed/.test(
          event
        )
      )
        continue;
      row = { ...row, ...row.context };
      const fact = { event };
      for (const key of [
        "mcpEnabled",
        "hasInjectedMcpPort",
        "configuredMcpServers",
        "trustedMcpServerCount",
        "paramMcpServerCount",
        "runtimeHasMcpConfig",
        "runtimeMcpServerCount",
        "providerId",
        "modelId",
        "querySource",
        "status",
        "durationMs",
        "statusCode",
        "reason",
        "memoryEnabled",
        "subagentsEnabled",
        "mcpServerCount",
        "serverName",
        "name",
      ]) {
        if (["string", "number", "boolean"].includes(typeof row[key])) fact[key] = row[key];
      }
      if (row.requestHeaders && typeof row.requestHeaders === "object") {
        for (const key of [
          "x-zcode-session-type",
          "x-zcode-query-source",
          "x-zcode-session-features",
        ]) {
          const found = Object.keys(row.requestHeaders).find((k) => k.toLowerCase() === key);
          if (found) fact[key] = row.requestHeaders[found];
        }
      }
      facts.push(fact);
    }
  }
  summary.nativeLogFilesRead = files.length;
  summary.nativeFacts = facts.slice(-70);
}
try {
  await mkdir(stateRoot, { recursive: false, mode: 0o700 }).catch(async (error) => {
    if (error.code !== "ENOENT") throw error;
    await mkdir(resolve(".build/zcode-start-internal-bridge-20261111"), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(stateRoot, { mode: 0o700 });
  });
  const protectedEnv = execFileSync(
    "sudo",
    ["-n", "cat", "/etc/omniroute/storage-encryption.env"],
    { encoding: "utf8" }
  );
  const storageKey = protectedEnv
    .match(/^STORAGE_ENCRYPTION_KEY=(.+)$/m)?.[1]
    .trim()
    .replace(/^["']|["']$/g, "");
  assert(storageKey, "Protected storage reference unavailable");
  secrets.add(storageKey);
  process.env.STORAGE_ENCRYPTION_KEY = storageKey;
  const { decryptConnectionFields } = await import("../../src/lib/db/encryption.ts");
  const { rowToCamel } = await import("../../src/lib/db/caseMapping.ts");
  const { NativeZcodeHostManager } =
    await import("../../open-sse/executors/zcode/nativeHostManager.ts");
  const { NativeZcodeHostClient } =
    await import("../../open-sse/executors/zcode/nativeHostClient.ts");
  const { NativeZcodeSessionBridge } =
    await import("./verify-zcode-native-session-5eeb4c0afc-20261111.ts");
  const { decodeZcodeValue } = await import("../../open-sse/executors/zcodeProtocol.ts");
  const db = new Database("/home/roomhacker/.omniroute/storage.sqlite", {
    readonly: true,
    fileMustExist: true,
  });
  let connection;
  try {
    connection = decryptConnectionFields(
      rowToCamel(db.prepare("SELECT * FROM provider_connections WHERE id=?").get(connectionId))
    );
  } finally {
    db.close();
  }
  assert(connection?.authType === "oauth" && connection.providerSpecificData?.family === "zai");
  for (const value of [connection.accessToken, connection.refreshToken, connection.idToken])
    if (value) secrets.add(value);
  const cliConfig = {
    features: { mcp: false, subagent: false, memory: false },
    mcp: { servers: {} },
    plugins: { enabled: false },
    hooks: { enabled: false },
  };
  const cli = join(accountDirectory, ".zcode/cli");
  await mkdir(cli, { recursive: true, mode: 0o700 });
  await writeFile(join(cli, "config.json"), JSON.stringify(cliConfig), { mode: 0o600, flag: "wx" });
  summary.cliConfig = cliConfig;
  summary.initialCounts = {
    projects: 0,
    tasks: 0,
    basis: "new exclusive stateRoot before manager",
  };
  manager = new NativeZcodeHostManager({ stateRoot, runtime, startupTimeoutMs: 30000 });
  const serverRoot = await manager.ensure({ ...connection, connectionId: connection.id });
  const state = JSON.parse(await readFile(join(serverRoot, "run/status.json"), "utf8"));
  hostPid = state.pid;
  summary.hostPid = hostPid;
  const token = (await readFile(join(serverRoot, "run/ingress-token"), "utf8")).trim();
  secrets.add(token);
  watcher = setInterval(() => void collectChildren().catch(() => {}), 500);
  function clientFactory() {
    const client = new NativeZcodeHostClient({
      serverRoot,
      startupTimeoutMs: 30000,
      requestTimeoutMs: 300000,
    });
    clients.add(client);
    const consume = client.consume.bind(client);
    client.consume = (raw) => {
      try {
        const bytes = Buffer.from(raw);
        if (bytes.length >= 13 && bytes[0] === 1) {
          const head = decodeZcodeValue(bytes.subarray(13));
          if (Array.isArray(head.value) && head.value[0] === 202) {
            const value = decodeZcodeValue(bytes.subarray(13), head.offset).value;
            record("native-error", { code: value?.code, reason: safeError(value) });
          }
        }
      } catch {}
      consume(raw);
    };
    return {
      start: (options) => client.start(options),
      close: () => client.close(),
      async call(channel, method, args, options) {
        if (channel === "project" && method === "saveProject") {
          assert.equal(summary.saveProjectRpcCount++, 0, "Only one technical project");
          assert.equal(args[0].roots.length, 1);
          assert(args[0].roots[0].startsWith(stateRoot + "/"));
          assert.deepEqual(await readdir(args[0].roots[0]), []);
          args = [{ ...args[0], name: "ZCode Start isolated technical canary " + runId }];
        }
        if (method === "createSession") {
          assert.equal(summary.createSessionRpcCount++, 0, "No session retry permitted");
          const params = args[0];
          assert.equal(params.projectId, summary.technicalProjectId);
          assert.equal(params.mcpServers.length, 1);
          assert.equal(params.mcpServers[0].name, "omniroute");
          assert.equal(new URL(params.mcpServers[0].url).hostname, "127.0.0.1");
          assert.deepEqual(params.toolAllowlist, ["mcp__omniroute__tool_0"]);
          for (const header of params.mcpServers[0].headers || []) {
            secrets.add(header.value);
            secrets.add(header.value.replace(/^Bearer\s+/i, ""));
          }
          record("createSession-params", {
            technicalProject: true,
            mcpServers: ["omniroute"],
            toolAllowlist: params.toolAllowlist,
          });
        }
        if (method === "sendPrompt")
          assert.equal(summary.sendPromptRpcCount++, 0, "No prompt retry permitted");
        const start = Date.now();
        try {
          const value = await client.call(channel, method, args, options);
          if (channel === "project" && method === "saveProject") {
            summary.technicalProjectId = value?.id;
            assert(summary.technicalProjectId, "Native project save returned no identity");
            await counts("counts-after-project");
          }
          if (method === "createSession" || method === "readSession") {
            const model = value?.settings?.model?.current;
            if (model) {
              summary.nativeSessionModelReadback = model;
              assert.equal(model.providerId, providerId);
            }
            if (value?.projection?.lastError)
              summary.nativeLastError = {
                type: value.projection.lastError.type,
                code: value.projection.lastError.code,
                reason: safeError(value.projection.lastError),
              };
            if (method === "createSession") await counts("counts-after-create");
            summary.lastSessionStatus = value?.session?.status;
            const assistants =
              value?.messages?.filter((message) => message.info?.role === "assistant") || [];
            for (const message of assistants) {
              if (message.info.providerID) {
                assert.equal(
                  message.info.providerID,
                  providerId,
                  "Native assistant provider changed"
                );
                summary.nativeAssistantProvider = message.info.providerID;
                summary.nativeAssistantModel = message.info.modelID;
              }
            }
          }
          if (method === "disposeWorkspace") summary.nativeCleanupAcknowledged = true;
          if (method !== "readSession")
            record("rpc", { channel, method, elapsedRpcMs: Date.now() - start, ok: true });
          return value;
        } catch (error) {
          record("rpc", {
            channel,
            method,
            elapsedRpcMs: Date.now() - start,
            ok: false,
            reason: safeError(error),
          });
          throw error;
        }
      },
    };
  }
  registry = clientFactory();
  await registry.start({ signal: controller.signal });
  const view = await registry.call("model-selection", "getView", [], {
    timeoutMs: 30000,
    signal: controller.signal,
  });
  const provider = view.providers?.find((item) => item.providerId === providerId);
  const model = provider?.models?.find(
    (item) => item.modelId.toLowerCase() === "glm-5.3-flash" && item.config?.enabled !== false
  );
  assert(model, "Explicit Intl Start model missing from registry");
  const selection = { providerId, modelId: model.modelId, options: { reasoningLevel: "high" } };
  summary.selection = selection;
  summary.nativeRegistryReadback = true;
  assert.equal(provider.config.access.accountType, "zai");
  assert.equal(provider.config.access.mode, "start-plan");
  assert.equal(provider.config.access.entitled, true);
  const settings = await registry.call("provider-settings", "getView", [], {
    timeoutMs: 30000,
    signal: controller.signal,
  });
  const nativeProvider = settings.providers.find((item) => item.providerId === providerId);
  const expectedConnectionKey = createHash("sha256")
    .update(JSON.stringify([connection.providerSpecificData.userId, "zai", { kind: "start-plan" }]))
    .digest("hex");
  assert.equal(
    nativeProvider.accountState.connectionKey,
    expectedConnectionKey,
    "Native account/family/plan changed"
  );
  assert.equal(nativeProvider.accountState.availability, "available");
  assert.equal(nativeProvider.accountState.entitled, true);
  assert.equal(nativeProvider.accountState.current, true);
  assert.equal(nativeProvider.executable, true);
  summary.nativeAccountProof = {
    family: "zai",
    plan: "start-plan",
    connectionId: connection.id,
    accountIdentitySha256: createHash("sha256")
      .update(connection.providerSpecificData.userId)
      .digest("hex"),
    connectionKey: expectedConnectionKey,
    nativeConnectionKeyMatched: true,
    availability: nativeProvider.accountState.availability,
    entitled: nativeProvider.accountState.entitled,
    current: nativeProvider.accountState.current,
    executable: nativeProvider.executable,
  };
  const stateMarker = JSON.parse(await readFile(join(accountDirectory, "account.json"), "utf8"));
  assert.equal(
    stateMarker.identity,
    createHash("sha256")
      .update("zai:" + connection.providerSpecificData.userId)
      .digest("hex")
  );
  summary.nativeAccountProof.seedIdentityMatched = true;
  await registry.close();
  await counts("counts-before-session");
  bridge = new NativeZcodeSessionBridge({
    clientFactory,
    workspaceRoot: join(stateRoot, "owned-workspaces"),
    timeoutMs: 240000,
    pollMs: 350,
  });
  const tools = [
    {
      name: "probe_nonce",
      description: "Return the nonce requested by the user.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  ];
  const base = {
    scope: "start-internal-" + runId,
    selection,
    messages: [
      {
        role: "user",
        content:
          "Call probe_nonce exactly once with no arguments. After the caller returns its result, reply with only that returned string.",
      },
    ],
    tools,
    signal: controller.signal,
  };
  const start = Date.now();
  const first = await bridge.execute(base);
  summary.firstTurnMs = Date.now() - start;
  assert.equal(first.finishReason, "tool-calls");
  assert.equal(first.toolCalls?.length, 1);
  assert.equal(first.toolCalls[0].name, "probe_nonce");
  const call = first.toolCalls[0];
  summary.toolReceived = true;
  summary.bridgeToolsListed = [...bridge.runs].some((run) => run.toolsListed);
  assert(summary.bridgeToolsListed, "Internal MCP tools/list not observed");
  record("tool-received", { firstTurnMs: summary.firstTurnMs, callerTool: call.name });
  const nonce = "start_internal_" + randomUUID();
  const result = await bridge.execute({
    ...base,
    messages: [
      ...base.messages,
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.input) },
          },
        ],
      },
      { role: "tool", tool_call_id: call.id, content: nonce },
    ],
  });
  summary.canaryElapsedMs = Date.now() - start;
  summary.nonceMatched = result.text?.trim() === nonce;
  summary.finishReason = result.finishReason;
  summary.usage = result.usage;
  summary.outcome = summary.nonceMatched
    ? "tool-result-nonce-matched"
    : "tool-result-nonce-mismatch";
  assert(summary.nonceMatched, "Native coding nonce mismatch");
} catch (error) {
  summary.outcome = "failed";
  summary.error = {
    name: error.name,
    code: error.code,
    status: error.status,
    reason: safeError(error),
  };
  process.exitCode = 1;
} finally {
  clearTimeout(hardTimer);
  if (watcher) clearInterval(watcher);
  await collectChildren().catch(() => {});
  await bridge
    ?.close()
    .catch((error) => record("bridge-cleanup-error", { reason: safeError(error) }));
  for (const client of clients) await client.close().catch(() => {});
  if (manager) {
    await manager.close();
    summary.managerClosed = true;
  }
  const left = [];
  for (const pid of observedChildren) {
    try {
      const cwd = await readlink("/proc/" + pid + "/cwd");
      if (cwd.startsWith(stateRoot + "/")) {
        process.kill(pid, "SIGTERM");
        left.push(pid);
      }
    } catch {}
  }
  if (left.length) await new Promise((done) => setTimeout(done, 750));
  summary.ownChildrenRemaining = [];
  for (const pid of observedChildren) {
    try {
      const cwd = await readlink("/proc/" + pid + "/cwd");
      if (cwd.startsWith(stateRoot + "/")) {
        process.kill(pid, "SIGKILL");
        summary.ownChildrenRemaining.push(pid);
      }
    } catch {}
  }
  await counts("counts-final");
  await logFacts().catch((error) => record("log-facts-error", { reason: safeError(error) }));
  summary.elapsedMs = Date.now() - began;
  summary.completedAt = new Date().toISOString();
  await mkdir(reportRoot, { recursive: true });
  await writeFile(summaryPath, JSON.stringify(summary, null, 2), { mode: 0o600, flag: "wx" });
  process.stdout.write(
    JSON.stringify({ summaryPath, outcome: summary.outcome, elapsedMs: summary.elapsedMs }) + "\n"
  );
}
