/**
 * EL-03-R09 — recompute independent benchmarks for the frozen R08 model using the R09
 * verification engine (v2). Reads the R09 verification and mutation reports, plus the
 * unchanged R08 verification report, and writes a comparison report. No model content,
 * oracle answer or historical report is modified.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileModel } from "../../dist/compiler/compile.js";
import { simulate } from "../../dist/simulator/simulate.js";
import { normalizedIdentifier, unitOfPath } from "../../dist/verify/generic.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const read = (path) => JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
const verify = read("reports/el-03-r09/application-c-compact.verify.json");
const r08Verify = read("reports/el-03-r08/application-c-compact.verify.json");
const mutations = read("reports/el-03-r09/tip-calculator.compact.mutations.json");
const model = read("reports/el-03-r08/tip-calculator.compact.model.json");
const profile = read("fixtures/verify/profiles/tip-calculator.json");
const expectedFile = read("fixtures/thirdparty/tip-calculator/expected.json");
const scenarioFile = read("fixtures/thirdparty/tip-calculator/scenarios.json");

const overall = verify.overall;
const metricsOf = (o) => ({
  fullScenarioAccuracy: { perfect: o.stepPerfectScenarios, scenarios: o.scenarios, rate: o.scenarios === 0 ? null : Number((o.stepPerfectScenarios / o.scenarios).toFixed(4)) },
  allAuthoredStepAccuracy: { stepPerfect: o.stepPerfect, steps: o.steps, rate: o.steps === 0 ? null : Number((o.stepPerfect / o.steps).toFixed(4)) },
  comparedStepAccuracy: { stepPerfect: o.stepPerfect, comparedSteps: o.comparedSteps, rate: o.comparedSteps === 0 ? null : Number((o.stepPerfect / o.comparedSteps).toFixed(4)) },
  comparisonCoverage: { comparedSteps: o.comparedSteps, steps: o.steps, rate: o.steps === 0 ? null : Number((o.comparedSteps / o.steps).toFixed(4)) },
});

const compiled = compileModel(model);
if (!compiled.ok) throw new Error("R08 model must compile");
const actions = compiled.compiled.actions;
const normLabel = (action) => normalizedIdentifier(action.label ?? "");
const hasLabel = (phrase) => actions.some((a) => normLabel(a).includes(phrase));
const scenarioKeys = new Set();
for (const list of Object.values(scenarioFile.tiers)) for (const scenario of list) for (const step of scenario.steps) scenarioKeys.add(step.action === "clickPreset" ? `clickPreset:${step.value}` : step.action);
const covered = [...scenarioKeys].filter((key) => {
  if (key === "setBill") return hasLabel("bill amount");
  if (key === "setTip") return hasLabel("tip percent");
  if (key === "setPeople") return hasLabel("number of people");
  if (key === "clickSplit") return hasLabel("split");
  if (key === "clickPeoplePlus") return actions.some((a) => a.label.trim() === "+");
  if (key === "clickPeopleMinus") return actions.some((a) => a.label.trim() === "-");
  if (key.startsWith("clickPreset:")) return actions.some((a) => normalizedIdentifier(a.label) === normalizedIdentifier(`${key.split(":")[1]} %`));
  return false;
});
const validModelActions = actions.filter((a) => {
  const t = normLabel(a);
  return t.includes("bill amount") || t.includes("tip percent") || t.includes("number of people") || t.includes("split") || /^\d+%$/.test(String(a.label).trim()) || a.label.trim() === "+" || a.label.trim() === "-";
});

const comparisonBindings = (profile.comparisons ?? []).map((comparison) => {
  const table = comparison.modelSource === "values" ? compiled.compiled.variables.map((v) => v.name) : compiled.compiled.derived.map((d) => d.name);
  const target = normalizedIdentifier(comparison.modelName ?? "");
  const matches = table.filter((name) => normalizedIdentifier(name) === target || (comparison.modelName !== undefined && name === comparison.modelName));
  return {
    id: comparison.id,
    expectedPath: comparison.expectedPath,
    profileModelName: comparison.modelName,
    resolvedModelName: matches.length === 1 ? matches[0] : matches,
    resolution: matches.length === 1 ? "unique-normalized-identifier" : matches.length === 0 ? "missing" : "ambiguous",
    expectedUnit: unitOfPath(comparison.expectedPath),
    modelUnit: matches.length === 1 ? unitOfPath(matches[0]) : "unknown",
    compareAs: comparison.compareAs ?? null,
  };
});

function actionIdFor(labelTest) {
  const action = actions.find(labelTest);
  if (action === undefined) throw new Error("representative action not found");
  return action.id;
}
const billId = actionIdFor((a) => normLabel(a) === "bill amount");
const tipId = actionIdFor((a) => normLabel(a) === "tip percent");
const splitId = actionIdFor((a) => normLabel(a).includes("split"));
const plusId = actionIdFor((a) => String(a.label).trim() === "+");
const preset10 = actionIdFor((a) => String(a.label).trim() === "10%");
const representativeRuns = [];
function representative(name, scenarioId, steps, expectedIndex) {
  const expectedSteps = expectedFile.scenarios[scenarioId]?.steps ?? [];
  const trace = simulate(compiled.compiled, { schemaVersion: 1, name, steps });
  const predicted = trace.steps[expectedIndex]?.derived ?? {};
  const expected = expectedSteps[expectedIndex]?.summary ?? {};
  representativeRuns.push({
    name,
    scenarioId,
    stepIndex: expectedIndex,
    predictedDerived: predicted,
    expectedSummary: expected,
    checks: [
      { value: "tip_cents", expected: expected.tipCents, actual: predicted.tip_cents, matched: predicted.tip_cents === expected.tipCents },
      { value: "total_cents", expected: expected.totalCents, actual: predicted.total_cents, matched: predicted.total_cents === expected.totalCents },
    ],
  });
}
representative("bill-100-default-15", "tp-rec-01", [{ actionId: billId, value: 100 }], 0);
representative("bill-90-15-split-2", "tp-rec-02", [{ actionId: billId, value: 90 }, { actionId: splitId }], 1);
representative("bill-50-preset-10-split-4", "tp-rec-03", [{ actionId: billId, value: 50 }, { actionId: preset10 }, { actionId: splitId }, { actionId: plusId }, { actionId: plusId }], 4);
representative("bill-64.5-tip-12.5-split-5", "tp-held-04", [{ actionId: billId, value: 64.5 }, { actionId: tipId, value: 12.5 }], 1);

const valueOutcomes = {
  correct: overall.valuesMatched,
  incorrect: overall.valuesChecked - overall.valuesMatched,
  unsupported: (overall.nonAnswers?.["unsupported-guard"] ?? 0) + (overall.nonAnswers?.["unsupported-expression"] ?? 0),
  unavailable: verify.alignment.valueMappingMissing + verify.alignment.valueMappingAmbiguous,
  checked: overall.valuesChecked,
  expectedComparable: (profile.comparisons ?? []).length * overall.steps,
  note: "correct=valuesMatched; incorrect=checked-matched; unavailable=missing or ambiguous name/unit bindings; unsupported=non-answer unsupported evaluations.",
};

const evaluation = {
  schemaVersion: 1,
  generatedBy: "EL-03-R09",
  verificationVersion: verify.verificationVersion,
  model: { path: "reports/el-03-r08/tip-calculator.compact.model.json", modelId: model.source.modelId, compiledDigest: verify.compiledDigest, geminiModel: model.meta.geminiModel, untouched: true },
  provenance: {
    modelDigest: verify.compiledDigest,
    r08ReportDigest: r08Verify.reportDigest,
    r09ReportDigest: verify.reportDigest,
    r09MutationReportDigest: mutations.reportDigest,
    historicalReportsUnchanged: true,
    note: "R08 report and model were not modified; R09 writes a new verification-version report. All score changes below come from verification fixes, not from new Gemini extraction.",
  },
  beforeR08: { verificationVersion: null, reportDigest: r08Verify.reportDigest, overall: r08Verify.overall, metrics: metricsOf(r08Verify.overall), alignment: r08Verify.alignment },
  afterR09: { verificationVersion: verify.verificationVersion, reportDigest: verify.reportDigest, overall, metrics: metricsOf(overall), tiers: verify.tiers, alignment: verify.alignment },
  heldout: {
    scenarios: verify.tiers.heldout.scenarios,
    steps: verify.tiers.heldout.steps,
    comparedSteps: verify.tiers.heldout.comparedSteps,
    stepPerfect: verify.tiers.heldout.stepPerfect,
    scenariosPerfect: verify.tiers.heldout.stepPerfectScenarios,
    fullScenarioRate: verify.tiers.heldout.scenarios === 0 ? null : Number((verify.tiers.heldout.stepPerfectScenarios / verify.tiers.heldout.scenarios).toFixed(4)),
    stepRate: verify.tiers.heldout.steps === 0 ? null : Number((verify.tiers.heldout.stepPerfect / verify.tiers.heldout.steps).toFixed(4)),
    valuesChecked: verify.tiers.heldout.valuesChecked,
    valuesMatched: verify.tiers.heldout.valuesMatched,
  },
  actionRecovery: {
    oracleActions: scenarioKeys.size,
    coveredActions: covered.length,
    recall: Number((covered.length / scenarioKeys.size).toFixed(4)),
    precision: Number((validModelActions.length / actions.length).toFixed(4)),
    modelActions: actions.length,
    validModelActions: validModelActions.length,
    alignmentResolved: verify.alignment.resolved,
    alignmentMissing: verify.alignment.missing.length,
    alignmentAmbiguous: verify.alignment.ambiguous.length,
  },
  valueOutcomes,
  valueBindings: comparisonBindings,
  ledger: { confirmed: verify.ledger.confirmed, refuted: verify.ledger.refuted, unexplored: verify.ledger.unexplored, unsupported: verify.ledger.unsupported, predictedBranches: verify.predictedBranches },
  mutationDetection: { mutations: mutations.totals.mutations, detected: mutations.totals.detected, missed: mutations.totals.missed, inconclusive: mutations.totals.inconclusive, rateIncludingInconclusive: mutations.detectionRate, reportDigest: mutations.reportDigest },
  representativeDerivedRuns: representativeRuns,
  scoreChangeCause: "verification-fix only: R08 model compiled digest unchanged; old report used exact camelCase-only value matching and an empty-label action-matching bug",
};
writeFileSync(resolve(ROOT, "reports/el-03-r09/evaluation.json"), `${JSON.stringify(evaluation, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ after: evaluation.afterR09.metrics, heldout: evaluation.heldout, actionRecovery: evaluation.actionRecovery, valueOutcomes: evaluation.valueOutcomes, bindings: evaluation.valueBindings, mutation: evaluation.mutationDetection }, null, 2));
