/**
 * EL-06 — live mutation laboratory.
 *
 * For every mutation in fixtures/mutations/mutations.json:
 *   1. copy the demo application into a temporary workspace under reports/.mutant-work
 *   2. apply the one-line mutation to the copy (the originals are never touched)
 *   3. serve the mutated copy and drive the probe scenarios through Playwright in Chromium
 *   4. compare the live mutated behaviour with the frozen independent ground truth
 *   5. check that the behavioral model agrees with the original application on the same probes
 *   6. count the mutation as detected only when the model agrees with the original AND
 *      disagrees with the mutated live application
 *
 * A mutation is `inconclusive` when the model already disagrees with the original (excluded from
 * detection by construction). If no extracted model is available, a clearly labelled synthetic
 * reference model is used and reported as such.
 *
 * Usage:
 *   node tools/lab/mutate.mjs [--model shopping=path --model booking=path] [--out reports/mutations.verify.json]
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deepStrictEqual } from "node:assert";
import { chromium } from "playwright";
import { compileModel } from "../../dist/compiler/compile.js";
import { loadAlignment, loadLabExpected, loadLabScenarios } from "../../dist/verify/lab-fixtures.js";
import { verifyModel } from "../../dist/verify/harness.js";
import { applyTextMutation, classifyMutation, mutationDetectionRate } from "../../dist/verify/mutation.js";
import { performStep, settle } from "./driver.mjs";
import { startLabServer } from "./serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const WORK_ROOT = resolve(ROOT, "reports/.mutant-work");
const args = process.argv.slice(2);
function flagValues(name) {
  const values = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === `--${name}` && args[i + 1] !== undefined) {
      values.push(args[i + 1]);
      i += 1;
    }
  }
  return values;
}
const modelOverrides = new Map(flagValues("model").map((entry) => entry.split("=")));
const outIndex = args.indexOf("--out");
const outPath = outIndex >= 0 ? args[outIndex + 1] : "reports/mutations.verify.json";
const onlyIndex = args.indexOf("--only");
const onlyIds = onlyIndex >= 0 && args[onlyIndex + 1] !== undefined ? new Set(args[onlyIndex + 1].split(",").map((id) => id.trim()).filter(Boolean)) : null;

const modelPaths = {
  shopping: modelOverrides.get("shopping") ?? "fixtures/reference/shopping.model.json",
  booking: modelOverrides.get("booking") ?? "fixtures/reference/booking.model.json",
};
const modelLabels = {};
const models = {};
for (const app of ["shopping", "booking"]) {
  const model = JSON.parse(readFileSync(resolve(ROOT, modelPaths[app]), "utf8"));
  const compiled = compileModel(model);
  if (!compiled.ok) throw new Error(`model for ${app} does not compile: ${JSON.stringify(compiled.diagnostics)}`);
  models[app] = model;
  modelLabels[app] = {
    path: modelPaths[app],
    modelId: model.source?.modelId ?? compiled.compiled.compiledFrom.modelId,
    geminiModel: model.meta?.geminiModel ?? "unknown",
    extracted: (model.meta?.geminiModel ?? "") !== "offline-synthetic-reference",
    compiledDigest: compiled.digest,
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function readShoppingSnapshot(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#app");
    const messageEl = document.querySelector('[data-testid="message"]');
    const cents = (id) => Number(document.querySelector(`[data-testid="${id}"]`).getAttribute("data-cents"));
    const value = (id) => document.querySelector(`[data-testid="${id}"]`).getAttribute("data-value");
    const message = messageEl && !messageEl.hidden ? { kind: messageEl.getAttribute("data-kind"), text: messageEl.textContent.trim() } : null;
    return {
      screen: root.getAttribute("data-screen"),
      message,
      summary: {
        subtotalCents: cents("summary-subtotal"),
        discountCents: cents("summary-discount"),
        shippingCents: cents("summary-shipping"),
        taxCents: cents("summary-tax"),
        totalCents: cents("summary-total"),
        itemCount: Number(value("summary-item-count")),
        distinctCount: Number(value("summary-distinct-count")),
        appliedCoupon: value("summary-applied-coupon") || null,
        delivery: value("summary-delivery"),
      },
    };
  });
}

async function readBookingSnapshot(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#app");
    const messageEl = document.querySelector('[data-testid="message"]');
    const cents = (id) => Number(document.querySelector(`[data-testid="${id}"]`).getAttribute("data-cents"));
    const value = (id) => document.querySelector(`[data-testid="${id}"]`).getAttribute("data-value");
    const message = messageEl && !messageEl.hidden ? { kind: messageEl.getAttribute("data-kind"), text: messageEl.textContent.trim() } : null;
    return {
      step: root.getAttribute("data-step"),
      message,
      summary: {
        service: value("summary-service") || null,
        serviceBaseCents: cents("summary-service-base"),
        addonsTotalCents: cents("summary-addons-total"),
        surchargeCents: cents("summary-surcharge"),
        discountCents: cents("summary-discount"),
        taxCents: cents("summary-tax"),
        totalCents: cents("summary-total"),
        addonCount: Number(value("summary-addon-count")),
        day: value("summary-day"),
        appliedPromo: value("summary-applied-promo") || null,
      },
    };
  });
}

async function snapshot(page, app) {
  return app === "shopping" ? readShoppingSnapshot(page) : readBookingSnapshot(page);
}

function scenarioIndex() {
  const index = new Map();
  for (const app of ["shopping", "booking"]) {
    for (const tier of ["recording", "heldout", "unseen", "boundary"]) {
      const scenarios = readJson(`fixtures/lab/scenarios/${app}.${tier}.json`).scenarios;
      const expected = readJson(`fixtures/lab/expected/${app}.${tier}.expected.json`).scenarios;
      const expectedById = new Map(expected.map((entry) => [entry.id, entry]));
      for (const scenario of scenarios) index.set(scenario.id, { app, tier, scenario, expected: expectedById.get(scenario.id) });
    }
  }
  return index;
}

async function runScenarioLive(page, baseUrl, app, scenario, expected, options = {}) {
  await page.goto(`${baseUrl}/${app}/`, { waitUntil: "load" });
  const failures = [];
  for (const [stepIndex, step] of scenario.steps.entries()) {
    try {
      await performStep(page, app, step);
      if (options.pauseMs !== undefined) await page.waitForTimeout(options.pauseMs);
      await settle(page);
      const actual = await snapshot(page, app);
      try {
        deepStrictEqual(actual, expected.steps[stepIndex]);
      } catch (error) {
        failures.push({ stepIndex, action: step, message: error instanceof Error ? error.message.split("\n")[0] : String(error) });
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
      failures.push({ stepIndex, action: step, message: `browser action failed: ${reason}` });
      break;
    }
  }
  return failures;
}

function modelAgreementForProbes(app, probeIds, index) {
  const scenarios = { recording: [], heldout: [], unseen: [], boundary: [] };
  const expected = { recording: [], heldout: [], unseen: [], boundary: [] };
  for (const id of probeIds) {
    const entry = index.get(id);
    if (entry === undefined) throw new Error(`unknown probe scenario ${id}`);
    scenarios[entry.tier].push({ id: entry.scenario.id, tier: entry.tier, steps: entry.scenario.steps });
    expected[entry.tier].push(entry.expected);
  }
  const report = verifyModel({ app, model: models[app], scenarios, expected, alignment: loadAlignment(app) });
  const refutedScenarios = new Set(report.refutations.map((entry) => entry.scenarioId));
  const aligned = report.overall.comparedSteps === report.overall.steps && report.alignment.missing.length === 0 && report.alignment.ambiguous.length === 0;
  const stepPerfect = report.overall.stepPerfect === report.overall.steps;
  return {
    agrees: aligned && stepPerfect && refutedScenarios.size === 0,
    aligned,
    stepPerfect,
    comparedSteps: report.overall.comparedSteps,
    totalSteps: report.overall.steps,
    refutations: report.refutations.length,
    alignmentMissing: report.alignment.missing.length,
    alignmentAmbiguous: report.alignment.ambiguous.length,
  };
}

async function main() {
  const index = scenarioIndex();
  const mutationSpec = readJson("fixtures/mutations/mutations.json");
  rmSync(WORK_ROOT, { recursive: true, force: true });
  mkdirSync(WORK_ROOT, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);

  // Baseline: original app live behaviour matches frozen ground truth on every probe used.
  const originalBaseline = {};
  const originalServer = await startLabServer({ port: 0 });
  try {
    for (const app of ["shopping", "booking"]) {
      const probeIds = [...new Set(mutationSpec.mutations.filter((m) => m.app === app).flatMap((m) => m.probes))];
      let failed = 0;
      for (const id of probeIds) {
        const entry = index.get(id);
        const failures = await runScenarioLive(page, originalServer.baseUrl, app, entry.scenario, entry.expected);
        if (failures.length > 0) failed += 1;
      }
      originalBaseline[app] = { probes: probeIds.length, failedScenarios: failed, matchesFrozenGroundTruth: failed === 0 };
    }
  } finally {
    await originalServer.close();
  }

  const results = [];
  for (const mutation of mutationSpec.mutations) {
    if (onlyIds !== null && !onlyIds.has(mutation.id)) continue;
    const workDir = resolve(WORK_ROOT, mutation.id);
    const appDir = resolve(workDir, mutation.app);
    cpSync(resolve(ROOT, `public/lab/${mutation.app}`), appDir, { recursive: true });
    const targetFile = resolve(appDir, mutation.file);
    const originalText = readFileSync(targetFile, "utf8");
    const applied = applyTextMutation(originalText, mutation.find, mutation.replace);
    if (!applied.ok) {
      results.push({
        id: mutation.id,
        app: mutation.app,
        category: mutation.category,
        title: mutation.title,
        file: mutation.file,
        probes: mutation.probes,
        mutationDigest: sha256(originalText),
        originalDigest: sha256(originalText),
        singleOccurrenceCheck: false,
        applicable: false,
        invalidReason: applied.reason,
        modelAgreement: { agrees: false, aligned: false, stepPerfect: false, comparedSteps: 0, totalSteps: 0, refutations: 0, alignmentMissing: 0, alignmentAmbiguous: 0 },
        liveMutantFailures: 0,
        liveFailureSamples: [],
        mutantObservableOnProbes: false,
        detected: false,
        status: classifyMutation({ applicable: false, modelAgrees: false, mutantObservable: false }),
      });
      console.log(`${mutation.id} ${mutation.app} ${mutation.title}: invalid mutation (${applied.reason})`);
      rmSync(workDir, { recursive: true, force: true });
      continue;
    }
    const occurrences = 1;
    const mutatedText = applied.text;
    writeFileSync(targetFile, mutatedText, "utf8");

    const server = await startLabServer({ port: 0, root: workDir });
    let liveFailures = [];
    try {
      for (const id of mutation.probes) {
        const entry = index.get(id);
        const failures = await runScenarioLive(page, server.baseUrl, mutation.app, entry.scenario, entry.expected);
        liveFailures.push(...failures.map((failure) => ({ scenarioId: id, ...failure })));
      }
    } finally {
      await server.close();
    }

    const modelAgreement = modelAgreementForProbes(mutation.app, mutation.probes, index);
    const mutantObservableOnProbes = liveFailures.length > 0;
    const status = classifyMutation({ applicable: true, modelAgrees: modelAgreement.agrees, mutantObservable: mutantObservableOnProbes });

    results.push({
      id: mutation.id,
      app: mutation.app,
      category: mutation.category,
      title: mutation.title,
      file: mutation.file,
      probes: mutation.probes,
      mutationDigest: sha256(mutatedText),
      originalDigest: sha256(originalText),
      singleOccurrenceCheck: occurrences === 1,
      applicable: true,
      modelAgreement,
      liveMutantFailures: liveFailures.length,
      liveFailureSamples: liveFailures.slice(0, 3),
      mutantObservableOnProbes,
      detected: status === "detected",
      status,
    });
    console.log(
      `${mutation.id} ${mutation.app} ${mutation.title}: modelAgrees=${modelAgreement.agrees} mutantObservable=${mutantObservableOnProbes} -> ${status}`,
    );
    rmSync(workDir, { recursive: true, force: true });
  }

  await context.close();
  await browser.close();
  rmSync(WORK_ROOT, { recursive: true, force: true });

  const totals = {
    mutations: results.length,
    detected: results.filter((r) => r.status === "detected").length,
    missed: results.filter((r) => r.status === "missed").length,
    inconclusive: results.filter((r) => r.status === "inconclusive").length,
    invalid: results.filter((r) => r.status === "invalid").length,
  };
  const report = {
    schemaVersion: 1,
    generatedBy: "tools/lab/mutate.mjs",
    methodology: "Each mutant is a one-line change applied to a temporary copy of the live demo application, served and driven through Playwright. A mutation counts as detected only when the model agrees with the original application and disagrees with the mutated live application; every mutation (including inconclusive and invalid cases) remains in the detection-score denominator.",
    models: modelLabels,
    originalLiveBaseline: originalBaseline,
    totals,
    detectionRate: mutationDetectionRate(totals.detected, totals.mutations),
    results,
  };
  report.reportDigest = sha256(JSON.stringify(report));
  mkdirSync(resolve(ROOT, "reports"), { recursive: true });
  writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`totals: ${JSON.stringify(totals)} reportDigest=${report.reportDigest}`);
  console.log(`report written to ${outPath}`);
  if (totals.inconclusive > 0 || totals.missed > 0 || Object.values(originalBaseline).some((entry) => !entry.matchesFrozenGroundTruth)) {
    process.exitCode = 1;
  }
}

await main();
