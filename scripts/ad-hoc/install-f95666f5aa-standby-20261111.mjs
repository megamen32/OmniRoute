// One-shot: install the already verified server-44 archive on the isolated local standby.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { discoverAdmin } from "./patch-zcode-timeout-artifact-20261110.mjs";

const root = "/home/roomhacker/agents-projects/omniroute-zcode";
const standby = "/home/roomhacker/.omniroute-standby/pkg";
const lock = "/home/roomhacker/.local/state/omniroute-deploy.lock";
const candidate = "f95666f5aadf5b129275af8e35df793633f6d644";
const build = candidate.slice(0, 10);
const archive = "00dfd094fcb04f420c5667ac7421df4ec3a7ca5992035034454a30a1774da4e6";
const source = join(root, ".build/release-candidates", build, "dist");
const expected = "25ee4727ac007cd8cd0ad986e346dd9c89e7809f6a3b7c1b37af6a3772e96783";
const unit = "omniroute@20130.service";
const primaryUnit = "omniroute@20128.service";
const shared = "/home/roomhacker/.omniroute";
const lifecycleRoot = "/home/roomhacker/.omniroute-standby/cli-state";
const lifecycleTemplate =
  "/home/roomhacker/ServersAdministartion/templates/server100-omniroute-opencode/standby-lifecycle-isolation.conf";
const lifecycleDropIn =
  "/etc/systemd/system/omniroute@20130.service.d/zz-lifecycle-isolation-20261111.conf";
const read = (path) => readFileSync(path, "utf8").trim();
const run = (command, args) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const control = (verb) => run("sudo", ["-n", "systemctl", verb, unit]);
const pid = (service = unit) =>
  Number(run("systemctl", ["show", service, "-p", "MainPID", "--value"]));
const stopped = () => pid() === 0 && !run("ss", ["-H", "-ltn", "sport", "=", ":20130"]);
const pkg = (id) =>
  readFileSync(`/proc/${id}/environ`, "utf8")
    .split("\0")
    .find((s) => s.startsWith("OMNIROUTE_PKG="))
    ?.slice(14);
const inode = (id, rel) =>
  run("sudo", ["-n", "stat", "-Lc", "%d:%i", `/proc/${id}/root/home/roomhacker/.omniroute/${rel}`]);
const isReady = async (port, path = "readyz") => {
  try {
    return (
      (await fetch(`http://127.0.0.1:${port}/${path}`, { signal: AbortSignal.timeout(3000) }))
        .status === 200
    );
  } catch {
    return false;
  }
};
async function waitReady() {
  const deadline = Date.now() + 480_000;
  do {
    if (await isReady(20130)) return;
    if (run("systemctl", ["show", unit, "-p", "ActiveState", "--value"]) === "failed") break;
    await delay(2000);
  } while (Date.now() < deadline);
  throw new Error("Standby did not become ready");
}

assert.equal(hostname(), "roomhacker-server-100");
assert.equal(process.cwd(), root);
const lockInode = String(statSync(lock).ino);
assert(
  read("/proc/locks")
    .split("\n")
    .some((line) => {
      const f = line.trim().split(/\s+/);
      return (
        f[1] === "FLOCK" &&
        f[3] === "WRITE" &&
        f[4] === String(process.pid) &&
        f[5]?.split(":").at(-1) === lockInode
      );
    }),
  "Canonical deploy lock not held"
);
assert.equal(run("git", ["rev-parse", "origin/main"]), candidate);
assert.equal(read(join(source, "BUILD_SHA")), build);
assert(statSync(join(source, "server.js")).size > 0);
assert(read(join(source, ".build/next/BUILD_ID")));
assert.equal(
  digest(join(source, "server.js")),
  "973c0174971e46d6e86038391c2a55fe41277154f26e8609f2573b187e8fbead"
);
const originalTarget = readlinkSync(join(standby, "dist"));
const originalPid = pid();
const assertBefore = () => {
  assert(originalPid > 0 && pid() === originalPid);
  assert.equal(pkg(originalPid), standby);
  assert.equal(readlinkSync(join(standby, "dist")), originalTarget);
  assert.equal(read(join(standby, "dist/BUILD_SHA")), "30bae46b37");
  assert.equal(digest(join(standby, "dist/RUNTIME_PATCHES.json")), expected);
};
assertBefore();
const nextTarget = "snapshots/" + build;
const path = join(standby, nextTarget);
if (!existsSync(path)) {
  mkdirSync(path, { mode: 0o700 });
  run("cp", ["-a", "--reflink=auto", source + "/.", path]);
}
run("diff", ["-qr", "--no-dereference", source, path]);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const proofPath = `/home/roomhacker/.local/state/omniroute-standby-${build}-${stamp}.json`;
const receipt = join(
  root,
  "_tasks/research/2026-11-10-zcode-timeouts",
  `full-release-standby-${build}-${stamp}.json`
);
const result = {
  source: candidate,
  archiveSha256: archive,
  nextBuildId: read(join(source, ".build/next/BUILD_ID")),
  old: { pid: originalPid, target: originalTarget, manifestSha256: expected },
  nextTarget,
  startedAt: new Date().toISOString(),
};
const save = () => {
  const tmp = receipt + ".tmp";
  writeFileSync(tmp, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, receipt);
};
const adminInfo = discoverAdmin();
const { runReleaseAdmin } = await import(pathToFileURL(adminInfo.cli).href);
const owner = {
  hostId: hostname(),
  harness: "codex",
  nativeSessionId: process.env.CODEX_THREAD_ID,
};
assert(owner.nativeSessionId);
const admin = (request, proofOut) =>
  runReleaseAdmin({
    ledger: adminInfo.ledger,
    authorityHost: hostname(),
    request,
    ...(proofOut ? { proofOut } : {}),
  });
const setTarget = (target) => {
  const tmp = join(standby, "dist.switch-" + stamp);
  symlinkSync(target, tmp);
  renameSync(tmp, join(standby, "dist"));
};
let proof,
  touched = false;
try {
  const acquired = await admin(
    { action: "acquire", cwd: root, owner, ttlSeconds: 1800 },
    proofPath
  );
  assert.equal(acquired.acquired, true, "Project release lease unavailable");
  proof = JSON.parse(read(proofPath));
  result.releaseFence = proof.fence;
  assert(await isReady(20128), "Primary not ready");
  const primaryPid = pid(primaryUnit);
  const listeningPid = (port) =>
    Number(run("ss", ["-H", "-ltnp", "sport", "=", ":" + port]).match(/pid=(\d+)/)?.[1]);
  const hasOwner = (processId, service) =>
    Number.isInteger(processId) &&
    processId > 1 &&
    read(`/proc/${processId}/cgroup`).endsWith(`/system-omniroute.slice/${service}`);
  const primaryServer = listeningPid(20128);
  const primarySupervisor = Number(read(join(shared, "supervisor/.pid")));
  assert(hasOwner(primaryServer, primaryUnit));
  assert(hasOwner(primarySupervisor, primaryUnit));
  const legacyStopSafe = () => {
    const sharedServer = Number(read(join(shared, "server/.pid")));
    assert.equal(
      sharedServer,
      listeningPid(20130),
      "Legacy shared PID does not point to the stopping standby"
    );
    assert(hasOwner(sharedServer, unit));
    for (const name of ["mitm", "tunnel/cloudflared", "tunnel/tailscale"])
      assert(
        !existsSync(join(shared, name, ".pid")),
        "Shared auxiliary lifecycle PID must be left alone"
      );
  };
  legacyStopSafe();
  const check = await admin({
    action: "check",
    cwd: root,
    owner,
    token: proof.token,
    fence: proof.fence,
  });
  assert.equal(check.fence, proof.fence);
  assert.equal(check.project, proof.project);
  assert.deepEqual(check.owner, owner);
  assertBefore();
  for (const name of ["server", "supervisor"])
    mkdirSync(join(lifecycleRoot, name), { recursive: true, mode: 0o700 });
  if (existsSync(lifecycleDropIn))
    assert.equal(digest(lifecycleDropIn), digest(lifecycleTemplate), "Lifecycle drop-in drifted");
  else run("sudo", ["-n", "install", "-m", "0644", lifecycleTemplate, lifecycleDropIn]);
  run("sudo", ["-n", "systemctl", "daemon-reload"]);
  result.lifecycleConfigSha256 = digest(lifecycleDropIn);
  save();
  assertBefore();
  legacyStopSafe();
  assert.equal(pid(primaryUnit), primaryPid);
  assert.equal(listeningPid(20128), primaryServer);
  touched = true;
  control("stop");
  assert(stopped(), "Standby stop not confirmed");
  for (const [name, processId] of [
    ["server", primaryServer],
    ["supervisor", primarySupervisor],
  ]) {
    const pidFile = join(shared, name, ".pid");
    assert(hasOwner(processId, primaryUnit), "The primary lifecycle process changed");
    if (!existsSync(pidFile))
      writeFileSync(pidFile, String(processId), { flag: "wx", mode: 0o600 });
    assert.equal(Number(read(pidFile)), processId, "Primary lifecycle marker changed unexpectedly");
  }
  assert(await isReady(20128), "Primary must remain ready after the legacy standby stops");
  setTarget(nextTarget);
  control("start");
  console.log(JSON.stringify({ phase: "standby-started", pid: pid(), build }));
  await waitReady();
  const now = pid();
  assert(now > 0 && now !== originalPid);
  assert.equal(pkg(now), standby);
  assert.equal(readlinkSync(join(standby, "dist")), nextTarget);
  assert.equal(read(join(standby, "dist/BUILD_SHA")), build);
  assert(await isReady(20130, "api/health"));
  const main = pid(primaryUnit);
  assert.equal(main, primaryPid);
  assert(main > 0 && (await isReady(20128)));
  assert.equal(listeningPid(20128), primaryServer);
  assert.equal(inode(main, "storage.sqlite"), inode(now, "storage.sqlite"));
  assert.notEqual(inode(main, "zcode-native"), inode(now, "zcode-native"));
  for (const name of ["server", "supervisor"]) {
    assert.notEqual(inode(main, name), inode(now, name));
    assert(hasOwner(Number(read(join(lifecycleRoot, name, ".pid"))), unit));
  }
  Object.assign(result, {
    installed: true,
    pid: now,
    primaryPid: main,
    sameDb: true,
    distinctNative: true,
    distinctLifecycle: true,
  });
} catch (error) {
  result.failure = {
    type: error.name,
    step: error.status ? "command" : "gate",
    message: !proof
      ? "lease or precondition"
      : error.status
        ? `status=${error.status}`
        : error.message.slice(0, 300),
  };
  process.exitCode = 1;
  if (touched) {
    try {
      const actual = readlinkSync(join(standby, "dist"));
      assert([originalTarget, nextTarget].includes(actual));
      if (actual === nextTarget) {
        control("stop");
        assert(stopped());
        setTarget(originalTarget);
      }
      control("start");
      await waitReady();
      assert.equal(digest(join(standby, "dist/RUNTIME_PATCHES.json")), expected);
      result.rolledBack = true;
    } catch (failure) {
      result.rollbackFailure = { type: failure.name, status: failure.status };
    }
  }
} finally {
  if (proof) {
    try {
      const released = await admin({
        action: "release",
        cwd: root,
        owner,
        token: proof.token,
        fence: proof.fence,
      });
      assert.equal(released.released, true);
      result.leaseReleased = true;
      unlinkSync(proofPath);
    } catch {
      result.leaseReleased = false;
      process.exitCode = 1;
    }
  }
  result.finishedAt = new Date().toISOString();
  save();
  console.log(JSON.stringify({ ...result, receipt }));
}
