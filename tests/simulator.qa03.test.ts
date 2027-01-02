import { describe, expect, it } from "vitest";
import { compileModel } from "../src/compiler/compile.js";
import type { CompiledModel } from "../src/model/compiled.js";
import { OUTCOMES, simulate, SimulationScriptError, type ActionScript } from "../src/simulator/index.js";
import { fineModel, fineScript } from "./qa03-models.js";

function compileFine(mutate?: (model: any) => void): CompiledModel {
  const result = compileModel(fineModel(mutate));
  if (!result.ok) throw new Error(`expected the synthetic model to compile: ${JSON.stringify(result.diagnostics)}`);
  return result.compiled;
}

const rawScript = (steps: unknown[]): ActionScript => ({ schemaVersion: 1, name: "raw", steps }) as unknown as ActionScript;

describe("EL-QA-03 simulator: initialization and valid execution", () => {
  it("initializes the declared initial screen, variables and derived values", () => {
    const compiled = compileFine();
    const result = simulate(compiled, fineScript("empty", []));
    expect(result.outcome).toBe("ok");
    expect(result.steps).toEqual([]);
    expect(result.finalState).toEqual({
      screen: "screen-entry",
      message: null,
      values: { cardStatus: "standard", daysLate: 0, fineCents: 0, waived: false },
      derived: { baseCents: 0, discountCents: 0, eligibleForWaiver: false, payableCents: 0 },
    });
  });

  it("executes a valid multi-step flow with derived arithmetic and messages", () => {
    const compiled = compileFine();
    const result = simulate(
      compiled,
      fineScript("student-flow", [
        { actionId: "act-set-days", value: 5 },
        { actionId: "act-set-card", value: "student" },
        { actionId: "act-calc" },
      ]),
    );
    expect(result.outcome).toBe("ok");
    expect(result.steps[2]).toMatchObject({
      outcome: "ok",
      transitionId: "tr-calc",
      fromScreen: "screen-entry",
      toScreen: "screen-summary",
      message: "Calculated.",
      state: { screen: "screen-summary", message: null },
    });
    expect(result.steps[2]?.values).toMatchObject({ daysLate: 5, cardStatus: "student", fineCents: 106, waived: false });
    expect(result.steps[2]?.derived).toMatchObject({ baseCents: 125, discountCents: 19, payableCents: 106, eligibleForWaiver: true });
    expect(result.finalState.screen).toBe("screen-summary");
    expect(result.finalState.values.fineCents).toBe(106);
  });

  it("continues the flow through waiver confirmation and restart", () => {
    const compiled = compileFine();
    const result = simulate(
      compiled,
      fineScript("waive", [
        { actionId: "act-set-days", value: 5 },
        { actionId: "act-set-card", value: "staff" },
        { actionId: "act-calc" },
        { actionId: "act-waive" },
        { actionId: "act-restart" },
      ]),
    );
    expect(result.steps.map((step) => step.outcome)).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    expect(result.steps[2]?.values.fineCents).toBe(125);
    expect(result.steps[3]).toMatchObject({
      transitionId: "tr-waive",
      toScreen: "screen-waived",
      message: "Fine waived.",
      state: { screen: "screen-waived", message: null },
    });
    expect(result.steps[3]?.values).toMatchObject({ waived: true, fineCents: 0 });
    expect(result.steps[4]).toMatchObject({ transitionId: "tr-restart", toScreen: "screen-entry" });
    expect(result.finalState.screen).toBe("screen-entry");
    expect(result.finalState.values).toMatchObject({ waived: false, fineCents: 0 });
  });

  it("returns unknown-action and unmodelled without changing state", () => {
    const compiled = compileFine();
    const unknown = simulate(compiled, fineScript("unknown", [{ actionId: "act-ghost" }]));
    expect(unknown.steps[0]).toMatchObject({ outcome: "unknown-action", transitionId: null, state: { screen: "screen-entry", message: null } });
    expect(unknown.finalState.values.daysLate).toBe(0);

    const unmodelled = simulate(compiled, fineScript("unmodelled", [{ actionId: "act-waive" }]));
    expect(unmodelled.steps[0]).toMatchObject({ outcome: "unmodelled", transitionId: null });
    expect(unmodelled.outcome).toBe("unmodelled");
    expect(unmodelled.finalState.screen).toBe("screen-entry");
  });

  it("only ever reports outcomes from the closed set", () => {
    const compiled = compileFine();
    const results = [
      simulate(compiled, fineScript("a", [{ actionId: "act-set-days", value: 3 }, { actionId: "act-calc" }])),
      simulate(compiled, fineScript("b", [{ actionId: "act-ghost" }])),
      simulate(compiled, fineScript("c", [{ actionId: "act-waive" }])),
      simulate(compiled, fineScript("d", [{ actionId: "act-set-days", value: -1 }, { actionId: "act-calc" }])),
      simulate(compiled, fineScript("e", [{ actionId: "act-set-days", value: 1 }, { actionId: "act-set-days", value: 2 }]), { maxSteps: 1 }),
    ];
    for (const result of results) {
      expect(OUTCOMES).toContain(result.outcome);
      for (const step of result.steps) expect(OUTCOMES).toContain(step.outcome);
    }
  });
});

describe("EL-QA-03 simulator: guards, priority and persistence", () => {
  it("fires the first declared transition when guards pass and falls through when they fail", () => {
    const compiled = compileFine();
    const accepted = simulate(compiled, fineScript("accepted", [{ actionId: "act-set-days", value: 30 }, { actionId: "act-calc" }]));
    expect(accepted.steps[1]).toMatchObject({ transitionId: "tr-calc", outcome: "ok", toScreen: "screen-summary" });
    expect(accepted.steps[1]?.values.fineCents).toBe(750);

    const rejected = simulate(compiled, fineScript("rejected", [{ actionId: "act-set-days", value: 40 }, { actionId: "act-calc" }]));
    expect(rejected.steps[1]).toMatchObject({
      transitionId: "tr-calc-reject",
      outcome: "ok",
      fromScreen: "screen-entry",
      toScreen: "screen-entry",
      message: "Too late to calculate.",
      state: { screen: "screen-entry", message: "Too late to calculate." },
    });
  });

  it("reports guard-failed when no candidate guard passes and keeps state", () => {
    const compiled = compileFine();
    const result = simulate(compiled, fineScript("guard-failed", [{ actionId: "act-set-days", value: -1 }, { actionId: "act-calc" }]));
    expect(result.steps[1]).toMatchObject({ outcome: "guard-failed", transitionId: null, state: { screen: "screen-entry" } });
    expect(result.outcome).toBe("guard-failed");
    expect(result.finalState.screen).toBe("screen-entry");
    expect(result.finalState.values.fineCents).toBe(0);
  });

  it("keeps state intact when an input action's own transition is blocked by a guard", () => {
    const compiled = compileFine((model) => (model.transitions[0].guards = ["daysLate >= 0"]));
    const result = simulate(compiled, fineScript("blocked-input", [{ actionId: "act-set-days", value: -5 }]));
    expect(result.steps[0]).toMatchObject({ outcome: "guard-failed", transitionId: null });
    expect(result.finalState.values.daysLate).toBe(0);
    expect(result.steps[0]?.values.daysLate).toBe(0);
  });

  it("carries a persisted rejection message across the next input and clears it on a fresh message", () => {
    const compiled = compileFine();
    const result = simulate(
      compiled,
      fineScript("persisted", [
        { actionId: "act-set-days", value: 40 },
        { actionId: "act-calc" },
        { actionId: "act-set-days", value: 5 },
        { actionId: "act-calc" },
      ]),
    );
    expect(result.steps[1]?.state.message).toBe("Too late to calculate.");
    expect(result.steps[2]).toMatchObject({ transitionId: "tr-set-days", message: "Too late to calculate.", state: { message: "Too late to calculate." } });
    expect(result.steps[3]).toMatchObject({ transitionId: "tr-calc", message: "Calculated.", state: { screen: "screen-summary", message: null } });
  });

  it("rejects a waiver for an ineligible card through the second declared candidate", () => {
    const compiled = compileFine();
    const result = simulate(
      compiled,
      fineScript("ineligible", [
        { actionId: "act-set-days", value: 5 },
        { actionId: "act-calc" },
        { actionId: "act-waive" },
      ]),
    );
    expect(result.steps[2]).toMatchObject({
      transitionId: "tr-waive-reject",
      outcome: "ok",
      toScreen: "screen-summary",
      message: "Not eligible for a waiver.",
      state: { screen: "screen-summary", message: null },
    });
    expect(result.finalState.values).toMatchObject({ waived: false, fineCents: 125 });
  });

  it("stops the candidate scan on an unsupported guard instead of falling through", () => {
    const compiled = compileFine((model) => (model.transitions[2].guards = ["lower(cardStatus) == 'x'"]));
    const result = simulate(compiled, fineScript("unsupported", [{ actionId: "act-set-days", value: 40 }, { actionId: "act-calc" }]));
    expect(result.steps[1]).toMatchObject({ outcome: "unsupported-guard", transitionId: null, state: { screen: "screen-entry" } });
    expect(result.outcome).toBe("unsupported-guard");

    const earlierFails = compileFine((model) => (model.transitions[2].guards = ["daysLate > 100", "lower(cardStatus) == 'x'"]));
    const fallthrough = simulate(earlierFails, fineScript("earlier-fails", [{ actionId: "act-set-days", value: 5 }, { actionId: "act-calc" }]));
    expect(fallthrough.steps[1]).toMatchObject({ outcome: "guard-failed", transitionId: null });
  });
});

describe("EL-QA-03 simulator: numeric precision, boundaries and non-finite values", () => {
  it("applies exact money helpers on the sampled boundaries", () => {
    const compiled = compileFine((model) => {
      model.derived.push({ name: "decimalCents", expr: "cents(1.005)" });
      model.derived.push({ name: "halfUpQuotient", expr: "roundHalfUp(1875, 100)" });
      model.derived.push({ name: "binaryTie", expr: "round2(2.675)" });
      model.derived.push({ name: "majorUnits", expr: "fromCents(106)" });
    });
    const result = simulate(compiled, fineScript("precision", []));
    expect(result.finalState.derived).toMatchObject({
      decimalCents: 101,
      halfUpQuotient: 19,
      binaryTie: 2.68,
      majorUnits: 1.06,
    });
  });

  it("handles the accepted boundaries of the guard range", () => {
    const compiled = compileFine();
    const zero = simulate(compiled, fineScript("zero-days", [{ actionId: "act-calc" }]));
    expect(zero.steps[0]).toMatchObject({ transitionId: "tr-calc", outcome: "ok" });
    expect(zero.finalState.values.fineCents).toBe(0);

    const thirty = simulate(compiled, fineScript("thirty-days", [{ actionId: "act-set-days", value: 30 }, { actionId: "act-calc" }]));
    expect(thirty.steps[1]).toMatchObject({ transitionId: "tr-calc" });
    expect(thirty.finalState.values.fineCents).toBe(750);

    const thirtyOne = simulate(compiled, fineScript("thirty-one-days", [{ actionId: "act-set-days", value: 31 }, { actionId: "act-calc" }]));
    expect(thirtyOne.steps[1]).toMatchObject({ transitionId: "tr-calc-reject", message: "Too late to calculate." });
  });

  it("turns a runtime non-finite derived value into an explicit non-finite outcome without changing state", () => {
    const compiled = compileFine((model) => {
      model.variables.push({ name: "divisor", type: "number", initial: 0 });
      model.derived.push({ name: "ratio", expr: "payableCents / divisor" });
    });
    const result = simulate(compiled, fineScript("non-finite-derived", [{ actionId: "act-set-days", value: 5 }]));
    expect(result.steps[0]).toMatchObject({ outcome: "non-finite", transitionId: null, state: { screen: "screen-entry" } });
    expect(result.outcome).toBe("non-finite");
    expect(result.finalState.values.daysLate).toBe(0);
  });

  it("turns a runtime non-finite effect value into an explicit non-finite outcome without changing state", () => {
    const compiled = compileFine((model) => {
      model.variables.push({ name: "divisor", type: "number", initial: 0 });
      model.transitions[2].effects = [{ target: "fineCents", expr: "payableCents / divisor" }];
    });
    const result = simulate(compiled, fineScript("non-finite-effect", [{ actionId: "act-set-days", value: 5 }, { actionId: "act-calc" }]));
    expect(result.steps[1]).toMatchObject({ outcome: "non-finite", transitionId: null, fromScreen: "screen-entry", toScreen: "screen-entry" });
    expect(result.finalState.screen).toBe("screen-entry");
    expect(result.finalState.values.fineCents).toBe(0);
  });

  it("turns an invalid numeric argument and a mid-effect failure into unsupported-value without partial state", () => {
    const invalid = compileFine((model) => {
      model.variables.push({ name: "divisor", type: "number", initial: 0 });
      model.transitions[2].effects = [
        { target: "fineCents", expr: "999" },
        { target: "fineCents", expr: "roundHalfUp(payableCents, divisor)" },
      ];
    });
    const result = simulate(invalid, fineScript("invalid-arg", [{ actionId: "act-set-days", value: 5 }, { actionId: "act-calc" }]));
    expect(result.steps[1]).toMatchObject({ outcome: "unsupported-value", transitionId: null });
    expect(result.outcome).toBe("unsupported-value");
    expect(result.finalState.screen).toBe("screen-entry");
    expect(result.finalState.values.fineCents).toBe(0);
    expect(result.steps[1]?.state).toEqual({ screen: "screen-entry", message: null });
  });

  it("rejects non-finite script values instead of writing them into variable state", () => {
    const compiled = compileFine();
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => simulate(compiled, rawScript([{ actionId: "act-set-days", value }]))).toThrow(SimulationScriptError);
    }
    const finite = simulate(compiled, fineScript("finite", [{ actionId: "act-set-days", value: 3 }]));
    expect(finite.outcome).toBe("ok");
    expect(finite.finalState.values.daysLate).toBe(3);
  });
});

describe("EL-QA-03 simulator: script validation", () => {
  const compiled = compileFine();

  it("rejects missing, mistyped and unexpected values as script errors", () => {
    expect(() => simulate(compiled, fineScript("missing", [{ actionId: "act-set-days" }]))).toThrow(/requires a value/);
    expect(() => simulate(compiled, fineScript("wrong-type", [{ actionId: "act-set-days", value: "five" }]))).toThrow(/expects a number value/);
    expect(() => simulate(compiled, fineScript("extra-value", [{ actionId: "act-calc", value: 1 }]))).toThrow(/does not accept a value/);
    expect(() => simulate(compiled, rawScript([{ actionId: "act-set-days", value: null }]))).toThrow(SimulationScriptError);
    expect(() => simulate(compiled, fineScript("bad-limit", [{ actionId: "act-calc" }]), { maxSteps: 0 })).toThrow(SimulationScriptError);
    expect(() => simulate(compiled, fineScript("bad-limit", [{ actionId: "act-calc" }]), { maxSteps: 1.5 })).toThrow(SimulationScriptError);
  });

  it("stops at the configured step budget with a final step-limit record", () => {
    const result = simulate(
      compiled,
      fineScript("budget", [
        { actionId: "act-set-days", value: 1 },
        { actionId: "act-set-days", value: 2 },
        { actionId: "act-set-days", value: 3 },
      ]),
      { maxSteps: 2 },
    );
    expect(result.steps.map((step) => step.outcome)).toEqual(["ok", "ok", "step-limit"]);
    expect(result.outcome).toBe("step-limit");
    expect(result.finalState.values.daysLate).toBe(2);
  });
});

describe("EL-QA-03 simulator: replay, reset, isolation and determinism", () => {
  const scriptSteps = [
    { actionId: "act-set-days", value: 5 },
    { actionId: "act-set-card", value: "student" },
    { actionId: "act-calc" },
    { actionId: "act-reset" },
    { actionId: "act-calc" },
  ];

  it("replays the same script to an identical trace and supports reset", () => {
    const compiled = compileFine();
    const first = simulate(compiled, fineScript("replay", scriptSteps));
    const second = simulate(compiled, fineScript("replay", scriptSteps));
    expect(first.traceDigest).toBe(second.traceDigest);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.steps.map((step) => step.transitionId)).toEqual(["tr-set-days", "tr-set-card", "tr-calc", "tr-reset", "tr-calc"]);
    expect(first.steps[3]).toMatchObject({ toScreen: "screen-entry", message: null, state: { screen: "screen-entry", message: null } });
    expect(first.steps[3]?.values.fineCents).toBe(0);
    expect(first.steps[4]?.values.fineCents).toBe(106);
  });

  it("isolates independent simulation sessions and never mutates compiled or script inputs", () => {
    const compiled = compileFine();
    const compiledBefore = JSON.stringify(compiled);
    const scriptA = fineScript("a", scriptSteps);
    const scriptB = fineScript("b", [{ actionId: "act-set-days", value: 40 }, { actionId: "act-calc" }]);
    const scriptBBefore = JSON.stringify(scriptB);
    const resultA = simulate(compiled, scriptA);
    const resultASnapshot = JSON.stringify(resultA);
    const resultB = simulate(compiled, scriptB);
    expect(JSON.stringify(resultA)).toBe(resultASnapshot);
    expect(resultA.finalState.screen).toBe("screen-summary");
    expect(resultB.finalState.screen).toBe("screen-entry");
    expect(resultB.steps[1]?.message).toBe("Too late to calculate.");
    expect(resultA.steps[1]?.message).toBeNull();
    expect(JSON.stringify(compiled)).toBe(compiledBefore);
    expect(JSON.stringify(scriptB)).toBe(scriptBBefore);

    const replayedAgain = simulate(compiled, fineScript("a", scriptSteps));
    expect(replayedAgain.traceDigest).toBe(resultA.traceDigest);
  });

  it("keeps repeated actions consistent and produces digests tied to their inputs", () => {
    const compiled = compileFine();
    const repeated = simulate(
      compiled,
      fineScript("repeat", [
        { actionId: "act-set-days", value: 2 },
        { actionId: "act-set-days", value: 2 },
        { actionId: "act-set-days", value: 2 },
        { actionId: "act-calc" },
      ]),
    );
    expect(repeated.outcome).toBe("ok");
    expect(repeated.finalState.values.daysLate).toBe(2);
    expect(repeated.finalState.values.fineCents).toBe(50);
    expect(repeated.steps[1]?.state).toEqual({ screen: "screen-entry", message: null });

    const a = simulate(compiled, fineScript("digest", [{ actionId: "act-calc" }]));
    const b = simulate(compiled, fineScript("digest", [{ actionId: "act-calc" }]));
    const c = simulate(compiled, fineScript("digest", [{ actionId: "act-set-days", value: 1 }]));
    expect(a.traceDigest).toBe(b.traceDigest);
    expect(a.traceDigest).not.toBe(c.traceDigest);
    expect(a.compiledDigest).toBe(c.compiledDigest);
    expect(a.scriptDigest).not.toBe(c.scriptDigest);
  });
});
