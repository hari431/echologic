/**
 * Server-side Gemini model allowlist and capability assessment for EL-03 extraction.
 *
 * Only models listed here with `approved: true` may be used for an extraction request.
 * The catalog distinguishes four states:
 *   - experimentally-validated: this repository has a successful live extraction with the model;
 *   - compatible: approved generation model expected to accept video input and structured JSON,
 *     but not yet validated against the el03-extract-v4 contract;
 *   - discovered: returned by the Gemini models list but not assessed/approved for extraction;
 *   - unsupported: known not to satisfy the extraction contract (e.g. Live API models).
 */

export const DEFAULT_EXTRACTION_MODEL = "gemini-3.8-flash";

const MODEL_ID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;

export type CapabilityVerdict = "supported" | "expected" | "unverified" | "unsupported";

export type ModelCapability = {
  verdict: CapabilityVerdict;
  summary: string;
};

export type ModelAssessmentStatus = "experimentally-validated" | "compatible" | "unsupported";

export type ModelAssessment = {
  id: string;
  label: string;
  family: string;
  status: ModelAssessmentStatus;
  approved: boolean;
  videoInput: ModelCapability;
  structuredJson: ModelCapability;
  summary: string;
  evidence: string[];
};

export const EXTRACTION_MODEL_ASSESSMENTS: readonly ModelAssessment[] = [
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    family: "gemini-flash",
    status: "experimentally-validated",
    approved: true,
    videoInput: { verdict: "supported", summary: "Video fileData parts accepted by generateContent." },
    structuredJson: { verdict: "supported", summary: "responseMimeType application/json + responseJsonSchema validated." },
    summary: "Validated fallback baseline for the extraction contract.",
    evidence: [
      "EL-03-R02: successful live generateContent extractions recorded in data/extraction-usage.jsonl with video parts and responseJsonSchema.",
      "EL-03-R05 (HTTP 504 DEADLINE_EXCEEDED) and EL-03-R06 (HTTP 503 UNAVAILABLE) were provider capacity/deadline errors, not contract incompatibility.",
    ],
  },
  {
    id: "gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    family: "gemini-flash",
    status: "compatible",
    approved: true,
    videoInput: { verdict: "expected", summary: "Gemini Flash generation family; video input expected but not validated here." },
    structuredJson: { verdict: "expected", summary: "Structured JSON schema expected but not validated here." },
    summary: "Compatible candidate; requires a separately authorized live extraction before accuracy claims.",
    evidence: [
      "Listed as a Gemini generation model in the pinned @google/genai 3.12.0 SDK model union.",
      "No live extraction has been run against this model in this repository.",
    ],
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    family: "gemini-flash-lite",
    status: "compatible",
    approved: true,
    videoInput: { verdict: "expected", summary: "Flash Lite family; video input expected but not validated here." },
    structuredJson: { verdict: "expected", summary: "Structured JSON schema expected but not validated here." },
    summary: "Compatible lower-cost candidate; requires a separately authorized live extraction before accuracy claims.",
    evidence: [
      "Listed as a Gemini generation model in the pinned @google/genai 3.12.0 SDK model union.",
      "No live extraction has been run against this model in this repository.",
    ],
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    family: "gemini-4",
    status: "compatible",
    approved: true,
    videoInput: { verdict: "expected", summary: "Gemini 4 family; video input expected but not validated here." },
    structuredJson: { verdict: "expected", summary: "Structured JSON schema expected but not validated here." },
    summary: "Compatible candidate; requires a separately authorized live extraction before accuracy claims.",
    evidence: [
      "Listed as a Gemini generation model in the pinned @google/genai 3.12.0 SDK model union.",
      "No live extraction has been run against this model in this repository.",
    ],
  },
  {
    id: "gemini-helium",
    label: "Gemini Helium",
    family: "gemini-helium",
    status: "unsupported",
    approved: false,
    videoInput: { verdict: "unverified", summary: "No verified evidence of video input via generateContent." },
    structuredJson: { verdict: "unverified", summary: "No verified evidence of structured JSON output via generateContent." },
    summary: "Not approved for the extraction contract until video input and structured JSON are verified.",
    evidence: [
      "Listed as a Gemini model in the pinned @google/genai 3.12.0 SDK model union.",
      "No documented or observed generateContent video + responseJsonSchema behavior in this repository.",
    ],
  },
];

const LIVE_API_PATTERN = /(^|[-_.])(live|native-audio|realtime|bidi)([-_.]|$)/i;
const NON_EXTRACTION_PATTERN = /(^|[-_.])(tts|embedding|embed|imagen|veo|lyria|robotics|transcribe|computer-use)([-_.]|$)/i;

export function getModelAssessment(id: string): ModelAssessment | undefined {
  return EXTRACTION_MODEL_ASSESSMENTS.find((assessment) => assessment.id === id);
}

export function approvedModelAssessments(): ModelAssessment[] {
  return EXTRACTION_MODEL_ASSESSMENTS.filter((assessment) => assessment.approved);
}

export function approvedModelIds(): string[] {
  return approvedModelAssessments().map((assessment) => assessment.id);
}

export function isApprovedExtractionModel(id: string): boolean {
  return EXTRACTION_MODEL_ASSESSMENTS.some((assessment) => assessment.id === id && assessment.approved);
}

export function isLiveApiLikeModel(id: string): boolean {
  return LIVE_API_PATTERN.test(id);
}

export function isNonExtractionModel(id: string): boolean {
  return NON_EXTRACTION_PATTERN.test(id);
}

export type ModelSelection =
  | { ok: true; model: string; assessment: ModelAssessment }
  | { ok: false; code: "INVALID_MODEL_SELECTION" | "MODEL_NOT_ALLOWED"; message: string };

/**
 * Resolves the model for one extraction request. An explicit request must be on the server-side
 * allowlist; no silent fallback to another model is performed for an unsupported selection.
 */
export function resolveExtractionModel(requested: string | undefined, fallback: string = DEFAULT_EXTRACTION_MODEL): ModelSelection {
  const candidate = requested === undefined || requested.trim() === "" ? fallback.trim() : requested.trim();
  if (!MODEL_ID_PATTERN.test(candidate)) {
    return {
      ok: false,
      code: "INVALID_MODEL_SELECTION",
      message: "The selected Gemini model identifier is not valid.",
    };
  }
  const assessment = getModelAssessment(candidate);
  if (assessment === undefined || !assessment.approved) {
    const reason =
      isLiveApiLikeModel(candidate)
        ? "Live API models are not assumed to support the existing extraction contract."
        : assessment?.summary ?? "This model is not on the server-side extraction allowlist.";
    return {
      ok: false,
      code: "MODEL_NOT_ALLOWED",
      message: `${candidate} is not an approved extraction model. ${reason} Allowed models: ${approvedModelIds().join(", ")}.`,
    };
  }
  return { ok: true, model: candidate, assessment };
}

export type ModelClassification = "experimentally-validated" | "compatible" | "unsupported" | "discovered";

export type DiscoveredModelInfo = {
  id: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
};

export type CatalogModelEntry = {
  id: string;
  label: string;
  classification: ModelClassification;
  selectable: boolean;
  discovered: boolean;
  videoInput: ModelCapability;
  structuredJson: ModelCapability;
  summary: string;
  evidence: string[];
};

export type DiscoveredCatalogEntry = {
  id: string;
  displayName?: string;
  classification: ModelClassification;
  selectable: boolean;
};

export type VerifiedQuotaInfo =
  | { known: false; note: string }
  | { known: true; source: string; limits: Array<{ model?: string; requestsPerDay: number; window: string }> };

export type ModelCatalog = {
  defaultModel: string;
  models: CatalogModelEntry[];
  discovered: DiscoveredCatalogEntry[];
  discovery: {
    status: "ok" | "unavailable";
    fetchedAt?: string;
    count?: number;
    message?: string;
  };
  quota: VerifiedQuotaInfo;
};

export function classifyDiscoveredModel(id: string): ModelClassification {
  const assessment = getModelAssessment(id);
  if (assessment !== undefined) {
    if (!assessment.approved) return "unsupported";
    return assessment.status === "experimentally-validated" ? "experimentally-validated" : "compatible";
  }
  if (isLiveApiLikeModel(id) || isNonExtractionModel(id)) return "unsupported";
  return "discovered";
}

export function buildModelCatalog(
  discoveredModels: readonly DiscoveredModelInfo[] | null,
  options: {
    discoveryError?: string;
    fetchedAt?: string;
    defaultModel?: string;
    quota?: VerifiedQuotaInfo;
  } = {},
): ModelCatalog {
  const discoveredIds = new Set((discoveredModels ?? []).map((model) => model.id));
  const defaultCandidate = options.defaultModel ?? DEFAULT_EXTRACTION_MODEL;
  const defaultModel = isApprovedExtractionModel(defaultCandidate) ? defaultCandidate : DEFAULT_EXTRACTION_MODEL;
  const models: CatalogModelEntry[] = EXTRACTION_MODEL_ASSESSMENTS.map((assessment) => ({
    id: assessment.id,
    label: assessment.label,
    classification: !assessment.approved
      ? "unsupported"
      : assessment.status === "experimentally-validated"
        ? "experimentally-validated"
        : "compatible",
    selectable: assessment.approved,
    discovered: discoveredIds.has(assessment.id),
    videoInput: assessment.videoInput,
    structuredJson: assessment.structuredJson,
    summary: assessment.summary,
    evidence: [...assessment.evidence],
  }));
  const discovered: DiscoveredCatalogEntry[] = (discoveredModels ?? [])
    .map((model) => {
      const classification = classifyDiscoveredModel(model.id);
      return {
        id: model.id,
        ...(model.displayName === undefined ? {} : { displayName: model.displayName }),
        classification,
        selectable: isApprovedExtractionModel(model.id),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const discovery: ModelCatalog["discovery"] =
    discoveredModels === null
      ? { status: "unavailable", ...(options.discoveryError === undefined ? {} : { message: options.discoveryError }) }
      : {
          status: "ok",
          ...(options.fetchedAt === undefined ? {} : { fetchedAt: options.fetchedAt }),
          count: discoveredModels.length,
        };
  return {
    defaultModel,
    models,
    discovered,
    discovery,
    quota: options.quota ?? unverifiedQuotaInfo(),
  };
}

export function unverifiedQuotaInfo(): VerifiedQuotaInfo {
  return {
    known: false,
    note: "No verified per-model Gemini quota configuration is available; quota limits are not displayed and historical peak usage is never shown as remaining quota.",
  };
}

/**
 * Quota limits are displayed only when an operator supplies verified configuration in
 * GEMINI_VERIFIED_QUOTA_JSON: a JSON array of { model?, requestsPerDay, window, verifiedFrom }.
 * Unparseable or incomplete configuration yields no displayed quota.
 */
export function quotaInfoFromConfig(env: NodeJS.ProcessEnv = process.env): VerifiedQuotaInfo {
  const raw = env["GEMINI_VERIFIED_QUOTA_JSON"]?.trim();
  if (raw === undefined || raw === "") return unverifiedQuotaInfo();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return unverifiedQuotaInfo();
    const limits: Array<{ model?: string; requestsPerDay: number; window: string }> = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) return unverifiedQuotaInfo();
      const record = item as Record<string, unknown>;
      const requestsPerDay = record["requestsPerDay"];
      const window = record["window"];
      const verifiedFrom = record["verifiedFrom"];
      const model = record["model"];
      if (typeof requestsPerDay !== "number" || !Number.isInteger(requestsPerDay) || requestsPerDay <= 0) return unverifiedQuotaInfo();
      if (typeof window !== "string" || window.trim() === "") return unverifiedQuotaInfo();
      if (typeof verifiedFrom !== "string" || verifiedFrom.trim() === "") return unverifiedQuotaInfo();
      if (model !== undefined && (typeof model !== "string" || !isApprovedExtractionModel(model))) return unverifiedQuotaInfo();
      limits.push({
        ...(model === undefined ? {} : { model }),
        requestsPerDay,
        window: window.trim(),
      });
    }
    return { known: true, source: "GEMINI_VERIFIED_QUOTA_JSON", limits };
  } catch {
    return unverifiedQuotaInfo();
  }
}
