export type UsageEntry = {
  requestId: string;
  purpose: string;
  model: string;
  startedAt: string;
  latencyMs: number;
  attempt: number;
  ok: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  errorCode?: string;
};

export type Diagnostic = { severity?: string; code?: string; path: string; message: string; transitionId?: string };

export type ExtractResponse = {
  status: string;
  requestId: string;
  code?: string;
  message?: string;
  model?: unknown;
  geminiModel?: string;
  compiledDigest?: string;
  diagnostics: Diagnostic[];
  repaired?: boolean;
  attempts: number;
  usage: UsageEntry[];
  budget: { limit: number; used: number; remaining: number };
  registration?: RegistrationSummary;
};

export type ModelCapabilityInfo = {
  verdict: "supported" | "expected" | "unverified" | "unsupported";
  summary: string;
};

export type ModelCatalogEntry = {
  id: string;
  label: string;
  classification: "experimentally-validated" | "compatible" | "unsupported" | "discovered";
  selectable: boolean;
  discovered: boolean;
  videoInput: ModelCapabilityInfo;
  structuredJson: ModelCapabilityInfo;
  summary: string;
  evidence: string[];
};

export type ModelCatalogResponse = {
  mode?: "local" | "public";
  defaultModel: string;
  models: ModelCatalogEntry[];
  discovered: Array<{ id: string; displayName?: string; classification: string; selectable: boolean }>;
  discovery: { status: "ok" | "unavailable"; fetchedAt?: string; count?: number; message?: string };
  quota: { known: false; note: string } | { known: true; source: string; limits: Array<{ model?: string; requestsPerDay: number; window: string }> };
};

export type BudgetResponse = {
  mode?: "local" | "public";
  budget: { limit: number; used: number; remaining: number };
  usage: UsageEntry[];
  geminiKeyConfigured: boolean;
  model?: string;
  promptVersion?: string;
};

export type ProvenanceKind = "synthetic-reference" | "live-gemini" | "recovered-gemini" | "offline-import";

export type EvidenceCaveat = {
  artifactPath: string;
  artifactKind: string;
  provenance: ProvenanceKind;
  recordingsListed: number;
  recordingsAttached: number;
  caveat: string;
};

export type ModelRegistrationMeta = {
  sourceKind: "live-gemini" | "offline-import";
  importedFrom?: string;
  registeredAt: string;
  extraction?: { requestId?: string; neutralLabel?: string; recordings?: Array<{ recordingId: string; durationMs: number }> };
};

export type ModelEntry = {
  id: string;
  name: string;
  app: string | null;
  sourceKind: ProvenanceKind;
  extracted: boolean;
  label: string;
  path: string;
  modelId: string | null;
  compiledDigest: string | null;
  sourceModelDigest?: string | null;
  compiles: boolean;
  diagnostics: Diagnostic[];
  model: ModelShape;
  evidenceCaveat?: EvidenceCaveat | null;
  origin?: "builtin" | "user";
  state?: "valid" | "invalid";
  storedAt?: string | null;
  registration?: ModelRegistrationMeta | null;
};

export type RegistrationSummary =
  | { status: "registered"; id: string }
  | { status: "duplicate"; id: string; existingId: string; message: string }
  | { status: "invalid-model"; message: string; diagnostics: Diagnostic[] }
  | { status: "conflict" | "store-corrupt"; message: string };

export type RegistryState = {
  storeDir: string;
  builtinCount: number;
  userCount: number;
  invalid: Array<{ id: string; name: string; message: string; origin: "builtin" | "user" }>;
  manifestError: string | null;
};

export type ImportResponse = {
  ok: boolean;
  status: string;
  id?: string;
  existingId?: string;
  entryId?: string;
  message?: string;
  diagnostics?: Diagnostic[];
};

export type ModelShape = {
  source: { neutralLabel: string; modelId: string; recordings: Array<{ recordingId: string; durationMs: number }> };
  initialScreen: string;
  screens: Array<{ id: string; title: string; kind: string; elements: unknown[] }>;
  actions: Array<{ id: string; screenId: string; kind: string; label: string }>;
  variables: Array<{ name: string; type: string; initial: unknown; domain?: unknown }>;
  derived: Array<{ name: string; expr: string; unit?: string }>;
  transitions: Array<{
    id: string;
    from: string;
    actionId: string;
    guards: string[];
    to: string;
    effects: unknown[];
    message: { kind: string; text: string } | null;
    messagePersists?: boolean;
    evidence?: { recordingId: string; tStartMs: number; tEndMs: number } | null;
    status?: string;
  }>;
  unsupported: unknown[];
  branchHypotheses: unknown[];
  meta: { extractedAt: string; geminiModel: string; promptVersion: string };
};

export type ConformanceReport = {
  app: string;
  modelId: string;
  compiledDigest: string;
  sourceModelDigest: string;
  promptVersion: string;
  tiers: Record<string, TierMetrics>;
  overall: TierMetrics;
  ledger: { confirmed: string[]; refuted: string[]; unexplored: string[]; unsupported: string[] };
  alignment: { resolved: number; ambiguous: unknown[]; missing: unknown[] };
  refutations: Array<{ scenarioId: string; stepIndex: number; transitionId: string | null; field: string; expected: unknown; actual: unknown }>;
  reportDigest: string;
};

export type TierMetrics = {
  scenarios: number;
  steps: number;
  comparedSteps: number;
  screenMatched: number;
  messageCompared: number;
  messageMatched: number;
  valuesChecked: number;
  valuesMatched: number;
  stepPerfect: number;
  stepPerfectScenarios: number;
  nonAnswers: Record<string, number>;
};

export type ConformanceEntry = {
  source: string;
  kind: ProvenanceKind;
  extracted: boolean;
  label: string;
  report: ConformanceReport;
  evidenceCaveat?: EvidenceCaveat | null;
};

export type MutationResult = {
  id: string;
  app: string;
  category: string;
  title: string;
  file: string;
  probes: string[];
  mutationDigest: string;
  originalDigest: string;
  singleOccurrenceCheck: boolean;
  modelAgreement: { agrees: boolean; aligned: boolean; stepPerfect: boolean; comparedSteps: number; totalSteps: number; refutations: number };
  liveMutantFailures: number;
  mutantObservableOnProbes: boolean;
  detected: boolean;
  status: string;
};

export type MutationReport = {
  generatedBy: string;
  methodology: string;
  totals: { mutations: number; detected: number; missed: number; inconclusive: number; invalid?: number };
  detectionRate: number;
  results: MutationResult[];
  reportDigest: string;
};

export type MutationEntry = {
  source: string;
  kind: ProvenanceKind;
  extracted: boolean;
  label: string;
  runnable: boolean;
  report: MutationReport;
  evidenceCaveat?: EvidenceCaveat | null;
};

export type EvidenceSummary = {
  modelId: string;
  savedAt: string;
  profileId: string;
  scenarioCount: number;
  tiers: Record<string, number>;
  bundleDigest: string;
};

export type FreshVerificationResponse =
  | {
      ok: true;
      fresh: true;
      executedAt: string;
      modelId: string;
      model: { name: string; sourceKind: ProvenanceKind; extracted: boolean; compiledDigest: string | null };
      evidence: EvidenceSummary;
      warnings: string[];
      report: ConformanceReport;
    }
  | {
      ok: false;
      error: string;
      message?: string;
      issues?: Array<{ path: string; message: string }>;
      diagnostics?: Diagnostic[];
    };

export type CurrentVerificationEvidence = {
  source: string;
  label: string;
  report: ConformanceReport;
  evaluation: import("./evidence").AcceptedEvaluation | null;
  freshSource: string | null;
  freshMatchesAccepted: boolean | null;
};

export type CurrentMutationEvidence = {
  source: string;
  kind: ProvenanceKind;
  extracted: boolean;
  label: string;
  report: MutationReport;
};

export type CurrentEvidence = {
  acceptedVerification: CurrentVerificationEvidence | null;
  freshMutations: CurrentMutationEvidence[];
};

export type LibraryResponse = {
  mode?: "local" | "public";
  models: ModelEntry[];
  reports: {
    conformance: ConformanceEntry[];
    mutations: MutationEntry[];
  };
  demoApps: Array<{ id: string; name: string; href: string; note: string }>;
  scenarios: Record<string, Record<string, string[]>>;
  registry?: RegistryState;
  verificationEvidence?: EvidenceSummary[];
  currentEvidence?: CurrentEvidence;
};

export type TraceStep = {
  index: number;
  actionId: string;
  outcome: string;
  transitionId: string | null;
  fromScreen: string;
  toScreen: string;
  message: string | null;
  state: { screen: string; message: string | null };
  values: Record<string, unknown>;
  derived: Record<string, unknown>;
};

export type SimulationResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  result?: {
    modelId: string;
    compiledDigest: string;
    scriptDigest: string;
    outcome: string;
    steps: TraceStep[];
    traceDigest: string;
    finalState: { screen: string; message: string | null; values: Record<string, unknown>; derived: Record<string, unknown> };
  };
};

export type ComparisonStep = {
  index: number;
  stepKey: string | null;
  actionId: string | null;
  transitionId: string | null;
  outcome: string | null;
  predictedScreen: string | null;
  predictedMessage: string | null;
  predictedDerived: Record<string, unknown>;
  observedStep: { screen?: string; step?: string; message: { text: string } | null; summary?: Record<string, unknown> } | null;
  screenMatched: boolean | null;
  messageMatched: boolean | null;
};

export type ComparisonResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  tier?: string;
  comparison?: {
    scenarioId: string;
    compiledDigest: string;
    alignment: { resolved: number; missing: unknown[]; ambiguous: unknown[] };
    steps: ComparisonStep[];
    observed: unknown[];
  };
};
