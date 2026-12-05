import { readFile, readdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { performance } from "node:perf_hooks";

// Bounded production probe: response bodies, credentials and process arguments are never emitted.
const base = process.env.MATRIX_URL || "http://127.0.0.1:20128";
const key = (
  await readFile(
    process.env.MATRIX_KEY_FILE || `${homedir()}/.config/llm-keys/opencode-100.key`,
    "utf8"
  )
).trim();
const out =
  process.env.MATRIX_OUTPUT ||
  "_tasks/research/2026-11-08-zcode-upstream-pr/production-matrix.json";
const cgroup =
  process.env.MATRIX_CGROUP ||
  "/sys/fs/cgroup/system.slice/system-omniroute.slice/omniroute@20128.service";
const configs = [
  {
    name: "intl-individual",
    model: "zcode-individual/glm-5.3-flash",
    connection: "9381af1f-793f-4de8-971b-1ddb672c2fc1",
  },
  {
    name: "cn-start",
    model: "zcode-cn-start/glm-5.3-flash",
    connection: "7ce2765a-6284-444c-89af-d5b50ae8b7ac",
  },
  {
    name: "cn-individual",
    model: "zcode-cn-individual/glm-5.3-flash",
    connection: "7ce2765a-6284-444c-89af-d5b50ae8b7ac",
  },
  {
    name: "intl-start",
    model: "zcode-start/glm-5.3-flash",
    connection: "9381af1f-793f-4de8-971b-1ddb672c2fc1",
  },
];
const data = {
  startedAt: new Date().toISOString(),
  results: [],
  memory: {
    samples: [],
    method:
      "1s snapshots of cgroup member processes; zcode-cli roots and descendants by PPid; summed VmRSS, cgroup memory.current includes all cgroup memory. Native subprocesses outside cgroup are excluded; summed RSS may double-count shared pages.",
  },
};
const headers = (c) => ({
  "content-type": "application/json",
  authorization: `Bearer ${key}`,
  "x-omniroute-connection": c.connection,
});
async function sample() {
  try {
    const ids = (await readFile(`${cgroup}/cgroup.procs`, "utf8"))
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const processes = [];
    for (const id of ids) {
      try {
        const status = await readFile(`/proc/${id}/status`, "utf8");
        const name = /^Name:\s*(.*)$/m.exec(status)?.[1] || "";
        const parent = /^PPid:\s*(\d+)/m.exec(status)?.[1];
        const rss = Number(/^VmRSS:\s*(\d+)/m.exec(status)?.[1] || 0) * 1024;
        processes.push({ id, parent, rss, root: name === "zcode-cli" });
      } catch {}
    }
    const native = new Set(processes.filter((p) => p.root).map((p) => p.id));
    for (let changed = true; changed;) {
      changed = false;
      for (const p of processes)
        if (!native.has(p.id) && native.has(p.parent)) {
          native.add(p.id);
          changed = true;
        }
    }
    data.memory.samples.push({
      at: new Date().toISOString(),
      nativeRssBytes: processes.filter((p) => native.has(p.id)).reduce((n, p) => n + p.rss, 0),
      nativeProcesses: native.size,
      cgroupBytes: Number(await readFile(`${cgroup}/memory.current`, "utf8")),
    });
  } catch {
    data.memory.error = "cgroup or proc read unavailable";
  }
}
const tools = [
  {
    type: "function",
    function: {
      name: "caller_probe",
      description: "Get the calling application's random value.",
      parameters: {
        type: "object",
        properties: { label: { type: "string" } },
        required: ["label"],
      },
    },
  },
];
async function post(c, messages) {
  const start = performance.now();
  try {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: headers(c),
      body: JSON.stringify({ model: c.model, messages, tools, stream: false }),
      signal: AbortSignal.timeout(120000),
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, ms: Math.round(performance.now() - start), body };
  } catch (e) {
    return { status: null, ms: Math.round(performance.now() - start), error: e.name };
  }
}
function safeUsage(u) {
  if (!u || typeof u !== "object") return null;
  return Object.fromEntries(
    ["prompt_tokens", "completion_tokens", "total_tokens"]
      .filter((k) => typeof u[k] === "number")
      .map((k) => [k, u[k]])
  );
}
async function roundtrip(c) {
  const startedAt = new Date().toISOString();
  const messages = [
    {
      role: "user",
      content:
        "Call caller_probe with label native-http-test, then reply with exactly the random value returned by the tool.",
    },
  ];
  const first = await post(c, messages);
  const result = {
    name: c.name,
    model: c.model,
    startedAt,
    steps: [
      {
        status: first.status,
        ms: first.ms,
        usage: safeUsage(first.body?.usage),
        ...(first.error ? { error: first.error } : {}),
      },
    ],
    passed: false,
    tokenReadback: false,
  };
  if (first.status !== 200) {
    result.outcome =
      first.status === 403
        ? "direct model forbidden by inference key"
        : `first request HTTP ${first.status ?? "error"}`;
    return result;
  }
  const choice = first.body?.choices?.[0];
  const assistant = choice?.message;
  const calls = assistant?.tool_calls;
  let args;
  try {
    args = JSON.parse(calls?.[0]?.function?.arguments);
  } catch {}
  if (
    choice?.finish_reason !== "tool_calls" ||
    calls?.length !== 1 ||
    calls[0].function?.name !== "caller_probe" ||
    args?.label !== "native-http-test"
  ) {
    result.outcome = "tool call validation failed";
    return result;
  }
  result.toolCallValid = true;
  const token = `EXTERNAL_HTTP_RESULT_${randomUUID()}`;
  const last = await post(c, [
    ...messages,
    assistant,
    { role: "tool", tool_call_id: calls[0].id, content: token },
  ]);
  result.steps.push({
    status: last.status,
    ms: last.ms,
    usage: safeUsage(last.body?.usage),
    ...(last.error ? { error: last.error } : {}),
  });
  result.tokenReadback = last.body?.choices?.[0]?.message?.content?.trim() === token;
  result.passed =
    last.status === 200 &&
    last.body?.choices?.[0]?.finish_reason === "stop" &&
    result.tokenReadback;
  result.outcome = result.passed ? "full tool roundtrip" : "continuation failed";
  return result;
}
async function streamProbe(c) {
  const start = performance.now();
  const result = {
    name: c.name,
    status: null,
    firstByteMs: null,
    firstContentMs: null,
    completionMs: null,
    contentEvents: 0,
    usage: null,
  };
  try {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: headers(c),
      body: JSON.stringify({
        model: c.model,
        messages: [{ role: "user", content: "Reply with one short sentence about the weather." }],
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: AbortSignal.timeout(120000),
    });
    result.status = response.status;
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      if (result.firstByteMs === null) result.firstByteMs = Math.round(performance.now() - start);
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines)
        if (line.startsWith("data:")) {
          try {
            const event = JSON.parse(line.slice(5).trim());
            if (event.choices?.some((x) => x.delta?.content)) {
              result.contentEvents++;
              if (result.firstContentMs === null)
                result.firstContentMs = Math.round(performance.now() - start);
            }
            if (event.usage) result.usage = safeUsage(event.usage);
          } catch {}
        }
    }
    result.completionMs = Math.round(performance.now() - start);
  } catch (e) {
    result.error = e.name;
    result.completionMs = Math.round(performance.now() - start);
  }
  return result;
}
await sample();
const timer = setInterval(() => {
  void sample();
}, 1000);
timer.unref();
data.results.push(...(await Promise.all([roundtrip(configs[0]), roundtrip(configs[1])])));
data.results.push(await roundtrip(configs[2]));
data.results.push(await roundtrip(configs[3]));
if (data.results[0].passed) data.stream = await streamProbe(configs[0]);
else if (data.results[1].passed) data.stream = await streamProbe(configs[1]);
else data.stream = { skipped: "no successful permitted route" };
clearInterval(timer);
await sample();
data.completedAt = new Date().toISOString();
await writeFile(out, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
console.log(
  JSON.stringify({
    output: out,
    results: data.results,
    stream: data.stream,
    memorySamples: data.memory.samples.length,
  })
);
