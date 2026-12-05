import { fork } from "node:child_process";
import { mkdir, readFile, writeFile, open } from "node:fs/promises";
import { resolve, join } from "node:path";
import { homedir } from "node:os";

const runtime =
  process.env.ZCODE_PROBE_RUNTIME ||
  "/home/roomhacker/.zcode/server/releases/3.17.2-linux-x64-88a41b337faa/runtime";
const base = resolve(
  process.env.ZCODE_PROBE_DATA || "_tasks/research/2026-11-07-zcode-route/native-host"
);
const cfg = join(base, ".zcode/v2"),
  run = join(base, ".zcode/server/run");
await mkdir(cfg, { recursive: true, mode: 0o700 });
await mkdir(run, { recursive: true, mode: 0o700 });
const source = process.env.ZCODE_PROBE_CREDENTIAL_SOURCE || join(homedir(), ".zcode/v2");
const all = JSON.parse(await readFile(join(source, "credentials.json"), "utf8"));
const kept = Object.fromEntries(
  Object.entries(all).filter(
    ([k]) =>
      k.startsWith("oauth:") ||
      k === "zcodejwttoken" ||
      k.startsWith("account-provider:") ||
      k.startsWith("project-key-location:")
  )
);
await writeFile(join(cfg, "credentials.json"), JSON.stringify(kept), { mode: 0o600 });
const settings = JSON.parse(await readFile(join(source, "setting.json"), "utf8"));
const selected = Object.fromEntries(
  Object.entries(settings).filter(([k]) =>
    [
      "providerFamilyDomain",
      "providerFamilyConnectionSelections",
      "modelProviderFamilyModes",
      "modelProviderFamilySelectedKeys",
      "locale",
    ].includes(k)
  )
);
await writeFile(join(cfg, "setting.json"), JSON.stringify(selected), { mode: 0o600 });
for (const name of ["telemetry-state.json"]) {
  try {
    await writeFile(join(cfg, name), await readFile(join(source, name)), { mode: 0o600 });
  } catch {}
}
const out = await open(join(base, "host.log"), "a", 0o600);
const env = {
  ...process.env,
  ZCODE_DATA_BASE_DIR: base,
  ZCODE_DESKTOP_HOME_DIR: base,
  ZCODE_AGENT_SERVER_COMMAND: join(runtime, "node"),
  ZCODE_AGENT_SERVER_ARGS_JSON: JSON.stringify([
    join(runtime, "zcode.cjs"),
    "app-server",
    "--stdio",
  ]),
};
delete env.ZCODE_SERVER_ROOT;
for (const key of [
  "http_proxy",
  "https_proxy",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "all_proxy",
  "NODE_OPTIONS",
])
  delete env[key];
const child = fork(join(runtime, "server-core.js"), ["1"], {
  execPath: join(runtime, "node"),
  env,
  stdio: ["ignore", out.fd, out.fd, "ipc"],
});
const end = () => child.kill("SIGTERM");
process.on("SIGTERM", end);
process.on("SIGINT", end);
const timer = setTimeout(end, 30 * 60_000);
child.on("message", async (m) => {
  if (m.type === "ready") {
    await writeFile(
      join(run, "status.json"),
      JSON.stringify({
        state: "ready",
        port: m.port,
        host: m.host,
        pid: child.pid,
        version: m.version,
      }),
      { mode: 0o600 }
    );
    console.log(
      JSON.stringify({
        stage: "host-ready",
        port: m.port,
        pid: child.pid,
        version: m.version,
        serverRoot: join(base, ".zcode/server"),
      })
    );
  } else if (m.type === "fatal")
    console.log(JSON.stringify({ stage: "host-fatal", message: m.message }));
});
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  console.log(JSON.stringify({ stage: "host-exit", code, signal }));
  process.exitCode = code || 0;
});
