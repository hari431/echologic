import { describe, expect, it } from "vitest";
import { analyzeExpression, evaluate, ExpressionValueError, round2, type Scalar } from "../src/model/expr/index.js";
import { REGEX_LIMITS } from "../src/model/limits.js";

const bindings = { amount: "number", code: "string", flag: "boolean" } as const;

function run(source: string, env: Record<string, Scalar> = {}): Scalar {
  const analysis = analyzeExpression(source, bindings);
  if (!analysis.ok) throw new Error(`expected "${source}" to analyse but got ${analysis.code}: ${analysis.message}`);
  return evaluate(analysis.ast, env);
}

describe("expression evaluator", () => {
  it("evaluates arithmetic, comparisons and booleans", () => {
    expect(run("amount * 2 + 1", { amount: 3 })).toBe(7);
    expect(run("amount > 2 && !flag", { amount: 3, flag: false })).toBe(true);
    expect(run("flag ? 'yes' : 'no'", { flag: true })).toBe("yes");
    expect(run("code == 'SAVE10'", { code: "SAVE10" })).toBe(true);
    expect(run("code == 's'", { code: "S" })).toBe(false);
  });

  it("short-circuits && and ||", () => {
    expect(run("false && (1 / 0) > 0", {})).toBe(false);
    expect(run("true || (1 / 0) > 0", {})).toBe(true);
  });

  it("is total on division and modulo by zero", () => {
    expect(run("1 / 0")).toBe(Number.POSITIVE_INFINITY);
    expect(run("-1 / 0")).toBe(Number.NEGATIVE_INFINITY);
    expect(Number.isNaN(run("0 / 0") as number)).toBe(true);
    expect(Number.isNaN(run("1 % 0") as number)).toBe(true);
    expect(run("(0 / 0) > 1")).toBe(false);
    expect(run("(0 / 0) == (0 / 0)")).toBe(false);
  });

  it("rounds half-up to two decimals on the IEEE-754 double value", () => {
    // boundary cases fixed by test; see docs/EXPRESSION-DSL.md for why 1.005 -> 1
    const cases: Array<[number, number]> = [
      [1.005, 1],
      [2.675, 2.68],
      [1.255, 1.25],
      [1.995, 2],
      [0.005, 0.01],
      [0.0049, 0],
      [-1.005, -1],
      [-0.001, 0],
      [2.5, 2.5],
      [0.1 + 0.2, 0.3],
      [34.349999999999994, 34.35],
      [1.8562500000000002, 1.86],
      [1140 * 0.2, 228],
      [10.075, 10.07],
    ];
    for (const [input, expected] of cases) expect(round2(input), String(input)).toBe(expected);
    expect(Object.is(round2(-0.001), 0)).toBe(true);
    expect(round2(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(round2(Number.NaN))).toBe(true);
    expect(run("round2(2.675)")).toBe(2.68);
    expect(run("round2(-1.005)")).toBe(-1);
  });

  it("counts code points with len", () => {
    expect(run("len(code)", { code: "héllo" })).toBe(5);
    expect(run("len(code)", { code: "😀😀" })).toBe(2);
    expect(run("len(code)", { code: "" })).toBe(0);
  });

  it("evaluates matches over the safe subset", () => {
    expect(run("matches(code, '^[A-Z0-9]{0,10}$')", { code: "SAVE10" })).toBe(true);
    expect(run("matches(code, '^[A-Z0-9]{0,10}$')", { code: "save10" })).toBe(false);
    expect(run("matches(code, '^[A-Z0-9]{0,10}$')", { code: "" })).toBe(true);
    expect(run("matches(code, 'a.c')", { code: "xxabcxx" })).toBe(true);
    expect(run("matches(code, '^\\\\d{3}-\\\\d{4}$')", { code: "555-1234" })).toBe(true);
    expect(run("matches(code, '^\\\\d{3}-\\\\d{4}$')", { code: "555-12345" })).toBe(false);
    expect(run("!matches(code, '^[a-z]+$')", { code: "A1" })).toBe(true);
  });

  it("rejects a subject longer than the bound instead of silently returning false", () => {
    const long = "A".repeat(REGEX_LIMITS.maxSubjectLength + 1);
    expect(() => run("matches(code, '^A+$')", { code: long })).toThrowError(ExpressionValueError);
    const atBound = "A".repeat(REGEX_LIMITS.maxSubjectLength);
    expect(run("matches(code, '^A+$')", { code: atBound })).toBe(true);
  });

  it("evaluates exact monetary helpers: cents, fromCents, roundHalfUp and finite", () => {
    expect(run("cents(1.005)")).toBe(101);
    expect(run("cents(-1.005)")).toBe(-101);
    expect(run("fromCents(cents(19.99))")).toBe(19.99);
    expect(run("roundHalfUp(4200 * 825, 10000)")).toBe(347);
    expect(run("finite(1 / 0)")).toBe(false);
    expect(run("finite(amount)", { amount: 3 })).toBe(true);
  });
});
