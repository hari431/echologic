import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { digestOf, type JsonValue } from "../model/canonical.js";
import { isSafeModelId } from "../registry/model-registry.js";
import {
  VERIFICATION_TIERS,
  parseScenarioEvidenceBundle,
  type BundleParseResult,
  type ScenarioEvidenceBundle,
} from "./contracts.js";

export type EvidenceStoreOptions = {
  dir?: string;
};

export type StoredEvidence = {
  schemaVersion: 1;
  modelId: string;
  savedAt: string;
  bundleDigest: string;
  bundle: ScenarioEvidenceBundle;
};

export type EvidenceSummary = {
  modelId: string;
  savedAt: string;
  profileId: string;
  scenarioCount: number;
  tiers: Record<string, number>;
  bundleDigest: string;
};

export class EvidenceStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceStoreError";
  }
}

export function defaultEvidenceDir(rootDir: string = process.cwd()): string {
  const configured = process.env["ECHOLOGIC_EVIDENCE_STORE"];
  if (typeof configured === "string" && configured.trim() !== "") return resolve(configured);
  return resolve(rootDir, "data/verification-evidence");
}

function evidenceFile(dir: string, modelId: string): string {
  if (!isSafeModelId(modelId)) throw new EvidenceStoreError("model id is not a safe identifier");
  const path = resolve(dir, `${modelId}.json`);
  if (!path.startsWith(resolve(dir) + sep)) throw new EvidenceStoreError("evidence path escapes the store");
  return path;
}

function atomicWrite(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, path);
  } catch (error) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // Best effort cleanup; the caller reports the failed write.
    }
    throw error;
  }
}

function summarize(modelId: string, stored: StoredEvidence): EvidenceSummary {
  const tiers: Record<string, number> = {};
  let scenarioCount = 0;
  for (const tier of VERIFICATION_TIERS) {
    const count = stored.bundle.scenarios[tier].length;
    tiers[tier] = count;
    scenarioCount += count;
  }
  return { modelId, savedAt: stored.savedAt, profileId: stored.bundle.profile.profileId, scenarioCount, tiers, bundleDigest: stored.bundleDigest };
}

function toBundleInput(bundle: ScenarioEvidenceBundle): unknown {
  const scenarios: Record<string, unknown[]> = {};
  for (const tier of VERIFICATION_TIERS) {
    scenarios[tier] = bundle.scenarios[tier].map((scenario) => ({
      id: scenario.id,
      ...(scenario.title === undefined ? {} : { title: scenario.title }),
      steps: scenario.steps.map((step) => ({
        action: step.action,
        ...(step.label === undefined ? {} : { label: step.label }),
        ...(step.actionId === undefined ? {} : { actionId: step.actionId }),
        params: step.params,
        ...(step.value === undefined ? {} : { value: step.value }),
      })),
    }));
  }
  return {
    schemaVersion: 1,
    profile: bundle.profile,
    scenarios,
    expected: {
      recording: bundle.expected.recording,
      heldout: bundle.expected.heldout,
      unseen: bundle.expected.unseen,
      boundary: bundle.expected.boundary,
    },
  };
}

function parseStored(value: unknown, expectedModelId: string): StoredEvidence | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record["schemaVersion"] !== 1 || typeof record["modelId"] !== "string" || typeof record["savedAt"] !== "string") return null;
  if (record["modelId"] !== expectedModelId) return null;
  const storedDigest = record["bundleDigest"];
  if (typeof storedDigest !== "string") return null;
  let computedDigest: string;
  try {
    computedDigest = digestOf(record["bundle"] as JsonValue);
  } catch {
    return null;
  }
  if (computedDigest !== storedDigest) return null;
  const candidate = record["bundle"] as Partial<ScenarioEvidenceBundle> | null;
  if (candidate === null || typeof candidate !== "object" || candidate.schemaVersion !== 1 || candidate.profile === undefined) return null;
  const expected = candidate.expected;
  const scenarios = candidate.scenarios;
  if (expected === undefined || scenarios === undefined) return null;
  const rawBundle = {
    schemaVersion: 1,
    profile: candidate.profile,
    scenarios: {
      recording: scenarios.recording ?? [],
      heldout: scenarios.heldout ?? [],
      unseen: scenarios.unseen ?? [],
      boundary: scenarios.boundary ?? [],
    },
    expected,
  };
  const firstParse = parseScenarioEvidenceBundle(toBundleInput(rawBundle as unknown as ScenarioEvidenceBundle));
  if (!firstParse.ok) return null;
  const parsed = firstParse;
  return { schemaVersion: 1, modelId: record["modelId"], savedAt: record["savedAt"], bundleDigest: storedDigest, bundle: parsed.bundle };
}

export type SaveEvidenceResult =
  | { ok: true; stored: StoredEvidence; warnings: string[]; summary: EvidenceSummary }
  | { ok: false; issues: Array<{ path: string; message: string }> };

/** Validates and persists scenario evidence for a registered model (one bundle per model). */
export function saveEvidence(modelId: string, bundleInput: unknown, options: EvidenceStoreOptions = {}): SaveEvidenceResult {
  if (!isSafeModelId(modelId)) return { ok: false, issues: [{ path: "modelId", message: "model id is not a safe identifier" }] };
  const parsed: BundleParseResult = parseScenarioEvidenceBundle(bundleInput);
  if (!parsed.ok) return parsed;
  const dir = options.dir ?? defaultEvidenceDir();
  const savedAt = new Date().toISOString();
  const stored: StoredEvidence = {
    schemaVersion: 1,
    modelId,
    savedAt,
    bundleDigest: digestOf(parsed.bundle as unknown as JsonValue),
    bundle: parsed.bundle,
  };
  atomicWrite(evidenceFile(dir, modelId), `${JSON.stringify(stored, null, 2)}\n`);
  return { ok: true, stored, warnings: parsed.warnings, summary: summarize(modelId, stored) };
}

export type LoadEvidenceResult =
  | { ok: true; stored: StoredEvidence; summary: EvidenceSummary }
  | { ok: false; reason: "missing" | "corrupt"; message: string };

export function loadEvidence(modelId: string, options: EvidenceStoreOptions = {}): LoadEvidenceResult {
  if (!isSafeModelId(modelId)) return { ok: false, reason: "missing", message: "model id is not a safe identifier" };
  const dir = options.dir ?? defaultEvidenceDir();
  const path = evidenceFile(dir, modelId);
  if (!existsSync(path)) return { ok: false, reason: "missing", message: "no scenario evidence has been imported for this model" };
  try {
    const stored = parseStored(JSON.parse(readFileSync(path, "utf8")) as unknown, modelId);
    if (stored === null) return { ok: false, reason: "corrupt", message: "stored scenario evidence failed validation" };
    return { ok: true, stored, summary: summarize(modelId, stored) };
  } catch (error) {
    return { ok: false, reason: "corrupt", message: `stored scenario evidence could not be read: ${error instanceof Error ? error.message : "parse error"}` };
  }
}

/** Lists evidence summaries for the given registered model ids, ignoring corrupt or unsafe files. */
export function listEvidenceSummaries(modelIds: string[] = [], options: EvidenceStoreOptions = {}): EvidenceSummary[] {
  const dir = options.dir ?? defaultEvidenceDir();
  if (!existsSync(dir)) return [];
  const allowed = modelIds.length > 0 ? new Set(modelIds) : null;
  const out: EvidenceSummary[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const modelId = name.slice(0, -".json".length);
    if (!isSafeModelId(modelId)) continue;
    if (allowed !== null && !allowed.has(modelId)) continue;
    const loaded = loadEvidence(modelId, options);
    if (loaded.ok) out.push(loaded.summary);
  }
  return out.sort((a, b) => a.modelId.localeCompare(b.modelId));
}
