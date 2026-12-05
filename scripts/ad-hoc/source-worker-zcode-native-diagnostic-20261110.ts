// One authorized managed-host diagnostic, not an acceptance harness.
// The trace contains only RPC names, elapsed time and bounded error identifiers.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeZcodeHostClient } from "../../open-sse/executors/zcode/nativeHostClient.ts";
import { NativeZcodeSessionBridge } from "../../open-sse/executors/zcode/nativeSession.ts";
import { decodeZcodeValue, type ZcodeClientLike } from "../../open-sse/executors/zcodeProtocol.ts";

const [serverRoot, tracePath, providerId, mode, reasonMode] = process.argv.slice(2);
let reasonCaptured = false;
const summaryPath = tracePath?.replace(/\.jsonl$/, ".summary.json");
if (
  !serverRoot ||
  !tracePath ||
  existsSync(tracePath) ||
  !summaryPath ||
  existsSync(summaryPath) ||
  ![
    "account:zai-start-plan",
    "account:bigmodel-start-plan",
    "account:bigmodel-individual-coding-plan",
  ].includes(providerId) ||
  !["plain", "tool"].includes(mode)
)
  throw new Error("Invalid diagnostic target");
const status = JSON.parse(readFileSync(join(serverRoot, "run/status.json"), "utf8"));
if (!Number.isInteger(status.pid) || !existsSync(`/proc/${status.pid}`))
  throw new Error("The existing managed host is not running");
const safeCode = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : typeof value === "string" &&
        /^(?:model_request_cancelled|[A-Z][A-Z0-9_]{1,31}|[0-9]{1,10})$/.test(value)
      ? value
      : undefined;
const safeName = (value: unknown) =>
  ["Error", "TypeError", "NativeSessionError", "AbortError", "TimeoutError"].includes(String(value))
    ? String(value)
    : "Error";
function trace(channel: string, method: string, elapsedMs: number, name: string, error?: unknown) {
  const value = (error && typeof error === "object" ? error : {}) as Record<string, unknown>;
  const row = JSON.stringify({
    channel,
    method,
    elapsedMs,
    name,
    code: safeCode(value.code ?? value.status),
    providerCode: safeCode(value.providerCode),
  });
  appendFileSync(tracePath, row + "\n", { mode: 0o600 });
  process.stdout.write(row + "\n");
}
function clientFactory(): ZcodeClientLike {
  const client = new NativeZcodeHostClient({ serverRoot });
  const relaySecrets = new Set<string>();
  const wire = client as unknown as { consume(raw: Buffer): void };
  const consume = wire.consume.bind(client);
  wire.consume = (raw: Buffer) => {
    // Observe only complete reverse-call headers. Never decode their arguments.
    try {
      const data = Buffer.from(raw);
      if (data.length >= 13 && data[0] === 1) {
        const h = decodeZcodeValue(data.subarray(13)).value;
        if (Array.isArray(h) && h[0] === 202 && reasonMode === "reason-once" && !reasonCaptured) {
          const header = decodeZcodeValue(data.subarray(13));
          const value = decodeZcodeValue(data.subarray(13), header.offset).value as {
            message?: unknown;
            code?: unknown;
          };
          if (typeof value.message === "string") {
            reasonCaptured = true;
            let redacted = value.message.slice(0, 65536);
            const secrets = (client as unknown as { secretValues: string[] }).secretValues;
            for (const secret of [...secrets, ...relaySecrets])
              if (secret) redacted = redacted.split(secret).join("[redacted]");
            redacted = sanitizeErrorMessage(redacted)
              .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, "[url]")
              .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
              .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[jwt]")
              .replace(/(?:\/[A-Za-z0-9_.@~%-]+){2,}(?::[0-9]+)?/g, "[path]")
              .replace(/[A-Z]:\\[^\s]+/gi, "[path]")
              .replace(/[A-Za-z0-9_+/=-]{20,}/g, "[opaque]");
            const categories = [
              [/app[- ]?server|engine|runtime|bootstrap|process startup/i, "engine-app-server"],
              [
                /oauth|auth(?:entication|orization)|credential|invalid[_ ]token|token refresh/i,
                "oauth",
              ],
              [/\bmcp\b|tool server|tools\/(?:list|call)/i, "mcp-init"],
              [
                /worker|process.+exit|exit code|SIG(?:KILL|TERM|ABRT)|terminated|killed/i,
                "worker-exit",
              ],
              [/timed?[- ]?out|timeout|deadline/i, "timeout"],
            ] as const;
            const reason: { category: string[]; hash: string; sanitized?: string } = {
              category: categories
                .filter(([pattern]) => pattern.test(redacted))
                .map(([, name]) => name),
              hash: createHash("sha256").update(redacted).digest("hex"),
            };
            if (!reason.category.length) reason.category.push("unknown");
            const short = redacted.replace(/\s+/g, " ").trim();
            if (
              reason.category[0] !== "unknown" &&
              short.length <= 180 &&
              !/[{}"'=<>]/.test(short) &&
              !/password|cookie|authorization|prompt|user content|message content/i.test(short)
            )
              reason.sanitized = short;
            summary.sanitizedReason = reason;
            // A short reason is allowed only after every redaction and safety check.
            const row = JSON.stringify({
              channel: "diagnostic",
              method: "native-error-reason",
              elapsedMs: 0,
              name: reason.category.join("+"),
              code: safeCode(value.code),
              reasonHash: reason.hash,
              sanitizedReason: reason.sanitized,
            });
            appendFileSync(tracePath, row + "\n", { mode: 0o600 });
            process.stdout.write(row + "\n");
          }
        }
        if (Array.isArray(h) && h[0] === 100) {
          const name = (value: unknown) =>
            typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value)
              ? value
              : "other";
          trace(name(h[2]), name(h[3]), 0, "reverse-call");
        }
      }
    } catch {
      // This passive observer does not interpret split/incomplete headers.
    }
    consume(raw);
  };
  return {
    async start(options) {
      const then = Date.now();
      trace("transport", "start", 0, "pending");
      try {
        await client.start(options);
        trace("transport", "start", Date.now() - then, "success");
      } catch (error) {
        trace("transport", "start", Date.now() - then, safeName((error as Error).name), error);
        throw error;
      }
    },
    async call(channel, method, args, options) {
      if (method === "createSession") {
        const servers = (
          args[0] as { mcpServers?: Array<{ headers?: Array<{ value?: unknown }> }> }
        )?.mcpServers;
        for (const server of servers || [])
          for (const header of server.headers || [])
            if (typeof header.value === "string") {
              relaySecrets.add(header.value);
              relaySecrets.add(header.value.replace(/^Bearer\s+/i, ""));
            }
      }
      const then = Date.now();
      trace(channel, method, 0, "pending");
      try {
        const value = await client.call(channel, method, args, options);
        if (method === "disposeWorkspace") summary.nativeCleanupAcknowledged = true;
        if (method === "createSession" || method === "readSession") {
          const snapshot = value as {
            session?: { status?: unknown };
            messages?: Array<{ info?: { finish?: unknown; semantics?: { kind?: unknown } } }>;
            settings?: { model?: { current?: { providerId?: unknown; modelId?: unknown } } };
          };
          const model = snapshot.settings?.model?.current;
          const state = ["running", "idle", "busy", "error"].includes(
            String(snapshot.session?.status)
          )
            ? String(snapshot.session?.status)
            : "other";
          const response = snapshot.messages
            ?.filter((message) => message.info?.semantics?.kind === "assistant_response")
            .at(-1);
          const finish = [
            "stop",
            "tool-calls",
            "tool_calls",
            "end_turn",
            "length",
            "tool_use",
          ].includes(String(response?.info?.finish))
            ? String(response?.info?.finish)
            : "other";
          const marker = `${state}:${finish}`;
          if (summary.lastSnapshotState !== marker) {
            summary.lastSnapshotState = marker;
            trace(channel, method, Date.now() - then, `snapshot-${marker}`);
          }
          if (
            model?.providerId === providerId &&
            typeof model.modelId === "string" &&
            /^GLM-5\.3(?:-Flash)?$/i.test(model.modelId)
          )
            summary.nativeSessionModelReadback = {
              providerId: model.providerId,
              modelId: model.modelId,
            };
        }
        trace(channel, method, Date.now() - then, "success");
        return value;
      } catch (error) {
        trace(channel, method, Date.now() - then, safeName((error as Error).name), error);
        throw error;
      }
    },
    close: () => client.close(),
  };
}

const workspaceRoot = await mkdtemp(join(tmpdir(), "zcode-source-worker-diagnostic-"));
// Importing the project's exact resolver may initialize shared DB helpers.
// Keep any such test-only state outside the managed account and production DB.
process.env.DATA_DIR = join(workspaceRoot, "scratch-data");
for (const method of ["log", "info", "warn", "error", "debug"] as const)
  console[method] = () => undefined;
const { resolveZcodeSelection } = await import("../../open-sse/executors/zcode.ts");
const { resetDbInstance } = await import("../../src/lib/db/core.ts");
const { sanitizeErrorMessage } = await import("../../open-sse/utils/error.ts");
const bridge = new NativeZcodeSessionBridge({ workspaceRoot, clientFactory, timeoutMs: 180_000 });
const controller = new AbortController();
const deadline = Date.now() + 180_000;
const timer = setTimeout(() => controller.abort(), 180_000);
const began = Date.now();
const registry = clientFactory();
const summary: Record<string, unknown> = {
  providerId,
  mode,
  hostPid: status.pid,
  transport: "native-host",
  outcome: "pending",
  scriptSha256: createHash("sha256")
    .update(readFileSync(new URL(import.meta.url)))
    .digest("hex"),
  diagnosticOnly: true,
  nativeCleanupAcknowledged: false,
};
const toolsListed = new WeakSet<object>();
const toolsCalled = new WeakSet<object>();
const toolWatch = setInterval(() => {
  const runs = (bridge as unknown as { runs: Set<{ toolsListed: boolean; pending: unknown[] }> })
    .runs;
  for (const run of runs) {
    if (run.toolsListed && !toolsListed.has(run)) {
      toolsListed.add(run);
      trace("mcp", "tools/list", Date.now() - began, "observed");
    }
    if (run.pending.length && !toolsCalled.has(run)) {
      toolsCalled.add(run);
      trace("mcp", "tools/call", Date.now() - began, "observed");
    }
  }
}, 100);
try {
  await registry.start({ timeoutMs: 180_000, signal: controller.signal });
  const view = (await registry.call("model-selection", "getView", [], {
    timeoutMs: Math.max(1, deadline - Date.now()),
    signal: controller.signal,
  })) as {
    providers?: Array<{
      providerId: string;
      models?: Array<{ modelId: string; config?: { enabled?: boolean } }>;
    }>;
  };
  const selection = resolveZcodeSelection(view, "glm-5.3-flash", providerId);
  summary.selection = selection;
  summary.nativeRegistryReadback = true;
  await registry.close();
  const plainNonce = randomBytes(16).toString("hex");
  const base = {
    scope: `source-worker-diagnostic-${randomUUID()}`,
    selection,
    messages: [
      {
        role: "user",
        content:
          mode === "plain"
            ? `Reply exactly with ${plainNonce}.`
            : "Call probe_nonce exactly once with no arguments. After the caller returns its result, reply with only that returned string.",
      },
    ],
    tools:
      mode === "plain"
        ? []
        : [{ name: "probe_nonce", inputSchema: { type: "object", properties: {} } }],
    signal: controller.signal,
    deadline,
  };
  const first = await bridge.execute(base);
  summary.firstTurnMs = Date.now() - began;
  if (mode === "plain") {
    summary.outcome = first.text === plainNonce ? "plain-nonce-matched" : "plain-nonce-mismatch";
    trace("diagnostic", "plain", Date.now() - began, String(summary.outcome));
  } else {
    const calls = first.toolCalls as
      Array<{ id: string; name: string; input: unknown }> | undefined;
    if (
      first.finishReason !== "tool-calls" ||
      calls?.length !== 1 ||
      calls[0].name !== "probe_nonce"
    )
      throw new Error("The diagnostic did not receive its requested tool");
    trace("diagnostic", "tool", Date.now() - began, "received");
    const nonce = randomBytes(16).toString("hex");
    const final = await bridge.execute({
      ...base,
      messages: [
        ...base.messages,
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: calls[0].id,
              type: "function",
              function: { name: calls[0].name, arguments: JSON.stringify(calls[0].input) },
            },
          ],
        },
        { role: "tool", tool_call_id: calls[0].id, content: nonce },
      ],
    });
    trace(
      "diagnostic",
      "roundtrip",
      Date.now() - began,
      final.text === nonce ? "nonce-matched" : "nonce-mismatch"
    );
    summary.outcome = final.text === nonce ? "tool-nonce-matched" : "tool-nonce-mismatch";
  }
} catch (error) {
  trace("diagnostic", "roundtrip", Date.now() - began, safeName((error as Error).name), error);
  process.exitCode = 1;
  summary.outcome = "native-error";
  summary.code = safeCode((error as { code?: unknown }).code);
  summary.providerCode = safeCode((error as { providerCode?: unknown }).providerCode);
} finally {
  clearTimeout(timer);
  clearInterval(toolWatch);
  await registry.close();
  await bridge.close();
  resetDbInstance();
  await rm(workspaceRoot, { recursive: true, force: true });
  summary.elapsedMs = Date.now() - began;
  summary.localCleanupCompleted = true;
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2), { mode: 0o600, flag: "wx" });
}
