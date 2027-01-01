import { describe, expect, it } from "vitest";
import { listDemoApps, listModels, listScenarios, loadReports } from "../src/server/lab-library.js";

type MutationTotals = { mutations: number; detected: number; missed: number; inconclusive: number };
type MutationReportShape = { totals: MutationTotals; results: unknown[] };
type ConformanceShape = { overall: { scenarios: number; steps: number; stepPerfect: number } };

describe("EL-UI-01 behavioral library reconciliation", () => {
  it("lists four models: two synthetic references and two live Gemini extractions", () => {
    const models = listModels();
    expect(models).toHaveLength(4);
    expect(models.filter((model) => model.extracted)).toHaveLength(2);
    expect(models.filter((model) => !model.extracted)).toHaveLength(2);
    expect(models.map((model) => model.id)).toEqual([
      "reference-shopping",
      "reference-booking",
      "live-shopping-recovered",
      "tip-calculator-extracted",
    ]);
  });

  it("exposes the recovered shopping extraction as a live Gemini model that compiles", () => {
    const recovered = listModels().find((model) => model.id === "live-shopping-recovered");
    expect(recovered).toBeDefined();
    expect(recovered?.extracted).toBe(true);
    expect(recovered?.sourceKind).toBe("live-gemini");
    expect(recovered?.app).toBe("shopping");
    expect(recovered?.compiles).toBe(true);
    expect(recovered?.compiledDigest).toBe("93fabcf0c7f12322fa386c4ee387d6edc106d89c508eec52472affcc96768ef7");
    expect(recovered?.modelId).toBe("extraction-shopping-lab-v1");
  });

  it("separates conformance reports by evidence kind, including the recovered shopping report", () => {
    const { conformance } = loadReports();
    expect(conformance).toHaveLength(4);
    expect(conformance.filter((entry) => entry.extracted)).toHaveLength(2);
    const liveShopping = conformance.find((entry) => entry.source === "reports/live/shopping.verify.json");
    expect(liveShopping?.kind).toBe("live-gemini");
    expect(liveShopping?.extracted).toBe(true);
    const tip = conformance.find((entry) => entry.source === "reports/tip-calculator.verify.json");
    expect(tip?.extracted).toBe(true);
    const synthetic = conformance.filter((entry) => !entry.extracted);
    expect(synthetic.map((entry) => entry.source).sort()).toEqual(["reports/reference-booking.verify.json", "reports/reference-shopping.verify.json"]);
    const recoveredOverall = (liveShopping?.report as ConformanceShape).overall;
    expect(recoveredOverall.steps).toBe(185);
    expect(recoveredOverall.stepPerfect).toBe(9);
  });

  it("labels every mutation report with its true evidence kind instead of calling 3/6 synthetic", () => {
    const { mutations } = loadReports();
    expect(mutations).toHaveLength(3);
    const synthetic = mutations.find((entry) => !entry.extracted);
    const syntheticReport = synthetic?.report as MutationReportShape | undefined;
    expect(synthetic?.source).toBe("reports/mutations.verify.json");
    expect(synthetic?.runnable).toBe(true);
    expect(syntheticReport?.totals).toEqual({ mutations: 16, detected: 16, missed: 0, inconclusive: 0 });

    const tip = mutations.find((entry) => entry.source === "reports/tip-calculator.mutations.json");
    const tipReport = tip?.report as MutationReportShape | undefined;
    expect(tip?.kind).toBe("live-gemini");
    expect(tip?.extracted).toBe(true);
    expect(tip?.runnable).toBe(false);
    expect(tipReport?.totals).toEqual({ mutations: 6, detected: 3, missed: 0, inconclusive: 3 });

    const shopping = mutations.find((entry) => entry.source === "reports/mutations.shopping-live.json");
    const shoppingReport = shopping?.report as MutationReportShape | undefined;
    expect(shopping?.kind).toBe("live-gemini");
    expect(shopping?.extracted).toBe(true);
    expect(shopping?.runnable).toBe(false);
    expect(shoppingReport?.totals).toEqual({ mutations: 8, detected: 0, missed: 0, inconclusive: 8 });

    for (const entry of mutations) {
      expect(entry.label.length).toBeGreaterThan(10);
      if (entry.extracted) expect(entry.label.toLowerCase()).not.toContain("synthetic");
      else expect(entry.label.toLowerCase()).toContain("synthetic");
    }
  });

  it("still exposes the two frozen demo applications and their scenario catalog", () => {
    const apps = listDemoApps();
    expect(apps.map((app) => app.id)).toEqual(["shopping", "booking"]);
    const scenarios = listScenarios();
    expect(scenarios["shopping"]?.["recording"]?.length ?? 0).toBeGreaterThan(0);
    expect(scenarios["booking"]?.["boundary"]?.length ?? 0).toBeGreaterThan(0);
  });
});
