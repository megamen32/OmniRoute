import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import {
  resolveInstalledZcodeRuntime,
  resolveZcodeBuildEnv,
} from "../../scripts/build/resolve-zcode-runtime.mjs";

const roots: string[] = [];

async function runtimeFixture() {
  const root = await mkdtemp(join(tmpdir(), "resolve-zcode-runtime-"));
  roots.push(root);
  const runtime = join(root, ".zcode", "server", "releases", "4.1.2", "runtime");
  await mkdir(runtime, { recursive: true });
  for (const file of ["node", "server-core.js", "zcode.cjs"])
    await writeFile(join(runtime, file), "fixture");
  await writeFile(
    join(root, ".zcode", "server", "current.json"),
    JSON.stringify({ releaseDir: join(root, ".zcode", "server", "releases", "4.1.2") })
  );
  return { root, runtime };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

test("resolves the active installed ZCode release", async () => {
  const { root, runtime } = await runtimeFixture();
  assert.equal(resolveInstalledZcodeRuntime({ homeDir: root }), runtime);
  assert.equal(resolveZcodeBuildEnv({ HOME: root }).ZCODE_NATIVE_RUNTIME, runtime);
});

test("repairs the literal undefined runtime value instead of building undefined/server-core.js", async () => {
  const { root, runtime } = await runtimeFixture();
  assert.equal(
    resolveZcodeBuildEnv({ HOME: root, ZCODE_NATIVE_RUNTIME: "undefined" }).ZCODE_NATIVE_RUNTIME,
    runtime
  );
});

test("fails clearly for an explicitly configured incomplete runtime", () => {
  assert.throws(
    () => resolveZcodeBuildEnv({ ZCODE_NATIVE_RUNTIME: "/missing/zcode-runtime" }),
    /ZCODE_NATIVE_RUNTIME does not contain/
  );
});
