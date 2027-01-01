import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";
import {
  bookingExpectedFileSchema,
  bookingScenarioFileSchema,
  shoppingExpectedFileSchema,
  shoppingScenarioFileSchema,
  type BookingExpectedFile,
  type BookingScenarioFile,
  type LabTier,
  type ShoppingExpectedFile,
  type ShoppingScenarioFile,
} from "../fixtures/lab/oracle/types.js";
import { runBookingScenario } from "../fixtures/lab/oracle/booking-oracle.js";
import { runShoppingScenario } from "../fixtures/lab/oracle/shopping-oracle.js";
import { basisPointsOfCents, percentOfCents, roundHalfUp } from "../fixtures/lab/oracle/money.js";

const APPS = ["shopping", "booking"] as const;
const TIERS: LabTier[] = ["recording", "heldout", "unseen", "boundary"];

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8")) as unknown;
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(resolve(REPO_ROOT, path))).digest("hex");
}

type LoadedScenarioFile = ShoppingScenarioFile | BookingScenarioFile;
type LoadedExpectedFile = ShoppingExpectedFile | BookingExpectedFile;


function scenarioFile(app: (typeof APPS)[number], tier: LabTier): LoadedScenarioFile {
  const raw = readJson(`fixtures/lab/scenarios/${app}.${tier}.json`);
  return app === "shopping" ? shoppingScenarioFileSchema.parse(raw) : bookingScenarioFileSchema.parse(raw);
}

function expectedFile(app: (typeof APPS)[number], tier: LabTier): LoadedExpectedFile {
  const raw = readJson(`fixtures/lab/expected/${app}.${tier}.expected.json`);
  return app === "shopping" ? shoppingExpectedFileSchema.parse(raw) : bookingExpectedFileSchema.parse(raw);
}

type ScenarioEntry = { id: string; app: "shopping" | "booking"; tier: LabTier; valid: boolean; tags: string[] };

describe("lab scenarios and frozen ground truth", () => {
  const scenarioFiles = APPS.flatMap((app) => TIERS.map((tier) => ({ app, tier, file: scenarioFile(app, tier) })));
  const scenarioEntries: ScenarioEntry[] = [];
  for (const app of APPS) {
    for (const tier of TIERS) {
      for (const scenario of scenarioFile(app, tier).scenarios) {
        scenarioEntries.push({ id: scenario.id, app: scenario.app, tier: scenario.tier, valid: scenario.valid, tags: scenario.tags });
      }
    }
  }

  it("has the declared scenario inventory", () => {
    expect(scenarioEntries).toHaveLength(42);
    expect(scenarioEntries.filter((scenario) => scenario.app === "shopping")).toHaveLength(23);
    expect(scenarioEntries.filter((scenario) => scenario.app === "booking")).toHaveLength(19);
    expect(scenarioEntries.filter((scenario) => scenario.tier === "recording")).toHaveLength(11);
    expect(scenarioEntries.filter((scenario) => scenario.tier === "heldout")).toHaveLength(11);
    expect(scenarioEntries.filter((scenario) => scenario.tier === "unseen")).toHaveLength(8);
    expect(scenarioEntries.filter((scenario) => scenario.tier === "boundary")).toHaveLength(12);
    expect(scenarioEntries.filter((scenario) => scenario.valid)).toHaveLength(35);
    expect(scenarioEntries.filter((scenario) => !scenario.valid)).toHaveLength(7);
    const ids = scenarioEntries.map((scenario) => scenario.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps every scenario in its declared app and tier file", () => {
    for (const { app, tier, file } of scenarioFiles) {
      expect(file.app).toBe(app);
      expect(file.tier).toBe(tier);
      for (const scenario of file.scenarios) {
        expect(scenario.app).toBe(app);
        expect(scenario.tier).toBe(tier);
      }
    }
  });

  it("matches the independent oracle snapshot for snapshot", () => {
    for (const { app, tier, file } of scenarioFiles) {
      const expected = expectedFile(app, tier);
      expect(expected.scenarios).toHaveLength(file.scenarios.length);
      for (const [index, scenario] of file.scenarios.entries()) {
        const frozen = expected.scenarios[index];
        expect(frozen).toBeDefined();
        if (!frozen) continue;
        expect(frozen.id).toBe(scenario.id);
        expect(frozen.tier).toBe(scenario.tier);
        expect(frozen.valid).toBe(scenario.valid);
        const result =
          app === "shopping"
            ? runShoppingScenario(scenario.steps as never)
            : runBookingScenario(scenario.steps as never);
        expect(result.steps).toHaveLength(scenario.steps.length);
        expect(frozen.steps).toHaveLength(scenario.steps.length);
        expect(result.steps).toEqual(frozen.steps);
        expect(result.final).toEqual(frozen.steps[frozen.steps.length - 1]);
        const confirmed =
          app === "shopping"
            ? (result.final as { screen: string }).screen === "confirmation"
            : (result.final as { step: string }).step === "confirmation";
        expect(confirmed).toBe(scenario.valid);
      }
    }
  });

  it("matches the frozen manifest digests", () => {
    const manifest = readJson("fixtures/lab/frozen.json") as {
      fixtureSet: string;
      frozenBeforeGeminiExtraction: boolean;
      extractionState: { geminiIntegration: string; oracleAndAnswersIsolated: boolean };
      counts: { total: number; validTransactions: number; invalidTransactions: number; byTier: Record<string, number> };
      scenarioFiles: Record<string, string>;
      expectedFiles: Record<string, string>;
      oracleFiles: Record<string, string>;
    };
    expect(manifest.fixtureSet).toBe("el02-lab-v1");
    expect(manifest.frozenBeforeGeminiExtraction).toBe(true);
    expect(manifest.extractionState.geminiIntegration).toBe("not-started");
    expect(manifest.extractionState.oracleAndAnswersIsolated).toBe(true);
    expect(manifest.counts.total).toBe(42);
    expect(manifest.counts.validTransactions).toBe(35);
    expect(manifest.counts.invalidTransactions).toBe(7);
    expect(Object.keys(manifest.scenarioFiles)).toHaveLength(8);
    expect(Object.keys(manifest.expectedFiles)).toHaveLength(8);
    expect(Object.keys(manifest.oracleFiles)).toHaveLength(4);
    for (const group of [manifest.scenarioFiles, manifest.expectedFiles, manifest.oracleFiles]) {
      for (const [path, digest] of Object.entries(group)) {
        expect(sha256File(path), path).toBe(digest);
      }
    }
  });

  it("splits recording scenarios from held-out, unseen and boundary scenarios", () => {
    const plan = readJson("fixtures/lab/recording-plan.json") as {
      recordings: { recordingId: string; scenarioId: string; app: string }[];
    };
    const recordingIds = scenarioEntries
      .filter((entry) => entry.tier === "recording")
      .map((entry) => entry.id)
      .sort();
    const plannedIds = plan.recordings.map((entry) => entry.scenarioId).sort();
    expect(plannedIds).toEqual(recordingIds);
    expect(new Set(plan.recordings.map((entry) => entry.recordingId)).size).toBe(plan.recordings.length);
    for (const entry of plan.recordings) {
      expect(entry.recordingId).toMatch(/^application-[ab]_recording_\d{2}$/);
      expect(entry.scenarioId.startsWith(entry.app === "shopping" ? "shop-rec-" : "book-rec-")).toBe(true);
    }
    const nonRecordingIds = scenarioEntries.filter((entry) => entry.tier !== "recording").map((entry) => entry.id);
    for (const id of nonRecordingIds) {
      expect(plannedIds).not.toContain(id);
    }
  });

  it("uses explicit half-up integer-cent rounding", () => {
    expect(roundHalfUp(5, 2)).toBe(3);
    expect(roundHalfUp(4, 2)).toBe(2);
    expect(roundHalfUp(345, 10)).toBe(35);
    expect(percentOfCents(4200, 10)).toBe(420);
    expect(basisPointsOfCents(4200, 825)).toBe(347);
    expect(basisPointsOfCents(5400, 825)).toBe(446);
    expect(basisPointsOfCents(6750, 825)).toBe(557);
    expect(basisPointsOfCents(7000, 825)).toBe(578);
  });

  it("covers every advertised behavior at least once in every app", () => {
    const shoppingTags = new Set(scenarioEntries.filter((entry) => entry.app === "shopping").flatMap((entry) => entry.tags));
    const bookingTags = new Set(scenarioEntries.filter((entry) => entry.app === "booking").flatMap((entry) => entry.tags));
    for (const tag of [
      "welcome10",
      "freeship",
      "save5",
      "standard-delivery",
      "express-delivery",
      "pickup",
      "shipping-threshold",
      "tax-rounding",
      "validation",
      "empty-cart",
      "max-quantity",
      "reset",
      "auto-removal",
      "discount-cap",
    ]) {
      expect(shoppingTags.has(tag), `shopping tag ${tag}`).toBe(true);
    }
    for (const tag of [
      "welcome15",
      "student20",
      "addon5",
      "addons",
      "saturday-surcharge",
      "weekday-condition",
      "validation",
      "back-navigation",
      "persistent-message",
      "auto-removal",
      "reset",
      "discount-cap",
      "tax-rounding",
    ]) {
      expect(bookingTags.has(tag), `booking tag ${tag}`).toBe(true);
    }
  });
});
