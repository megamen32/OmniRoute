import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { resolveDbHealthWorker } from "../../src/lib/db/healthCheckRunner.ts";

// A release runs from <release>/bin/omniroute.mjs and ships the integrity
// worker under <release>/dist/src/lib/db. The bundled runner has no usable
// module path of its own (the bundler rewrites it to the build directory), so
// without a release-layout candidate the startup integrity check aborts on
// every start with "Database health worker is missing".
test("the integrity worker is found in a release layout", () => {
  const dir = fs.mkdtempSync(path.join(process.cwd(), ".health-resolve-"));
  try {
    const release = path.join(dir, "release");
    fs.mkdirSync(path.join(release, "bin"), { recursive: true });
    fs.mkdirSync(path.join(release, "dist/src/lib/db"), { recursive: true });
    fs.writeFileSync(path.join(release, "bin/omniroute.mjs"), "// release entry\n");
    const worker = path.join(release, "dist/src/lib/db/healthCheckWorker.js");
    fs.writeFileSync(worker, "export default null;\n");

    const originalArgv = process.argv[1];
    process.argv[1] = path.join(release, "bin/omniroute.mjs");
    try {
      assert.equal(resolveDbHealthWorker().workerFile, worker);
    } finally {
      process.argv[1] = originalArgv;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
