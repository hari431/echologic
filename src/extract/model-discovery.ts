import type { DiscoveredModelInfo } from "./model-catalog.js";

type GeminiSdkModule = typeof import("@google/genai");

export type ModelDiscoveryResult =
  | { ok: true; models: DiscoveredModelInfo[]; fetchedAt: string }
  | { ok: false; code: string; message: string; fetchedAt: string };

export const MODEL_DISCOVERY_TIMEOUT_MS = 15_000;
export const MODEL_DISCOVERY_MAX_MODELS = 1000;

function normalizeModel(model: {
  name?: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}): DiscoveredModelInfo | null {
  if (typeof model.name !== "string") return null;
  const id = model.name.replace(/^models\//, "").trim();
  if (id === "") return null;
  return {
    id,
    ...(typeof model.displayName === "string" ? { displayName: model.displayName } : {}),
    ...(typeof model.description === "string" ? { description: model.description } : {}),
    ...(typeof model.inputTokenLimit === "number" ? { inputTokenLimit: model.inputTokenLimit } : {}),
    ...(typeof model.outputTokenLimit === "number" ? { outputTokenLimit: model.outputTokenLimit } : {}),
  };
}

function redact(message: string, apiKey: string): string {
  return apiKey.length >= 8 ? message.split(apiKey).join("[REDACTED_KEY]") : message;
}

/**
 * Lists Gemini models through the official @google/genai SDK. This is a metadata request only:
 * it never calls generateContent and never consumes the generation budget.
 */
export async function discoverGeminiModels(
  apiKey: string,
  deps: { importSdk?: () => Promise<GeminiSdkModule>; now?: () => Date } = {},
): Promise<ModelDiscoveryResult> {
  const now = deps.now ?? (() => new Date());
  const fetchedAt = now().toISOString();
  if (apiKey.trim() === "") {
    return { ok: false, code: "GEMINI_API_KEY_MISSING", message: "GEMINI_API_KEY is not configured on the server.", fetchedAt };
  }
  const importSdk = deps.importSdk ?? ((): Promise<GeminiSdkModule> => import("@google/genai"));
  try {
    const { GoogleGenAI } = await importSdk();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { retryOptions: { attempts: 1 }, timeout: MODEL_DISCOVERY_TIMEOUT_MS },
    });
    const pager = await ai.models.list({ config: { pageSize: MODEL_DISCOVERY_MAX_MODELS } });
    const seen = new Set<string>();
    const models: DiscoveredModelInfo[] = [];
    for await (const model of pager) {
      const normalized = normalizeModel(model);
      if (normalized === null || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      models.push(normalized);
      if (models.length >= MODEL_DISCOVERY_MAX_MODELS) break;
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return { ok: true, models, fetchedAt };
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : String(error), apiKey);
    return { ok: false, code: "GEMINI_MODEL_DISCOVERY_FAILED", message, fetchedAt };
  }
}
