// Bounded direct native coding diagnostic. No server-core, invented entitlement or auth headers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import Database from "better-sqlite3";

const runtime =
  "/home/roomhacker/.omniroute/zcode-native-runtime/releases/1b5efb1017a0dcb306cb6cb20cde5676ceb6e0f38b16ad71cad1310953e096fb";
const sourceProfile = resolve(
  ".build/zcode-start-clean-session-20261111/eceff9c0-fad6-46c1-9477-ec9dea232f04/4a163550b2b9eb0782d79b976fc774d30b16e263802b0c17d2d29236f1867279"
);
const runId = randomUUID();
const profile = resolve(".build/zcode-direct-stdio-start-20261111/" + runId);
const receipt = resolve(
  "_tasks/research/2026-11-10-zcode-timeouts/start-clean-session-direct-stdio-" + runId + ".json"
);
const selection = {
  providerId: "account:zai-start-plan",
  modelId: "GLM-5.3-Flash",
  options: { reasoningLevel: "high" },
};
const began = Date.now();
const deadline = began + 180000;
const summary = {
  runId,
  profile,
  sourceProfile,
  selection,
  startedAt: new Date().toISOString(),
  protocol: "native-ndjson",
  serverCoreSpawned: false,
  outcome: "pending",
  createCount: 0,
  sendCount: 0,
  modelRequestObserved: false,
  reverse: [],
  steps: [],
};
const pending = new Map();
const notices = new Map();
const secrets = new Set();
let child,
  nextId = 1,
  sessionId,
  workspace,
  secret;
const safe = (value) => {
  let s = String(value?.message || value || "unknown").slice(0, 12000);
  for (const v of secrets) if (v) s = s.split(v).join("[redacted]");
  return s
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[jwt]")
    .replace(/[A-Za-z0-9_+/=-]{48,}/g, "[opaque]")
    .slice(0, 600);
};
const step = (phase, value = {}) =>
  summary.steps.push({ phase, elapsedMs: Date.now() - began, ...value });
const write = (value) => child.stdin.write(JSON.stringify(value) + "\n");
function request(method, params, timeoutMs = 45000) {
  const id = nextId++;
  const started = Date.now();
  return new Promise((resolveResult, reject) => {
    const timer = setTimeout(
      () => {
        pending.delete(id);
        reject(new Error("Native RPC deadline: " + method));
      },
      Math.max(1, Math.min(timeoutMs, deadline - Date.now()))
    );
    pending.set(id, {
      resolve: (result) => {
        clearTimeout(timer);
        step(method, { ok: true, rpcMs: Date.now() - started });
        resolveResult(result);
      },
      reject: (error) => {
        clearTimeout(timer);
        step(method, { ok: false, rpcMs: Date.now() - started, error: safe(error) });
        reject(error);
      },
    });
    write({ id, method, params });
  });
}
function onLine(line) {
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    return;
  }
  if (Object.hasOwn(row, "id") && !row.method) {
    const wait = pending.get(row.id);
    if (!wait) return;
    pending.delete(row.id);
    if (row.error)
      wait.reject(Object.assign(new Error(row.error.message), { code: row.error.code }));
    else wait.resolve(row.result);
    return;
  }
  if (Object.hasOwn(row, "id") && row.method) {
    summary.reverse.push({ method: row.method, elapsedMs: Date.now() - began });
    if (row.method === "session/requestRuntimePreferences") {
      write({
        id: row.id,
        result: {
          nativeSearchEnhancementsEnabled: false,
          toolSearchMode: "off",
          subagentRuntimeConfigEnabled: false,
          memoryEnabled: false,
          askUserQuestionAutoResolutionEnabled: false,
          modelContextBudgetStrategy: "preflight-v1",
        },
      });
    } else if (row.method === "interaction/requestProviderRuntimeHeaders") {
      summary.authMaterialRequired = {
        providerId: row.params?.providerId,
        mode: row.params?.accountAccess?.mode,
        reason: row.params?.reason,
      };
      write({
        id: row.id,
        result: {
          headersApplied: false,
          errorMessage: "Verified native Start account auth supplier is not attached",
        },
      });
    } else {
      write({
        id: row.id,
        error: { code: -32601, message: "Unsupported reverse method in bounded canary" },
      });
    }
    return;
  }
  if (row.method) {
    notices.set(row.method, (notices.get(row.method) || 0) + 1);
    if (/session.*event/.test(row.method) && row.params?.event?.type === "model.request.started")
      summary.modelRequestObserved = true;
  }
}
try {
  await mkdir(profile, { recursive: true, mode: 0o700 });
  await mkdir(join(profile, ".zcode/v2"), { recursive: true, mode: 0o700 });
  await mkdir(join(profile, ".zcode/cli"), { recursive: true, mode: 0o700 });
  await mkdir(join(profile, "empty-workspace"), { mode: 0o700 });
  secret = await readFile(join(sourceProfile, "cipher-secret"), "utf8");
  secrets.add(secret);
  await copyFile(
    join(sourceProfile, ".zcode/v2/credentials.json"),
    join(profile, ".zcode/v2/credentials.json")
  );
  await copyFile(
    join(sourceProfile, ".zcode/v2/provider_config.json"),
    join(profile, ".zcode/v2/provider_config.json")
  );
  const builtin = join(profile, ".zcode/v2/zcode-builtin.json");
  await copyFile(
    join(sourceProfile, ".zcode/v2/runtime/provider/bundled/zcode-builtin.json"),
    builtin
  );
  const cliConfig = {
    features: { mcp: false, subagent: false, memory: false },
    mcp: { servers: {} },
    plugins: { enabled: false },
    hooks: { enabled: false },
  };
  await writeFile(join(profile, ".zcode/cli/config.json"), JSON.stringify(cliConfig), {
    mode: 0o600,
    flag: "wx",
  });
  summary.cliConfig = cliConfig;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("ZCODE_") && key !== "NODE_OPTIONS"
    )
  );
  Object.assign(env, {
    HOME: profile,
    USERPROFILE: profile,
    XDG_CONFIG_HOME: join(profile, ".config"),
    ZCODE_DATA_BASE_DIR: profile,
    ZCODE_DESKTOP_HOME_DIR: profile,
    ZCODE_HOME: join(profile, ".zcode"),
    ZCODE_STORAGE_DIR: join(profile, ".zcode"),
    ZCODE_CREDENTIAL_SECRET: secret,
    ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: builtin,
    ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: join(profile, ".zcode/v2/provider_config.json"),
  });
  workspace = {
    workspacePath: join(profile, "empty-workspace"),
    workspaceKey: join(profile, "empty-workspace"),
  };
  child = spawn(join(runtime, "node"), [join(runtime, "zcode.cjs"), "app-server", "--stdio"], {
    cwd: workspace.workspacePath,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  summary.pid = child.pid;
  createInterface({ input: child.stdout }).on("line", onLine);
  const stderr = [];
  createInterface({ input: child.stderr }).on("line", (line) => {
    if (stderr.length < 8) stderr.push(safe(line));
  });
  child.once("exit", (code, signal) => {
    summary.exit = { code, signal };
    for (const [, wait] of pending) wait.reject(new Error("Native process exited"));
    pending.clear();
  });
  const capabilities = await request("runtime/capabilities", {}, 45000);
  summary.capabilities = capabilities;
  summary.protocolBooted = true;
  summary.createCount++;
  const snapshot = await request(
    "session/create",
    {
      workspace,
      model: selection,
      persistence: "deferred",
      titleGenerationEnabled: false,
      toolAllowlist: [],
      mcpServers: [],
    },
    45000
  );
  sessionId = snapshot.session?.sessionId;
  summary.nativeSelection = snapshot.settings?.model?.current;
  const offered = snapshot.settings?.model?.available?.filter(
    (model) =>
      model.ref?.providerId === selection.providerId || model.providerId === selection.providerId
  );
  summary.startModelsInSnapshot = offered?.map((model) => ({
    modelId: model.ref?.modelId || model.modelId,
    available: model.available,
    enabled: model.enabled,
  }));
  assert(
    sessionId &&
      summary.nativeSelection?.providerId === selection.providerId &&
      summary.nativeSelection?.modelId === selection.modelId,
    "Native Start selection not confirmed"
  );
  // No fabricated account snapshot/auth: an unknown authorization supplier must fail closed.
  const nonce = "direct_start_" + randomUUID();
  summary.sendCount++;
  await request(
    "session/send",
    {
      sessionId,
      modelSelection: selection,
      inputId: randomUUID(),
      content: "Reply exactly with " + nonce + ". Do not use any tools.",
    },
    130000
  );
  summary.outcome = "sent-without-terminal-proof";
  while (Date.now() < deadline - 5000) {
    const current = await request("session/read", { sessionId, messageLimit: 20 }, 10000);
    summary.lastStatus = current.session?.status;
    if (current.projection?.lastError) {
      summary.nativeLastError = safe(current.projection.lastError);
      throw new Error("Native session returned an error");
    }
    const response = current.messages
      ?.filter((message) => message.info?.semantics?.kind === "assistant_response")
      .at(-1);
    if (current.session?.status === "idle" && response) {
      const text =
        response.parts
          ?.filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("") || "";
      summary.nonceMatched = text.trim() === nonce;
      summary.outcome = summary.nonceMatched ? "plain-nonce-matched" : "plain-nonce-mismatch";
      break;
    }
    await new Promise((done) => setTimeout(done, 400));
  }
  summary.stderr = stderr;
} catch (error) {
  summary.outcome = "blocked";
  summary.error = { code: error.code, reason: safe(error) };
  process.exitCode = 1;
} finally {
  if (sessionId && child?.exitCode === null)
    await request("session/close", { sessionId }, 3000).catch(() => {});
  if (child?.exitCode === null) {
    child.stdin.end();
    await Promise.race([
      new Promise((done) => child.once("exit", done)),
      new Promise((done) => setTimeout(done, 3000)),
    ]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await Promise.race([
      new Promise((done) => child.once("exit", done)),
      new Promise((done) => setTimeout(done, 1500)),
    ]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  summary.notifications = Object.fromEntries(notices);
  summary.elapsedMs = Date.now() - began;
  summary.completedAt = new Date().toISOString();
  for (const [name, table] of [
    [".zcode/v2/tasks-index.sqlite", "tasks"],
    [".zcode/cli/db/db.sqlite", "session"],
  ]) {
    let db;
    try {
      db = new Database(join(profile, name), { readonly: true, fileMustExist: true });
      summary[table + "Count"] = db.prepare("SELECT COUNT(*) n FROM " + table).get().n;
    } catch {
      summary[table + "Count"] = null;
    } finally {
      db?.close();
    }
  }
  summary.scriptSha256 = createHash("sha256")
    .update(await readFile(new URL(import.meta.url)))
    .digest("hex");
  await writeFile(receipt, JSON.stringify(summary, null, 2), { mode: 0o600, flag: "wx" });
  process.stdout.write(
    JSON.stringify({ receipt, outcome: summary.outcome, elapsedMs: summary.elapsedMs }) + "\n"
  );
}
