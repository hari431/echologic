import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  defaultModelRegistry,
  type LabModelSummary,
  type ModelSourceKind,
  type RegistryInvalidEntry,
} from "../registry/model-registry.js";
import { evidenceCaveatFor, type EvidenceCaveat } from "./evidence-caveats.js";
import type { AccessScope } from "./access-scope.js";
import type { OperatingMode } from "./operating-mode.js";

export type { LabModelSummary, ModelSourceKind } from "../registry/model-registry.js";

export type LabReportEntry = {
  source: string;
  kind: ModelSourceKind;
  extracted: boolean;
  label: string;
  report: unknown;
  evidenceCaveat: EvidenceCaveat | null;
};

export type LabMutationEntry = LabReportEntry & { runnable: boolean };

export type LabReports = {
  conformance: LabReportEntry[];
  mutations: LabMutationEntry[];
};

export type DemoApp = { id: string; name: string; href: string; note: string };

export type CurrentEvidence = {
  acceptedVerification: {
    source: string;
    label: string;
    report: unknown;
    evaluation: unknown | null;
    freshSource: string | null;
    freshMatchesAccepted: boolean | null;
  } | null;
  freshMutations: Array<{
    source: string;
    kind: ModelSourceKind;
    extracted: boolean;
    label: string;
    report: unknown;
  }>;
};

export type LabRegistryState = {
  storeDir: string;
  builtinCount: number;
  userCount: number;
  invalid: RegistryInvalidEntry[];
  manifestError: string | null;
};

function readJson(path: string): unknown | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/**
 * Models come from the manifest-backed registry: the committed reference catalog plus the
 * gitignored runtime store. No application-specific model list lives in source code.
 */
export function listModels(): LabModelSummary[] {
  return defaultModelRegistry().list().models;
}

export function listModelsForScope(scope: AccessScope): LabModelSummary[] {
  return defaultModelRegistry(scope.registryStoreDir === undefined ? {} : { storeDir: scope.registryStoreDir }).list().models;
}

export function loadRegistryState(scope?: AccessScope): LabRegistryState {
  const listing = defaultModelRegistry(scope?.registryStoreDir === undefined ? {} : { storeDir: scope.registryStoreDir }).list();
  return {
    storeDir: listing.storeDir,
    builtinCount: listing.builtinCount,
    userCount: listing.userCount,
    invalid: listing.invalid,
    manifestError: listing.manifestError,
  };
}

export function loadReports(mode: OperatingMode = "local"): LabReports {
  const root = process.cwd();
  const conformance: LabReports["conformance"] = [];
  for (const app of ["shopping", "booking"]) {
    const source = `reports/reference-${app}.verify.json`;
    const report = readJson(resolve(root, source));
    if (report !== null) {
      conformance.push({
        source,
        kind: "synthetic-reference",
        extracted: false,
        label: "Synthetic reference model — offline conformance (not Gemini accuracy)",
        report,
        evidenceCaveat: evidenceCaveatFor(resolve(root, source)),
      });
    }
  }
  const liveShoppingReport = readJson(resolve(root, "reports/live/shopping.verify.json"));
  if (liveShoppingReport !== null) {
    conformance.push({
      source: "reports/live/shopping.verify.json",
      kind: "recovered-gemini",
      extracted: true,
      label: "Deterministically recovered Gemini model — shopping conformance (offline normalization of request #12)",
      report: liveShoppingReport,
      evidenceCaveat: evidenceCaveatFor(resolve(root, "reports/live/shopping.verify.json")),
    });
  }
  const liveReport = readJson(resolve(root, "reports/tip-calculator.verify.json"));
  if (liveReport !== null) {
    conformance.push({
      source: "reports/tip-calculator.verify.json",
      kind: "live-gemini",
      extracted: true,
      label: "Live Gemini extracted model — third-party conformance",
      report: liveReport,
      evidenceCaveat: evidenceCaveatFor(resolve(root, "reports/tip-calculator.verify.json")),
    });
  }
  const mutations: LabMutationEntry[] = [];
  const syntheticMutations = readJson(resolve(root, "reports/mutations.verify.json"));
  if (syntheticMutations !== null) {
    mutations.push({
      source: "reports/mutations.verify.json",
      kind: "synthetic-reference",
      extracted: false,
      label:
        mode === "local"
          ? "Mutation lab — synthetic reference demo models (not a Gemini accuracy claim, rerunnable in this session)"
          : "Mutation lab — synthetic reference demo models (historical report; mutation execution is disabled in public mode)",
      runnable: mode === "local",
      report: syntheticMutations,
      evidenceCaveat: evidenceCaveatFor(resolve(root, "reports/mutations.verify.json")),
    });
  }
  const shoppingMutations = readJson(resolve(root, "reports/mutations.shopping-live.json"));
  if (shoppingMutations !== null) {
    mutations.push({
      source: "reports/mutations.shopping-live.json",
      kind: "recovered-gemini",
      extracted: true,
      label: "Mutation lab — deterministically recovered Gemini shopping model (historical evidence)",
      runnable: false,
      report: shoppingMutations,
      evidenceCaveat: evidenceCaveatFor(resolve(root, "reports/mutations.shopping-live.json")),
    });
  }
  const tipMutations = readJson(resolve(root, "reports/tip-calculator.mutations.json"));
  if (tipMutations !== null) {
    mutations.push({
      source: "reports/tip-calculator.mutations.json",
      kind: "live-gemini",
      extracted: true,
      label: "Mutation lab — live Gemini tip-calculator model (third-party, historical evidence)",
      runnable: false,
      report: tipMutations,
      evidenceCaveat: evidenceCaveatFor(resolve(root, "reports/tip-calculator.mutations.json")),
    });
  }
  return { conformance, mutations };
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function isVerificationReport(value: unknown): boolean {
  const record = recordOf(value);
  return (
    record !== null &&
    typeof record["reportDigest"] === "string" &&
    recordOf(record["overall"]) !== null &&
    recordOf(record["ledger"]) !== null &&
    recordOf(record["tiers"]) !== null
  );
}

function isMutationReport(value: unknown): boolean {
  const record = recordOf(value);
  return (
    record !== null &&
    typeof record["reportDigest"] === "string" &&
    recordOf(record["totals"]) !== null &&
    Array.isArray(record["results"])
  );
}

/**
 * Independently accepted benchmark and fresh mutation evidence produced after the historical
 * reports. These are kept separate from `loadReports()` so historical committed artifacts and
 * current re-run evidence are never silently mixed.
 */
export function loadCurrentEvidence(root: string = process.cwd()): CurrentEvidence {
  const acceptedSource = "reports/el-03-r09/application-c-compact.verify.json";
  const acceptedReport = readJson(resolve(root, acceptedSource));
  const acceptedUsable = isVerificationReport(acceptedReport) ? acceptedReport : null;
  const evaluationRaw = readJson(resolve(root, "reports/el-03-r09/evaluation.json"));
  const evaluation = recordOf(evaluationRaw) !== null ? evaluationRaw : null;
  const freshSource = "reports/el-qa-04/application-c-compact.verify.json";
  const freshReport = readJson(resolve(root, freshSource));
  const acceptedDigest = recordOf(acceptedUsable)?.["reportDigest"];
  const freshDigest = recordOf(freshReport)?.["reportDigest"];
  const freshMatchesAccepted =
    typeof acceptedDigest === "string" && typeof freshDigest === "string" ? acceptedDigest === freshDigest : null;
  const acceptedVerification =
    acceptedUsable === null
      ? null
      : {
          source: acceptedSource,
          label:
            "Accepted tip-calculator benchmark — EL-03-R09 verification (current evidence, not the historical R08 report)",
          report: acceptedUsable,
          evaluation,
          freshSource: typeof freshDigest === "string" ? freshSource : null,
          freshMatchesAccepted,
        };
  const freshMutations: CurrentEvidence["freshMutations"] = [];
  const tipMutations = readJson(resolve(root, "reports/el-qa-04/tip-calculator.compact.mutations.json"));
  if (isMutationReport(tipMutations)) {
    freshMutations.push({
      source: "reports/el-qa-04/tip-calculator.compact.mutations.json",
      kind: "live-gemini",
      extracted: true,
      label:
        "Fresh tip-calculator mutation run — current candidate (EL-QA-04), separate from the historical reports below",
      report: tipMutations,
    });
  }
  const labMutations = readJson(resolve(root, "reports/el-qa-04/mutations.verify.json"));
  if (isMutationReport(labMutations)) {
    freshMutations.push({
      source: "reports/el-qa-04/mutations.verify.json",
      kind: "synthetic-reference",
      extracted: false,
      label:
        "Fresh synthetic lab mutation run — current candidate (EL-QA-04), separate from the historical reports below",
      report: labMutations,
    });
  }
  return { acceptedVerification, freshMutations };
}

export function listDemoApps(): DemoApp[] {
  return [
    { id: "shopping", name: "Shopper's Corner checkout", href: "/lab/shopping/index.html", note: "Frozen lab app used by the EL-02 scenarios" },
    { id: "booking", name: "Willow & Stone booking wizard", href: "/lab/booking/index.html", note: "Frozen lab app used by the EL-02 scenarios" },
  ];
}

export function listScenarios(): Record<string, Record<string, string[]>> {
  const root = process.cwd();
  const out: Record<string, Record<string, string[]>> = {};
  for (const app of ["shopping", "booking"]) {
    out[app] = {};
    for (const tier of ["recording", "heldout", "unseen", "boundary"]) {
      const parsed = readJson(resolve(root, `fixtures/lab/scenarios/${app}.${tier}.json`)) as { scenarios?: Array<{ id?: string }> } | null;
      out[app][tier] = (parsed?.scenarios ?? []).map((scenario) => scenario.id).filter((id): id is string => typeof id === "string");
    }
  }
  return out;
}

export function findModel(id: string): LabModelSummary | null {
  return defaultModelRegistry().find(id);
}

/**
 * Resolves a model inside an explicit access scope. In public mode the registry is rooted at the
 * caller's session directory, so built-in reference models are visible while other sessions'
 * imported or extracted models are neither readable nor enumerable.
 */
export function findModelForScope(id: string, scope: AccessScope): LabModelSummary | null {
  return defaultModelRegistry(scope.registryStoreDir === undefined ? {} : { storeDir: scope.registryStoreDir }).find(id);
}
