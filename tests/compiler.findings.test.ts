import { describe, expect, it } from "vitest";
import { analyzeExpression, compileModel, evaluate, round2, roundHalfUp, simulate } from "../src/index.js";
import { compileSafeRegex, decimalToCents } from "../src/model/expr/index.js";
import type { Scalar } from "../src/model/expr/index.js";
import { REGEX_LIMITS } from "../src/model/limits.js";
import { buildModel, script } from "./helpers.js";

const bindings = { amount: "number", divisor: "number", code: "string" } as const;

function run(source: string, env: Record<string, Scalar> = {}): Scalar {
  const analysis = analyzeExpression(source, bindings);
  if (!analysis.ok) throw new Error(`expression did not analyse: ${analysis.code}`);
  return evaluate(analysis.ast, env);
}

/**
 * EL-04 resolves the CH-01, CH-02 and CH-03 findings recorded in EL-02. These tests pin the
 * hardened behaviour (see docs/COMPILER-HARDENING-FINDINGS.md and docs/EL-04-COMPILER.md).
 */
describe("EL-04 compiler hardening — CH-01 money precision", () => {
  it("cents() converts decimal money exactly, half-up (ties away from zero)", () => {
    expect(decimalToCents(1.005)).toBe(101);
    expect(decimalToCents(10.075)).toBe(1008);
    expect(decimalToCents(2.675)).toBe(268);
    expect(decimalToCents(-1.005)).toBe(-101);
    expect(decimalToCents(0.004)).toBe(0);
    expect(decimalToCents(0)).toBe(0);
    expect(run("cents(1.005)")).toBe(101);
    expect(run("fromCents(1008)")).toBe(10.08);
  });

  it("roundHalfUp() matches the independent oracle on both applications' tax and percentages", () => {
    expect(roundHalfUp(4200 * 825, 10000)).toBe(347);
    expect(roundHalfUp(5400 * 825, 10000)).toBe(446);
    expect(roundHalfUp(6000 * 10, 100)).toBe(600);
    expect(run("cents(54 * 0.0825)")).toBe(446);
    expect(roundHalfUp(5400 * 825, 10000)).toBe(run("cents(54 * 0.0825)"));
    expect(() => roundHalfUp(-1, 100)).toThrowError(/non-negative integer numerator/);
    expect(() => roundHalfUp(1, 0)).toThrowError(/positive integer denominator/);
    expect(run("finite(roundHalfUp(7, 2))")).toBe(true);
  });

  it("keeps round2 for non-money values and documents binary-double ties", () => {
    expect(round2(1.005)).toBe(1);
    expect(round2(10.075)).toBe(10.07);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(42 * 0.0825)).toBe(3.47);
    expect(round2(54 * 0.0825)).toBe(4.46);
  });
});

describe("EL-04 compiler hardening — CH-02 non-finite arithmetic", () => {
  it("rejects constant non-finite expressions at compile time with located diagnostics", () => {
    const derived = compileModel(buildModel((m) => (m.derived[0].expr = "1 / 0")));
    expect(derived.ok).toBe(false);
    if (!derived.ok) {
      const codes = derived.diagnostics.map((d) => d.code);
      expect(codes).toContain("EXPR_DIVISION_BY_ZERO");
      expect(derived.diagnostics.find((d) => d.code === "EXPR_DIVISION_BY_ZERO")?.path).toBe("derived[0].expr");
    }
    const guard = compileModel(buildModel((m) => (m.transitions[1].guards = ["x / 0 > 1"])));
    expect(guard.ok).toBe(false);
    if (!guard.ok) {
      expect(guard.diagnostics.some((d) => d.code === "EXPR_DIVISION_BY_ZERO" && d.path === "transitions[1].guards[0]")).toBe(true);
    }
    const nonFinite = compileModel(buildModel((m) => (m.derived[0].expr = "0 / 0")));
    expect(nonFinite.ok).toBe(false);
    if (!nonFinite.ok) expect(nonFinite.diagnostics.some((d) => d.code === "EXPR_NON_FINITE_CONSTANT")).toBe(true);
  });

  it("turns a runtime non-finite derived value into an explicit non-finite outcome", () => {
    const compiled = compileModel(
      buildModel((m) => {
        m.variables.push({ name: "divisor", type: "number", initial: 0 });
        m.derived.push({ name: "ratio", expr: "x / divisor" });
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const result = simulate(compiled.compiled, script("non-finite-derived", [{ actionId: "act-go" }]));
    expect(result.outcome).toBe("non-finite");
    expect(result.steps[0]).toMatchObject({ outcome: "non-finite", transitionId: null, fromScreen: "scr-a", toScreen: "scr-a" });
  });

  it("turns a runtime non-finite effect value into an explicit non-finite outcome", () => {
    const compiled = compileModel(
      buildModel((m) => {
        m.variables.push({ name: "divisor", type: "number", initial: 0 });
        m.transitions[1].effects = [{ target: "x", expr: "x / divisor" }];
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const result = simulate(compiled.compiled, script("non-finite-effect", [{ actionId: "act-go" }]));
    expect(result.outcome).toBe("non-finite");
    expect(result.steps[0]).toMatchObject({ outcome: "non-finite", transitionId: null });
    expect(result.finalState.screen).toBe("scr-a");
  });

  it("evaluates finite() for NaN and infinity", () => {
    expect(run("finite(amount / 0)", { amount: 5 })).toBe(false);
    expect(run("finite((amount - amount) / 0)", { amount: 5 })).toBe(false);
    expect(run("finite(amount / 2)", { amount: 5 })).toBe(true);
  });
});

describe("EL-04 compiler hardening — CH-03 regex resource limits", () => {
  it("refuses unsupported regex syntax and bounds with a located category", () => {
    const lookahead = compileSafeRegex("(?=a)b");
    expect(lookahead.ok).toBe(false);
    if (!lookahead.ok) {
      expect(lookahead.category).toBe("unsupported");
      expect(lookahead.code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");
    }
    const repeat = compileSafeRegex("a{33}");
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) {
      expect(repeat.category).toBe("unsupported");
      expect(repeat.code).toBe("REGEX_REPEAT_BOUND");
    }
    const backreference = compileSafeRegex("(a)\\1");
    expect(backreference.ok).toBe(false);
    if (!backreference.ok) expect(backreference.category).toBe("unsupported");
    expect(compileSafeRegex("^[0-9]{4,6}$").ok).toBe(true);
  });

  it("raises an explicit value error for an over-long regex subject instead of returning false", () => {
    const within = "A".repeat(REGEX_LIMITS.maxSubjectLength);
    const beyond = "A".repeat(REGEX_LIMITS.maxSubjectLength + 1);
    expect(run("matches(code, '^A+$')", { code: within })).toBe(true);
    expect(() => run("matches(code, '^A+$')", { code: beyond })).toThrowError(/above the \d+ bound/);
  });

  it("turns a runtime over-limit guard subject into unsupported-guard, never false", () => {
    const compiled = compileModel(
      buildModel((m) => {
        m.transitions[1].guards = ["matches(note, '^A+$')"];
        m.variables.push({ name: "note", type: "string", initial: "" });
        m.actions.push({ id: "act-set-note", screenId: "scr-a", kind: "input", label: "Note", variable: "note", inputType: "string" });
        m.transitions.splice(1, 0, {
          id: "tr-set-note",
          from: "scr-a",
          actionId: "act-set-note",
          guards: [],
          to: "scr-a",
          effects: [],
          message: null,
          messagePersists: true,
          evidence: { recordingId: "rec-1", tStartMs: 250, tEndMs: 260 },
          status: "observed",
        });
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const result = simulate(
      compiled.compiled,
      script("long-note", [
        { actionId: "act-set-note", value: "A".repeat(REGEX_LIMITS.maxSubjectLength + 1) },
        { actionId: "act-go" },
      ]),
    );
    expect(result.steps[1]).toMatchObject({ actionId: "act-go", outcome: "unsupported-guard", transitionId: null });
    expect(result.outcome).toBe("unsupported-guard");
  });

  it("compiles an unsupported guard to a located warning and never evaluates it", () => {
    const result = compileModel(
      buildModel((m) => {
        m.variables.push({ name: "code", type: "string", initial: "" });
        m.transitions[1].guards = ["matches(code, '^(?=a).*$')"];
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.compiled.transitions[1]?.guards[0]).toMatchObject({ unsupported: { code: "REGEX_UNSUPPORTED_LOOKAROUND" } });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.severity).toBe("warning");
    expect(result.diagnostics[0]?.code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");
    expect(result.diagnostics[0]?.path).toBe("transitions[1].guards[0]");
    expect(result.diagnostics[0]?.transitionId).toBe("tr-go");
  });
});
