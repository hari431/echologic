/**
 * EL-07 / EL-AUDIT-R03 — offline conformance of an extracted model against the frozen third-party oracle.
 *
 * Loads the extracted tip-calculator BehavioralModel, compiles it deterministically, then runs the
 * generic profile-driven verification engine with the declarative tip-calculator profile
 * (fixtures/verify/profiles/tip-calculator.json). No Gemini call is made and no expected value is
 * modified. Only fields that the model actually exposes are compared; unmapped actions are reported
 * through the alignment section.
 *
 * Usage:
 *   node tools/thirdparty/verify-model.mjs [--model path] [--out reports/tip-calculator.verify.json] [--json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileModel } from "../../dist/compiler/compile.js";
import { normalizeTieredScenarios } from "../../dist/verify/contracts.js";
import { verifyWithProfile } from "../../dist/verify/generic.js";
import { loadProfile } from "../../dist/verify/profiles.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
function valueOf(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}
const modelPath = valueOf("model", "fixtures/thirdparty/tip-calculator/extracted.model.json");
const outPath = valueOf("out", "reports/tip-calculator.verify.json");
const profileId = valueOf("profile", "tip-calculator");
const verificationVersion = valueOf("verification-version", null);
const SCENARIO_PATH = "fixtures/thirdparty/tip-calculator/scenarios.json";
const EXPECTED_PATH = "fixtures/thirdparty/tip-calculator/expected.json";
const TIERS = ["recording", "heldout", "unseen", "boundary"];

const model = JSON.parse(readFileSync(resolve(ROOT, modelPath), "utf8"));
const compiledResult = compileModel(model);
if (!compiledResult.ok) {
  console.error("model did not compile", JSON.stringify(compiledResult.diagnostics, null, 2));
  process.exit(2);
}
const compiled = compiledResult.compiled;
const scenarioFile = JSON.parse(readFileSync(resolve(ROOT, SCENARIO_PATH), "utf8"));
const expectedFile = JSON.parse(readFileSync(resolve(ROOT, EXPECTED_PATH), "utf8"));

const tieredInput = {};
for (const tier of TIERS) {
  tieredInput[tier] = (scenarioFile.tiers[tier] ?? []).map((scenario) => ({
    id: scenario.id,
    ...(typeof scenario.title === "string" ? { title: scenario.title } : {}),
    steps: scenario.steps,
  }));
}
const expected = {};
for (const tier of TIERS) {
  expected[tier] = tieredInput[tier].map((scenario) => ({
    id: scenario.id,
    steps: expectedFile.scenarios[scenario.id]?.steps ?? [],
  }));
}

const modelActions = compiled.actions.map((action) => ({ id: action.id, label: action.label, kind: action.kind }));
const report = verifyWithProfile({
  model,
  profile: loadProfile(profileId, ROOT),
  scenarios: normalizeTieredScenarios(tieredInput),
  expected,
  appLabel: "tip-calculator",
  reportExtras: { modelActions },
  ...(verificationVersion === null ? {} : { verificationVersion }),
});

writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(`app: tip-calculator (${report.modelId})`);
console.log(`compiled digest: ${report.compiledDigest}`);
console.log(`report digest:   ${report.reportDigest}`);
for (const tier of TIERS) {
  const m = report.tiers[tier];
  console.log(`  ${tier.padEnd(9)} scenarios=${m.scenarios} steps=${m.steps} compared=${m.comparedSteps} screen=${m.screenMatched} message=${m.messageMatched}/${m.messageCompared} value=${m.valuesMatched}/${m.valuesChecked} stepPerfect=${m.stepPerfect} flowsPerfect=${m.stepPerfectScenarios} nonAnswers=${JSON.stringify(m.nonAnswers)}`);
}
console.log(`ledger: confirmed=${report.ledger.confirmed.length} refuted=${report.ledger.refuted.length} unexplored=${report.ledger.unexplored.length} unsupported=${report.ledger.unsupported.length}`);
console.log(`alignment: resolved=${report.alignment.resolved} missing=${report.alignment.missing.length}`);
console.log(`report written to ${outPath}`);
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
