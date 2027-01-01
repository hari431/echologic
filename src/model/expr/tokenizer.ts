import { EXPRESSION_LIMITS } from "../limits.js";

export type Token =
  | { kind: "number"; value: number; text: string; start: number; end: number }
  | { kind: "string"; value: string; start: number; end: number }
  | { kind: "identifier"; value: string; start: number; end: number }
  | { kind: "operator"; value: string; start: number; end: number }
  | { kind: "eof"; start: number; end: number };

export type ExpressionFailureCategory = "malformed" | "unsupported";

export class ExpressionSyntaxError extends Error {
  constructor(
    readonly category: ExpressionFailureCategory,
    readonly code: string,
    message: string,
    readonly position: number,
  ) {
    super(message);
    this.name = "ExpressionSyntaxError";
  }
}

const TWO_CHAR_OPERATORS = ["||", "&&", "==", "!=", "<=", ">="];
const ONE_CHAR_OPERATORS = "+-*/%<>!?:(),.[]{}";

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentifierStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentifierPart(ch: string): boolean {
  return isIdentifierStart(ch) || isDigit(ch);
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

export function tokenize(source: string): Token[] {
  if (source.length > EXPRESSION_LIMITS.maxSourceLength) {
    throw new ExpressionSyntaxError(
      "malformed",
      "EXPR_TOO_LONG",
      `expression exceeds ${EXPRESSION_LIMITS.maxSourceLength} characters`,
      0,
    );
  }
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const ch = source[index] as string;
    if (isWhitespace(ch)) {
      index += 1;
      continue;
    }
    if (tokens.length >= EXPRESSION_LIMITS.maxTokens) {
      throw new ExpressionSyntaxError("malformed", "EXPR_TOO_MANY_TOKENS", `expression exceeds ${EXPRESSION_LIMITS.maxTokens} tokens`, index);
    }
    if (isDigit(ch)) {
      const match = /^(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?/.exec(source.slice(index));
      if (!match) throw new ExpressionSyntaxError("malformed", "EXPR_BAD_NUMBER", "malformed number literal", index);
      const text = match[0];
      const value = Number(text);
      if (!Number.isFinite(value)) {
        throw new ExpressionSyntaxError("malformed", "EXPR_BAD_NUMBER", `number literal "${text}" is not finite`, index);
      }
      tokens.push({ kind: "number", value, text, start: index, end: index + text.length });
      index += text.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const start = index;
      index += 1;
      let value = "";
      let closed = false;
      while (index < source.length) {
        const c = source[index] as string;
        if (c === ch) {
          index += 1;
          closed = true;
          break;
        }
        if (c === "\\") {
          const esc = source[index + 1];
          if (esc === undefined) break;
          const mapped: Record<string, string> = { "\\": "\\", '"': '"', "'": "'", n: "\n", t: "\t", r: "\r" };
          const replacement = mapped[esc];
          if (replacement === undefined) {
            throw new ExpressionSyntaxError("malformed", "EXPR_BAD_ESCAPE", `unknown string escape \\${esc}`, index);
          }
          value += replacement;
          index += 2;
        } else {
          value += c;
          index += 1;
        }
        if (value.length > EXPRESSION_LIMITS.maxStringLiteralLength) {
          throw new ExpressionSyntaxError(
            "malformed",
            "EXPR_STRING_TOO_LONG",
            `string literal exceeds ${EXPRESSION_LIMITS.maxStringLiteralLength} characters`,
            start,
          );
        }
      }
      if (!closed) throw new ExpressionSyntaxError("malformed", "EXPR_UNTERMINATED_STRING", "unterminated string literal", start);
      tokens.push({ kind: "string", value, start, end: index });
      continue;
    }
    if (isIdentifierStart(ch)) {
      const start = index;
      while (index < source.length && isIdentifierPart(source[index] as string)) index += 1;
      const value = source.slice(start, index);
      if (value.length > EXPRESSION_LIMITS.maxBindingNameLength) {
        throw new ExpressionSyntaxError("malformed", "EXPR_IDENTIFIER_TOO_LONG", `identifier "${value}" is too long`, start);
      }
      tokens.push({ kind: "identifier", value, start, end: index });
      continue;
    }
    const two = source.slice(index, index + 2);
    if (TWO_CHAR_OPERATORS.includes(two)) {
      tokens.push({ kind: "operator", value: two, start: index, end: index + 2 });
      index += 2;
      continue;
    }
    if (ONE_CHAR_OPERATORS.includes(ch)) {
      tokens.push({ kind: "operator", value: ch, start: index, end: index + 1 });
      index += 1;
      continue;
    }
    throw new ExpressionSyntaxError("malformed", "EXPR_UNEXPECTED_CHARACTER", `unexpected character "${ch}"`, index);
  }
  tokens.push({ kind: "eof", start: source.length, end: source.length });
  return tokens;
}
