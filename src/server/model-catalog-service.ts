import { EXTRACTION_LIMITS } from "../extract/limits.js";
import { buildModelCatalog, quotaInfoFromConfig, type ModelCatalog } from "../extract/model-catalog.js";
import { discoverGeminiModels, type ModelDiscoveryResult } from "../extract/model-discovery.js";

export const MODEL_DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;

type CacheEntry = { discovery: ModelDiscoveryResult & { ok: true }; expiresAt: number };

let cache: CacheEntry | null = null;

/** Test/ops seam: clear the in-memory discovery cache. */
export function resetModelDiscoveryCache(): void {
  cache = null;
}

export type ModelCatalogOptions = {
  apiKey?: string;
  now?: () => Date;
  forceRefresh?: boolean;
  discover?: typeof discoverGeminiModels;
  env?: NodeJS.ProcessEnv;
};

/**
 * Returns the approved model catalog merged with live SDK discovery. Discovery is a metadata
 * request only (no generation call, no budget reservation) and is cached so repeated UI loads do
 * not re-query the provider. Discovery failure still returns the approved allowlist.
 */
export async function getModelCatalog(options: ModelCatalogOptions = {}): Promise<ModelCatalog> {
  const now = options.now ?? (() => new Date());
  const env = options.env ?? process.env;
  const apiKey = options.apiKey ?? env["GEMINI_API_KEY"] ?? "";
  const discover = options.discover ?? discoverGeminiModels;
  const nowMs = now().getTime();
  let discovery: ModelDiscoveryResult;
  if (cache !== null && cache.expiresAt > nowMs && options.forceRefresh !== true) {
    discovery = cache.discovery;
  } else {
    discovery = await discover(apiKey);
    if (discovery.ok) {
      cache = { discovery, expiresAt: nowMs + MODEL_DISCOVERY_CACHE_TTL_MS };
    }
  }
  return buildModelCatalog(discovery.ok ? discovery.models : null, {
    ...(discovery.ok ? { fetchedAt: discovery.fetchedAt } : { discoveryError: discovery.message }),
    defaultModel: EXTRACTION_LIMITS.model,
    quota: quotaInfoFromConfig(env),
  });
}
