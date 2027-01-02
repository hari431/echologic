/**
 * EL-07 — live mutation laboratory for the extracted third-party model.
 *
 * Each mutant is a one-line change applied to a temporary copy of the vendored tip calculator.
 * The original is served to confirm it still matches the frozen ground truth; the mutant is then
 * served and driven through Playwright with the same probe prefix. A mutant counts as detected
 * only when the extracted Gemini model agrees with the original on the probe AND disagrees with
 * the mutated live app. Inconclusive results stay in the denominator.
 *
 * Usage:
 *   node tools/thirdparty/mutate-tip.mjs [--model path] [--out reports/tip-calculator.mutations.json]
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deepStrictEqual } from "node:assert";
import { chromium } from "playwright";
import { compileModel } from "../../dist/compiler/compile.js";
import { simulate, SimulationScriptError } from "../../dist/simulator/simulate.js";
import { applyTextMutation, classifyMutation, mutationDetectionRate } from "../../dist/verify/mutation.js";
import { startLabServer } from "../lab/serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const WORK_ROOT = resolve(ROOT, "reports/.tip-mutant-work");
const args = process.argv.slice(2);
function valueOf(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}
const modelPath = valueOf("model", "fixtures/thirdparty/tip-calculator/extracted.model.json");
const outPath = valueOf("out", "reports/tip-calculator.mutations.json");

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}
function normalize(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();
}

const model = readJson(modelPath);
const compiledResult = compileModel(model);
if (!compiledResult.ok) throw new Error(`model does not compile: ${JSON.stringify(compiledResult.diagnostics)}`);
const compiled = compiledResult.compiled;
const scenarioFile = readJson("fixtures/thirdparty/tip-calculator/scenarios.json");
const expectedFile = readJson("fixtures/thirdparty/tip-calculator/expected.json");
const mutationSpec = readJson("fixtures/thirdparty/tip-calculator/mutations.json");
const onlyIndex = args.indexOf("--only");
const onlyIds = onlyIndex >= 0 && args[onlyIndex + 1] !== undefined ? new Set(args[onlyIndex + 1].split(",").map((id) => id.trim()).filter(Boolean)) : null;
const mutations = onlyIds === null ? mutationSpec.mutations : mutationSpec.mutations.filter((mutation) => onlyIds.has(mutation.id));
if (mutations.length === 0) throw new Error("no matching tip mutations selected");

const scenarioIndex = new Map();
for (const [tier, scenarios] of Object.entries(scenarioFile.tiers)) {
  for (const scenario of scenarios) scenarioIndex.set(scenario.id, { tier, scenario });
}

function resolveAction(step) {
  const actions = compiled.actions;
  if (step.action === "setBill") {
    const hits = actions.filter((action) => action.kind === "input" && normalize(action.label).includes("bill"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "setTip") {
    const hits = actions.filter((action) => action.kind === "input" && normalize(action.label).includes("tip"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "clickPreset") {
    const target = normalize(`${step.value}%`);
    const hits = actions.filter((action) => normalize(action.label) === target);
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "clickSplit") {
    const hits = actions.filter((action) => normalize(action.label).includes("split"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "setPeople") {
    const hits = actions.filter((action) => action.kind === "input" && normalize(action.label).includes("people"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "clickPeoplePlus") {
    const hits = actions.filter((action) => action.label.trim() === "+" || normalize(action.label).includes("increase people"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  if (step.action === "clickPeopleMinus") {
    const hits = actions.filter((action) => action.label.trim() === "-" || normalize(action.label).includes("decrease people"));
    return hits.length === 1 ? { kind: "resolved", actionId: hits[0].id } : { kind: "missing" };
  }
  return { kind: "missing" };
}

function modelAgreementForProbe(scenarioId, stepCount) {
  const entry = scenarioIndex.get(scenarioId);
  if (entry === undefined) throw new Error(`unknown probe scenario ${scenarioId}`);
  const scenario = entry.scenario;
  const expectedSteps = expectedFile.scenarios[scenarioId]?.steps?.slice(0, stepCount) ?? [];
  const steps = scenario.steps.slice(0, stepCount);
  const scriptSteps = [];
  let aligned = true;
  for (const step of steps) {
    const resolution = resolveAction(step);
    if (resolution.kind !== "resolved") {
      aligned = false;
      break;
    }
    const action = compiled.actions.find((item) => item.id === resolution.actionId);
    const takesValue = action?.kind === "input" || action?.kind === "select";
    let value = takesValue ? step.value : undefined;
    if (typeof value === "string" && action?.kind === "input" && action.inputType === "number") {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) value = numeric;
    }
    scriptSteps.push({ actionId: resolution.actionId, ...(value === undefined ? {} : { value }) });
  }
  if (!aligned || scriptSteps.length !== steps.length || expectedSteps.length !== steps.length) {
    return { agrees: false, aligned: false, stepPerfect: false, comparedSteps: 0, totalSteps: steps.length, refutations: 0, reason: "model has no action for every probe step" };
  }
  let trace;
  try {
    trace = simulate(compiled, { schemaVersion: 1, name: `${scenarioId}-probe`, steps: scriptSteps });
  } catch (error) {
    if (error instanceof SimulationScriptError) {
      return { agrees: false, aligned: true, stepPerfect: false, comparedSteps: 0, totalSteps: steps.length, refutations: 0, reason: error.message };
    }
    throw error;
  }
  let stepPerfect = 0;
  let refutations = 0;
  for (const [index, traceStep] of trace.steps.entries()) {
    const expected = expectedSteps[index];
    if (expected === undefined || traceStep.outcome !== "ok") {
      stepPerfect = index === traceStep.index ? stepPerfect : stepPerfect;
      refutations += 1;
      continue;
    }
    let matches = true;
    if (traceStep.message !== expected.message) matches = false;
    const summary = expected.summary ?? {};
    const checks = [
      ["tipCents", traceStep.derived.tipCents],
      ["totalCents", traceStep.derived.totalCents],
      ["bill", traceStep.values.billAmount],
      ["tipPercent", traceStep.values.tipPercent],
    ];
    for (const [field, actual] of checks) {
      if (typeof summary[field] !== "number" || actual === undefined) continue;
      const numeric = typeof actual === "number" ? actual : Number(actual);
      if (numeric !== summary[field] && Math.round(numeric * 100) !== summary[field]) matches = false;
    }
    if (matches) stepPerfect += 1;
    else refutations += 1;
  }
  return {
    agrees: stepPerfect === steps.length && refutations === 0,
    aligned: true,
    stepPerfect: stepPerfect === steps.length,
    comparedSteps: trace.steps.length,
    totalSteps: steps.length,
    refutations,
  };
}

async function perform(page, step) {
  switch (step.action) {
    case "setBill":
      await page.fill("#bill", String(step.value));
      return;
    case "setTip":
      await page.fill("#tip", String(step.value));
      return;
    case "setPeople":
      await page.fill("#people", String(step.value));
      return;
    case "clickPreset":
      await page.click(`.presets button[data-tip="${step.value}"]`);
      return;
    case "clickSplit":
      await page.click("#split-toggle");
      return;
    case "clickPeoplePlus":
      await page.click("#people-plus");
      return;
    case "clickPeopleMinus":
      await page.click("#people-minus");
      return;
    default:
      throw new Error(`unsupported third-party action ${step.action}`);
  }
}

async function snapshot(page) {
  return page.evaluate(() => {
    const moneyToCents = (text) => {
      const numeric = Number.parseFloat(String(text).replace(/[^0-9.-]/g, ""));
      return Number.isFinite(numeric) ? Math.round(numeric * 100) : null;
    };
    return {
      screen: "calculator",
      message: null,
      summary: {
        tipCents: moneyToCents(document.getElementById("tip-amount").textContent),
        totalCents: moneyToCents(document.getElementById("total").textContent),
        perPersonCents: document.getElementById("per-person-row").hidden ? null : moneyToCents(document.getElementById("per-person").textContent),
        people: Number.parseInt(document.getElementById("people").value, 10),
        tipPercent: Number.parseFloat(document.getElementById("tip").value),
        bill: Number.parseFloat(document.getElementById("bill").value),
        splitting: !document.getElementById("people-field").hidden,
      },
    };
  });
}

async function runLive(page, baseUrl, scenario, expectedSteps, stepCount) {
  await page.goto(`${baseUrl}/tip-calculator/`, { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "load" });
  const failures = [];
  for (const [index, step] of scenario.steps.slice(0, stepCount).entries()) {
    try {
      await perform(page, step);
      await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null))));
      const actual = await snapshot(page);
      deepStrictEqual(actual, expectedSteps[index]);
    } catch (error) {
      failures.push({ stepIndex: index, message: error instanceof Error ? error.message.split("\n")[0] : String(error) });
    }
  }
  return failures;
}

rmSync(WORK_ROOT, { recursive: true, force: true });
mkdirSync(WORK_ROOT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
page.setDefaultTimeout(5000);
const results = [];
const baseline = {};
try {
  // Baseline: original vendored app matches the frozen expected prefixes.
  const originalServer = await startLabServer({ port: 0, root: resolve(ROOT, "thirdparty") });
  try {
    for (const mutation of mutations) {
      for (const probe of mutation.probes) {
        const entry = scenarioIndex.get(probe.scenarioId);
        const expectedSteps = expectedFile.scenarios[probe.scenarioId].steps;
        const failures = await runLive(page, originalServer.baseUrl, entry.scenario, expectedSteps, probe.steps);
        baseline[`${probe.scenarioId}:${probe.steps}`] = { failedSteps: failures.length, matches: failures.length === 0 };
      }
    }
  } finally {
    await originalServer.close();
  }

  for (const mutation of mutations) {
    const workDir = resolve(WORK_ROOT, mutation.id);
    const appDir = resolve(workDir, "tip-calculator");
    cpSync(resolve(ROOT, "thirdparty/tip-calculator"), appDir, { recursive: true });
    const targetFile = resolve(appDir, mutation.file);
    const originalText = readFileSync(targetFile, "utf8");
    const applied = applyTextMutation(originalText, mutation.find, mutation.replace);
    if (!applied.ok) {
      const invalidResult = {
        id: mutation.id,
        app: mutation.app,
        category: mutation.category,
        title: mutation.title,
        file: mutation.file,
        probes: mutation.probes.map((probe) => `${probe.scenarioId}:${probe.steps}`),
        originalDigest: sha256(originalText),
        mutationDigest: sha256(originalText),
        singleOccurrenceCheck: false,
        applicable: false,
        invalidReason: applied.reason,
        modelAgreement: { agrees: false, probes: [] },
        liveMutantFailures: 0,
        liveFailureSamples: [],
        mutantObservableOnProbes: false,
        detected: false,
        status: classifyMutation({ applicable: false, modelAgrees: false, mutantObservable: false }),
      };
      results.push(invalidResult);
      console.log(`${mutation.id} ${mutation.title}: invalid mutation (${applied.reason})`);
      rmSync(workDir, { recursive: true, force: true });
      continue;
    }
    const mutatedText = applied.text;
    writeFileSync(targetFile, mutatedText, "utf8");

    const server = await startLabServer({ port: 0, root: workDir });
    const liveFailures = [];
    try {
      for (const probe of mutation.probes) {
        const entry = scenarioIndex.get(probe.scenarioId);
        const expectedSteps = expectedFile.scenarios[probe.scenarioId].steps;
        const failures = await runLive(page, server.baseUrl, entry.scenario, expectedSteps, probe.steps);
        liveFailures.push(...failures.map((failure) => ({ scenarioId: probe.scenarioId, ...failure })));
      }
    } finally {
      await server.close();
    }

    const modelAgreement = mutation.probes.map((probe) => modelAgreementForProbe(probe.scenarioId, probe.steps));
    const modelAgrees = modelAgreement.every((entry) => entry.agrees);
    const mutantObservable = liveFailures.length > 0;
    const status = classifyMutation({ applicable: true, modelAgrees, mutantObservable });
    results.push({
      id: mutation.id,
      app: mutation.app,
      category: mutation.category,
      title: mutation.title,
      file: mutation.file,
      probes: mutation.probes.map((probe) => `${probe.scenarioId}:${probe.steps}`),
      originalDigest: sha256(originalText),
      mutationDigest: sha256(mutatedText),
      singleOccurrenceCheck: true,
      applicable: true,
      modelAgreement: {
        agrees: modelAgrees,
        probes: modelAgreement,
      },
      liveMutantFailures: liveFailures.length,
      liveFailureSamples: liveFailures.slice(0, 3),
      mutantObservableOnProbes: mutantObservable,
      detected: status === "detected",
      status,
    });
    console.log(`${mutation.id} ${mutation.title}: modelAgrees=${modelAgrees} mutantObservable=${mutantObservable} -> ${status}`);
    rmSync(workDir, { recursive: true, force: true });
  }
} finally {
  await browser.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });
}

const totals = {
  mutations: results.length,
  detected: results.filter((entry) => entry.status === "detected").length,
  missed: results.filter((entry) => entry.status === "missed").length,
  inconclusive: results.filter((entry) => entry.status === "inconclusive").length,
  invalid: results.filter((entry) => entry.status === "invalid").length,
};
const report = {
  schemaVersion: 1,
  generatedBy: "tools/thirdparty/mutate-tip.mjs",
  methodology:
    "Each mutant is a one-line change applied to a temporary copy of the live third-party tip calculator. A mutant counts as detected only when the extracted Gemini model agrees with the original app on the probe and disagrees with the mutated live app. Inconclusives remain in the denominator.",
  model: {
    path: modelPath,
    modelId: compiled.compiledFrom.modelId,
    geminiModel: model.meta?.geminiModel ?? "unknown",
    extracted: (model.meta?.geminiModel ?? "") !== "offline-synthetic-reference",
    compiledDigest: compiledResult.digest,
  },
  originalLiveBaseline: baseline,
  totals,
  detectionRate: mutationDetectionRate(totals.detected, totals.mutations),
  results,
};
report.reportDigest = sha256(JSON.stringify(report));
writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(`totals: ${JSON.stringify(totals)} detectionRate=${report.detectionRate} reportDigest=${report.reportDigest}`);
console.log(`report written to ${outPath}`);
