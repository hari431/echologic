import { describe, expect, it } from "vitest";
import { normalizeScenarioStep, type ExpectedScenario, type Scenario, type VerificationProfile } from "../src/verify/contracts.js";
import { VerificationError, verifyWithProfile, type VerificationReport } from "../src/verify/generic.js";
import { fineModel } from "./qa03-models.js";

const PROFILE: VerificationProfile = {
  schemaVersion: 1,
  profileId: "qa04-fine-notice",
  actionAliases: {
    setDays: ["days late"],
    setCard: ["card status"],
    calculate: ["calculate"],
    waive: ["waive"],
    back: ["back to entry"],
    restart: ["start again"],
  },
  screenTitles: {
    entry: ["Late return"],
    summary: ["Fine summary"],
    waived: ["Waived"],
  },
  comparisons: [
    { id: "payableCents", expectedPath: "summary.payableCents", modelSource: "derived", modelName: "payableCents", compareAs: "cents" },
    { id: "fineCents", expectedPath: "summary.fineCents", modelSource: "values", modelName: "fineCents", compareAs: "cents" },
  ],
  valueBinding: { param: "value", coerceNumericStrings: true, dropUnsupportedValues: true },
};

function scenario(): Scenario {
  return {
    id: "fine-rec-01",
    tier: "recording",
    steps: [
      normalizeScenarioStep({ action: "setDays", value: 5 }),
      normalizeScenarioStep({ action: "setCard", value: "student" }),
      normalizeScenarioStep({ action: "calculate" }),
    ],
  };
}

function expectedScenario(): ExpectedScenario {
  return {
    id: "fine-rec-01",
    steps: [
      {
        screen: "entry",
        message: null,
        summary: { payableCents: 125, fineCents: 0 },
        variables: { daysLate: 5, cardStatus: "standard" },
        derived: { payableCents: 125 },
      },
      {
        screen: "entry",
        message: null,
        summary: { payableCents: 106, fineCents: 0 },
        variables: { daysLate: 5, cardStatus: "student" },
        derived: { payableCents: 106 },
      },
      {
        screen: "summary",
        message: { kind: "info", text: "Calculated." },
        summary: { payableCents: 106, fineCents: 106 },
        variables: { fineCents: 106 },
        derived: { payableCents: 106 },
      },
    ],
  };
}

function run(model: any, options: { profile?: VerificationProfile; scenarios?: Record<string, Scenario[]>; expected?: Record<string, ExpectedScenario[]> } = {}): VerificationReport {
  return verifyWithProfile({
    model,
    profile: options.profile ?? PROFILE,
    scenarios: (options.scenarios ?? { recording: [scenario()], heldout: [], unseen: [], boundary: [] }) as never,
    expected: (options.expected ?? { recording: [expectedScenario()], heldout: [], unseen: [], boundary: [] }) as never,
    appLabel: "qa04-fine-notice",
  });
}

function singleStepProfile(comparisons: VerificationProfile["comparisons"]): VerificationProfile {
  return {
    schemaVersion: 1,
    profileId: "qa04-single",
    actionAliases: { setDays: ["days late"] },
    screenTitles: { entry: ["Late return"] },
    comparisons,
    valueBinding: { param: "value", coerceNumericStrings: true, dropUnsupportedValues: true },
  };
}

describe("EL-QA-04 verification engine integrity", () => {
  it("matches a correct reconstructed model and is deterministic for identical inputs", () => {
    const first = run(fineModel());
    const second = run(fineModel());
    expect(first.refutations).toEqual([]);
    expect(first.overall).toMatchObject({
      scenarios: 1,
      steps: 3,
      comparedSteps: 3,
      screenMatched: 3,
      messageCompared: 3,
      messageMatched: 3,
      stepPerfect: 3,
      stepPerfectScenarios: 1,
    });
    expect(first.overall.valuesChecked).toBe(14);
    expect(first.overall.valuesMatched).toBe(14);
    expect(first.ledger.confirmed).toEqual(expect.arrayContaining(["tr-set-days", "tr-set-card", "tr-calc"]));
    expect(first.reportDigest).toBe(second.reportDigest);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("reports incorrect arithmetic as explicit mismatches", () => {
    const report = run(fineModel((model) => { model.derived[0].expr = "daysLate > 0 ? daysLate * 20 : 0"; }));
    expect(report.overall.stepPerfectScenarios).toBe(0);
    expect(report.overall.valuesMatched).toBeLessThan(report.overall.valuesChecked);
    expect(report.refutations.some((entry) => entry.field === "payableCents" && entry.expected === 125 && entry.actual === 100)).toBe(true);
    expect(report.ledger.refuted).toContain("tr-set-days");
  });

  it("reports an incorrect transition target as a screen mismatch", () => {
    const report = run(fineModel((model) => { model.transitions[0].to = "screen-summary"; }));
    expect(report.refutations.some((entry) => entry.field === "screen" && entry.expected === "entry" && entry.actual === "summary")).toBe(true);
    expect(report.overall.stepPerfectScenarios).toBe(0);
  });

  it("reports an incorrect guard and never treats the failed outcome as a match", () => {
    const report = run(
      fineModel((model) => { model.transitions[2].guards = ["daysLate > 0"]; }),
      {
        scenarios: {
          recording: [{ id: "fine-guard-01", tier: "recording", steps: [normalizeScenarioStep({ action: "calculate" })] }],
          heldout: [],
          unseen: [],
          boundary: [],
        },
        expected: {
          recording: [
            {
              id: "fine-guard-01",
              steps: [{ screen: "entry", message: { kind: "error", text: "Too late to calculate." }, summary: { payableCents: 0, fineCents: 0 } }],
            },
          ],
          heldout: [],
          unseen: [],
          boundary: [],
        },
      },
    );
    expect(report.tiers.recording.nonAnswers["guard-failed"]).toBe(1);
    expect(report.overall.stepPerfect).toBe(0);
    expect(report.overall.stepPerfectScenarios).toBe(0);
    expect(report.ledger.confirmed).toEqual([]);
  });

  it("reports a missing state update through the expected variable comparison", () => {
    const report = run(fineModel((model) => { model.transitions[2].effects = []; }));
    expect(report.refutations.some((entry) => entry.field === "variables.fineCents" && entry.expected === 106 && entry.actual === 0)).toBe(true);
    expect(report.overall.stepPerfectScenarios).toBe(0);
  });

  it("reports an incorrect initial value as a mismatch", () => {
    const report = run(fineModel((model) => { model.variables[1].initial = "student"; }));
    expect(report.refutations.some((entry) => entry.field === "payableCents" && entry.expected === 125 && entry.actual === 106)).toBe(true);
    expect(report.overall.stepPerfectScenarios).toBe(0);
  });

  it("keeps unsupported guards visible as non-answers rather than confirmations", () => {
    const report = run(fineModel((model) => { model.transitions[2].guards = ["lower(daysLate) == 'x'"]; }));
    expect(report.ledger.unsupported).toContain("tr-calc");
    expect(report.tiers.recording.nonAnswers["unsupported-guard"]).toBeGreaterThan(0);
    expect(report.overall.stepPerfectScenarios).toBe(0);
  });

  it("does not produce a perfect score when expected evidence is missing or shorter than the scenario", () => {
    const missing = run(fineModel(), {
      expected: { recording: [], heldout: [], unseen: [], boundary: [] },
    });
    expect(missing.overall.scenarios).toBe(1);
    expect(missing.overall.stepPerfectScenarios).toBe(0);
    expect(missing.overall.stepPerfect).toBe(0);

    const shorter = expectedScenario();
    shorter.steps = shorter.steps.slice(0, 2);
    const shorterReport = run(fineModel(), {
      expected: { recording: [shorter], heldout: [], unseen: [], boundary: [] },
    });
    expect(shorterReport.overall.stepPerfectScenarios).toBe(0);
    expect(shorterReport.refutations.some((entry) => entry.field === "scenario-steps")).toBe(true);
  });

  it("does not produce a perfect score when expected evidence has more steps than the scenario", () => {
    const longer = expectedScenario();
    longer.steps.push(structuredClone(longer.steps[2] as ExpectedScenario["steps"][number]));
    const report = run(fineModel(), {
      expected: { recording: [longer], heldout: [], unseen: [], boundary: [] },
    });
    expect(report.overall.comparedSteps).toBe(3);
    expect(report.overall.stepPerfectScenarios).toBe(0);
    expect(report.refutations).toContainEqual({
      scenarioId: "fine-rec-01",
      stepIndex: 3,
      transitionId: null,
      field: "scenario-steps",
      expected: 4,
      actual: 3,
    });
  });

  it("rejects duplicate scenario and expected identifiers instead of inflating coverage", () => {
    const duplicateScenario = scenario();
    expect(() =>
      run(fineModel(), {
        scenarios: { recording: [scenario(), duplicateScenario], heldout: [], unseen: [], boundary: [] },
        expected: { recording: [expectedScenario()], heldout: [], unseen: [], boundary: [] },
      }),
    ).toThrowError(VerificationError);

    expect(() =>
      run(fineModel(), {
        scenarios: { recording: [scenario()], heldout: [{ ...scenario(), tier: "heldout" }], unseen: [], boundary: [] },
        expected: { recording: [expectedScenario()], heldout: [], unseen: [], boundary: [] },
      }),
    ).toThrowError(/duplicate scenario id/);

    expect(() =>
      run(fineModel(), {
        expected: { recording: [expectedScenario(), expectedScenario()], heldout: [], unseen: [], boundary: [] },
      }),
    ).toThrowError(/duplicate expected scenario id/);
  });

  it("reports unsupported actions and ambiguous mappings without a false pass", () => {
    const unknownAction = run(fineModel(), {
      scenarios: {
        recording: [{ id: "unknown-01", tier: "recording", steps: [normalizeScenarioStep({ action: "mystery" })] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
      expected: {
        recording: [{ id: "unknown-01", steps: [{ screen: "entry", message: null, summary: { payableCents: 0, fineCents: 0 } }] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(unknownAction.alignment.missing).toHaveLength(1);
    expect(unknownAction.overall.comparedSteps).toBe(0);
    expect(unknownAction.overall.stepPerfectScenarios).toBe(0);

    const ambiguousModel = fineModel((model) => {
      model.actions.push({ id: "act-calc-duplicate", screenId: "screen-entry", kind: "click", label: "Calculate" });
    });
    const ambiguous = run(ambiguousModel);
    expect(ambiguous.alignment.ambiguous[0]?.candidates).toEqual(expect.arrayContaining(["act-calc", "act-calc-duplicate"]));
    expect(ambiguous.overall.comparedSteps).toBe(2);
    expect(ambiguous.overall.steps).toBe(3);
    expect(ambiguous.overall.stepPerfectScenarios).toBe(0);
  });

  it("distinguishes null not-applicable values from missing expected values", () => {
    const profile = singleStepProfile([
      { id: "payableCents", expectedPath: "summary.payableCents", modelSource: "derived", modelName: "payableCents", compareAs: "cents" },
    ]);
    const scenarios = {
      recording: [{ id: "null-01", tier: "recording" as const, steps: [normalizeScenarioStep({ action: "setDays", value: 5 })] }],
      heldout: [],
      unseen: [],
      boundary: [],
    };
    const nullExpected = run(fineModel(), {
      profile,
      scenarios,
      expected: {
        recording: [{ id: "null-01", steps: [{ screen: "entry", message: null, summary: { payableCents: null } }] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(nullExpected.alignment.valueMappingMissing).toBe(0);
    expect(nullExpected.overall.valuesChecked).toBe(0);
    expect(nullExpected.overall.stepPerfect).toBe(1);

    const missingExpected = run(fineModel(), {
      profile,
      scenarios,
      expected: {
        recording: [{ id: "null-01", steps: [{ screen: "entry", message: null, summary: {} }] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(missingExpected.alignment.valueMappingMissing).toBe(1);
    expect(missingExpected.overall.valuesChecked).toBe(0);
    expect(missingExpected.overall.stepPerfect).toBe(0);
  });

  it("does not count missing actual values as successful comparisons", () => {
    const profile = singleStepProfile([
      { id: "missingActual", expectedPath: "summary.payableCents", modelSource: "derived", modelName: "doesNotExist", compareAs: "cents" },
    ]);
    const report = run(fineModel(), {
      profile,
      scenarios: { recording: [{ id: "actual-01", tier: "recording", steps: [normalizeScenarioStep({ action: "setDays", value: 5 })] }], heldout: [], unseen: [], boundary: [] },
      expected: {
        recording: [{ id: "actual-01", steps: [{ screen: "entry", message: null, summary: { payableCents: 125 } }] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(report.alignment.valueMappingMissing).toBe(1);
    expect(report.overall.valuesChecked).toBe(0);
    expect(report.overall.stepPerfect).toBe(0);
  });

  it("compares numeric units consistently instead of converting mismatched base values", () => {
    const bothBase = singleStepProfile([
      { id: "days", expectedPath: "summary.days", modelSource: "values", modelName: "daysLate", compareAs: "cents" },
    ]);
    const scenarios = { recording: [{ id: "unit-01", tier: "recording" as const, steps: [normalizeScenarioStep({ action: "setDays", value: 5 })] }], heldout: [], unseen: [], boundary: [] };
    const mismatched = run(fineModel(), {
      profile: bothBase,
      scenarios,
      expected: { recording: [{ id: "unit-01", steps: [{ screen: "entry", message: null, summary: { days: 500 } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(mismatched.overall.valuesChecked).toBe(1);
    expect(mismatched.overall.valuesMatched).toBe(0);
    expect(mismatched.overall.stepPerfect).toBe(0);

    const baseToCents = run(fineModel(), {
      profile: singleStepProfile([
        { id: "payableCents", expectedPath: "summary.payableCents", modelSource: "values", modelName: "daysLate", compareAs: "cents" },
      ]),
      scenarios,
      expected: { recording: [{ id: "unit-01", steps: [{ screen: "entry", message: null, summary: { payableCents: 500 } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(baseToCents.overall.valuesChecked).toBe(1);
    expect(baseToCents.overall.valuesMatched).toBe(1);

    const centsToBase = run(fineModel(), {
      profile: singleStepProfile([
        { id: "days", expectedPath: "summary.days", modelSource: "derived", modelName: "payableCents", compareAs: "cents" },
      ]),
      scenarios,
      expected: { recording: [{ id: "unit-01", steps: [{ screen: "entry", message: null, summary: { days: 1.25 } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(centsToBase.overall.valuesChecked).toBe(1);
    expect(centsToBase.overall.valuesMatched).toBe(1);
  });

  it("aggregates per-tier metrics accurately into the overall totals", () => {
    const report = run(fineModel(), {
      scenarios: {
        recording: [scenario()],
        heldout: [{ id: "fine-held-01", tier: "heldout", steps: [normalizeScenarioStep({ action: "setDays", value: 5 })] }],
        unseen: [],
        boundary: [],
      },
      expected: {
        recording: [expectedScenario()],
        heldout: [{ id: "fine-held-01", steps: [structuredClone(expectedScenario().steps[0] as ExpectedScenario["steps"][number])] }],
        unseen: [],
        boundary: [],
      },
    });
    const tiers = Object.values(report.tiers);
    expect(report.overall.scenarios).toBe(tiers.reduce((sum, tier) => sum + tier.scenarios, 0));
    expect(report.overall.steps).toBe(tiers.reduce((sum, tier) => sum + tier.steps, 0));
    expect(report.overall.comparedSteps).toBe(tiers.reduce((sum, tier) => sum + tier.comparedSteps, 0));
    expect(report.overall.valuesChecked).toBe(tiers.reduce((sum, tier) => sum + tier.valuesChecked, 0));
    expect(report.overall.valuesMatched).toBe(tiers.reduce((sum, tier) => sum + tier.valuesMatched, 0));
    expect(report.overall.stepPerfect).toBe(tiers.reduce((sum, tier) => sum + tier.stepPerfect, 0));
    expect(report.overall.stepPerfectScenarios).toBe(tiers.reduce((sum, tier) => sum + tier.stepPerfectScenarios, 0));
    expect(report.overall.scenarios).toBe(2);
    expect(report.overall.stepPerfectScenarios).toBe(2);
  });

  it("never uses held-out expected evidence for a recording scenario", () => {
    const report = run(fineModel(), {
      scenarios: {
        recording: [{ id: "ev-01", tier: "recording", steps: [normalizeScenarioStep({ action: "setDays", value: 5 })] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
      expected: {
        recording: [],
        heldout: [{ id: "ev-01", steps: [{ screen: "entry", message: null, summary: { payableCents: 125, fineCents: 0 } }] }],
        unseen: [],
        boundary: [],
      },
    });
    expect(report.overall.scenarios).toBe(1);
    expect(report.overall.comparedSteps).toBe(1);
    expect(report.overall.stepPerfect).toBe(0);
    expect(report.overall.stepPerfectScenarios).toBe(0);
  });

  it("keeps empty verification evidence at zero without claiming a perfect score", () => {
    const report = verifyWithProfile({
      model: fineModel(),
      profile: PROFILE,
      scenarios: { recording: [], heldout: [], unseen: [], boundary: [] },
      expected: { recording: [], heldout: [], unseen: [], boundary: [] },
      appLabel: "qa04-empty",
    });
    expect(report.overall.scenarios).toBe(0);
    expect(report.overall.steps).toBe(0);
    expect(report.overall.comparedSteps).toBe(0);
    expect(report.overall.stepPerfectScenarios).toBe(0);
    expect(report.ledger.confirmed).toEqual([]);
    expect(report.ledger.unexplored.length).toBeGreaterThan(0);
  });
});
