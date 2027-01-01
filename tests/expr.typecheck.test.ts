import { describe, expect, it } from "vitest";
import { analyzeExpression, type BindingTypes } from "../src/model/expr/index.js";

const bindings: BindingTypes = { amount: "number", code: "string", flag: "boolean" };

function failure(source: string, expected: "number" | "string" | "boolean" | null = null) {
  const result = analyzeExpression(source, bindings, expected);
  expect(result.ok, source).toBe(false);
  if (result.ok) throw new Error("unreachable");
  return result;
}

describe("expression type checker", () => {
  it("accepts well-typed expressions", () => {
    const cases: Array<[string, "number" | "string" | "boolean"]> = [
      ["amount", "number"],
      ["code", "string"],
      ["flag", "boolean"],
      ["amount * 2 + 1", "number"],
      ["flag ? amount : 0", "number"],
      ["len(code)", "number"],
      ["!flag", "boolean"],
      ["amount", "number"],
    ];
    for (const [source, type] of cases) {
      const result = analyzeExpression(source, bindings);
      expect(result.ok, source).toBe(true);
      if (result.ok) expect(result.type, source).toBe(type);
    }
    for (const guard of ["amount > 0", "flag", "code == 'A'", "len(code) <= 10", "matches(code, '^[A-Z]+$')", "flag ? amount > 1 : false"]) {
      expect(analyzeExpression(guard, bindings, "boolean").ok, guard).toBe(true);
    }
  });

  it("rejects undeclared identifiers", () => {
    const result = failure("missing > 1");
    expect(result.category).toBe("malformed");
    expect(result.code).toBe("EXPR_UNKNOWN_IDENTIFIER");
  });

  it("rejects type mismatches", () => {
    const cases: Array<[string, string | null]> = [
      ["amount == 'x'", null],
      ["amount + code", null],
      ["!amount", null],
      ["-code", null],
      ["code < 'a'", null],
      ["flag ? 1 : 'x'", null],
      ['round2(code)', null],
      ["len(amount)", null],
      ['matches(amount, "a")', null],
      ["flag && amount", null],
      ["amount", "boolean"],
      ["code", "number"],
      ["amount > 0", "string"],
    ];
    for (const [source, expected] of cases) {
      const result = failure(source, expected as any);
      expect(result.category, source).toBe("malformed");
      expect(result.code, source).toBe("EXPR_TYPE_MISMATCH");
    }
  });

  it("requires a string literal pattern for matches", () => {
    const result = failure("matches(code, code)");
    expect(result.category).toBe("malformed");
    expect(result.code).toBe("EXPR_PATTERN_NOT_LITERAL");
  });

  it("distinguishes a malformed pattern from a valid pattern outside the safe subset", () => {
    const malformed = failure('matches(code, "^[A-Z")');
    expect(malformed.category).toBe("malformed");
    expect(malformed.code).toBe("REGEX_BAD_CLASS");

    const unsupported = failure('matches(code, "^(?=.*[0-9]).{4,}$")');
    expect(unsupported.category).toBe("unsupported");
    expect(unsupported.code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");

    const backreference = failure('matches(code, "([A-Z])\\\\1")');
    expect(backreference.category).toBe("unsupported");
    expect(backreference.code).toBe("REGEX_UNSUPPORTED_BACKREFERENCE");
  });

  it("reports a guard that is not boolean as a type mismatch", () => {
    const result = failure("amount * 2", "boolean");
    expect(result.category).toBe("malformed");
    expect(result.code).toBe("EXPR_TYPE_MISMATCH");
  });
});
