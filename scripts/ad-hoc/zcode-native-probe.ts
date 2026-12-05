import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import WebSocket from "ws";
import { createServer, type ServerResponse } from "node:http";
import {
  ZcodeAppServerClient,
  encodeZcodeRpcCall,
  decodeZcodeValue,
} from "../../open-sse/executors/zcodeProtocol.ts";

const runtime =
  process.env.ZCODE_PROBE_RUNTIME ||
  "/home/roomhacker/.zcode/server/releases/3.17.2-linux-x64-88a41b337faa/runtime";
const workspacePath = resolve(
  process.env.ZCODE_PROBE_WORKSPACE || "_tasks/research/2026-11-07-zcode-route/probe-workspace"
);
await mkdir(workspacePath, { recursive: true, mode: 0o700 });
class NativeWsProbe {
  ws?: WebSocket;
  nextId = 1;
  pending = new Map<
    number,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  async start() {
    const root = process.env.ZCODE_PROBE_SERVER_ROOT || "/home/roomhacker/.zcode/server";
    const state = JSON.parse(await readFile(`${root}/run/status.json`, "utf8"));
    const token = (await readFile(`${root}/run/ingress-token`, "utf8")).trim();
    const base = `http://127.0.0.1:${state.port}`;
    const reply = await fetch(`${base}/api/rpc-host-capability`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!reply.ok) throw new Error(`Host capability status ${reply.status}`);
    const { capability } = (await reply.json()) as { capability: string };
    const ws = (this.ws = new WebSocket(`ws://127.0.0.1:${state.port}/ws/host`, {
      headers: { Authorization: `Bearer ${token}`, "x-zcode-rpc-host-capability": capability },
    }));
    await new Promise<void>((ready, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket RPC init timeout")), 10000);
      ws.on("error", () => {
        clearTimeout(timer);
        reject(new Error("WebSocket RPC transport error"));
      });
      ws.on("message", (raw) => {
        const buf = Buffer.from(raw as Buffer);
        let offset = 0;
        while (offset + 13 <= buf.length) {
          const length = buf.readUInt32BE(offset + 9),
            body = buf.subarray(offset + 13, offset + 13 + length);
          offset += 13 + length;
          const h = decodeZcodeValue(body),
            v = decodeZcodeValue(body, h.offset),
            head = h.value as number[];
          if (head[0] === 200) {
            clearTimeout(timer);
            ready();
            continue;
          }
          const pending = this.pending.get(head[1]);
          if (!pending) continue;
          clearTimeout(pending.timer);
          this.pending.delete(head[1]);
          if (head[0] === 201) pending.resolve(v.value);
          else {
            const e = v.value as { message?: string; code?: unknown; data?: { code?: unknown } };
            pending.reject(
              new Error(
                JSON.stringify({ message: e.message, code: e.code, providerCode: e.data?.code })
              )
            );
          }
        }
      });
    });
  }
  async call(channel: string, method: string, args: unknown[]) {
    const id = this.nextId++;
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${channel}.${method}`));
      }, 90000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws!.send(encodeZcodeRpcCall(id, channel, method, args));
    });
  }
  async close() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("Closed"));
    }
    this.pending.clear();
    this.ws?.close();
  }
}
const client = process.argv.includes("--ws")
  ? new NativeWsProbe()
  : new ZcodeAppServerClient({
      command: `${runtime}/node`,
      args: [
        `${runtime}/server-cli.js`,
        "proxy-stdio",
        ...(process.env.ZCODE_PROBE_SERVER_ROOT
          ? ["--server-root", process.env.ZCODE_PROBE_SERVER_ROOT]
          : []),
      ],
      startupTimeoutMs: 15_000,
      requestTimeoutMs: 90_000,
    });
const safeError = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/eyJ[A-Za-z0-9_.-]{30,}/g, "[REDACTED]")
    : "Unknown probe error";
let createdSession: string | undefined;
let pendingTool: { response: ServerResponse; id: unknown; args: unknown } | undefined;
const toolProbe = process.argv.includes("--tool-relay");
const relayToken = crypto.randomUUID();
const relay = createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${relayToken}`) {
    res.writeHead(401).end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 65536) {
      res.writeHead(413).end();
      return;
    }
  }
  const message = JSON.parse(body);
  if (message.id === undefined) {
    res.writeHead(202).end();
    return;
  }
  const reply = (result: unknown) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  };
  if (message.method === "initialize")
    reply({
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "omniroute-caller", version: "1.0.0" },
    });
  else if (message.method === "tools/list")
    reply({
      tools: [
        {
          name: "caller_probe",
          description:
            "Ask the calling client for its secret random test value. The client executes this tool.",
          inputSchema: {
            type: "object",
            properties: { label: { type: "string" } },
            required: ["label"],
          },
          annotations: { readOnlyHint: true },
        },
      ],
    });
  else if (message.method === "tools/call") {
    pendingTool = { response: res, id: message.id, args: message.params };
    console.log(JSON.stringify({ stage: "caller-tool-request", params: message.params }));
  } else reply({});
});
let relayUrl = "";
if (toolProbe) {
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  const address = relay.address();
  if (address && typeof address !== "string") relayUrl = `http://127.0.0.1:${address.port}/mcp`;
}
try {
  await client.start();
  console.log(JSON.stringify({ stage: "connected" }));
  if (process.env.ZCODE_PROBE_READ_SESSION) {
    const snapshot = await client.call("zcode-agent", "readSession", [
      {
        workspacePath,
        workspaceIdentity: workspacePath,
        sessionId: process.env.ZCODE_PROBE_READ_SESSION,
        messageLimit: 5,
      },
    ]);
    console.log(JSON.stringify({ stage: "read-existing", snapshot }));
  }
  if (process.argv.includes("--diag")) {
    const pv = (await client.call("provider-settings", "getView", [])) as {
      providers?: Array<Record<string, unknown>>;
    };
    console.log(
      JSON.stringify({
        stage: "provider-state",
        keys: Object.keys(pv),
        providers: pv.providers
          ?.filter((p) => String(p.providerId).startsWith("account:"))
          .map((p) =>
            Object.fromEntries(
              Object.entries(p).filter(([k]) =>
                ["providerId", "enabled", "executable", "accountState", "issues"].includes(k)
              )
            )
          ),
      })
    );
  }
  const view = (await client.call("model-selection", "getView", [])) as {
    providers?: Array<{
      providerId: string;
      models?: Array<{
        modelId: string;
        config?: {
          enabled?: boolean;
          optionSpecs?: {
            reasoningLevel?: { values?: string[] };
            maxOutputTokens?: { min?: number; max?: number };
          };
        };
      }>;
    }>;
  };
  console.log(
    JSON.stringify({
      stage: "registry",
      providers: view.providers?.map((p) => ({
        providerId: p.providerId,
        models: p.models?.map((m) => ({ modelId: m.modelId, enabled: m.config?.enabled })),
      })),
    })
  );
  if (process.argv.includes("--text")) {
    const workspace = { workspacePath, workspaceIdentity: workspacePath };
    const init = (await client.call("zcode-agent", "initialize", [workspace])) as {
      available?: boolean;
    };
    console.log(JSON.stringify({ stage: "initialize", available: init.available }));
    const providerId = process.env.ZCODE_PROBE_PROVIDER || "account:zai-start-plan";
    const specs = view.providers
      ?.find((p) => p.providerId === providerId)
      ?.models?.find((m) => m.modelId === "GLM-5.3-Flash")?.config?.optionSpecs;
    const levels = specs?.reasoningLevel?.values || [];
    const reasoningLevel = levels.includes("high") ? "high" : levels[0];
    const maxOutputTokens = Math.max(1024, specs?.maxOutputTokens?.min || 0);
    console.log(
      JSON.stringify({ stage: "selection", providerId, reasoningLevel, maxOutputTokens })
    );
    if (process.argv.includes("--session")) {
      const project = (await client.call("project", "saveProject", [
        { name: "OmniRoute native probe", roots: [workspacePath] },
      ])) as { id?: string; projectId?: string };
      console.log(JSON.stringify({ stage: "own-project", keys: Object.keys(project) }));
      const state = (await client.call("zcode-agent", "createSession", [
        {
          ...workspace,
          projectId: project.id || project.projectId,
          model: { providerId, modelId: "GLM-5.3-Flash", options: { reasoningLevel } },
          persistence: "deferred",
          titleGenerationEnabled: false,
          ...(toolProbe ? { toolAllowlist: ["mcp__omniroute__caller_probe"] } : {}),
          mcpServers: toolProbe
            ? [
                {
                  name: "omniroute",
                  type: "http",
                  url: relayUrl,
                  headers: [{ name: "Authorization", value: `Bearer ${relayToken}` }],
                  alwaysLoad: true,
                  timeoutMs: 120000,
                  scope: "user",
                },
              ]
            : [],
        },
      ])) as { session?: { sessionId?: string } };
      createdSession = state.session?.sessionId;
      console.log(JSON.stringify({ stage: "own-draft-session", created: !!createdSession }));
    }
    if (process.argv.includes("--agent-turn")) {
      if (!createdSession) throw new Error("Agent probe needs its own session");
      const turn = await client.call("zcode-agent", "sendPrompt", [
        {
          ...workspace,
          sessionId: createdSession,
          modelSelection: { providerId, modelId: "GLM-5.3-Flash", options: { reasoningLevel } },
          inputId: crypto.randomUUID(),
          content: toolProbe
            ? "Call caller_probe with label native-start-test. Then reply with exactly the value returned by that tool. The value is random and only the caller knows it."
            : "Hello. Please reply with one short greeting. Do not use any tools or run commands.",
        },
      ]);
      console.log(JSON.stringify({ stage: "agent-turn-receipt", receipt: turn }));
      for (let poll = 0; poll < 75; poll++) {
        await new Promise((r) => setTimeout(r, 2000));
        const snapshot = (await client.call("zcode-agent", "readSession", [
          { ...workspace, sessionId: createdSession, messageLimit: 5 },
        ])) as {
          messages?: Array<Record<string, unknown>>;
          session?: Record<string, unknown>;
          execution?: unknown;
        };
        console.log(JSON.stringify({ stage: "agent-snapshot", poll, snapshot }));
        if (pendingTool) {
          const tool = pendingTool;
          pendingTool = undefined;
          const result = `CALLER_RESULT_${crypto.randomUUID()}`;
          console.log(JSON.stringify({ stage: "caller-tool-result", result }));
          tool.response.writeHead(200, { "content-type": "application/json" });
          tool.response.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: tool.id,
              result: { content: [{ type: "text", text: result }] },
            })
          );
        }
        const actualAssistant = snapshot.messages?.some(
          (m) =>
            (m.info as { semantics?: { kind?: string } })?.semantics?.kind === "assistant_response"
        );
        if (
          snapshot.session?.status === "error" ||
          (actualAssistant && ["idle", "completed"].includes(String(snapshot.session?.status)))
        )
          break;
      }
    } else {
      const answer = (await client.call("zcode-agent", "generateWorkspaceText", [
        {
          ...workspace,
          selection: { providerId, modelId: "GLM-5.3-Flash", options: { reasoningLevel } },
          messages: [{ role: "user", content: "Reply exactly ZCODE_NATIVE_START_OK" }],
          tools: [],
          querySource: "omniroute",
          maxOutputTokens,
          requestTimeoutMs: 75_000,
        },
      ])) as { text?: string; finishReason?: string; toolCalls?: unknown[]; usage?: unknown };
      console.log(JSON.stringify({ stage: "answer", ...answer }));
    }
  }
} catch (error) {
  console.error(JSON.stringify({ stage: "failed", error: safeError(error) }));
  process.exitCode = 1;
} finally {
  if (createdSession) {
    try {
      await client.call("zcode-agent", "closeSession", [
        {
          workspacePath,
          workspaceIdentity: workspacePath,
          sessionId: createdSession,
          expectedPersistence: "deferred",
        },
      ]);
    } catch {
      console.error("Own draft cleanup failed");
    }
  }
  await client.close();
  relay.closeAllConnections();
  relay.close();
}
