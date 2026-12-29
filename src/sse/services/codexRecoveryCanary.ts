import { getCodexModelScope } from "@omniroute/open-sse/config/codexQuotaScopes.ts";

type Connection = { id: string; providerSpecificData?: Record<string, unknown> | null };
type Lockout = { reason: string; lockedAt: string; remainingMs: number };
const lastCanaryAt = new Map<string, number>();
const INTERVAL_MS = 15 * 60_000;
const MAX_OBSERVATION_AGE_MS = 60 * 60_000;
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function windowHasRoom(state: Record<string, unknown>, window: "5h" | "7d"): boolean | null {
  const usage = state[`usage${window}`];
  const limit = state[`limit${window}`];
  if (usage === undefined && limit === undefined) return null;
  return typeof usage === "number" && Number.isFinite(usage) && usage >= 0 &&
    typeof limit === "number" && Number.isFinite(limit) && limit > usage;
}

export function claimCodexRecoveryCanary(
  connection: Connection,
  model: string,
  lock: Lockout | null | undefined,
  now = Date.now()
): boolean {
  if (!lock || lock.reason !== "quota_exhausted" || lock.remainingMs <= 0) return false;
  const scope = getCodexModelScope(model);
  const data = asRecord(connection.providerSpecificData);
  const state = asRecord(asRecord(data.codexQuotaStateByScope)[scope]);
  const observedAt = Date.parse(String(state.observedAt ?? ""));
  const lockedAt = Date.parse(lock.lockedAt);
  if (!Number.isFinite(lockedAt) || !Number.isFinite(observedAt) || observedAt <= lockedAt ||
      observedAt > now || now - observedAt > MAX_OBSERVATION_AGE_MS ||
      asRecord(data.codexExhaustedWindowByScope)[scope]) return false;
  if (windowHasRoom(state, "5h") !== true || windowHasRoom(state, "7d") === false) return false;
  const key = `${connection.id}:${scope}`;
  if (now - (lastCanaryAt.get(key) ?? -Infinity) < INTERVAL_MS) return false;
  if (lastCanaryAt.size > 2048) lastCanaryAt.delete(lastCanaryAt.keys().next().value!);
  lastCanaryAt.set(key, now);
  return true;
}
