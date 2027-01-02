import { defaultModelRegistry, summarizeRegistration, type ModelRegistryOptions, type RegistrationSummary } from "../registry/model-registry.js";
import type { BehavioralModel } from "../model/schema.js";

export type RegistrableExtraction = {
  status: string;
  requestId: string;
  model?: BehavioralModel;
};

/**
 * Registers a successfully validated and compiled Gemini extraction in the runtime model store.
 * Failed or model-less extractions are never registered. Returns null when nothing was
 * registered so callers can pass the unchanged extraction response through.
 */
export function registerExtractedModel(
  result: RegistrableExtraction,
  neutralLabel: string,
  options: ModelRegistryOptions = {},
): RegistrationSummary | null {
  if (result.status !== "ok" || result.model === undefined) return null;
  const registration = defaultModelRegistry(options).register({
    model: result.model,
    provenance: "live-gemini",
    name: `${neutralLabel} — live Gemini extraction`,
    extraction: { requestId: result.requestId, neutralLabel, recordings: result.model.source.recordings },
  });
  return summarizeRegistration(registration);
}
