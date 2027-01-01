import { describe, expect, it } from "vitest";
import { compileModel } from "../src/compiler/compile.js";
import { simulate, type SimulationResult } from "../src/simulator/simulate.js";
import { fixtureJson, fixtureScript } from "./helpers.js";

type ExpectedTrace = {
  modelId: string;
  outcome: string;
  traceDigest: string;
  finalScreen: string;
  finalMessage: string;
  steps: Array<{
    actionId: string;
    outcome: string;
    transitionId: string | null;
    screen: string;
    message: string | null;
    stateMessage: string | null;
    values: Record<string, string | number | boolean>;
    derived: Record<string, string | number | boolean>;
  }>;
};

const FIXTURES = [
  { name: "booking", expectedWarnings: 0 },
  { name: "checkout", expectedWarnings: 1 },
] as const;

function runFixture(name: string): { result: SimulationResult; digest: string } {
  const compiled = compileModel(fixtureJson(`synthetic/${name}/model.json`));
  if (!compiled.ok) throw new Error(`${name} fixture did not compile: ${JSON.stringify(compiled.diagnostics)}`);
  const script = fixtureScript(`synthetic/${name}/script.json`);
  return { result: simulate(compiled.compiled, script), digest: compiled.digest };
}

describe.each(FIXTURES)("synthetic fixture: $name", ({ name, expectedWarnings }) => {
  it("compiles, with only the expected warnings", () => {
    const compiled = compileModel(fixtureJson(`synthetic/${name}/model.json`));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(compiled.diagnostics.filter((d) => d.severity === "warning")).toHaveLength(expectedWarnings);
    expect(compiled.compiled.schemaVersion).toBe(1);
    expect(compiled.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("matches the hand-authored expected trace step for step", () => {
    const expected = fixtureJson<ExpectedTrace>(`synthetic/${name}/expected.json`);
    const { result } = runFixture(name);
    expect(result.outcome).toBe(expected.outcome);
    expect(result.modelId).toBe(expected.modelId);
    expect(result.finalState.screen).toBe(expected.finalScreen);
    expect(result.finalState.message).toBe(expected.finalMessage);
    expect(result.steps).toHaveLength(expected.steps.length);
    expected.steps.forEach((expectedStep, index) => {
      const actual = result.steps[index];
      expect(actual, `step ${index + 1}`).toMatchObject({
        index,
        actionId: expectedStep.actionId,
        outcome: expectedStep.outcome,
        transitionId: expectedStep.transitionId,
        toScreen: expectedStep.screen,
        message: expectedStep.message,
        state: { screen: expectedStep.screen, message: expectedStep.stateMessage },
        values: expectedStep.values,
        derived: expectedStep.derived,
      });
    });
  });

  it("yields the golden trace digest", () => {
    const expected = fixtureJson<ExpectedTrace>(`synthetic/${name}/expected.json`);
    expect(runFixture(name).result.traceDigest).toBe(expected.traceDigest);
  });

  it("produces identical digests across two independent executions", () => {
    const first = runFixture(name);
    const second = runFixture(name);
    expect(first.digest).toBe(second.digest);
    expect(first.result.traceDigest).toBe(second.result.traceDigest);
    expect(JSON.stringify(first.result)).toBe(JSON.stringify(second.result));
  });
});

describe("checkout fixture: unsupported guard", () => {
  it("returns unsupported-guard for the transition whose guard needs lookahead", () => {
    const compiled = compileModel(fixtureJson("synthetic/checkout/model.json"));
    if (!compiled.ok) throw new Error("checkout fixture did not compile");
    const script = fixtureScript("synthetic/checkout/script.json");
    const steps = [
      { actionId: "act-quantity", value: 2 },
      { actionId: "act-continue" },
      { actionId: "act-coupon", value: "SAVE10" },
      { actionId: "act-check-coupon" },
      { actionId: "act-express", value: true },
      { actionId: "act-pay" },
    ];
    const result = simulate(compiled.compiled, { ...script, steps });
    expect(result.steps[3]).toMatchObject({ actionId: "act-check-coupon", outcome: "unsupported-guard", transitionId: null });
    expect(result.steps[4]).toMatchObject({ actionId: "act-express", outcome: "ok", transitionId: "tr-express-select" });
    expect(result.steps[5]).toMatchObject({ actionId: "act-pay", outcome: "ok", transitionId: "tr-pay-ok" });
    expect(result.outcome).toBe("unsupported-guard");
  });
});

describe("booking fixture: inferred branch", () => {
  it("evaluates the inferred transition from the branch hypothesis when its guard holds", () => {
    const compiled = compileModel(fixtureJson("synthetic/booking/model.json"));
    if (!compiled.ok) throw new Error("booking fixture did not compile");
    const inferred = compiled.compiled.transitions.find((t) => t.id === "tr-review-group");
    expect(inferred?.status).toBe("inferred");
    expect(inferred?.evidence).toBeNull();
    const hypothesis = compiled.compiled.branchHypotheses.find((h) => h.transitionId === "tr-review-group");
    expect(hypothesis?.expr).toBe('promo == "GROUP" && guests >= 4');
  });

  it("does not take the inferred branch for fewer than four guests", () => {
    const compiled = compileModel(fixtureJson("synthetic/booking/model.json"));
    if (!compiled.ok) throw new Error("booking fixture did not compile");
    const script = fixtureScript("synthetic/booking/script.json");
    const result = simulate(compiled.compiled, {
      ...script,
      steps: [
        { actionId: "act-guests", value: 2 },
        { actionId: "act-continue" },
        { actionId: "act-promo", value: "GROUP" },
        { actionId: "act-review" },
      ],
    });
    expect(result.steps[3]).toMatchObject({ outcome: "ok", transitionId: "tr-review-invalid", message: "Promo code not recognised." });
  });
});
