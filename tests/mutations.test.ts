import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";

type MutationSpec = {
  mutations: Array<{
    id: string;
    app: "shopping" | "booking";
    category: string;
    file: string;
    find: string;
    replace: string;
    probes: string[];
  }>;
};

const spec = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/mutations/mutations.json"), "utf8")) as MutationSpec;

function scenarioIds(): Set<string> {
  const ids = new Set<string>();
  for (const app of ["shopping", "booking"]) {
    for (const tier of ["recording", "heldout", "unseen", "boundary"]) {
      const parsed = JSON.parse(readFileSync(resolve(REPO_ROOT, `fixtures/lab/scenarios/${app}.${tier}.json`), "utf8")) as {
        scenarios: Array<{ id: string }>;
      };
      for (const scenario of parsed.scenarios) ids.add(scenario.id);
    }
  }
  return ids;
}

describe("EL-06 mutation specification", () => {
  it("defines at least twelve unique, meaningful mutants across both applications", () => {
    expect(spec.mutations.length).toBeGreaterThanOrEqual(12);
    const ids = spec.mutations.map((mutation) => mutation.id);
    expect(new Set(ids).size).toBe(ids.length);
    const apps = new Set(spec.mutations.map((mutation) => mutation.app));
    expect([...apps].sort()).toEqual(["booking", "shopping"]);
    const categories = new Set(spec.mutations.map((mutation) => mutation.category));
    for (const category of ["discount", "discount-cap", "shipping", "shipping-threshold", "tax", "surcharge", "input-validation", "navigation", "message-persistence"]) {
      expect(categories, category).toContain(category);
    }
  });

  it("applies exactly one occurrence per mutant and never edits the original application", () => {
    for (const mutation of spec.mutations) {
      const original = readFileSync(resolve(REPO_ROOT, `public/lab/${mutation.app}/${mutation.file}`), "utf8");
      const occurrences = original.split(mutation.find).length - 1;
      expect(occurrences, `${mutation.id} find`).toBe(1);
      expect(original.includes(mutation.replace), `${mutation.id} replace must differ from original`).toBe(false);
    }
  });

  it("uses only frozen scenarios as probes and never probes held-out answers with new expectations", () => {
    const ids = scenarioIds();
    for (const mutation of spec.mutations) {
      expect(mutation.probes.length, mutation.id).toBeGreaterThan(0);
      for (const probe of mutation.probes) expect(ids.has(probe), `${mutation.id} probe ${probe}`).toBe(true);
    }
  });

  it("labels the mutation report honestly when a reference model is used", () => {
    const reportPath = resolve(REPO_ROOT, "reports/mutations.verify.json");
    if (!existsSync(reportPath)) return;
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
      totals: { mutations: number; detected: number; missed: number; inconclusive: number };
      models: Record<string, { extracted: boolean; geminiModel: string }>;
      results: Array<{ status: string; detected: boolean; modelAgreement: { agrees: boolean } }>;
      reportDigest: string;
    };
    expect(report.totals.mutations).toBe(spec.mutations.length);
    expect(report.totals.detected + report.totals.missed + report.totals.inconclusive).toBe(report.totals.mutations);
    expect(report.reportDigest).toMatch(/^[0-9a-f]{64}$/);
    for (const result of report.results) {
      if (result.detected) {
        expect(result.status).toBe("detected");
        expect(result.modelAgreement.agrees).toBe(true);
      }
      if (!result.modelAgreement.agrees) expect(result.status).toBe("inconclusive");
    }
    for (const label of Object.values(report.models)) {
      if (label.geminiModel === "offline-synthetic-reference") {
        expect(label.extracted).toBe(false);
      }
    }
  });
});
