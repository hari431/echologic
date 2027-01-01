import { describe, expect, it } from "vitest";
import { evaluate, parseExpression, type ExprNode } from "../src/model/expr/index.js";

function parseOk(source: string): ExprNode {
  const result = parseExpression(source);
  if (!result.ok) throw new Error(`expected "${source}" to parse but got ${result.code}: ${result.message}`);
  return result.ast;
}

function parseFailure(source: string) {
  const result = parseExpression(source);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("unreachable");
  return result;
}

const value = (source: string): unknown => evaluate(parseOk(source), {});

describe("expression parser", () => {
  it("parses literals and identifiers", () => {
    expect(parseOk("42")).toEqual({ kind: "number", value: 42 });
    expect(parseOk("1.5")).toEqual({ kind: "number", value: 1.5 });
    expect(parseOk("1e3")).toEqual({ kind: "number", value: 1000 });
    expect(parseOk("'abc'")).toEqual({ kind: "string", value: "abc" });
    expect(parseOk('"a\\"b"')).toEqual({ kind: "string", value: 'a"b' });
    expect(parseOk("true")).toEqual({ kind: "boolean", value: true });
    expect(parseOk("total")).toEqual({ kind: "identifier", name: "total" });
  });

  it("applies arithmetic precedence and associativity", () => {
    expect(value("1 + 2 * 3")).toBe(7);
    expect(value("(1 + 2) * 3")).toBe(9);
    expect(value("10 - 2 - 3")).toBe(5);
    expect(value("12 / 3 / 2")).toBe(2);
    expect(value("7 % 4")).toBe(3);
    expect(value("-2 * 3")).toBe(-6);
    expect(value("- -2")).toBe(2);
  });

  it("applies boolean and comparison precedence", () => {
    expect(value("true || false && false")).toBe(true);
    expect(value("1 + 1 == 2 && 2 != 3")).toBe(true);
    expect(value("!(1 > 2)")).toBe(true);
    expect(value("2 >= 2")).toBe(true);
    expect(value("2 < 1")).toBe(false);
    expect(value("'a' == 'a' && 'a' != 'b'")).toBe(true);
  });

  it("parses right-associative conditionals", () => {
    const ast = parseOk("a ? 1 : b ? 2 : 3") as Extract<ExprNode, { kind: "conditional" }>;
    expect(ast.kind).toBe("conditional");
    expect(ast.alternate.kind).toBe("conditional");
    expect(value("1 < 2 ? 10 : 20")).toBe(10);
    expect(value("false ? 1 : true ? 2 : 3")).toBe(2);
  });

  it("parses calls with their declared arity", () => {
    expect(parseOk("round2(1.005)")).toEqual({ kind: "call", name: "round2", args: [{ kind: "number", value: 1.005 }] });
    expect(parseOk("len(promo)")).toEqual({ kind: "call", name: "len", args: [{ kind: "identifier", name: "promo" }] });
    expect(parseOk('matches(promo, "^A")')).toEqual({
      kind: "call",
      name: "matches",
      args: [
        { kind: "identifier", name: "promo" },
        { kind: "string", value: "^A" },
      ],
    });
  });

  it("reports malformed expressions with a code and a position", () => {
    expect(parseFailure("").code).toBe("EXPR_EMPTY");
    expect(parseFailure("1 +").code).toBe("EXPR_UNEXPECTED_END");
    expect(parseFailure("(1 + 2").code).toBe("EXPR_EXPECTED_TOKEN");
    expect(parseFailure("1 2").code).toBe("EXPR_TRAILING_TOKENS");
    expect(parseFailure("1 + * 2").code).toBe("EXPR_UNEXPECTED_TOKEN");
    expect(parseFailure("round2(1, 2)").code).toBe("EXPR_ARITY");
    expect(parseFailure("round2()").code).toBe("EXPR_ARITY");
    expect(parseFailure("len(1, 2)").code).toBe("EXPR_ARITY");
    expect(parseFailure('"abc').code).toBe("EXPR_UNTERMINATED_STRING");
    expect(parseFailure("1 # 2").code).toBe("EXPR_UNEXPECTED_CHARACTER");
    expect(parseFailure("1 + 'a\\q'").code).toBe("EXPR_BAD_ESCAPE");
    expect(parseFailure("1.").code).toBe("EXPR_UNEXPECTED_TOKEN");
    expect(parseFailure("x(1)").code).toBe("EXPR_UNSUPPORTED_FUNCTION");
    const failure = parseFailure("1 + )");
    expect(failure.category).toBe("malformed");
    expect(failure.position).toBe(4);
  });

  it("classifies valid-but-unsupported constructs as unsupported", () => {
    const cases: Array<[string, string]> = [
      ["lower(name)", "EXPR_UNSUPPORTED_FUNCTION"],
      ["user.age > 3", "EXPR_UNSUPPORTED_MEMBER_ACCESS"],
      ["items[0]", "EXPR_UNSUPPORTED_INDEX_ACCESS"],
      ["[1, 2]", "EXPR_UNSUPPORTED_LITERAL"],
      ['{"a": 1}', "EXPR_UNSUPPORTED_LITERAL"],
      ["null == x", "EXPR_UNSUPPORTED_LITERAL"],
    ];
    for (const [source, code] of cases) {
      const failure = parseFailure(source);
      expect(failure.category, source).toBe("unsupported");
      expect(failure.code, source).toBe(code);
    }
  });

  it("bounds expression length and nesting depth", () => {
    expect(parseFailure("1+".repeat(300) + "1").code).toBe("EXPR_TOO_LONG");
    const deep = "-".repeat(40) + "1";
    expect(parseFailure(deep).code).toBe("EXPR_TOO_DEEP");
    const longString = `"${"a".repeat(300)}"`;
    expect(parseFailure(longString).code).toBe("EXPR_STRING_TOO_LONG");
  });

  it("does not run JavaScript: an injection attempt is a syntax error", () => {
    for (const source of [
      "process.exit(1)",
      "x; process.exit(1)",
      "(() => 1)()",
      "x = 1",
      "globalThis.constructor",
      "`${process.exit(1)}`",
    ]) {
      const result = parseExpression(source);
      expect(result.ok, source).toBe(false);
    }
  });
});
