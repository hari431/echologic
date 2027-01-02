import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compileModel } from "../src/compiler/compile.js";
import type { CompiledModel } from "../src/model/compiled.js";
import {
  buildRepresentativeRuns,
  type ActionAliasProfile,
  type FrozenExpectedFile,
  type FrozenScenarioFile,
  type RepresentativeCase,
  type RepresentativeRun,
} from "../src/verify/representative.js";

const ROOT = process.cwd();
const readJson = <T>(relativePath: string): T =>
  JSON.parse(readFileSync(resolve(ROOT, relativePath), "utf8")) as T;

const modelSource = readJson<unknown>("reports/el-03-r08/tip-calculator.compact.model.json");
const compiled = compileModel(modelSource);
if (!compiled.ok) throw new Error("R08 model must compile");
const compiledModel: CompiledModel = compiled.compiled;
const scenarios = readJson<FrozenScenarioFile>("fixtures/thirdparty/tip-calculator/scenarios.json");
const expected = readJson<FrozenExpectedFile>("fixtures/thirdparty/tip-calculator/expected.json");
const profile = readJson<ActionAliasProfile>("fixtures/verify/profiles/tip-calculator.json");

const CASES: RepresentativeCase[] = [
  { name: "bill-100-default-15", scenarioId: "tp-rec-01", stepIndex: 0 },
  { name: "bill-80-tip-20-split-3", scenarioId: "tp-rec-02", stepIndex: 3 },
  { name: "bill-50-preset-10-split-4", scenarioId: "tp-rec-03", stepIndex: 4 },
  { name: "bill-40-tip-15-then-12.5", scenarioId: "tp-held-04", stepIndex: 2 },
];

const build = (
  overrides: {
    scenarios?: FrozenScenarioFile;
    expected?: FrozenExpectedFile;
    cases?: RepresentativeCase[];
  } = {},
): RepresentativeRun[] =>
  buildRepresentativeRuns({
    compiledModel,
    scenarios: overrides.scenarios ?? structuredClone(scenarios),
    expected: overrides.expected ?? structuredClone(expected),
    profile,
    cases: overrides.cases ?? CASES,
  });

const checkFor = (run: RepresentativeRun, field: string) => {
  const check = run.checks.find((entry) => entry.field === field);
  if (check === undefined) throw new Error(`missing check ${field}`);
  return check;
};

describe("EL-QA-01 representative benchmark runs", () => {
  it("matches the frozen tp-rec-02 scenario state instead of the old bill-90 simulation", () => {
    const run = build().find((entry) => entry.scenarioId === "tp-rec-02");
    expect(run).toBeDefined();
    if (run === undefined) return;
    expect(run.status).toBe("matched");
    expect(run.stepIndex).toBe(3);
    expect(run.frozenActionSequence.map((step) => [step.action, step.value, step.actionId])).toEqual([
      ["setBill", "80", "act_input_bill"],
      ["setTip", "20", "act_input_tip_pct"],
      ["clickSplit", null, "act_toggle_split"],
      ["clickPeoplePlus", null, "act_click_people_plus"],
    ]);
    expect(run.predictedValues).toMatchObject({ bill_amount: 80, tip_pct: 20, num_people: 3, is_split: true });
    expect(run.predictedDerived).toMatchObject({ tip_cents: 1600, total_cents: 9600, per_person_cents: 3200 });
    expect(run.expectedSummary).toMatchObject({ bill: 80, tipPercent: 20, people: 3, tipCents: 1600, totalCents: 9600 });
    expect(checkFor(run, "tipCents")).toMatchObject({ expected: 1600, actual: 1600, matched: true, status: "matched" });
    expect(checkFor(run, "totalCents")).toMatchObject({ expected: 9600, actual: 9600, matched: true, status: "matched" });
    expect(checkFor(run, "perPersonCents")).toMatchObject({ expected: 3200, actual: 3200, matched: true, status: "matched" });
    expect(checkFor(run, "bill")).toMatchObject({ expected: 80, actual: 80, unit: "base", matched: true });
    expect(checkFor(run, "tipPercent")).toMatchObject({ expected: 20, actual: 20, unit: "base", matched: true });
    expect(checkFor(run, "people")).toMatchObject({ expected: 3, actual: 3, matched: true });
    expect(checkFor(run, "splitting")).toMatchObject({ expected: true, actual: true, matched: true });
    expect(run.checks.every((check) => check.status === "matched")).toBe(true);
  });

  it("matches the frozen tp-held-04 scenario state instead of the old bill-64.5 simulation", () => {
    const run = build().find((entry) => entry.scenarioId === "tp-held-04");
    expect(run).toBeDefined();
    if (run === undefined) return;
    expect(run.status).toBe("matched");
    expect(run.stepIndex).toBe(2);
    expect(run.frozenActionSequence.map((step) => [step.action, step.value, step.actionId])).toEqual([
      ["setBill", "40", "act_input_bill"],
      ["clickPreset", "15", "act_click_preset_15"],
      ["setTip", "12.5", "act_input_tip_pct"],
    ]);
    expect(run.predictedValues).toMatchObject({ bill_amount: 40, tip_pct: 12.5, num_people: 2, is_split: false });
    expect(run.predictedDerived).toMatchObject({ tip_cents: 500, total_cents: 4500, per_person_cents: 0 });
    expect(run.expectedSummary).toMatchObject({ bill: 40, tipPercent: 12.5, people: 2, tipCents: 500, totalCents: 4500 });
    expect(checkFor(run, "tipCents")).toMatchObject({ expected: 500, actual: 500, matched: true, status: "matched" });
    expect(checkFor(run, "totalCents")).toMatchObject({ expected: 4500, actual: 4500, matched: true, status: "matched" });
    expect(checkFor(run, "bill")).toMatchObject({ expected: 40, actual: 40, matched: true });
    expect(checkFor(run, "tipPercent")).toMatchObject({ expected: 12.5, actual: 12.5, matched: true });
    expect(checkFor(run, "perPersonCents")).toMatchObject({ expected: null, actual: 0, comparable: false, matched: null, status: "not-applicable" });
    expect(run.allComparableMatched).toBe(true);
  });

  it("keeps the unaffected representative examples matched against frozen scenarios", () => {
    const runs = build();
    expect(runs).toHaveLength(4);
    for (const run of runs) {
      expect(run.status).toBe("matched");
      expect(run.allComparableMatched).toBe(true);
      expect(run.outcome).toBe("ok");
      expect(run.checks.some((check) => check.status === "mismatch")).toBe(false);
    }
    const rec01 = runs.find((entry) => entry.scenarioId === "tp-rec-01");
    expect(rec01?.predictedDerived).toMatchObject({ tip_cents: 1500, total_cents: 11500 });
    const rec03 = runs.find((entry) => entry.scenarioId === "tp-rec-03");
    expect(rec03?.predictedDerived).toMatchObject({ tip_cents: 500, total_cents: 5500, per_person_cents: 1375 });
    expect(checkFor(rec03 as RepresentativeRun, "people")).toMatchObject({ expected: 4, actual: 4, matched: true });
  });

  it("reports mismatches and missing expected or actual fields explicitly", () => {
    const tampered = structuredClone(expected);
    const step = tampered.scenarios["tp-rec-02"]?.steps[3];
    if (step === undefined) throw new Error("tp-rec-02 step 3 missing");
    step.summary.tipCents = 1610;
    delete step.summary.people;
    const run = build({ expected: tampered, cases: [CASES[1] as RepresentativeCase] })[0] as RepresentativeRun;
    expect(run.status).toBe("mismatch");
    expect(run.allComparableMatched).toBe(false);
    expect(checkFor(run, "tipCents")).toMatchObject({ expected: 1610, actual: 1600, matched: false, status: "mismatch" });
    expect(checkFor(run, "people")).toMatchObject({ comparable: false, matched: null, status: "missing-expected" });
  });

  it("rejects scenario-step mismatches instead of comparing unrelated states", () => {
    const shortened = structuredClone(expected);
    shortened.scenarios["tp-rec-02"]?.steps.pop();
    expect(() => build({ expected: shortened, cases: [CASES[1] as RepresentativeCase] })).toThrow(/scenario-step mismatch/);
    expect(() =>
      build({ cases: [{ name: "out-of-range", scenarioId: "tp-rec-02", stepIndex: 99 }] }),
    ).toThrow(/scenario-step mismatch/);
    expect(() => build({ cases: [{ name: "missing", scenarioId: "tp-missing", stepIndex: 0 }] })).toThrow(
      /frozen scenario "tp-missing" was not found/,
    );
  });

  it("is deterministic and matches the committed supplementary evaluation report", () => {
    const first = build();
    const second = build();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    const report = readJson<{ representativeDerivedRuns: RepresentativeRun[] }>("reports/el-03-r09/evaluation.json");
    expect(first).toEqual(report.representativeDerivedRuns);
  });
});
