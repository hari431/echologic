import { describe, expect, it } from "vitest";
import { simulate, SimulationScriptError, OUTCOMES } from "../src/simulator/index.js";
import { compileOrThrow, buildModel, script } from "./helpers.js";
import type { CompiledModel } from "../src/model/compiled.js";

function compileModelWith(mutate: (model: any) => void): CompiledModel {
  return compileOrThrow(buildModel(mutate)).compiled;
}

describe("simulator: closed result set", () => {
  const compiled = compileModelWith(() => {});

  it("returns ok and records the fired transition", () => {
    const result = simulate(compiled, script("go", [{ actionId: "act-go" }]));
    expect(result.outcome).toBe("ok");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      outcome: "ok",
      transitionId: "tr-go",
      fromScreen: "scr-a",
      toScreen: "scr-b",
      message: "Went.",
      state: { screen: "scr-b", message: null },
    });
    expect(result.finalState.screen).toBe("scr-b");
  });

  it("returns unknown-action for an action the model never declares", () => {
    const result = simulate(compiled, script("unknown", [{ actionId: "act-nope" }]));
    expect(result.outcome).toBe("unknown-action");
    expect(result.steps[0]).toMatchObject({ outcome: "unknown-action", transitionId: null, message: null });
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("returns unmodelled for a declared action with no transition from the current screen", () => {
    const result = simulate(compiled, script("unmodelled", [{ actionId: "act-back" }]));
    expect(result.outcome).toBe("unmodelled");
    expect(result.steps[0]).toMatchObject({ outcome: "unmodelled", transitionId: null });
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("returns guard-failed when every candidate guard is false", () => {
    const result = simulate(compiled, script("guard", [{ actionId: "act-set-x", value: 0 }, { actionId: "act-go" }]));
    expect(result.steps[1]).toMatchObject({ outcome: "guard-failed", transitionId: null });
    expect(result.outcome).toBe("guard-failed");
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("returns unsupported-guard when a reached guard is outside the DSL", () => {
    const withUnsupported = compileModelWith((m) => {
      m.transitions[1].guards = ["x > 0", "lower(x) == 'a'"];
    });
    const result = simulate(withUnsupported, script("unsupported", [{ actionId: "act-go" }]));
    expect(result.steps[0]).toMatchObject({ outcome: "unsupported-guard", transitionId: null });
    expect(result.outcome).toBe("unsupported-guard");
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("ignores an unsupported guard on a candidate whose earlier guard already failed", () => {
    const withUnsupported = compileModelWith((m) => {
      m.transitions[1].guards = ["x > 100", "lower(x) == 'a'"];
    });
    const result = simulate(withUnsupported, script("unsupported-later", [{ actionId: "act-go" }]));
    expect(result.steps[0]).toMatchObject({ outcome: "guard-failed" });
  });

  it("returns step-limit when the script exceeds the step budget", () => {
    const long = script("long", Array.from({ length: 5 }, () => ({ actionId: "act-set-x", value: 2 })));
    const result = simulate(compiled, long, { maxSteps: 3 });
    expect(result.steps.map((s) => s.outcome)).toEqual(["ok", "ok", "ok", "step-limit"]);
    expect(result.outcome).toBe("step-limit");
    expect(result.steps[3]).toMatchObject({ transitionId: null, fromScreen: "scr-a", toScreen: "scr-a" });
  });

  it("uses only outcomes from the closed set", () => {
    const results = [
      simulate(compiled, script("a", [{ actionId: "act-go" }])),
      simulate(compiled, script("b", [{ actionId: "act-nope" }])),
      simulate(compiled, script("c", [{ actionId: "act-back" }])),
      simulate(compiled, script("d", [{ actionId: "act-set-x", value: 0 }, { actionId: "act-go" }])),
      simulate(compiled, script("e", Array.from({ length: 4 }, () => ({ actionId: "act-set-x", value: 1 }))), { maxSteps: 2 }),
    ];
    for (const result of results) {
      expect(OUTCOMES).toContain(result.outcome);
      for (const step of result.steps) expect(OUTCOMES).toContain(step.outcome);
    }
  });
});

describe("simulator: transition priority and guards", () => {
  it("fires the first declared transition whose guards all pass", () => {
    const compiled = compileModelWith((m) => {
      m.transitions = [
        {
          id: "tr-first",
          from: "scr-a",
          actionId: "act-go",
          guards: ["x > 0"],
          to: "scr-a",
          effects: [{ target: "x", expr: "100" }],
          message: { kind: "info", text: "first" },
          messagePersists: false,
          evidence: { recordingId: "rec-1", tStartMs: 10, tEndMs: 20 },
          status: "observed",
        },
        {
          id: "tr-second",
          from: "scr-a",
          actionId: "act-go",
          guards: ["x > 0"],
          to: "scr-b",
          effects: [],
          message: { kind: "info", text: "second" },
          messagePersists: false,
          evidence: { recordingId: "rec-1", tStartMs: 30, tEndMs: 40 },
          status: "observed",
        },
        m.transitions[0],
        m.transitions[2],
      ];
    });
    const result = simulate(compiled, script("priority", [{ actionId: "act-go" }]));
    expect(result.steps[0]?.transitionId).toBe("tr-first");
    expect(result.finalState.values.x).toBe(100);
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("falls through to the next candidate when a guard fails", () => {
    const compiled = compileModelWith((m) => {
      m.transitions = [
        {
          id: "tr-high",
          from: "scr-a",
          actionId: "act-go",
          guards: ["x > 10"],
          to: "scr-b",
          effects: [],
          message: null,
          messagePersists: false,
          evidence: { recordingId: "rec-1", tStartMs: 10, tEndMs: 20 },
          status: "observed",
        },
        {
          id: "tr-low",
          from: "scr-a",
          actionId: "act-go",
          guards: ["x > 0"],
          to: "scr-b",
          effects: [],
          message: null,
          messagePersists: false,
          evidence: { recordingId: "rec-1", tStartMs: 30, tEndMs: 40 },
          status: "observed",
        },
        m.transitions[0],
        m.transitions[2],
      ];
    });
    const result = simulate(compiled, script("fallthrough", [{ actionId: "act-go" }]));
    expect(result.steps[0]?.transitionId).toBe("tr-low");
  });

  it("treats multiple guards as a conjunction evaluated in order", () => {
    const compiled = compileModelWith((m) => {
      m.transitions[1].guards = ["x > 0", "x < 5"];
    });
    expect(simulate(compiled, script("both-true", [{ actionId: "act-set-x", value: 3 }, { actionId: "act-go" }])).steps[1]?.transitionId).toBe("tr-go");
    expect(simulate(compiled, script("second-false", [{ actionId: "act-set-x", value: 9 }, { actionId: "act-go" }])).steps[1]?.outcome).toBe("guard-failed");
  });
});

describe("simulator: messages and persistence", () => {
  function modelWith(message: { kind: "info"; text: string } | null, persists: boolean): CompiledModel {
    return compileModelWith((m) => {
      m.transitions[1].message = message;
      m.transitions[1].messagePersists = persists;
    });
  }

  it("shows a message for the step only when it does not persist", () => {
    const result = simulate(modelWith({ kind: "info", text: "Hello" }, false), script("msg", [{ actionId: "act-go" }]));
    expect(result.steps[0]?.message).toBe("Hello");
    expect(result.steps[0]?.state.message).toBeNull();
  });

  it("keeps a message in state when it persists", () => {
    const result = simulate(modelWith({ kind: "info", text: "Hello" }, true), script("msg", [{ actionId: "act-go" }, { actionId: "act-back" }]));
    expect(result.steps[0]?.state.message).toBe("Hello");
    expect(result.steps[1]?.message).toBe("Hello");
    expect(result.steps[1]?.state.message).toBe("Hello");
  });

  it("retains an existing message across a transition that declares none and persists", () => {
    const compiled = modelWith({ kind: "info", text: "Keep me" }, true);
    const result = simulate(compiled, script("carry", [{ actionId: "act-go" }, { actionId: "act-back" }]));
    expect(result.steps[1]?.transitionId).toBe("tr-back");
    expect(result.steps[1]?.message).toBe("Keep me");
  });

  it("clears a message explicitly with message: null and messagePersists: false", () => {
    const compiled = modelWith({ kind: "info", text: "Keep me" }, true);
    const cleared = compileOrThrow(
      buildModel((m) => {
        m.transitions[1].message = { kind: "info", text: "Keep me" };
        m.transitions[1].messagePersists = true;
        m.transitions[2].messagePersists = false;
      }),
    ).compiled;
    const result = simulate(cleared, script("clear", [{ actionId: "act-go" }, { actionId: "act-back" }]));
    expect(result.steps[1]?.message).toBeNull();
    expect(result.steps[1]?.state.message).toBeNull();
    expect(simulate(compiled, script("noop", [{ actionId: "act-go" }])).steps[0]?.state.message).toBe("Keep me");
  });

  it("does not carry a message across a transition that clears it", () => {
    const compiled = compileModelWith((m) => {
      m.transitions[1].message = { kind: "info", text: "tmp" };
      m.transitions[1].messagePersists = false;
    });
    const result = simulate(compiled, script("tmp", [{ actionId: "act-go" }, { actionId: "act-back" }]));
    expect(result.steps[0]?.state.message).toBeNull();
    expect(result.steps[1]?.message).toBeNull();
  });
});

describe("simulator: effects and values", () => {
  it("applies effects in order and recomputes derived values between them", () => {
    const compiled = compileModelWith((m) => {
      m.transitions[0].effects = [
        { target: "x", expr: "x + 1" },
        { target: "x", expr: "x * 3" },
      ];
    });
    const result = simulate(compiled, script("effects", [{ actionId: "act-set-x", value: 2 }]));
    expect(result.finalState.values.x).toBe(9);
    expect(result.steps[0]?.derived.doubled).toBe(18);
  });

  it("records variables and derived values sorted by name at every step", () => {
    const result = simulate(compileModelWith(() => {}), script("values", [{ actionId: "act-set-x", value: 4 }]));
    expect(Object.keys(result.steps[0]?.values ?? {})).toEqual(["x"]);
    expect(Object.keys(result.steps[0]?.derived ?? {})).toEqual(["doubled"]);
    expect(result.steps[0]?.derived.doubled).toBe(8);
  });

  it("leaves state untouched on a non-ok step", () => {
    const compiled = compileModelWith((m) => {
      m.transitions[1].guards = ["x > 100"];
    });
    const result = simulate(compiled, script("non-ok", [{ actionId: "act-set-x", value: 0 }, { actionId: "act-go" }]));
    expect(result.steps[1]?.outcome).toBe("guard-failed");
    expect(result.steps[1]?.values.x).toBe(0);
    expect(result.finalState.screen).toBe("scr-a");
    expect(result.finalState.values.x).toBe(0);
  });
});

describe("simulator: script contract and digests", () => {
  const compiled = compileModelWith(() => {});

  it("rejects a script value that does not match the action", () => {
    expect(() => simulate(compiled, script("missing", [{ actionId: "act-set-x" }]))).toThrow(SimulationScriptError);
    expect(() => simulate(compiled, script("wrong-type", [{ actionId: "act-set-x", value: "two" }]))).toThrow(SimulationScriptError);
    expect(() => simulate(compiled, script("extra-value", [{ actionId: "act-go", value: 1 }]))).toThrow(SimulationScriptError);
    expect(() => simulate(compiled, script("bad-limit", [{ actionId: "act-go" }]), { maxSteps: 0 })).toThrow(SimulationScriptError);
  });

  it("produces identical digests for identical inputs and different digests for different scripts", () => {
    const a = simulate(compiled, script("one", [{ actionId: "act-go" }]));
    const b = simulate(compiled, script("one", [{ actionId: "act-go" }]));
    const c = simulate(compiled, script("one", [{ actionId: "act-set-x", value: 3 }, { actionId: "act-go" }]));
    expect(a.traceDigest).toBe(b.traceDigest);
    expect(a.traceDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(a.traceDigest).not.toBe(c.traceDigest);
    expect(a.scriptDigest).not.toBe(c.scriptDigest);
    expect(a.compiledDigest).toBe(c.compiledDigest);
  });

  it("does not mutate the compiled model or script", () => {
    const before = JSON.stringify(compiled);
    const input = script("immutable", [{ actionId: "act-set-x", value: 5 }]);
    const scriptBefore = JSON.stringify(input);
    simulate(compiled, input);
    expect(JSON.stringify(compiled)).toBe(before);
    expect(JSON.stringify(input)).toBe(scriptBefore);
  });

  it("handles an empty script", () => {
    const result = simulate(compiled, script("empty", []));
    expect(result.steps).toEqual([]);
    expect(result.outcome).toBe("ok");
    expect(result.finalState.screen).toBe("scr-a");
  });
});
