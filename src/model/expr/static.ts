import type { ExprNode } from "./ast.js";
import { evaluate } from "./evaluate.js";

export type StaticValueIssueCode = "EXPR_DIVISION_BY_ZERO" | "EXPR_NON_FINITE_CONSTANT";

export type StaticValueIssue = { code: StaticValueIssueCode; message: string };

function isConstant(node: ExprNode): boolean {
  switch (node.kind) {
    case "number":
    case "string":
    case "boolean":
      return true;
    case "identifier":
      return false;
    case "unary":
      return isConstant(node.operand);
    case "binary":
      return isConstant(node.left) && isConstant(node.right);
    case "conditional":
      return isConstant(node.test) && isConstant(node.consequent) && isConstant(node.alternate);
    case "call":
      return node.args.every((arg) => isConstant(arg));
  }
}

function constantValue(node: ExprNode): number | null {
  if (!isConstant(node)) return null;
  try {
    const value = evaluate(node, {});
    return typeof value === "number" ? value : null;
  } catch {
    return null;
  }
}

function collect(node: ExprNode, issues: StaticValueIssue[]): void {
  switch (node.kind) {
    case "number":
    case "string":
    case "boolean":
    case "identifier":
      return;
    case "unary":
      collect(node.operand, issues);
      return;
    case "conditional":
      collect(node.test, issues);
      collect(node.consequent, issues);
      collect(node.alternate, issues);
      return;
    case "call":
      for (const arg of node.args) collect(arg, issues);
      return;
    case "binary": {
      if (node.operator === "/" || node.operator === "%") {
        const divisor = constantValue(node.right);
        if (divisor !== null && divisor === 0) {
          issues.push({
            code: "EXPR_DIVISION_BY_ZERO",
            message: `operator "${node.operator}" divides by a constant zero, which cannot yield a finite value`,
          });
        }
      }
      collect(node.left, issues);
      collect(node.right, issues);
      return;
    }
  }
}

/**
 * Static CH-02 checks: a constant zero divisor is rejected, and an expression whose whole value is
 * a constant non-finite number is rejected at compile time. Runtime non-finite values that depend
 * on input are handled by the simulator's explicit non-answer.
 */
export function findStaticValueIssues(node: ExprNode): StaticValueIssue[] {
  const issues: StaticValueIssue[] = [];
  collect(node, issues);
  const value = constantValue(node);
  if (value !== null && !Number.isFinite(value)) {
    issues.push({
      code: "EXPR_NON_FINITE_CONSTANT",
      message: `expression evaluates to the non-finite constant ${String(value)}`,
    });
  }
  return issues;
}
