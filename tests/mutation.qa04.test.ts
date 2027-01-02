import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyTextMutation, classifyMutation, mutationDetectionRate } from "../src/verify/mutation.js";
import { REPO_ROOT } from "./helpers.js";

type TipMutationSpec = {
  mutations: Array<{
    id: string;
    app: string;
    category: string;
    title: string;
    file: string;
    find: string;
    replace: string;
    probes: Array<{ scenarioId: string; steps: number }>;
  }>;
};

type MutationReport = {
  totals: { mutations: number; detected: number; missed: number; inconclusive: number };
  detectionRate: number;
  results: Array<{
    id: string;
    singleOccurrenceCheck: boolean;
    modelAgreement: { agrees: boolean };
    mutantObservableOnProbes: boolean;
    detected: boolean;
    status: string;
  }>;
};

const readJson = <T>(path: string): T => JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8")) as T;
const tipSpec = readJson<TipMutationSpec>("fixtures/thirdparty/tip-calculator/mutations.json");
const historicalTip = readJson<MutationReport>("reports/el-03-r09/tip-calculator.compact.mutations.json");

describe("EL-QA-04 mutation integrity", () => {
  it("classifies detected, missed, inconclusive and invalid outcomes deterministically", () => {
    expect(classifyMutation({ applicable: true, modelAgrees: true, mutantObservable: true })).toBe("detected");
    expect(classifyMutation({ applicable: true, modelAgrees: true, mutantObservable: false })).toBe("missed");
    expect(classifyMutation({ applicable: true, modelAgrees: false, mutantObservable: true })).toBe("inconclusive");
    expect(classifyMutation({ applicable: false, modelAgrees: true, mutantObservable: true })).toBe("invalid");
  });

  it("uses every mutation, including inconclusive cases, in the detection denominator", () => {
    expect(mutationDetectionRate(5, 6)).toBe(0.8333);
    expect(mutationDetectionRate(0, 8)).toBe(0);
    expect(mutationDetectionRate(0, 0)).toBeNull();
    expect(historicalTip.totals).toMatchObject({ mutations: 6, detected: 5, missed: 0, inconclusive: 1 });
    expect(historicalTip.detectionRate).toBe(mutationDetectionRate(historicalTip.totals.detected, historicalTip.totals.mutations));
  });

  it("validates every tip mutation as a single genuine one-line change", () => {
    expect(tipSpec.mutations).toHaveLength(6);
    for (const mutation of tipSpec.mutations) {
      const original = readFileSync(resolve(REPO_ROOT, `thirdparty/${mutation.app}/${mutation.file}`), "utf8");
      const occurrences = original.split(mutation.find).length - 1;
      expect(occurrences, mutation.id).toBe(1);
      expect(mutation.find, mutation.id).not.toBe(mutation.replace);
      const applied = applyTextMutation(original, mutation.find, mutation.replace);
      expect(applied.ok, mutation.id).toBe(true);
      if (applied.ok) {
        expect(applied.text).not.toBe(original);
        expect(applied.text).toContain(mutation.replace);
      }
    }
  });

  it("rejects invalid text mutations and never modifies the source text", () => {
    const original = "const value = 1; const value = 2;";
    expect(applyTextMutation(original, "", "x")).toEqual({ ok: false, reason: "not-found" });
    expect(applyTextMutation(original, "missing", "x")).toEqual({ ok: false, reason: "not-found" });
    expect(applyTextMutation(original, "value", "x")).toEqual({ ok: false, reason: "ambiguous" });
    expect(applyTextMutation(original, "const value = 1;", "const value = 1;")).toEqual({ ok: false, reason: "unchanged" });
    expect(applyTextMutation(original, "1; const", "3; const")).toEqual({ ok: true, text: "const value = 3; const value = 2;" });
    expect(original).toBe("const value = 1; const value = 2;");

    const file = resolve(REPO_ROOT, "thirdparty/tip-calculator/index.html");
    const before = readFileSync(file, "utf8");
    const first = tipSpec.mutations[0] as TipMutationSpec["mutations"][number];
    expect(applyTextMutation(before, first.find, first.replace).ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("classifies the historical tip mutation results consistently with the shared rules", () => {
    for (const result of historicalTip.results) {
      expect(result.status, result.id).toBe(
        classifyMutation({
          applicable: result.singleOccurrenceCheck,
          modelAgrees: result.modelAgreement.agrees,
          mutantObservable: result.mutantObservableOnProbes,
        }),
      );
      expect(result.detected, result.id).toBe(result.status === "detected");
    }
  });

  it("scores the lab mutation report with the same all-mutations denominator", () => {
    const report = readJson<MutationReport>("reports/mutations.verify.json");
    expect(report.detectionRate).toBe(mutationDetectionRate(report.totals.detected, report.totals.mutations));
    const source = readFileSync(resolve(REPO_ROOT, "tools/lab/mutate.mjs"), "utf8");
    expect(source).toContain("mutationDetectionRate(totals.detected, totals.mutations)");
    expect(source).not.toMatch(/detected\s*\/\s*\(totals\.detected/);
    expect(source).toContain('.split("\\n")[0]');
  });
});
