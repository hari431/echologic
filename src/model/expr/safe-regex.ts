import { REGEX_LIMITS } from "../limits.js";

/**
 * A deliberately small regular-expression subset, compiled to a Thompson NFA and simulated
 * without backtracking (time is bounded by states × subject length, never exponential).
 *
 * Supported syntax:
 *   alternation   a|b
 *   concatenation ab
 *   groups        (...)  (?:...)
 *   quantifiers   *  +  ?  {m}  {m,}  {m,n}   with 0 <= m <= n <= 32
 *   classes       [a-z0-9_]  [^...]  \d \D \w \W \s \S
 *   escapes       \\ \. \* \+ \? \( \) \[ \] \{ \} \| \^ \$ \/ \- \n \t \r \f \v
 *   anchors       ^ (start of subject)  $ (end of subject)
 *   any           .  (any code point except newline)
 *
 * Refused as unsupported: lookaround, backreferences, word boundaries, named or flagged groups,
 * lazy modifiers, quantified groups that themselves contain a quantifier or alternation, class
 * shorthands inside [...], and any bound above REGEX_LIMITS.
 */

export type CharTest = (codePoint: number) => boolean;

type NfaState =
  | { kind: "char"; test: CharTest; next: number }
  | { kind: "split"; first: number; second: number }
  | { kind: "assert-start"; next: number }
  | { kind: "assert-end"; next: number }
  | { kind: "match" };

export type SafeRegex = {
  readonly source: string;
  readonly states: readonly NfaState[];
  readonly start: number;
};

export type SafeRegexFailure = {
  ok: false;
  category: "malformed" | "unsupported";
  code: string;
  message: string;
  position: number;
};

export type SafeRegexResult = { ok: true; regex: SafeRegex } | SafeRegexFailure;

class RegexError extends Error {
  constructor(
    readonly category: "malformed" | "unsupported",
    readonly code: string,
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

type RNode =
  | { kind: "char"; test: CharTest; hasQuantifier: boolean; hasAlternation: boolean }
  | { kind: "concat"; items: RNode[]; hasQuantifier: boolean; hasAlternation: boolean }
  | { kind: "alternate"; options: RNode[]; hasQuantifier: boolean; hasAlternation: boolean }
  | { kind: "repeat"; body: RNode; min: number; max: number | null; hasQuantifier: boolean; hasAlternation: boolean }
  | { kind: "assert-start" }
  | { kind: "assert-end" };

const DIGIT: CharTest = (cp) => cp >= 0x30 && cp <= 0x39;
const WORD: CharTest = (cp) => DIGIT(cp) || (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp === 0x5f;
const SPACE: CharTest = (cp) => cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0c || cp === 0x0b;
const ANY: CharTest = (cp) => cp !== 0x0a;

function shorthand(ch: string): CharTest {
  switch (ch) {
    case "d":
      return DIGIT;
    case "D":
      return (cp) => !DIGIT(cp);
    case "w":
      return WORD;
    case "W":
      return (cp) => !WORD(cp);
    case "s":
      return SPACE;
    default:
      return (cp) => !SPACE(cp);
  }
}

function charNode(test: CharTest): RNode {
  return { kind: "char", test, hasQuantifier: false, hasAlternation: false };
}

function classTest(ranges: Array<[number, number]>, negated: boolean): CharTest {
  return (cp) => {
    let found = false;
    for (const [from, to] of ranges) {
      if (cp >= from && cp <= to) {
        found = true;
        break;
      }
    }
    return negated ? !found : found;
  };
}

const SHORTHAND_LETTERS = "dDwWsS";

class RegexParser {
  private index = 0;

  constructor(private readonly source: string) {}

  parse(): RNode {
    const node = this.parseAlternation(0);
    if (this.index < this.source.length) {
      const ch = this.source[this.index] as string;
      if (ch === ")") throw this.fail("REGEX_UNBALANCED_GROUP", 'unmatched ")"');
      throw this.fail("REGEX_UNEXPECTED_TOKEN", `unexpected "${ch}" in pattern`);
    }
    return node;
  }

  private fail(code: string, message: string, position = this.index, category: "malformed" | "unsupported" = "malformed"): RegexError {
    return new RegexError(category, code, message, position);
  }

  private failUnsupported(code: string, message: string, position = this.index): RegexError {
    return this.fail(code, message, position, "unsupported");
  }

  private peek(): string | undefined {
    return this.source[this.index];
  }

  private parseAlternation(groupDepth: number): RNode {
    const options: RNode[] = [this.parseSequence(groupDepth)];
    while (this.peek() === "|") {
      this.index += 1;
      options.push(this.parseSequence(groupDepth));
    }
    if (options.length === 1) return options[0] as RNode;
    return {
      kind: "alternate",
      options,
      hasQuantifier: options.some((o) => "hasQuantifier" in o && o.hasQuantifier),
      hasAlternation: true,
    };
  }

  private parseSequence(groupDepth: number): RNode {
    const items: RNode[] = [];
    for (;;) {
      const next = this.peek();
      if (next === undefined || next === "|" || next === ")") break;
      items.push(this.parseQuantified(groupDepth));
      if (items.length > REGEX_LIMITS.maxPatternLength) {
        throw this.failUnsupported("REGEX_TOO_LONG", "pattern has too many terms");
      }
    }
    if (items.length === 1) return items[0] as RNode;
    return {
      kind: "concat",
      items,
      hasQuantifier: items.some((i) => "hasQuantifier" in i && i.hasQuantifier),
      hasAlternation: items.some((i) => "hasAlternation" in i && i.hasAlternation),
    };
  }

  private parseQuantified(groupDepth: number): RNode {
    const atom = this.parseAtom(groupDepth);
    const quantifier = this.parseQuantifier();
    if (quantifier === null) return atom;
    if (atom.kind === "assert-start" || atom.kind === "assert-end") {
      throw this.fail("REGEX_BAD_QUANTIFIER", "an anchor cannot be quantified");
    }
    const unbounded = quantifier.max === null;
    if (unbounded && atom.hasQuantifier) {
      throw this.failUnsupported("REGEX_NESTED_QUANTIFIER", "an unbounded quantifier may not be applied to a group that contains a quantifier");
    }
    if (unbounded && atom.hasAlternation) {
      throw this.failUnsupported("REGEX_QUANTIFIED_ALTERNATION", "an unbounded quantifier may not be applied to a group that contains alternation");
    }
    const after = this.peek();
    if (after === "?") {
      throw this.failUnsupported("REGEX_UNSUPPORTED_MODIFIER", "lazy quantifiers are not part of the subset");
    }
    if (after === "*" || after === "+" || after === "{") {
      throw this.fail("REGEX_BAD_QUANTIFIER", "a quantifier cannot follow another quantifier");
    }
    return { kind: "repeat", body: atom, min: quantifier.min, max: quantifier.max, hasQuantifier: true, hasAlternation: false };
  }

  private parseQuantifier(): { min: number; max: number | null } | null {
    const next = this.peek();
    if (next === "*") {
      this.index += 1;
      return { min: 0, max: null };
    }
    if (next === "+") {
      this.index += 1;
      return { min: 1, max: null };
    }
    if (next === "?") {
      this.index += 1;
      return { min: 0, max: 1 };
    }
    if (next !== "{") return null;
    const start = this.index;
    const match = /^\{(\d+)(,(\d*))?\}/.exec(this.source.slice(this.index));
    if (!match) throw this.fail("REGEX_BAD_QUANTIFIER", "malformed counted quantifier", start);
    this.index += match[0].length;
    const min = Number.parseInt(match[1] as string, 10);
    const hasComma = match[2] !== undefined;
    const maxText = match[3];
    const max = hasComma ? (maxText === undefined || maxText === "" ? null : Number.parseInt(maxText, 10)) : min;
    const bound = max === null ? min : Math.max(min, max);
    if (bound > REGEX_LIMITS.maxRepeatBound) {
      throw this.failUnsupported("REGEX_REPEAT_BOUND", `repetition bound exceeds ${REGEX_LIMITS.maxRepeatBound}`, start);
    }
    if (max !== null && max < min) throw this.fail("REGEX_BAD_QUANTIFIER", "quantifier maximum is below its minimum", start);
    return { min, max };
  }

  private parseAtom(groupDepth: number): RNode {
    const ch = this.peek();
    if (ch === undefined) throw this.fail("REGEX_UNEXPECTED_END", "pattern ends unexpectedly");
    if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      throw this.fail("REGEX_BAD_QUANTIFIER", `quantifier "${ch}" has no target`);
    }
    if (ch === "(") return this.parseGroup(groupDepth);
    if (ch === "[") return this.parseClass();
    if (ch === ".") {
      this.index += 1;
      return charNode(ANY);
    }
    if (ch === "^") {
      this.index += 1;
      return { kind: "assert-start" };
    }
    if (ch === "$") {
      this.index += 1;
      return { kind: "assert-end" };
    }
    if (ch === "\\") return this.parseEscapeAtom();
    this.index += 1;
    const cp = this.source.codePointAt(this.index - 1) as number;
    if (cp > 0xffff) this.index += 1;
    return charNode((c) => c === cp);
  }

  private parseGroup(groupDepth: number): RNode {
    const start = this.index;
    this.index += 1;
    if (this.peek() === "?") {
      if (this.source.startsWith("?:", this.index)) {
        this.index += 2;
      } else if (
        this.source.startsWith("?=", this.index) ||
        this.source.startsWith("?!", this.index) ||
        this.source.startsWith("?<=", this.index) ||
        this.source.startsWith("?<!", this.index)
      ) {
        throw this.failUnsupported("REGEX_UNSUPPORTED_LOOKAROUND", "lookaround assertions are not part of the subset", start);
      } else if (this.source.startsWith("?<", this.index)) {
        throw this.failUnsupported("REGEX_UNSUPPORTED_GROUP", "named groups are not part of the subset", start);
      } else {
        throw this.failUnsupported("REGEX_UNSUPPORTED_GROUP", "this group syntax is not part of the subset", start);
      }
    }
    if (groupDepth + 1 > REGEX_LIMITS.maxGroupDepth) {
      throw this.failUnsupported("REGEX_GROUP_DEPTH", `group nesting exceeds ${REGEX_LIMITS.maxGroupDepth}`, start);
    }
    const body = this.parseAlternation(groupDepth + 1);
    if (this.peek() !== ")") throw this.fail("REGEX_UNBALANCED_GROUP", "unterminated group", start);
    this.index += 1;
    return body;
  }

  private parseClass(): RNode {
    const start = this.index;
    this.index += 1;
    let negated = false;
    if (this.peek() === "^") {
      negated = true;
      this.index += 1;
    }
    const ranges: Array<[number, number]> = [];
    let closed = false;
    while (this.index < this.source.length) {
      if (this.peek() === "]") {
        this.index += 1;
        closed = true;
        break;
      }
      const from = this.parseClassAtom();
      const next = this.peek();
      if (next === "-" && this.source[this.index + 1] !== "]" && this.source[this.index + 1] !== undefined) {
        this.index += 1;
        const to = this.parseClassAtom();
        if (to < from) throw this.fail("REGEX_BAD_CLASS", "character range is out of order", start);
        ranges.push([from, to]);
      } else {
        ranges.push([from, from]);
      }
    }
    if (!closed) throw this.fail("REGEX_BAD_CLASS", "unterminated character class", start);
    if (ranges.length === 0) throw this.fail("REGEX_BAD_CLASS", "empty character class", start);
    return charNode(classTest(ranges, negated));
  }

  private parseClassAtom(): number {
    const ch = this.peek();
    if (ch === undefined) throw this.fail("REGEX_BAD_CLASS", "unterminated character class");
    if (ch === "\\") {
      this.index += 1;
      const esc = this.peek();
      if (esc === undefined) throw this.fail("REGEX_TRAILING_BACKSLASH", "pattern ends with a backslash");
      if (SHORTHAND_LETTERS.includes(esc)) {
        throw this.failUnsupported("REGEX_SHORTHAND_IN_CLASS", "class shorthands inside [...] are not part of the subset");
      }
      return this.parseEscapeBody(esc);
    }
    this.index += 1;
    return this.source.codePointAt(this.index - 1) as number;
  }

  private parseEscapeAtom(): RNode {
    this.index += 1;
    const esc = this.peek();
    if (esc === undefined) throw this.fail("REGEX_TRAILING_BACKSLASH", "pattern ends with a backslash", this.index - 1);
    if (SHORTHAND_LETTERS.includes(esc)) {
      this.index += 1;
      return charNode(shorthand(esc));
    }
    const cp = this.parseEscapeBody(esc);
    return charNode((c) => c === cp);
  }

  /** Handles a backslash followed by `esc` (the backslash is already consumed). */
  private parseEscapeBody(esc: string): number {
    const start = this.index;
    if (esc >= "1" && esc <= "9") {
      throw this.failUnsupported("REGEX_UNSUPPORTED_BACKREFERENCE", "backreferences are not part of the subset", start);
    }
    if (esc === "b" || esc === "B") {
      throw this.failUnsupported("REGEX_UNSUPPORTED_ESCAPE", "word-boundary escapes are not part of the subset", start);
    }
    const simple: Record<string, number> = { n: 0x0a, t: 0x09, r: 0x0d, f: 0x0c, v: 0x0b };
    const mapped = simple[esc];
    if (mapped !== undefined) {
      this.index += 1;
      return mapped;
    }
    if (/^[A-Za-z0-9]$/.test(esc)) throw this.fail("REGEX_BAD_ESCAPE", `unknown escape \\${esc}`, start);
    this.index += 1;
    return esc.codePointAt(0) as number;
  }
}

type PatchRef = { state: number; field: "next" | "first" | "second" };

type Fragment = { start: number; out: PatchRef[] };

class NfaBuilder {
  readonly states: NfaState[] = [];

  add(state: NfaState): number {
    this.states.push(state);
    if (this.states.length > REGEX_LIMITS.maxStates) {
      throw new RegexError("unsupported", "REGEX_TOO_COMPLEX", `pattern expands beyond ${REGEX_LIMITS.maxStates} automaton states`, 0);
    }
    return this.states.length - 1;
  }

  patch(refs: PatchRef[], target: number): void {
    for (const ref of refs) {
      const state = this.states[ref.state] as NfaState;
      if (state.kind === "char" || state.kind === "assert-start" || state.kind === "assert-end") {
        state.next = target;
      } else if (state.kind === "split") {
        if (ref.field === "first") state.first = target;
        else state.second = target;
      }
    }
  }

  build(node: RNode): Fragment {
    switch (node.kind) {
      case "char": {
        const index = this.add({ kind: "char", test: node.test, next: -1 });
        return { start: index, out: [{ state: index, field: "next" }] };
      }
      case "assert-start": {
        const index = this.add({ kind: "assert-start", next: -1 });
        return { start: index, out: [{ state: index, field: "next" }] };
      }
      case "assert-end": {
        const index = this.add({ kind: "assert-end", next: -1 });
        return { start: index, out: [{ state: index, field: "next" }] };
      }
      case "concat": {
        const fragments = node.items.map((item) => this.build(item));
        let current = fragments[0] as Fragment;
        for (const next of fragments.slice(1)) {
          this.patch(current.out, next.start);
          current = { start: current.start, out: next.out };
        }
        return current;
      }
      case "alternate": {
        const fragments = node.options.map((option) => this.build(option));
        let current = fragments[0] as Fragment;
        for (const next of fragments.slice(1)) {
          const split = this.add({ kind: "split", first: current.start, second: next.start });
          current = { start: split, out: [...current.out, ...next.out] };
        }
        return current;
      }
      case "repeat": {
        return this.buildRepeat(node);
      }
    }
  }

  private buildRepeat(node: Extract<RNode, { kind: "repeat" }>): Fragment {
    const parts: Fragment[] = [];
    for (let i = 0; i < node.min; i += 1) parts.push(this.build(node.body));
    if (node.max === null) {
      const body = this.build(node.body);
      const split = this.add({ kind: "split", first: body.start, second: -1 });
      this.patch(body.out, split);
      parts.push({ start: split, out: [{ state: split, field: "second" }] });
    } else {
      for (let i = node.min; i < node.max; i += 1) {
        const body = this.build(node.body);
        const split = this.add({ kind: "split", first: body.start, second: -1 });
        parts.push({ start: split, out: [...body.out, { state: split, field: "second" }] });
      }
    }
    if (parts.length === 0) {
      const empty = this.add({ kind: "split", first: -1, second: -1 });
      return {
        start: empty,
        out: [
          { state: empty, field: "first" },
          { state: empty, field: "second" },
        ],
      };
    }
    let current = parts[0] as Fragment;
    for (const next of parts.slice(1)) {
      this.patch(current.out, next.start);
      current = { start: current.start, out: next.out };
    }
    return current;
  }
}

export function compileSafeRegex(source: string): SafeRegexResult {
  if (source.length > REGEX_LIMITS.maxPatternLength) {
    return {
      ok: false,
      category: "unsupported",
      code: "REGEX_TOO_LONG",
      message: `pattern exceeds ${REGEX_LIMITS.maxPatternLength} characters`,
      position: 0,
    };
  }
  try {
    const ast = new RegexParser(source).parse();
    const builder = new NfaBuilder();
    const fragment = builder.build(ast);
    const match = builder.add({ kind: "match" });
    builder.patch(fragment.out, match);
    return { ok: true, regex: { source, states: builder.states, start: fragment.start } };
  } catch (error) {
    if (error instanceof RegexError) {
      return { ok: false, category: error.category, code: error.code, message: error.message, position: error.position };
    }
    throw error;
  }
}

/** Unanchored search: true when the pattern matches any substring of the subject. */
export function testSafeRegex(regex: SafeRegex, subject: string): boolean {
  const codePoints: number[] = [];
  for (const ch of subject) codePoints.push(ch.codePointAt(0) as number);
  const length = codePoints.length;
  const states = regex.states;
  const seen = new Int32Array(states.length);
  let generation = 0;

  const closure = (starts: number[], position: number, out: Set<number>): boolean => {
    generation += 1;
    const mark = generation;
    const stack = [...starts];
    while (stack.length > 0) {
      const index = stack.pop() as number;
      if (seen[index] === mark) continue;
      seen[index] = mark;
      const state = states[index] as NfaState;
      switch (state.kind) {
        case "char":
          out.add(index);
          break;
        case "split":
          stack.push(state.second, state.first);
          break;
        case "assert-start":
          if (position === 0) stack.push(state.next);
          break;
        case "assert-end":
          if (position === length) stack.push(state.next);
          break;
        case "match":
          return true;
      }
    }
    return false;
  };

  let current = new Set<number>();
  for (let position = 0; position <= length; position += 1) {
    if (position > 0) {
      const next = new Set<number>();
      const cp = codePoints[position - 1] as number;
      for (const index of current) {
        const state = states[index] as NfaState;
        if (state.kind === "char" && state.test(cp) && closure([state.next], position, next)) return true;
      }
      current = next;
    }
    if (closure([regex.start], position, current)) return true;
  }
  return false;
}
