import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  FIXTURE_SET,
  bookingExpectedFileSchema,
  bookingScenarioFileSchema,
  shoppingExpectedFileSchema,
  shoppingScenarioFileSchema,
  type LabTier,
} from "../../fixtures/lab/oracle/types.js";
import { runShoppingScenario } from "../../fixtures/lab/oracle/shopping-oracle.js";
import { runBookingScenario } from "../../fixtures/lab/oracle/booking-oracle.js";

const ROOT = process.cwd();
const SCENARIO_DIR = resolve(ROOT, "fixtures/lab/scenarios");
const EXPECTED_DIR = resolve(ROOT, "fixtures/lab/expected");
const ORACLE_DIR = resolve(ROOT, "fixtures/lab/oracle");

const APPS = ["shopping", "booking"] as const;
const TIERS: LabTier[] = ["recording", "heldout", "unseen", "boundary"];

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

mkdirSync(EXPECTED_DIR, { recursive: true });

const scenarioDigests: Record<string, string> = {};
const expectedDigests: Record<string, string> = {};
const counts = {
  total: 0,
  byApp: { shopping: 0, booking: 0 } as Record<string, number>,
  byTier: { recording: 0, heldout: 0, unseen: 0, boundary: 0 } as Record<string, number>,
  validTransactions: 0,
  invalidTransactions: 0,
  byAppTier: {} as Record<string, { total: number; valid: number; invalid: number }>,
};
const recordingPlan = {
  schemaVersion: 1,
  fixtureSet: FIXTURE_SET,
  note: "Only recording-tier scenarios are listed. Held-out, unseen and boundary scenarios are never recorded or uploaded.",
  recordings: [] as { recordingId: string; scenarioId: string; app: string; neutralLabel: string }[],
};

for (const app of APPS) {
  let recordingIndex = 0;
  for (const tier of TIERS) {
    const scenarioRel = `fixtures/lab/scenarios/${app}.${tier}.json`;
    const scenarioPath = resolve(ROOT, scenarioRel);
    const raw = readJson(scenarioPath);
    const parsed = app === "shopping" ? shoppingScenarioFileSchema.parse(raw) : bookingScenarioFileSchema.parse(raw);
    if (parsed.app !== app || parsed.tier !== tier) {
      throw new Error(`${scenarioRel} declares app=${parsed.app} tier=${parsed.tier}`);
    }
    scenarioDigests[scenarioRel] = sha256File(scenarioPath);

    const expectedScenarios = [];
    const appTierCount = { total: 0, valid: 0, invalid: 0 };
    for (const scenario of parsed.scenarios) {
      if (scenario.tier !== tier) throw new Error(`${scenario.id} tier does not match its file`);
      const result =
        app === "shopping"
          ? runShoppingScenario(scenario.steps as never)
          : runBookingScenario(scenario.steps as never);
      const final = result.final;
      const confirmed = app === "shopping" ? (final as { screen: string }).screen === "confirmation" : (final as { step: string }).step === "confirmation";
      if (confirmed !== scenario.valid) {
        throw new Error(
          `${scenario.id}: valid=${scenario.valid} but the independent outcome is confirmed=${confirmed}`,
        );
      }
      expectedScenarios.push({ id: scenario.id, tier, valid: scenario.valid, steps: result.steps });
      counts.total += 1;
      counts.byApp[app] = (counts.byApp[app] ?? 0) + 1;
      counts.byTier[tier] = (counts.byTier[tier] ?? 0) + 1;
      if (scenario.valid) counts.validTransactions += 1;
      else counts.invalidTransactions += 1;
      appTierCount.total += 1;
      if (scenario.valid) appTierCount.valid += 1;
      else appTierCount.invalid += 1;
      if (tier === "recording") {
        recordingIndex += 1;
        recordingPlan.recordings.push({
          recordingId: `application-${app === "shopping" ? "a" : "b"}_recording_${String(recordingIndex).padStart(2, "0")}`,
          scenarioId: scenario.id,
          app,
          neutralLabel: `${app}-${recordingIndex}`,
        });
      }
    }
    counts.byAppTier[`${app}.${tier}`] = appTierCount;

    const expectedRel = `fixtures/lab/expected/${app}.${tier}.expected.json`;
    const expectedFile = {
      schemaVersion: 1,
      fixtureSet: FIXTURE_SET,
      app,
      tier,
      oracle: app === "shopping" ? "shopping-oracle-v1" : "booking-oracle-v1",
      scenarios: expectedScenarios,
    };
    if (app === "shopping") shoppingExpectedFileSchema.parse(expectedFile);
    else bookingExpectedFileSchema.parse(expectedFile);
    const expectedPath = resolve(ROOT, expectedRel);
    writeFileSync(expectedPath, `${JSON.stringify(expectedFile, null, 2)}\n`, "utf8");
    expectedDigests[expectedRel] = sha256File(expectedPath);
  }
}

const oracleFiles: Record<string, string> = {};
for (const file of readdirSync(ORACLE_DIR).sort()) {
  if (!file.endsWith(".ts")) continue;
  const rel = `fixtures/lab/oracle/${file}`;
  oracleFiles[rel] = sha256File(resolve(ROOT, rel));
}

const recordingPlanPath = resolve(ROOT, "fixtures/lab/recording-plan.json");
writeFileSync(recordingPlanPath, `${JSON.stringify(recordingPlan, null, 2)}\n`, "utf8");

const manifest = {
  schemaVersion: 1,
  fixtureSet: FIXTURE_SET,
  frozenOn: "2027-01-01",
  frozenBeforeGeminiExtraction: true,
  extractionState: {
    geminiIntegration: "not-started",
    oracleAndAnswersIsolated: true,
  },
  counts,
  recordingPlan: "fixtures/lab/recording-plan.json",
  scenarioFiles: scenarioDigests,
  expectedFiles: expectedDigests,
  oracleFiles,
};
writeFileSync(resolve(ROOT, "fixtures/lab/frozen.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Frozen ${counts.total} scenarios (${counts.byApp.shopping} shopping, ${counts.byApp.booking} booking).`);
console.log(`Valid: ${counts.validTransactions}, invalid: ${counts.invalidTransactions}.`);
console.log("Tiers:", counts.byTier);
console.log(`Expected files: ${Object.keys(expectedDigests).length}; oracle files: ${Object.keys(oracleFiles).length}.`);
