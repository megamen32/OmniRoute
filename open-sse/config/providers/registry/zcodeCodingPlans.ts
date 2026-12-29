import type { RegistryEntry } from "../shared.ts";
import { GLM_REQUEST_DEFAULTS, GLM_SHARED_MODELS, GLM_TIMEOUT_MS } from "../shared.ts";

function codingPlanProvider(id: string, label: string, baseUrl: string): RegistryEntry {
  return {
    id,
    alias: id,
    name: label,
    format: "openai",
    executor: "glm",
    baseUrl,
    authType: "apikey",
    authHeader: "bearer",
    defaultContextLength: 200000,
    requestDefaults: GLM_REQUEST_DEFAULTS,
    timeoutMs: GLM_TIMEOUT_MS,
    models: [...GLM_SHARED_MODELS],
  };
}

const ZAI_CODING_PLAN_URL = "https://api.z.ai/api/coding/paas/v4/chat/completions";
const BIGMODEL_CODING_PLAN_URL = "https://open.bigmodel.cn/api/coding/paas/v4/chat/completions";

export const zaiStartProvider = codingPlanProvider("zai-start", "Z.ai Start", ZAI_CODING_PLAN_URL);
export const zaiIndividualProvider = codingPlanProvider(
  "zai-individual",
  "Z.ai Individual",
  ZAI_CODING_PLAN_URL
);
export const bigmodelStartProvider = codingPlanProvider(
  "bigmodel-start",
  "BigModel Start",
  BIGMODEL_CODING_PLAN_URL
);
export const bigmodelIndividualProvider = codingPlanProvider(
  "bigmodel-individual",
  "BigModel Individual",
  BIGMODEL_CODING_PLAN_URL
);
