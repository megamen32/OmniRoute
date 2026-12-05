import { existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const ZCODE_RUNTIME_FILES = ["node", "server-core.js", "zcode.cjs"];

function hasRequiredFiles(root) {
  return (
    typeof root === "string" &&
    ZCODE_RUNTIME_FILES.every((file) => existsSync(path.join(root, file)))
  );
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function releaseRuntimeCandidates(serverRoot) {
  const current = readJson(path.join(serverRoot, "current.json"));
  const candidates = [];
  if (current?.releaseDir) candidates.push(path.join(current.releaseDir, "runtime"));

  const releasesRoot = path.join(serverRoot, "releases");
  try {
    for (const release of readdirSync(releasesRoot).sort().reverse()) {
      candidates.push(path.join(releasesRoot, release, "runtime"));
    }
  } catch {
    // ZCode is optional. The build remains valid when it is not installed.
  }
  return candidates;
}

export function resolveInstalledZcodeRuntime({ homeDir = os.homedir(), serverRoot } = {}) {
  const root = serverRoot || path.join(homeDir, ".zcode", "server");
  return releaseRuntimeCandidates(root).find(hasRequiredFiles) || null;
}

export function resolveZcodeBuildEnv(baseEnv = process.env, options = {}) {
  const configured = baseEnv.ZCODE_NATIVE_RUNTIME?.trim();
  if (configured && configured !== "undefined" && configured !== "null") {
    if (!hasRequiredFiles(configured)) {
      throw new Error(
        `ZCODE_NATIVE_RUNTIME does not contain ${ZCODE_RUNTIME_FILES.join(", ")}: ${configured}`
      );
    }
    return { ...baseEnv, ZCODE_NATIVE_RUNTIME: configured };
  }

  const runtime = resolveInstalledZcodeRuntime({
    homeDir: baseEnv.HOME || baseEnv.USERPROFILE,
    ...options,
  });
  if (!runtime) {
    const nextEnv = { ...baseEnv };
    delete nextEnv.ZCODE_NATIVE_RUNTIME;
    return nextEnv;
  }
  return { ...baseEnv, ZCODE_NATIVE_RUNTIME: runtime };
}
