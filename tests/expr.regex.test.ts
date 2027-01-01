import { describe, expect, it } from "vitest";
import { compileSafeRegex, testSafeRegex } from "../src/model/expr/index.js";
import { REGEX_LIMITS } from "../src/model/limits.js";

function matches(pattern: string, subject: string): boolean {
  const compiled = compileSafeRegex(pattern);
  if (!compiled.ok) throw new Error(`pattern ${pattern} rejected: ${compiled.code} ${compiled.message}`);
  return testSafeRegex(compiled.regex, subject);
}

function reject(pattern: string) {
  const compiled = compileSafeRegex(pattern);
  expect(compiled.ok, pattern).toBe(false);
  if (compiled.ok) throw new Error("unreachable");
  return compiled;
}

describe("safe regular expression subset", () => {
  it("matches literals, classes, quantifiers and anchors", () => {
    expect(matches("^[A-Z0-9]{0,10}$", "SAVE10")).toBe(true);
    expect(matches("^[A-Z0-9]{0,10}$", "save10")).toBe(false);
    expect(matches("^[A-Z0-9]{0,10}$", "")).toBe(true);
    expect(matches("^\\d{3}-\\d{4}$", "555-1234")).toBe(true);
    expect(matches("^\\d{3}-\\d{4}$", "555-12345")).toBe(false);
    expect(matches("[0-9]+(\\.[0-9]+)?", "price 12.5")).toBe(true);
    expect(matches("^[^a-c]+$", "xyz")).toBe(true);
    expect(matches("^[^a-c]+$", "abcd")).toBe(false);
    expect(matches("^\\w+$", "a_9")).toBe(true);
    expect(matches("^\\s+$", " \t")).toBe(true);
    expect(matches("a.c", "a\nc")).toBe(false);
    expect(matches("^(cat|dog)$", "dog")).toBe(true);
    expect(matches("^(cat|dog)$", "cow")).toBe(false);
    expect(matches("^(ab)+$", "abab")).toBe(true);
    expect(matches("^(ab)+$", "aba")).toBe(false);
    expect(matches("^a?b$", "b")).toBe(true);
  });

  it("is an unanchored search unless the pattern anchors itself", () => {
    expect(matches("b", "ab")).toBe(true);
    expect(matches("^b", "ab")).toBe(false);
    expect(matches("b$", "ba")).toBe(false);
    expect(matches("b$", "ab")).toBe(true);
  });

  it("refuses patterns that allow catastrophic backtracking", () => {
    const nested = reject("(a+)+b");
    expect(nested.category).toBe("unsupported");
    expect(nested.code).toBe("REGEX_NESTED_QUANTIFIER");
    expect(reject("(a+)*b").code).toBe("REGEX_NESTED_QUANTIFIER");
    const alternation = reject("(a|aa)*b");
    expect(alternation.category).toBe("unsupported");
    expect(alternation.code).toBe("REGEX_QUANTIFIED_ALTERNATION");
    expect(reject("(cat|dog)+").code).toBe("REGEX_QUANTIFIED_ALTERNATION");
  });

  it("refuses lookaround, backreferences, word boundaries and other extensions", () => {
    expect(reject("^(?=.*[0-9]).{4,}$").code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");
    expect(reject("(?<=a)b").code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");
    expect(reject("(?!x)y").code).toBe("REGEX_UNSUPPORTED_LOOKAROUND");
    expect(reject("(a)\\1").code).toBe("REGEX_UNSUPPORTED_BACKREFERENCE");
    expect(reject("\\bword\\b").code).toBe("REGEX_UNSUPPORTED_ESCAPE");
    expect(reject("a*?").code).toBe("REGEX_UNSUPPORTED_MODIFIER");
    expect(reject("(?P<x>a)").code).toBe("REGEX_UNSUPPORTED_GROUP");
    expect(reject("[\\d]").code).toBe("REGEX_SHORTHAND_IN_CLASS");
    expect(reject("a{40}").code).toBe("REGEX_REPEAT_BOUND");
  });

  it("reports malformed patterns as malformed", () => {
    for (const pattern of ["[z-a]", "(abc", "[abc", "*a", "\\q", "a{3,2}", "abc)", "a{1,"]) {
      const failure = reject(pattern);
      expect(failure.category, pattern).toBe("malformed");
    }
  });

  it("bounds pattern length", () => {
    const failure = reject("a".repeat(REGEX_LIMITS.maxPatternLength + 1));
    expect(failure.category).toBe("unsupported");
    expect(failure.code).toBe("REGEX_TOO_LONG");
  });

  it("runs in linear time on ambiguous patterns over a long subject", () => {
    const subject = `${"a".repeat(200)}b`;
    const compiled = compileSafeRegex("a*a*a*a*b");
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const started = Date.now();
    expect(testSafeRegex(compiled.regex, subject)).toBe(true);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
