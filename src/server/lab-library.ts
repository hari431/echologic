import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compileModel } from "../compiler/compile.js";
import { evidenceCaveatFor, type EvidenceCaveat } from "./evidence-caveats.js";

export type ModelSourceKind = "synthetic-reference" | "live-gemini" | "recovered-gemini";

export type LabModelSummary = {
  id: string;
  name: string;
  app: "shopping" | "booking" | "tip-calculator" | null;
  sourceKind: ModelSourceKind;
  extracted: boolean;
  label: string;
  path: string;
  modelId: string | null;
  compiledDigest: string | null;
  compiles: boolean;
  diagnostics: Array<{ severity?: string; code?: string; path: string; message: string }>;
  model: unknown;
  evidenceCaveat: EvidenceCaveat | null;
};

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

function readJson(path: string): unknown | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function summarizeModel(
  id: string,
  name: string,
  app: LabModelSummary["app"],
  sourceKind: ModelSourceKind,
  extracted: boolean,
  label: string,
  path: string,
): LabModelSummary | null {
  const model = readJson(path);
  if (model === null) return null;
  const compiled = compileModel(model);
  const modelId = (() => {
    const record = model as Record<string, unknown>;
    const source = record["source"];
    if (typeof source === "object" && source !== null) {
      const candidate = (source as Record<string, unknown>)["modelId"];
      if (typeof candidate === "string") return candidate;
    }
    return null;
  })();
  return {
    id,
    name,
    app,
    sourceKind,
    extracted,
    label,
    path,
    modelId,
    compiledDigest: compiled.ok ? compiled.digest : null,
    compiles: compiled.ok,
    diagnostics: compiled.diagnostics,
    model,
    evidenceCaveat: evidenceCaveatFor(path),
  };
}

export function listModels(): LabModelSummary[] {
  const root = process.cwd();
  const entries: Array<LabModelSummary | null> = [
    summarizeModel(
      "reference-shopping",
      "Shopper's Corner — synthetic reference model",
      "shopping",
      "synthetic-reference",
      false,
      "Offline synthetic reference (not Gemini output)",
      resolve(root, "fixtures/reference/shopping.model.json"),
    ),
    summarizeModel(
      "reference-booking",
      "Willow & Stone — synthetic reference model",
      "booking",
      "synthetic-reference",
      false,
      "Offline synthetic reference (not Gemini output)",
      resolve(root, "fixtures/reference/booking.model.json"),
    ),
    summarizeModel(
      "live-shopping-recovered",
      "Shopper's Corner — deterministically recovered Gemini model",
      "shopping",
      "recovered-gemini",
      true,
      "Deterministically recovered Gemini extraction: preserved request #12 response normalized offline via allowed alias and escape rules, with no new generation call",
      resolve(root, "fixtures/extract/shopping.live.json"),
    ),
    summarizeModel(
      "tip-calculator-extracted",
      "Tip Calculator — live Gemini extraction",
      "tip-calculator",
      "live-gemini",
      true,
      "Live Gemini extraction from third-party recordings",
      resolve(root, "fixtures/thirdparty/tip-calculator/extracted.model.json"),
    ),
  ];
  return entries.filter((entry): entry is LabModelSummary => entry !== null);
}

export function loadReports(): LabReports {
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
      label: "Mutation lab — synthetic reference demo models (not a Gemini accuracy claim, rerunnable in this session)",
      runnable: true,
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
  return listModels().find((entry) => entry.id === id) ?? null;
}
