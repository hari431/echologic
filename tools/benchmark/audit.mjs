/**
 * EL-03-R03 — benchmark correctness audit.
 *
 * Recomputes corrected metrics from frozen reports and model files without changing any frozen
 * oracle answer. Corrected step accuracy uses ALL authored steps (including steps that could not
 * be compared, unresolved action mappings and unmodelled steps) as the denominator. Mutation
 * detection keeps inconclusive mutants in the denominator. Action precision/recall is computed
 * against the visible action vocabulary exercised by the frozen scenarios.
 *
 * Usage: node tools/benchmark/audit.mjs [--out reports/benchmark-audit.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileModel } from "../../dist/compiler/compile.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outPath = outIndex >= 0 ? args[outIndex + 1] : "reports/benchmark-audit.json";

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}
function normalize(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();
}
function scenarioStepsFor(app) {
  const steps = [];
  if (app === "tip-calculator") {
    const scenarios = readJson("fixtures/thirdparty/tip-calculator/scenarios.json");
    for (const list of Object.values(scenarios.tiers)) for (const scenario of list) for (const step of scenario.steps) steps.push(step);
    return steps;
  }
  for (const tier of ["recording", "heldout", "unseen", "boundary"]) {
    const scenarios = readJson(`fixtures/lab/scenarios/${app}.${tier}.json`).scenarios;
    for (const scenario of scenarios) for (const step of scenario.steps) steps.push(step);
  }
  return steps;
}
function shoppingKey(step) {
  if (step.action === "increment" || step.action === "decrement") return `${step.action}:${step.product ?? ""}`;
  if (step.action === "setDelivery") return `setDelivery:${step.method ?? ""}`;
  if (step.action === "setField") return `setField:${step.field ?? ""}`;
  return step.action;
}
function bookingKey(step) {
  if (step.action === "selectService") return `selectService:${step.service ?? ""}`;
  if (step.action === "toggleAddon") return `toggleAddon:${step.addon ?? ""}`;
  if (step.action === "setDay") return `setDay:${step.day ?? ""}`;
  if (step.action === "setField") return `setField:${step.field ?? ""}`;
  return step.action;
}
function tipKey(step) {
  if (step.action === "clickPreset") return `clickPreset:${step.value}`;
  return step.action;
}

function actionRecovery(app, compiled, alignment) {
  const steps = scenarioStepsFor(app);
  if (app === "tip-calculator") {
    const keys = [...new Set(steps.map(tipKey))];
    const covered = keys.filter((key) => {
      const actions = compiled.actions;
      if (key === "setBill") return actions.some((a) => a.kind === "input" && normalize(a.label).includes("bill"));
      if (key === "setTip") return actions.some((a) => a.kind === "input" && normalize(a.label).includes("tip"));
      if (key === "clickSplit") return actions.some((a) => normalize(a.label).includes("split"));
      if (key.startsWith("clickPreset:")) {
        const target = normalize(`${key.split(":")[1]}%`);
        return actions.some((a) => normalize(a.label) === target);
      }
      return false;
    });
    const validLabels = new Set(
      compiled.actions.filter((a) => {
        const label = normalize(a.label);
        return (
          (a.kind === "input" && (label.includes("bill") || label.includes("tip"))) ||
          label.includes("split") ||
          /^\d+%$/.test(label)
        );
      }).map((a) => a.id),
    );
    return {
      definition: "unique action keys exercised by frozen scenarios",
      oracleActions: keys.length,
      coveredActions: covered.length,
      recall: keys.length === 0 ? null : Number((covered.length / keys.length).toFixed(4)),
      precision: compiled.actions.length === 0 ? null : Number((validLabels.size / compiled.actions.length).toFixed(4)),
      missingKeys: keys.filter((key) => !covered.includes(key)),
    };
  }
  const keyFn = app === "shopping" ? shoppingKey : bookingKey;
  const keys = [...new Set(steps.map(keyFn))];
  const aliases = alignment.actionAliases;
  const modelLabels = compiled.actions.map((action) => normalize(action.label));
  const matchesAlias = (label, alias) => label === alias || label.includes(alias) || alias.includes(label);
  const covered = keys.filter((key) => {
    const list = (aliases[key] ?? []).map(normalize).filter((entry) => entry !== "");
    return list.some((alias) => modelLabels.some((label) => matchesAlias(label, alias)));
  });
  const allAliases = Object.values(aliases).flat().map(normalize).filter((entry) => entry !== "");
  const valid = modelLabels.filter((label) => allAliases.some((alias) => matchesAlias(label, alias)));
  return {
    definition: "unique action keys exercised by frozen scenarios, matched through the frozen alignment aliases",
    oracleActions: keys.length,
    coveredActions: covered.length,
    recall: keys.length === 0 ? null : Number((covered.length / keys.length).toFixed(4)),
    precision: compiled.actions.length === 0 ? null : Number((valid.length / compiled.actions.length).toFixed(4)),
    missingKeys: keys.filter((key) => !covered.includes(key)),
  };
}

const alignment = readJson("fixtures/verify/alignment.json").apps;
const caveatRegistry = readJson("fixtures/provenance/historical-evidence-caveats.json");
function caveatFor(path) {
  const record = (caveatRegistry.records ?? []).find((entry) => entry.artifactPath === path);
  if (record === undefined) return null;
  return {
    artifactKind: record.artifactKind,
    provenance: record.provenance,
    recordingsListed: record.recordingsListed,
    recordingsAttached: record.recordingsAttached,
    caveat: record.caveat,
  };
}
const models = [
  { name: "shopping-recovered-gemini", app: "shopping", sourceKind: "recovered-gemini", modelPath: "fixtures/extract/shopping.live.json", reportPath: "reports/live/shopping.verify.json" },
  { name: "tip-calculator-gemini", app: "tip-calculator", sourceKind: "live-gemini", modelPath: "fixtures/thirdparty/tip-calculator/extracted.model.json", reportPath: "reports/tip-calculator.verify.json" },
  { name: "reference-shopping-synthetic", app: "shopping", sourceKind: "synthetic-reference", modelPath: "fixtures/reference/shopping.model.json", reportPath: "reports/reference-shopping.verify.json" },
  { name: "reference-booking-synthetic", app: "booking", sourceKind: "synthetic-reference", modelPath: "fixtures/reference/booking.model.json", reportPath: "reports/reference-booking.verify.json" },
];

const auditModels = [];
for (const entry of models) {
  const report = readJson(entry.reportPath);
  const compiledResult = compileModel(readJson(entry.modelPath));
  if (!compiledResult.ok) throw new Error(`${entry.name} did not compile`);
  const overall = report.overall;
  const unmodelled = overall.nonAnswers?.unmodelled ?? 0;
  const nonAnswerTotal = Object.values(overall.nonAnswers ?? {}).reduce((sum, value) => sum + value, 0);
  const unresolvedActions = (report.alignment?.missing?.length ?? 0) + (report.alignment?.ambiguous?.length ?? 0);
  const notCompared = overall.steps - overall.comparedSteps;
  auditModels.push({
    name: entry.name,
    app: entry.app,
    sourceKind: entry.sourceKind,
    evidenceCaveat: caveatFor(entry.modelPath),
    compiledDigest: compiledResult.digest,
    promptVersion: report.promptVersion,
    scenarios: overall.scenarios,
    totalSteps: overall.steps,
    comparedSteps: overall.comparedSteps,
    comparedCoverage: overall.steps === 0 ? null : Number((overall.comparedSteps / overall.steps).toFixed(4)),
    notComparedSteps: notCompared,
    unresolvedActionMappings: unresolvedActions,
    unmodelledSteps: unmodelled,
    nonAnswerSteps: nonAnswerTotal,
    stepPerfect: overall.stepPerfect,
    stepPerfectRateOfCompared: overall.comparedSteps === 0 ? null : Number((overall.stepPerfect / overall.comparedSteps).toFixed(4)),
    correctedStepAccuracyAllSteps: overall.steps === 0 ? null : Number((overall.stepPerfect / overall.steps).toFixed(4)),
    stepPerfectScenarios: overall.stepPerfectScenarios,
    scenarioCount: overall.scenarios,
    actionRecovery: actionRecovery(entry.app, compiledResult.compiled, alignment[entry.app]),
    tiers: report.tiers,
    ledger: report.ledger,
    nonAnswers: overall.nonAnswers ?? {},
  });
}

const mutationReports = [];
function auditMutation(reportPath, scope) {
  const report = readJson(reportPath);
  const totals = report.totals;
  mutationReports.push({
    reportPath,
    scope,
    generatedBy: report.generatedBy,
    evidenceCaveat: caveatFor(reportPath),
    models: report.models ?? report.model ?? null,
    totalMutations: totals.mutations,
    detected: totals.detected,
    missed: totals.missed,
    inconclusive: totals.inconclusive,
    detectionRateIncludingInconclusive: totals.mutations === 0 ? null : Number((totals.detected / totals.mutations).toFixed(4)),
    mutationDenominator: totals.mutations,
  });
}
auditMutation("reports/tip-calculator.mutations.json", "tip-calculator live Gemini model + live third-party app mutants");
auditMutation("reports/mutations.shopping-live.json", "shopping recovered live Gemini model + live demo app mutants");
auditMutation("reports/mutations.verify.json", "synthetic reference models (demo mutants; not Gemini accuracy)");

const audit = {
  schemaVersion: 1,
  generatedBy: "tools/benchmark/audit.mjs",
  note:
    "Corrected metrics compute step accuracy over ALL authored scenario steps, not only the steps that could be compared. Not-compared, unresolved and unmodelled steps are reported explicitly and remain failures. Frozen oracle answers were not modified. Historical Gemini models extracted before EL-AUDIT-R01 carry an evidenceCaveat because only the first uploaded recording was attached by the pre-fix transport.",
  defect: caveatRegistry.defect ?? null,
  models: auditModels,
  mutations: mutationReports,
};
writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(audit, null, 2)}\n`, "utf8");
for (const model of auditModels) {
  console.log(
    `${model.name}: steps ${model.stepPerfect}/${model.totalSteps} corrected=${model.correctedStepAccuracyAllSteps} ` +
      `compared=${model.comparedSteps} notCompared=${model.notComparedSteps} unresolvedMappings=${model.unresolvedActionMappings} ` +
      `unmodelled=${model.unmodelledSteps} actionRecall=${model.actionRecovery.recall} precision=${model.actionRecovery.precision}`,
  );
}
for (const mutation of mutationReports) {
  console.log(`${mutation.reportPath}: detected ${mutation.detected}/${mutation.totalMutations} (inconclusive ${mutation.inconclusive}) rate=${mutation.detectionRateIncludingInconclusive}`);
}
console.log(`audit written to ${outPath}`);
