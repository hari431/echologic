import { REGEX_LIMITS } from "../limits.js";
import type { BinaryOperator, ExprNode, FunctionName, Scalar } from "./ast.js";
import { compileSafeRegex, testSafeRegex } from "./safe-regex.js";

export class ExpressionEvaluationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpressionEvaluationError";
  }
}

/**
 * Half-up rounding to two decimals, applied to the IEEE-754 double value.
 *
 * `round2(x)` = sign(x) × floor(|x| × 100 + 0.5) / 100, so ties round away from zero
 * (2.5 → 3, -2.5 → -3) and -0 is normalised to 0. Because the input is a binary double, a
 * decimal tie such as 2.675 is stored as 2.6749999999999998 and rounds to 2.67; see
 * docs/EXPRESSION-DSL.md for the documented boundary cases.
 */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.abs(value) * 100;
  if (!Number.isFinite(scaled)) return value;
  const rounded = Math.floor(scaled + 0.5) / 100;
  const signed = sign * rounded;
  return signed === 0 ? 0 : signed;
}

/** Number of Unicode code points in a string. */
export function codePointLength(value: string): number {
  let count = 0;
  for (const _ of value) count += 1;
  return count;
}

/**
 * Total evaluator: every well-typed AST evaluates to a scalar without throwing. IEEE-754
 * arithmetic applies, so `x / 0` is NaN (or ±Infinity for a non-zero numerator) and comparisons
 * involving NaN are false.
 */
export function evaluate(node: ExprNode, bindings: Readonly<Record<string, Scalar>>): Scalar {
  switch (node.kind) {
    case "number":
    case "string":
    case "boolean":
      return node.value;
    case "identifier": {
      const value = bindings[node.name];
      if (value === undefined) throw new ExpressionEvaluationError(`no binding for "${node.name}"`);
      return value;
    }
    case "unary": {
      const operand = evaluate(node.operand, bindings);
      if (node.operator === "!") return !(operand as boolean);
      return -(operand as number);
    }
    case "conditional": {
      const test = evaluate(node.test, bindings) as boolean;
      return test ? evaluate(node.consequent, bindings) : evaluate(node.alternate, bindings);
    }
    case "binary": {
      const operator = node.operator;
      if (operator === "&&") {
        const left = evaluate(node.left, bindings) as boolean;
        return left ? (evaluate(node.right, bindings) as boolean) : false;
      }
      if (operator === "||") {
        const left = evaluate(node.left, bindings) as boolean;
        return left ? true : (evaluate(node.right, bindings) as boolean);
      }
      return evaluateBinary(operator, evaluate(node.left, bindings), evaluate(node.right, bindings));
    }
    case "call":
      return evaluateCall(node.name, node.args.map((arg) => evaluate(arg, bindings)));
  }
}

function evaluateBinary(operator: BinaryOperator, left: Scalar, right: Scalar): Scalar {
  switch (operator) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "<":
      return (left as number) < (right as number);
    case "<=":
      return (left as number) <= (right as number);
    case ">":
      return (left as number) > (right as number);
    case ">=":
      return (left as number) >= (right as number);
    case "+":
      return (left as number) + (right as number);
    case "-":
      return (left as number) - (right as number);
    case "*":
      return (left as number) * (right as number);
    case "/":
      return (left as number) / (right as number);
    case "%":
      return (left as number) % (right as number);
    default:
      throw new ExpressionEvaluationError(`unsupported binary operator ${String(operator)}`);
  }
}

function evaluateCall(name: FunctionName, args: Scalar[]): Scalar {
  switch (name) {
    case "round2":
      return round2(args[0] as number);
    case "len":
      return codePointLength(args[0] as string);
    case "matches": {
      const text = args[0] as string;
      const pattern = args[1] as string;
      if (codePointLength(text) > REGEX_LIMITS.maxSubjectLength) return false;
      const compiled = compileSafeRegex(pattern);
      if (!compiled.ok) throw new ExpressionEvaluationError(`pattern "${pattern}" is outside the safe subset: ${compiled.message}`);
      return testSafeRegex(compiled.regex, text);
    }
  }
}
