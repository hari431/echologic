import { describe, expect, it } from "vitest";
import { verifyModel, type AppAlignment, type ExpectedScenarioLike, type ScenarioLike } from "../src/verify/harness.js";
import { buildModel, script } from "./helpers.js";
import { simulate, compileModel } from "../src/index.js";

const ALIGNMENT: AppAlignment = {
  actionAliases: {
    "setField:x": ["Set x"],
    "increment:lamp": ["Go"],
    "decrement:lamp": ["Back"],
  },
  screenTitles: {
    "state-a": ["Screen A"],
    "state-b": ["Screen B"],
  },
};

const RECORDING_SCENARIO: ScenarioLike = {
  id: "mini-rec-01",
  tier: "recording",
  steps: [
    { action: "setField", field: "x", value: 5 },
    { action: "increment", product: "lamp" },
  ],
};
const HELDOUT_SCENARIO: ScenarioLike = {
  id: "mini-heldout-01",
  tier: "heldout",
  steps: [{ action: "increment", product: "lamp" }],
};
const RECORDING_EXPECTED: ExpectedScenarioLike = {
  id: "mini-rec-01",
  steps: [
    { screen: "state-a", message: null },
    { screen: "state-b", message: { kind: "info", text: "Went." } },
  ],
};
const HELDOUT_EXPECTED: ExpectedScenarioLike = {
  id: "mini-heldout-01",
  steps: [{ screen: "state-b", message: { kind: "info", text: "Went." } }],
};

function run(model: unknown, scenarios?: Partial<{ recording: ScenarioLike[]; heldout: ScenarioLike[] }>) {
  return verifyModel({
    app: "shopping",
    model,
    scenarios: {
      recording: scenarios?.recording ?? [RECORDING_SCENARIO],
      heldout: scenarios?.heldout ?? [HELDOUT_SCENARIO],
      unseen: [],
      boundary: [],
    },
    expected: {
      recording: [RECORDING_EXPECTED],
      heldout: [HELDOUT_EXPECTED],
      unseen: [],
      boundary: [],
    },
    alignment: ALIGNMENT,
  });
}

describe("EL-05 verification harness", () => {
  it("scores recorded and held-out tiers separately and confirms matched transitions", () => {
    const report = run(buildModel());
    expect(report.tiers.recording).toMatchObject({ scenarios: 1, steps: 2, comparedSteps: 2, screenMatched: 2, messageMatched: 2, stepPerfect: 2, stepPerfectScenarios: 1 });
    expect(report.tiers.heldout).toMatchObject({ scenarios: 1, steps: 1, comparedSteps: 1, screenMatched: 1, messageMatched: 1, stepPerfect: 1, stepPerfectScenarios: 1 });
    expect(report.overall.steps).toBe(3);
    expect(report.ledger.confirmed).toEqual(expect.arrayContaining(["tr-set-x", "tr-go"]));
    expect(report.ledger.refuted).toEqual([]);
    expect(report.alignment.missing).toEqual([]);
    expect(report.alignment.ambiguous).toEqual([]);
  });

  it("never counts a refuted transition as confirmed", () => {
    const model = buildModel((m) => {
      m.transitions[1].message = { kind: "info", text: "This is wrong." };
    });
    const report = run(model);
    expect(report.ledger.refuted).toContain("tr-go");
    expect(report.ledger.confirmed).not.toContain("tr-go");
    expect(report.tiers.recording.stepPerfect).toBe(1);
    expect(report.refutations.some((entry) => entry.field === "message" && entry.transitionId === "tr-go")).toBe(true);
  });

  it("reports missing mappings instead of guessing actions", () => {
    const model = buildModel((m) => {
      const labels = ["Alpha", "Beta", "Gamma"];
      m.actions.forEach((action: { label: string }, index: number) => (action.label = labels[index] ?? "Zeta"));
    });
    const report = run(model);
    expect(report.alignment.missing.length).toBe(2);
    expect(report.alignment.missing[0]?.scenarioId).toBe("mini-rec-01");
    expect(report.overall.comparedSteps).toBe(0);
    expect(report.tiers.heldout.stepPerfectScenarios).toBe(0);
    expect(report.ledger.unexplored.length).toBeGreaterThan(0);
  });

  it("reports ambiguous action mappings instead of choosing one", () => {
    const model = buildModel((m) => {
      m.actions.push({ id: "act-go-duplicate", screenId: "scr-a", kind: "click", label: "Go" });
    });
    const report = run(model);
    expect(report.alignment.ambiguous.length).toBeGreaterThan(0);
    expect(report.alignment.ambiguous[0]?.candidates).toEqual(expect.arrayContaining(["act-go", "act-go-duplicate"]));
  });

  it("resolves a first-step ambiguous label using the model's initial screen", () => {
    const model = buildModel((m) => {
      m.actions.push({ id: "act-go-other", screenId: "scr-b", kind: "click", label: "Go" });
    });
    const report = verifyModel({
      app: "shopping",
      model,
      scenarios: { recording: [{ id: "mini-first", tier: "recording", steps: [{ action: "increment", product: "lamp" }] }], heldout: [], unseen: [], boundary: [] },
      expected: { recording: [{ id: "mini-first", steps: [{ screen: "state-b", message: { kind: "info", text: "Went." } }] }], heldout: [], unseen: [], boundary: [] },
      alignment: ALIGNMENT,
    });
    expect(report.alignment.ambiguous).toEqual([]);
    expect(report.alignment.resolved).toBe(1);
    expect(report.overall.stepPerfect).toBe(1);
  });

  it("lists non-answers and unsupported guards in the ledger rather than as confirmations", () => {
    const model = buildModel((m) => {
      m.transitions[1].guards = ["lower(x) == 'a'"];
    });
    const report = run(model);
    expect(report.ledger.unsupported).toContain("tr-go");
    expect(report.ledger.confirmed).not.toContain("tr-go");
    expect(report.tiers.recording.nonAnswers["unsupported-guard"]).toBeGreaterThan(0);
  });

  it("scores predicted branches as confirmed only when the inferred transition matches ground truth", () => {
    const model = buildModel((m) => {
      m.branchHypotheses.push({
        id: "hyp-extra",
        description: "For values above ten the wizard jumps to Screen B",
        expr: "x > 10",
        status: "predicted",
        transitionId: "tr-extra",
      });
      m.transitions.unshift({
        id: "tr-extra",
        from: "scr-a",
        actionId: "act-go",
        guards: ["x > 10"],
        to: "scr-b",
        effects: [],
        message: { kind: "info", text: "Went." },
        messagePersists: false,
        evidence: null,
        status: "inferred",
      });
    });
    const report = run(model, {
      recording: [{ id: "mini-rec-01", tier: "recording", steps: [{ action: "setField", field: "x", value: 11 }, { action: "increment", product: "lamp" }] }],
    });
    expect(report.ledger.confirmed).toContain("tr-extra");
    expect(report.predictedBranches).toEqual([{ hypothesisId: "hyp-extra", transitionId: "tr-extra", status: "confirmed" }]);
  });

  it("is reproducible with GEMINI_API_KEY unset and changes digest when the model changes", () => {
    const previous = process.env["GEMINI_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    try {
      const first = run(buildModel());
      const second = run(buildModel());
      expect(first.reportDigest).toBe(second.reportDigest);
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
      const changed = run(
        buildModel((m) => {
          m.transitions[1].guards = ["x > 1"];
        }),
      );
      expect(changed.reportDigest).not.toBe(first.reportDigest);
    } finally {
      if (previous !== undefined) process.env["GEMINI_API_KEY"] = previous;
    }
  });

  it("keeps the simulated trace deterministic for the aligned scenario", () => {
    const compiled = compileModel(buildModel());
    if (!compiled.ok) throw new Error("expected compile");
    const a = simulate(compiled.compiled, script("one", [{ actionId: "act-go" }]));
    const b = simulate(compiled.compiled, script("one", [{ actionId: "act-go" }]));
    expect(a.traceDigest).toBe(b.traceDigest);
  });
});
