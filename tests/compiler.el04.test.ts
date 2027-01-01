import { describe, expect, it } from "vitest";
import { compileModel, simulate } from "../src/index.js";
import { buildModel, script } from "./helpers.js";

function errorsOf(input: unknown): Array<{ code: string; path: string; message: string; severity: string; transitionId?: string }> {
  const result = compileModel(input);
  expect(result.ok, "the model should be rejected").toBe(false);
  return result.ok ? [] : result.diagnostics;
}

describe("EL-04 compiler: reachability and linking", () => {
  it("rejects an unreachable screen with a located diagnostic", () => {
    const diagnostics = errorsOf(
      buildModel((m) => {
        m.screens.push({ id: "scr-orphan", title: "Orphan", kind: "form", elements: [] });
      }),
    );
    const diagnostic = diagnostics.find((entry) => entry.code === "MODEL_UNREACHABLE_SCREEN");
    expect(diagnostic?.path).toBe("screens[2].id");
    expect(diagnostic?.message).toContain("scr-orphan");
  });

  it("rejects a transition that starts on an unreachable screen", () => {
    const diagnostics = errorsOf(
      buildModel((m) => {
        m.screens.push({ id: "scr-orphan", title: "Orphan", kind: "form", elements: [] });
        m.actions.push({ id: "act-orphan", screenId: "scr-orphan", kind: "click", label: "Orphan button" });
        m.transitions.push({
          id: "tr-orphan",
          from: "scr-orphan",
          actionId: "act-orphan",
          guards: [],
          to: "scr-orphan",
          effects: [],
          message: null,
          messagePersists: true,
          evidence: { recordingId: "rec-1", tStartMs: 700, tEndMs: 800 },
          status: "observed",
        });
      }),
    );
    const diagnostic = diagnostics.find((entry) => entry.code === "MODEL_UNREACHABLE_TRANSITION");
    expect(diagnostic?.transitionId).toBe("tr-orphan");
    expect(diagnostic?.path).toBe("transitions[3].from");
  });

  it("rejects model-level dangling references with located diagnostics", () => {
    expect(errorsOf(buildModel((m) => (m.initialScreen = "scr-missing"))).some((d) => d.code === "MODEL_UNKNOWN_INITIAL_SCREEN")).toBe(true);
    expect(errorsOf(buildModel((m) => (m.actions[1].screenId = "scr-missing"))).some((d) => d.code === "MODEL_UNKNOWN_ACTION_SCREEN")).toBe(true);
    expect(errorsOf(buildModel((m) => (m.transitions[1].actionId = "act-missing"))).some((d) => d.code === "MODEL_UNKNOWN_TRANSITION_ACTION")).toBe(true);
    expect(errorsOf(buildModel((m) => (m.transitions[1].evidence.recordingId = "rec-missing"))).some((d) => d.code === "MODEL_EVIDENCE_RECORDING")).toBe(true);
    expect(errorsOf(buildModel((m) => m.derived.push({ name: "y", expr: "unknownVar + 1" }))).some((d) => d.code === "EXPR_UNKNOWN_IDENTIFIER")).toBe(true);
  });

  it("accepts a model once the unreachable parts are linked back in", () => {
    const result = compileModel(
      buildModel((m) => {
        m.screens.push({ id: "scr-c", title: "Screen C", kind: "review", elements: [] });
        m.actions.push({ id: "act-finish", screenId: "scr-b", kind: "click", label: "Finish" });
        m.transitions.push({
          id: "tr-finish",
          from: "scr-b",
          actionId: "act-finish",
          guards: [],
          to: "scr-c",
          effects: [],
          message: null,
          messagePersists: false,
          evidence: { recordingId: "rec-1", tStartMs: 700, tEndMs: 800 },
          status: "observed",
        });
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.diagnostics).toEqual([]);
  });
});

describe("EL-04 compiler: valid, malformed, unsupported and broken models", () => {
  it("compiles a cents-based money model with deterministic exact rounding", () => {
    const model = buildModel((m) => {
      m.variables.push({ name: "subtotalCents", type: "number", initial: 5400 });
      m.derived.push({ name: "taxCents", expr: "roundHalfUp(subtotalCents * 825, 10000)" });
      m.derived.push({ name: "totalCents", expr: "subtotalCents + taxCents" });
    });
    const compiled = compileModel(model);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const result = simulate(compiled.compiled, script("money", []));
    expect(result.finalState.derived.taxCents).toBe(446);
    expect(result.finalState.derived.totalCents).toBe(5846);
  });

  it("keeps unknown identifiers, wrong arity and type errors as located errors", () => {
    expect(errorsOf(buildModel((m) => (m.derived[0].expr = "cents()"))).some((d) => d.code === "EXPR_ARITY")).toBe(true);
    expect(errorsOf(buildModel((m) => (m.derived[0].expr = "cents('5')"))).some((d) => d.code === "EXPR_TYPE_MISMATCH")).toBe(true);
    const finiteDerived = compileModel(buildModel((m) => (m.derived[0].expr = "finite(x)")));
    expect(finiteDerived.ok).toBe(true);
  });

  it("reports unsupported guards as warnings with codes and transition ids", () => {
    const result = compileModel(
      buildModel((m) => {
        m.variables.push({ name: "code", type: "string", initial: "" });
        m.transitions[1].guards = ["matches(code, '(?=a)')", "x > 0"];
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warnings = result.diagnostics.filter((d) => d.severity === "warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: "REGEX_UNSUPPORTED_LOOKAROUND", path: "transitions[1].guards[0]", transitionId: "tr-go" });
  });

  it("rejects malformed guards while accepting unsupported-but-valid guards", () => {
    const malformed = compileModel(buildModel((m) => (m.transitions[1].guards = ["x >"])));
    expect(malformed.ok).toBe(false);
    const unsupported = compileModel(buildModel((m) => (m.transitions[1].guards = ["lower(x) == 'a'"])));
    expect(unsupported.ok).toBe(true);
  });

  it("rejects a deliberately broken model with several located diagnostics", () => {
    const diagnostics = errorsOf(
      buildModel((m) => {
        m.initialScreen = "scr-missing";
        m.transitions[1].actionId = "act-missing";
        m.transitions[1].evidence = null;
        m.derived[0].expr = "y * 2";
        m.actions.push({ ...m.actions[0] });
      }),
    );
    const codes = diagnostics.map((entry) => entry.code);
    expect(codes).toContain("MODEL_UNKNOWN_INITIAL_SCREEN");
    expect(codes).toContain("MODEL_UNKNOWN_TRANSITION_ACTION");
    expect(codes).toContain("MODEL_MISSING_EVIDENCE");
    expect(codes).toContain("EXPR_UNKNOWN_IDENTIFIER");
    expect(codes).toContain("MODEL_DUPLICATE_ACTION");
    expect(codes).toContain("MODEL_UNREACHABLE_SCREEN");
    for (const diagnostic of diagnostics) expect(diagnostic.path.length).toBeGreaterThan(0);
  });
});

describe("EL-04 compiler: reproducible digests without an API key", () => {
  it("compiles and simulates to identical digests twice with GEMINI_API_KEY unset", () => {
    const previous = process.env["GEMINI_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    try {
      const model = buildModel((m) => {
        m.variables.push({ name: "centsTotal", type: "number", initial: 1234 });
        m.derived.push({ name: "tax", expr: "roundHalfUp(centsTotal * 825, 10000)" });
      });
      const first = compileModel(model);
      const second = compileModel(model);
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(first.digest).toBe(second.digest);
      const scriptValue = script("determinism", [{ actionId: "act-go" }]);
      const firstRun = simulate(first.compiled, scriptValue);
      const secondRun = simulate(second.compiled, scriptValue);
      expect(firstRun.traceDigest).toBe(secondRun.traceDigest);
      expect(JSON.stringify(firstRun)).toBe(JSON.stringify(secondRun));
    } finally {
      if (previous !== undefined) process.env["GEMINI_API_KEY"] = previous;
    }
  });
});
