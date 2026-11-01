import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve, sep } from "node:path";
import { z } from "zod";

const aliasSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const profilesSchema = z
  .record(aliasSchema, z.string().min(1))
  .refine((profiles) => Object.keys(profiles).length <= 32);

export interface ZcodeRuntimeProfile {
  /** Internal identity only. Never return filesystem locations to API callers. */
  runtimeKey: string;
  env: Pick<NodeJS.ProcessEnv, "ZCODE_DATA_BASE_DIR">;
}

/**
 * Aliases come from stored connection metadata; roots come only from operator
 * environment configuration. This does not create profiles or copy credentials.
 * Native desktop remote-attach provisioning must never target these roots.
 */
export function resolveZcodeRuntimeProfile(
  alias: unknown,
  configured = process.env.ZCODE_RUNTIME_PROFILES
): ZcodeRuntimeProfile | undefined {
  if (alias === undefined) return undefined;
  if (!aliasSchema.safeParse(alias).success) throw new Error("Invalid ZCode runtime profile alias");
  let profiles: Record<string, string>;
  try {
    profiles = profilesSchema.parse(JSON.parse(configured || "{}"));
  } catch {
    throw new Error("Invalid ZCode runtime profile configuration");
  }
  if (!Object.hasOwn(profiles, alias as string))
    throw new Error("ZCode runtime profile is not configured");

  const roots = new Map<string, string>();
  try {
    const defaultRoot = realpathSync(homedir());
    for (const [name, value] of Object.entries(profiles)) {
      if (!isAbsolute(value) || !statSync(value).isDirectory()) throw new Error();
      const root = realpathSync(value);
      // No alias may silently point at the default account or another alias.
      if (root === defaultRoot || root === sep) throw new Error();
      for (const suffix of [
        ".zcode",
        ".zcode/v2",
        ".zcode/v2/credentials.json",
        ".zcode/.zcode-credential-secret",
      ]) {
        const location = resolve(root, suffix);
        if (existsSync(location) && realpathSync(location) !== location) throw new Error();
      }
      for (const previous of roots.values()) {
        if (root === previous || root.startsWith(previous + sep) || previous.startsWith(root + sep))
          throw new Error();
      }
      roots.set(name, root);
    }
  } catch {
    throw new Error("ZCode runtime profiles require distinct existing isolated directories");
  }
  const root = roots.get(alias as string)!;
  return {
    runtimeKey: resolve(root, ".zcode", "v2"),
    env: { ZCODE_DATA_BASE_DIR: root },
  };
}
