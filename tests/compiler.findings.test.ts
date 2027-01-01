import { describe, expect, it } from "vitest";
import { analyzeExpression, canonicalJson, compileSafeRegex, evaluate, round2 } from "../src/index.js";
import type { Scalar } from "../src/model/expr/index.js";
import { REGEX_LIMITS } from "../src/model/limits.js";

const bindings = { amount: "number", code: "string" } as const;

function run(source: string, env: Record<string, Scalar> = {}): Scalar {
  const analysis = analyzeExpression(source, bindings);
  if (!analysis.ok) throw new Error(`expression did not analyse: ${analysis.code}`);
  return evaluate(analysis.ast, env);
}

/**
 * These tests pin EL-01 behaviours that EL-02 identified as follow-up compiler hardening work.
 * They are records of current behaviour, tracked in docs/COMPILER-HARDENING-FINDINGS.md.
 */
describe("EL-02 tracked EL-01 compiler findings", () => {
  it("CH-01: round2 uses binary doubles, so decimal half-up ties are not exact", () => {
    expect(round2(1.005)).toBe(1);
    expect(round2(10.075)).toBe(10.07);
    expect(round2(2.675)).toBe(2.68);
    // The demo applications avoid this by keeping money in integer cents and rounding integers.
    expect(round2(42 * 0.0825)).toBe(3.47);
    expect(round2(54 * 0.0825)).toBe(4.46);
  });

  it("CH-02: non-finite arithmetic is representable and propagates", () => {
    expect(run("amount / 0", { amount: 5 })).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(run("amount / 0 - amount / 0", { amount: 5 }) as number)).toBe(true);
    expect(run("(amount / 0) > 0", { amount: 5 })).toBe(true);
    expect(run("((amount - amount) / 0) > 0", { amount: 5 })).toBe(false);
    expect(canonicalJson(Number.NaN as never)).toBe('"NaN"');
    expect(canonicalJson(Number.POSITIVE_INFINITY as never)).toBe('"Infinity"');
  });

  it("CH-03: the safe regex subset refuses unsupported syntax and bounds", () => {
    const lookahead = compileSafeRegex("(?=a)b");
    expect(lookahead.ok).toBe(false);
    if (!lookahead.ok) expect(lookahead.category).toBe("unsupported");
    const repeat = compileSafeRegex("a{33}");
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) {
      expect(repeat.category).toBe("unsupported");
      expect(repeat.code).toBe("REGEX_REPEAT_BOUND");
    }
    const backreference = compileSafeRegex("(a)\\1");
    expect(backreference.ok).toBe(false);
    if (!backreference.ok) expect(backreference.category).toBe("unsupported");
  });

  it("CH-03: an over-long subject returns false silently rather than an explicit non-answer", () => {
    const within = "A".repeat(REGEX_LIMITS.maxSubjectLength);
    const beyond = "A".repeat(REGEX_LIMITS.maxSubjectLength + 1);
    expect(run("matches(code, '^A+$')", { code: within })).toBe(true);
    expect(run("matches(code, '^A+$')", { code: beyond })).toBe(false);
  });
});
