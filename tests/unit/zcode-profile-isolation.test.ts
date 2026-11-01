import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ZcodeExecutor } from "../../open-sse/executors/zcode.ts";
import { resolveZcodeRuntimeProfile } from "../../open-sse/executors/zcodeRuntimeProfile.ts";

const base = mkdtempSync(join(tmpdir(), "zcode-profile-isolation-"));
const china = join(base, "china");
const global = join(base, "global");
mkdirSync(china);
mkdirSync(global);
const original = process.env.ZCODE_RUNTIME_PROFILES;
process.env.ZCODE_RUNTIME_PROFILES = JSON.stringify({ china, global });
test.after(() => {
  if (original === undefined) delete process.env.ZCODE_RUNTIME_PROFILES;
  else process.env.ZCODE_RUNTIME_PROFILES = original;
  rmSync(base, { recursive: true, force: true });
});

function body() {
  return { messages: [{ role: "user", content: "status" }] };
}
function input(alias?: unknown) {
  return {
    model: "glm-5.3-flash",
    body: body(),
    stream: false,
    credentials: {
      providerSpecificData: alias === undefined ? {} : { zcodeRuntimeProfile: alias },
    },
  };
}
function createExecutor(seen: string[]) {
  return new ZcodeExecutor({
    clientFactory: (options) => {
      const root = options?.env?.ZCODE_DATA_BASE_DIR;
      seen.push(root || "default");
      return {
        async start() {},
        async close() {},
        async call(channel, method) {
          assert.notEqual(channel, "provider-provisioning");
          if (method === "initialize") return { available: true };
          if (method === "getView")
            return {
              providers: [
                {
                  providerId: "account:zai-individual-coding-plan",
                  models: [{ modelId: "GLM-5.3-Flash", config: {} }],
                },
              ],
            };
          assert.equal(method, "generateWorkspaceText");
          return {
            text: root ? readFileSync(join(root, "account-marker"), "utf8") : "default",
            finishReason: "stop",
          };
        },
      };
    },
  });
}
async function response(result) {
  return "response" in result ? result.response : result;
}

test("one executor keeps two explicit account roots independent across repeated calls", async () => {
  writeFileSync(join(china, "account-marker"), "china-test");
  writeFileSync(join(global, "account-marker"), "global-test");
  const seen: string[] = [];
  const executor = createExecutor(seen);
  for (const alias of ["china", "global", "china"]) {
    const res = await response(await executor.execute(input(alias)));
    assert.equal(res.status, 200);
    assert.match(JSON.stringify(await res.json()), new RegExp(alias + "-test"));
  }
  assert.deepEqual(seen, [china, global, china]);
  assert.equal(readFileSync(join(global, "account-marker"), "utf8"), "global-test");
});
test("unknown or path-like profile fails closed before creating a native client", async () => {
  for (const alias of ["missing", "../china", "/tmp/china", "", null, { env: { HOME: "/tmp" } }]) {
    const seen: string[] = [];
    const res = await response(await createExecutor(seen).execute(input(alias)));
    assert.equal(res.status, 400);
    assert.deepEqual(seen, []);
    assert.doesNotMatch(await res.text(), new RegExp(base));
  }
});
test("no selected alias preserves legacy behavior", async () => {
  const seen: string[] = [];
  const res = await response(await createExecutor(seen).execute(input()));
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ["default"]);
});

test("runtime keys and environment contain only distinct operator-selected roots", () => {
  const a = resolveZcodeRuntimeProfile("china");
  const b = resolveZcodeRuntimeProfile("global");
  assert.notEqual(a?.runtimeKey, b?.runtimeKey);
  assert.deepEqual(a?.env, { ZCODE_DATA_BASE_DIR: china });
});
test("configuration rejects unknown env injection, relative paths, shared/default roots", () => {
  for (const config of [
    "{",
    JSON.stringify({ china: { path: china, env: { HOME: "/tmp" } } }),
    JSON.stringify({ china: "relative" }),
    JSON.stringify({ china, other: china }),
    JSON.stringify({ china: homedir() }),
    JSON.stringify({ china, other: join(china, "nested") }),
  ])
    assert.throws(() => resolveZcodeRuntimeProfile("china", config));
});
test("symlinked stores and alternate aliases cannot share another account", () => {
  const link = join(base, "linked");
  symlinkSync(china, link);
  assert.throws(() => resolveZcodeRuntimeProfile("china", JSON.stringify({ china, other: link })));
  const store = join(global, ".zcode");
  symlinkSync(china, store);
  try {
    assert.throws(() => resolveZcodeRuntimeProfile("global"));
  } finally {
    rmSync(store);
  }
});

test("real protocol subprocesses inherit isolated roots on every fresh connection", async () => {
  const executor = new ZcodeExecutor({
    command: process.execPath,
    args: [join(process.cwd(), "tests/fixtures/fake-zcode-app-server.mjs")],
  });
  for (const alias of ["china", "global", "china"]) {
    const request = input(alias);
    request.body.messages[0].content = "fixture-profile-account";
    const res = await response(await executor.execute(request));
    assert.equal(res.status, 200);
    assert.match(JSON.stringify(await res.json()), new RegExp(alias + "-test"));
  }
  assert.equal(readFileSync(join(global, "account-marker"), "utf8"), "global-test");
});
