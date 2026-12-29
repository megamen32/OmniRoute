import { getResolvedModelCapabilities } from "../../../src/lib/modelCapabilities";
import { deriveRequestCompatibilityRequirements } from "./comboStructure.ts";
import { evaluateContextLimit } from "./contextOverrideGate.ts";
import type { ComboLogger, ResolvedComboTarget } from "./types.ts";

const DEFAULT_OUTPUT_RESERVE = 8192;

export function filterTargetsByStrictRequestContext(
  targets: ResolvedComboTarget[],
  body: Record<string, unknown>,
  log: ComboLogger,
  outputLimitAdvisory: boolean
): { targets: ResolvedComboTarget[]; estimatedInputTokens: number } {
  const requirements = deriveRequestCompatibilityRequirements(body);
  const estimatedInputTokens = Math.ceil(requirements.estimatedInputTokens * 1.05);
  const outputReserve = requirements.requestedOutputTokens || DEFAULT_OUTPUT_RESERVE;
  const kept = targets.filter((target) => {
    const capabilities = getResolvedModelCapabilities({
      provider: target.providerId || target.provider || null,
      model: target.modelStr,
    });
    const reserve = outputLimitAdvisory && capabilities.maxOutputTokens
      ? Math.min(outputReserve, capabilities.maxOutputTokens)
      : outputReserve;
    const fits = evaluateContextLimit(
      capabilities,
      { estimatedInputTokens, requiredContextTokens: estimatedInputTokens + reserve },
      target.modelStr
    ) === true;
    if (!fits) log.info("COMBO", `Strict request-context gate skipped ${target.modelStr}`);
    return fits;
  });
  return { targets: kept, estimatedInputTokens };
}
