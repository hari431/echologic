/**
 * EL-07 — offline conformance of an extracted model against the frozen third-party oracle.
 *
 * Loads the extracted tip-calculator BehavioralModel, compiles it deterministically, maps the
 * authored scenario actions to model actions by visible label, simulates the scenario and
 * compares each step with fixtures/thirdparty/tip-calculator/expected.json. No Gemini call is
 * made and no expected value is modified. Only fields that the model actually exposes are
 * compared; unmapped actions are reported through the alignment section.
 *
 * Usage:
 *   node tools/thirdparty/verify-model.mjs [--model path] [--out reports/tip-calculator.verify.json] [--json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileModel } from "../../dist/compiler/compile.js";
import { digestOf } from "../../dist/model/canonical.js";
import { decimalToCents } from "../../dist/model/expr/evaluate.js";
import { simulate, SimulationScriptError } from "../../dist/simulator/simulate.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
function valueOf(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}
const modelPath = valueOf("model", "fixtures/thirdparty/tip-calculator/extracted.model.json");
const outPath = valueOf("out", "reports/tip-calculator.verify.json");
const SCENARIO_PATH = "fixtures/thirdparty/tip-calculator/scenarios.json";
const EXPECTED_PATH = "fixtures/thirdparty/tip-calculator/expected.json";
const TIERS = ["recording", "heldout", "unseen", "boundary"];

function normalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const model = JSON.parse(readFileSync(resolve(ROOT, modelPath), "utf8"));
const compiledResult = compileModel(model);
if (!compiledResult.ok) {
  console.error("model did not compile", JSON.stringify(compiledResult.diagnostics, null, 2));
  process.exit(2);
}
const compiled = compiledResult.compiled;
const scenarioFile = JSON.parse(readFileSync(resolve(ROOT, SCENARIO_PATH), "utf8"));
const expectedFile = JSON.parse(readFileSync(resolve(ROOT, EXPECTED_PATH), "utf8"));

function resolveAction(step) {
  const actions = compiled.actions;
  if (step.action === "setBill") {
    const hits = actions.filter((action) => action.kind === "input" && normalize(action.label).includes("bill"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing", reason: "no single bill input action" };
  }
  if (step.action === "setTip") {
    const hits = actions.filter((action) => action.kind === "input" && normalize(action.label).includes("tip"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing", reason: "no single tip input action" };
  }
  if (step.action === "clickPreset") {
    const target = normalize(`${step.value}%`);
    const hits = actions.filter((action) => normalize(action.label) === target);
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing", reason: `no action labelled ${step.value}%` };
  }
  if (step.action === "clickSplit") {
    const hits = actions.filter((action) => normalize(action.label).includes("split"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing", reason: "no split action" };
  }
  return { kind: "missing", reason: `model has no action for ${step.action}` };
}

function emptyMetrics() {
  return {
    scenarios: 0,
    steps: 0,
    comparedSteps: 0,
    screenMatched: 0,
    messageCompared: 0,
    messageMatched: 0,
    valuesChecked: 0,
    valuesMatched: 0,
    stepPerfect: 0,
    stepPerfectScenarios: 0,
    nonAnswers: {},
  };
}

function addMetrics(target, source) {
  for (const key of ["scenarios", "steps", "comparedSteps", "screenMatched", "messageCompared", "messageMatched", "valuesChecked", "valuesMatched", "stepPerfect", "stepPerfectScenarios"]) {
    target[key] += source[key];
  }
  for (const [outcome, count] of Object.entries(source.nonAnswers)) target.nonAnswers[outcome] = (target.nonAnswers[outcome] ?? 0) + count;
}

const tiers = Object.fromEntries(TIERS.map((tier) => [tier, emptyMetrics()]));
const overall = emptyMetrics();
const alignment = { resolved: 0, ambiguous: [], missing: [], screenMappingMissing: [], valueMappingMissing: 0, valueMappingAmbiguous: 0 };
const refutations = [];
const fired = new Map();

for (const tier of TIERS) {
  const scenarios = scenarioFile.tiers[tier] ?? [];
  const metrics = tiers[tier];
  for (const scenario of scenarios) {
    metrics.scenarios += 1;
    const expectedSteps = expectedFile.scenarios[scenario.id]?.steps ?? [];
    const scriptSteps = [];
    let stopReason = null;
    for (const [stepIndex, step] of scenario.steps.entries()) {
      const resolution = resolveAction(step);
      if (resolution.kind === "missing") {
        alignment.missing.push({ scenarioId: scenario.id, stepIndex, key: `${step.action}${step.value === undefined ? "" : `:${String(step.value)}`}`, reason: resolution.reason });
        stopReason = "missing";
        break;
      }
      alignment.resolved += 1;
      const resolvedAction = compiled.actions.find((action) => action.id === resolution.actionId);
      const takesValue = resolvedAction?.kind === "input" || resolvedAction?.kind === "select";
      let value = takesValue ? step.value : undefined;
      if (typeof value === "string" && resolvedAction?.kind === "input" && resolvedAction.inputType === "number") {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) value = numeric;
      }
      scriptSteps.push({ actionId: resolution.actionId, ...(value === undefined ? {} : { value }) });
    }
    metrics.steps += scenario.steps.length;
    if (scriptSteps.length === 0) continue;

    let trace = null;
    try {
      trace = simulate(compiled, { schemaVersion: 1, name: scenario.id, steps: scriptSteps });
    } catch (error) {
      if (error instanceof SimulationScriptError) {
        alignment.missing.push({ scenarioId: scenario.id, stepIndex: scriptSteps.length - 1, key: "script", reason: `action kind incompatible: ${error.message}` });
      } else {
        throw error;
      }
    }
    if (trace === null) continue;

    let scenarioPerfect = stopReason === null;
    for (const [index, traceStep] of trace.steps.entries()) {
      metrics.comparedSteps += 1;
      const expectedStep = expectedSteps[index];
      if (expectedStep === undefined) {
        scenarioPerfect = false;
        continue;
      }
      let stepPerfect = true;
      if (traceStep.outcome !== "ok") {
        metrics.nonAnswers[traceStep.outcome] = (metrics.nonAnswers[traceStep.outcome] ?? 0) + 1;
        scenarioPerfect = false;
        continue;
      }

      const screen = compiled.screens.find((entry) => entry.id === traceStep.toScreen);
      const screenAlias = normalize(screen?.title ?? "");
      if (screenAlias === "tip calculator" && expectedStep.screen === "calculator") metrics.screenMatched += 1;
      else {
        stepPerfect = false;
        refutations.push({ scenarioId: scenario.id, stepIndex: index, transitionId: traceStep.transitionId, field: "screen", expected: expectedStep.screen, actual: screen?.title ?? traceStep.toScreen });
      }

      metrics.messageCompared += 1;
      if (traceStep.message === expectedStep.message) metrics.messageMatched += 1;
      else {
        stepPerfect = false;
        refutations.push({ scenarioId: scenario.id, stepIndex: index, transitionId: traceStep.transitionId, field: "message", expected: expectedStep.message, actual: traceStep.message });
      }

      const summary = expectedStep.summary ?? {};
      const valueChecks = [
        ["tipCents", traceStep.derived["tipCents"], traceStep.derived["tipCents"] !== undefined],
        ["totalCents", traceStep.derived["totalCents"], traceStep.derived["totalCents"] !== undefined],
        ["bill", traceStep.values["billAmount"], traceStep.values["billAmount"] !== undefined],
        ["tipPercent", traceStep.values["tipPercent"], traceStep.values["tipPercent"] !== undefined],
      ];
      for (const [field, actual, mapped] of valueChecks) {
        if (!mapped || typeof summary[field] !== "number") continue;
        const expectedValue = summary[field];
        metrics.valuesChecked += 1;
        const matches = actual === expectedValue || decimalToCents(actual) === expectedValue;
        if (matches) metrics.valuesMatched += 1;
        else {
          stepPerfect = false;
          refutations.push({ scenarioId: scenario.id, stepIndex: index, transitionId: traceStep.transitionId, field, expected: expectedValue, actual });
        }
      }

      if (stepPerfect) metrics.stepPerfect += 1;
      else scenarioPerfect = false;

      if (traceStep.transitionId !== null) {
        const state = fired.get(traceStep.transitionId) ?? { confirmed: false, refuted: false };
        if (stepPerfect) state.confirmed = true;
        else state.refuted = true;
        fired.set(traceStep.transitionId, state);
      }
    }
    if (trace.steps.length === 0) scenarioPerfect = false;
    if (scenarioPerfect) metrics.stepPerfectScenarios += 1;
  }
  addMetrics(overall, metrics);
}

const ledger = { confirmed: [], refuted: [], unexplored: [], unsupported: [] };
for (const transition of compiled.transitions) {
  if (transition.guards.some((guard) => "unsupported" in guard)) {
    ledger.unsupported.push(transition.id);
    continue;
  }
  const state = fired.get(transition.id);
  if (state === undefined) ledger.unexplored.push(transition.id);
  else if (state.refuted) ledger.refuted.push(transition.id);
  else ledger.confirmed.push(transition.id);
}
const predictedBranches = compiled.branchHypotheses.map((hypothesis) => {
  const transitionId = hypothesis.transitionId ?? null;
  if (transitionId === null) return { hypothesisId: hypothesis.id, transitionId, status: "unexplored" };
  if (ledger.confirmed.includes(transitionId)) return { hypothesisId: hypothesis.id, transitionId, status: "confirmed" };
  if (ledger.refuted.includes(transitionId)) return { hypothesisId: hypothesis.id, transitionId, status: "refuted" };
  return { hypothesisId: hypothesis.id, transitionId, status: "unexplored" };
});

const modelActions = compiled.actions.map((action) => ({ id: action.id, label: action.label, kind: action.kind }));
const reportWithoutDigest = {
  schemaVersion: 1,
  app: "tip-calculator",
  modelId: compiled.compiledFrom.modelId,
  compiledDigest: compiledResult.digest,
  sourceModelDigest: compiled.compiledFrom.sourceModelDigest,
  promptVersion: compiled.meta.promptVersion,
  tiers,
  overall,
  ledger,
  predictedBranches,
  alignment,
  refutations,
  modelActions,
};
const reportDigest = digestOf(reportWithoutDigest);
const report = { ...reportWithoutDigest, reportDigest };
writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(`app: tip-calculator (${report.modelId})`);
console.log(`compiled digest: ${report.compiledDigest}`);
console.log(`report digest:   ${report.reportDigest}`);
for (const tier of TIERS) {
  const m = report.tiers[tier];
  console.log(`  ${tier.padEnd(9)} scenarios=${m.scenarios} steps=${m.steps} compared=${m.comparedSteps} screen=${m.screenMatched} message=${m.messageMatched}/${m.messageCompared} value=${m.valuesMatched}/${m.valuesChecked} stepPerfect=${m.stepPerfect} flowsPerfect=${m.stepPerfectScenarios} nonAnswers=${JSON.stringify(m.nonAnswers)}`);
}
console.log(`ledger: confirmed=${ledger.confirmed.length} refuted=${ledger.refuted.length} unexplored=${ledger.unexplored.length} unsupported=${ledger.unsupported.length}`);
console.log(`alignment: resolved=${alignment.resolved} missing=${alignment.missing.length}`);
console.log(`report written to ${outPath}`);
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
