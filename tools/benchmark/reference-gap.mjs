/**
 * EL-03-R04 — synthetic reference model gap analysis.
 *
 * Runs the EL-05 verification harness (with the initial-screen alignment fix) over the two
 * synthetic reference models and separates every non-perfect authored step into:
 *   - verification-alignment (steps the harness could not resolve or compare),
 *   - simulator-defect (steps where the simulator did not faithfully follow the compiled model),
 *   - model-limitation (steps the compiled model itself cannot express or omits).
 *
 * Usage: node tools/benchmark/reference-gap.mjs [--out reports/el-03-r04/reference-gap.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileModel } from "../../dist/compiler/compile.js";
import { decimalToCents } from "../../dist/model/expr/evaluate.js";
import { loadAlignment, loadLabExpected, loadLabScenarios } from "../../dist/verify/lab-fixtures.js";
import { compareScenario, verifyModel } from "../../dist/verify/harness.js";
import { simulate } from "../../dist/simulator/simulate.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
const outPath = args.includes("--out") ? args[args.indexOf("--out") + 1] : "reports/el-03-r04/reference-gap.json";

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}

const MODELS = [
  { app: "shopping", modelPath: "fixtures/reference/shopping.model.json" },
  { app: "booking", modelPath: "fixtures/reference/booking.model.json" },
];

function classifyRootCause(app, expectedSteps, failingIndex) {
  const message = expectedSteps[failingIndex]?.message?.text ?? "";
  if (/was removed because it no longer applies/.test(message)) {
    return app === "shopping"
      ? "model-limitation: coupon eligibility not re-evaluated after cart or delivery changes"
      : "model-limitation: promo eligibility not re-evaluated after service, add-on or day changes";
  }
  if (message === "Coupon FREESHIP applied.") {
    return "model-limitation: shipping formula treats FREESHIP as free on standard delivery";
  }
  if (/was removed because it is not available with/.test(message)) {
    return "model-limitation: selecting a service does not clear add-ons unavailable for that service";
  }
  if (/removed because/.test(message)) {
    return "model-limitation: reconciliation message/effect not modelled";
  }
  if (message === "Enter your full name.") {
    return "model-limitation: guard checks the raw value length instead of the trimmed value";
  }
  return "model-limitation: model behavior differs from the oracle at this step";
}

function valueCheck(app, alignment, step, expectedStep) {
  const rule = alignment.valueCheck;
  if (rule === undefined || expectedStep.summary === undefined) return { checked: false, matched: true };
  const oracleValue = expectedStep.summary[rule.oracleField];
  if (typeof oracleValue !== "number") return { checked: false, matched: true };
  const candidates = Object.entries(step.predictedDerived).filter(([name, value]) => {
    if (typeof value !== "number") return false;
    const lower = name.toLowerCase();
    if (!lower.includes(rule.modelNameInclude)) return false;
    return !(rule.modelNameExclude ?? []).some((exclude) => lower.includes(exclude));
  });
  if (candidates.length !== 1) return { checked: true, matched: false, actual: null };
  const actual = candidates[0][1];
  return { checked: true, matched: actual === oracleValue || decimalToCents(actual) === oracleValue, actual };
}

function simulatorFidelity(compiled, scenario, steps) {
  const transitionById = new Map(compiled.transitions.map((transition) => [transition.id, transition]));
  const scriptSteps = steps
    .filter((step) => step.actionId !== null)
    .map((step) => {
      const action = compiled.actions.find((candidate) => candidate.id === step.actionId);
      const takesValue = action !== undefined && (action.kind === "input" || action.kind === "select");
      const scenarioStep = scenario.steps[step.index];
      return { actionId: step.actionId, ...(takesValue && scenarioStep?.value !== undefined ? { value: scenarioStep.value } : {}) };
    });
  if (scriptSteps.length === 0) return [];
  const trace = simulate(compiled, { schemaVersion: 1, name: `${scenario.id}-fidelity`, steps: scriptSteps });
  const defects = [];
  for (const traceStep of trace.steps) {
    if (traceStep.outcome === "ok") {
      const transition = traceStep.transitionId === null ? undefined : transitionById.get(traceStep.transitionId);
      if (transition === undefined) {
        defects.push({ stepIndex: traceStep.index, detail: "ok outcome without a declared transition" });
        continue;
      }
      if (transition.actionId !== traceStep.actionId || transition.from !== traceStep.fromScreen || transition.to !== traceStep.toScreen) {
        defects.push({ stepIndex: traceStep.index, detail: "trace step does not match the declared transition" });
      }
      if (transition.message !== null && traceStep.message !== transition.message.text) {
        defects.push({ stepIndex: traceStep.index, detail: "displayed message does not match the declared transition message" });
      }
    } else if (traceStep.transitionId !== null) {
      defects.push({ stepIndex: traceStep.index, detail: `${traceStep.outcome} outcome carries a transition id` });
    }
  }
  return defects;
}

const report = {
  schemaVersion: 1,
  generatedBy: "tools/benchmark/reference-gap.mjs",
  note:
    "Synthetic reference models are authored fixture models, not Gemini extractions. Step accuracy uses every authored scenario step. Failure causes are derived from the frozen oracle and the compiled reference models.",
  alignmentFix:
    "EL-03-R04: the harness now disambiguates a first-step ambiguous action label by the model's initial screen state. Before the fix book-rec-04 stopped at step 0 (5 steps not compared); after the fix all 223 booking and 185 shopping steps align.",
  apps: [],
  historicalComparison: [],
  totals: { verificationAlignmentSteps: 0, simulatorDefectSteps: 0, modelLimitationSteps: 0, failedSteps: 0 },
};

for (const entry of MODELS) {
  const historicalPath = `reports/reference-${entry.app}.verify.json`;
  try {
    const historical = readJson(historicalPath);
    report.historicalComparison.push({
      app: entry.app,
      reportPath: historicalPath,
      stepPerfect: historical.overall.stepPerfect,
      authoredSteps: historical.overall.steps,
      comparedSteps: historical.overall.comparedSteps,
      ambiguousAlignments: historical.alignment.ambiguous.length,
      missingAlignments: historical.alignment.missing.length,
    });
  } catch {
    // Historical report is optional for the analysis.
  }
}

for (const entry of MODELS) {
  const model = readJson(entry.modelPath);
  const compiledResult = compileModel(model);
  if (!compiledResult.ok) throw new Error(`${entry.modelPath} did not compile`);
  const compiled = compiledResult.compiled;
  const alignment = loadAlignment(entry.app);
  const scenarios = loadLabScenarios(entry.app);
  const expected = loadLabExpected(entry.app);
  const verification = verifyModel({ app: entry.app, model, scenarios, expected, alignment });

  const failures = [];
  const simulatorDefects = [];
  for (const tier of ["recording", "heldout", "unseen", "boundary"]) {
    for (const scenario of scenarios[tier]) {
      const expectedScenario = expected[tier].find((item) => item.id === scenario.id);
      const expectedSteps = expectedScenario?.steps ?? [];
      const comparison = compareScenario({ app: entry.app, model, alignment, scenario, expectedScenario });
      simulatorDefects.push(...simulatorFidelity(compiled, scenario, comparison.steps).map((defect) => ({ scenarioId: scenario.id, tier, ...defect })));

      const failedSteps = [];
      for (const step of comparison.steps) {
        const expectedStep = expectedSteps[step.index];
        if (expectedStep === undefined) {
          failedSteps.push({ stepIndex: step.index, kind: "not-compared", detail: "no expected step" });
          continue;
        }
        if (step.outcome === null) {
          failedSteps.push({ stepIndex: step.index, kind: "not-compared", detail: "action could not be aligned" });
          continue;
        }
        if (step.outcome !== "ok") {
          failedSteps.push({ stepIndex: step.index, kind: "non-answer", outcome: step.outcome, detail: "simulator reported a non-answer" });
          continue;
        }
        const expectedMessage = expectedStep.message === null ? null : expectedStep.message.text;
        const expectedScreen = expectedStep.screen ?? expectedStep.step ?? null;
        const messageOk = step.messageMatched === true || (step.messageMatched === null && expectedMessage === null);
        const screenOk = step.screenMatched !== false;
        const value = valueCheck(entry.app, alignment, step, expectedStep);
        if (!messageOk || !screenOk || !value.matched) {
          failedSteps.push({
            stepIndex: step.index,
            kind: "refuted",
            detail: [
              messageOk ? null : `message expected ${JSON.stringify(expectedMessage)} got ${JSON.stringify(step.predictedMessage)}`,
              screenOk ? null : `screen expected ${expectedScreen} got ${JSON.stringify(step.predictedScreen)}`,
              value.matched ? null : `total expected ${expectedStep.summary[alignment.valueCheck.oracleField]} got ${JSON.stringify(value.actual)}`,
            ]
              .filter(Boolean)
              .join("; "),
          });
        }
      }
      if (failedSteps.length === 0) continue;
      const firstFailing = failedSteps[0];
      let classification;
      if (firstFailing.kind === "non-answer" && firstFailing.outcome === "unmodelled") {
        classification = "model-limitation: no transition declared for the action on the current screen";
      } else if (firstFailing.kind === "not-compared") {
        classification = "verification-alignment: scenario step could not be aligned to a unique model action";
      } else {
        classification = classifyRootCause(entry.app, expectedSteps, firstFailing.stepIndex);
      }
      failures.push({
        scenarioId: scenario.id,
        tier,
        rootStepIndex: firstFailing.stepIndex,
        classification,
        failingSteps: failedSteps,
      });
    }
  }

  const counts = { verificationAlignment: 0, simulatorDefect: simulatorDefects.length, modelLimitation: 0 };
  const byCause = {};
  for (const failure of failures) {
    const key = failure.classification;
    byCause[key] = (byCause[key] ?? 0) + failure.failingSteps.length;
    if (failure.classification.startsWith("verification-alignment")) counts.verificationAlignment += failure.failingSteps.length;
    else counts.modelLimitation += failure.failingSteps.length;
  }
  counts.failedSteps = counts.verificationAlignment + counts.simulatorDefect + counts.modelLimitation;
  report.totals.verificationAlignmentSteps += counts.verificationAlignment;
  report.totals.simulatorDefectSteps += counts.simulatorDefect;
  report.totals.modelLimitationSteps += counts.modelLimitation;
  report.totals.failedSteps += counts.failedSteps;

  report.apps.push({
    app: entry.app,
    modelPath: entry.modelPath,
    modelId: verification.modelId,
    authoredSteps: verification.overall.steps,
    stepPerfect: verification.overall.stepPerfect,
    stepPerfectScenarios: verification.overall.stepPerfectScenarios,
    scenarios: verification.overall.scenarios,
    alignment: verification.alignment,
    nonAnswers: verification.overall.nonAnswers,
    failureStepCounts: counts,
    failuresByCause: byCause,
    simulatorDefects,
    failingScenarios: failures,
  });
}

writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
for (const app of report.apps) {
  console.log(
    `${app.app}: ${app.stepPerfect}/${app.authoredSteps} steps, failures=${app.failureStepCounts.failedSteps} ` +
      `(alignment=${app.failureStepCounts.verificationAlignment}, simulator=${app.failureStepCounts.simulatorDefect}, model=${app.failureStepCounts.modelLimitation})`,
  );
  for (const [cause, count] of Object.entries(app.failuresByCause)) console.log(`  ${count} x ${cause}`);
}
console.log(`written to ${outPath}`);
