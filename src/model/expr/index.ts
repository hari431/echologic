export type { BinaryOperator, ExprNode, ExprType, FunctionName, Scalar } from "./ast.js";
export { FUNCTION_ARITY, FUNCTION_NAMES } from "./ast.js";
export { parseExpression, type ParseOutcome } from "./parser.js";
export { typeCheck, type BindingTypes, type TypeCheckFailure, type TypeCheckResult } from "./typecheck.js";
export {
  codePointLength,
  decimalToCents,
  evaluate,
  ExpressionEvaluationError,
  ExpressionValueError,
  round2,
  roundHalfUp,
} from "./evaluate.js";
export { findStaticValueIssues, type StaticValueIssue, type StaticValueIssueCode } from "./static.js";
export { compileSafeRegex, testSafeRegex, type SafeRegex, type SafeRegexFailure, type SafeRegexResult } from "./safe-regex.js";

import type { ExprNode, ExprType } from "./ast.js";
import { parseExpression } from "./parser.js";
import { typeCheck, type BindingTypes } from "./typecheck.js";

export type ExpressionFailureCategory = "malformed" | "unsupported";

export type ExpressionAnalysis =
  | { ok: true; ast: ExprNode; type: ExprType }
  | { ok: false; category: ExpressionFailureCategory; code: string; message: string; position: number | null };

/**
 * Parses and type-checks one expression against the bindings visible at that point.
 *
 * A failure is either `malformed` (syntax or type error: the model is rejected) or `unsupported`
 * (syntactically valid but outside the DSL: a guard becomes `unsupported-guard`).
 */
export function analyzeExpression(source: string, bindings: BindingTypes, expected: ExprType | null = null): ExpressionAnalysis {
  const parsed = parseExpression(source);
  if (!parsed.ok) {
    return { ok: false, category: parsed.category, code: parsed.code, message: parsed.message, position: parsed.position };
  }
  const checked = typeCheck(parsed.ast, bindings);
  if (!checked.ok) {
    return { ok: false, category: checked.category, code: checked.code, message: checked.message, position: null };
  }
  if (expected !== null && checked.type !== expected) {
    return {
      ok: false,
      category: "malformed",
      code: "EXPR_TYPE_MISMATCH",
      message: `expression must be of type ${expected}, found ${checked.type}`,
      position: null,
    };
  }
  return { ok: true, ast: parsed.ast, type: checked.type };
}
