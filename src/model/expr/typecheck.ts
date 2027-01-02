import { FUNCTION_ARITY, type ExprNode, type ExprType } from "./ast.js";
import { compileSafeRegex } from "./safe-regex.js";

export type BindingTypes = Readonly<Record<string, ExprType>>;

export type TypeCheckFailure = { ok: false; category: "malformed" | "unsupported"; code: string; message: string };
export type TypeCheckResult = { ok: true; type: ExprType } | TypeCheckFailure;

function fail(category: "malformed" | "unsupported", code: string, message: string): TypeCheckFailure {
  return { ok: false, category, code, message };
}

function describeTypes(types: readonly ExprType[]): string {
  return types.join(" and ");
}

/**
 * Type-checks an AST against the declared bindings. Every variable, derived value and function
 * argument must type-check exactly; there is no implicit conversion.
 */
export function typeCheck(node: ExprNode, bindings: BindingTypes): TypeCheckResult {
  switch (node.kind) {
    case "number":
      return { ok: true, type: "number" };
    case "string":
      return { ok: true, type: "string" };
    case "boolean":
      return { ok: true, type: "boolean" };
    case "identifier": {
      const type = Object.hasOwn(bindings, node.name) ? bindings[node.name] : undefined;
      if (type === undefined) return fail("malformed", "EXPR_UNKNOWN_IDENTIFIER", `"${node.name}" is not a declared variable or derived value`);
      return { ok: true, type };
    }
    case "unary": {
      const operand = typeCheck(node.operand, bindings);
      if (!operand.ok) return operand;
      const expected: ExprType = node.operator === "!" ? "boolean" : "number";
      if (operand.type !== expected) {
        return fail("malformed", "EXPR_TYPE_MISMATCH", `operator "${node.operator}" expects ${expected}, received ${operand.type}`);
      }
      return { ok: true, type: expected };
    }
    case "conditional": {
      const test = typeCheck(node.test, bindings);
      if (!test.ok) return test;
      if (test.type !== "boolean") {
        return fail("malformed", "EXPR_TYPE_MISMATCH", `a conditional test must be boolean, received ${test.type}`);
      }
      const consequent = typeCheck(node.consequent, bindings);
      if (!consequent.ok) return consequent;
      const alternate = typeCheck(node.alternate, bindings);
      if (!alternate.ok) return alternate;
      if (consequent.type !== alternate.type) {
        return fail("malformed", "EXPR_TYPE_MISMATCH", `conditional branches have different types (${consequent.type} and ${alternate.type})`);
      }
      return { ok: true, type: consequent.type };
    }
    case "binary": {
      const left = typeCheck(node.left, bindings);
      if (!left.ok) return left;
      const right = typeCheck(node.right, bindings);
      if (!right.ok) return right;
      const operator = node.operator;
      if (operator === "&&" || operator === "||") {
        if (left.type !== "boolean" || right.type !== "boolean") {
          return fail("malformed", "EXPR_TYPE_MISMATCH", `operator "${operator}" expects boolean operands, received ${describeTypes([left.type, right.type])}`);
        }
        return { ok: true, type: "boolean" };
      }
      if (operator === "==" || operator === "!=") {
        if (left.type !== right.type) {
          return fail("malformed", "EXPR_TYPE_MISMATCH", `operator "${operator}" compares values of the same type, received ${describeTypes([left.type, right.type])}`);
        }
        return { ok: true, type: "boolean" };
      }
      if (operator === "<" || operator === "<=" || operator === ">" || operator === ">=") {
        if (left.type !== "number" || right.type !== "number") {
          return fail("malformed", "EXPR_TYPE_MISMATCH", `operator "${operator}" expects number operands, received ${describeTypes([left.type, right.type])}`);
        }
        return { ok: true, type: "boolean" };
      }
      if (left.type !== "number" || right.type !== "number") {
        return fail("malformed", "EXPR_TYPE_MISMATCH", `operator "${operator}" expects number operands, received ${describeTypes([left.type, right.type])}`);
      }
      return { ok: true, type: "number" };
    }
    case "call": {
      const arity = FUNCTION_ARITY[node.name];
      if (node.args.length !== arity) {
        return fail("malformed", "EXPR_ARITY", `${node.name}() takes ${arity} argument${arity === 1 ? "" : "s"} but received ${node.args.length}`);
      }
      for (const arg of node.args) {
        const result = typeCheck(arg, bindings);
        if (!result.ok) return result;
      }
      switch (node.name) {
        case "round2": {
          const arg = typeCheck(node.args[0] as ExprNode, bindings);
          if (arg.ok && arg.type !== "number") return fail("malformed", "EXPR_TYPE_MISMATCH", `round2() expects a number, received ${arg.type}`);
          return { ok: true, type: "number" };
        }
        case "len": {
          const arg = typeCheck(node.args[0] as ExprNode, bindings);
          if (arg.ok && arg.type !== "string") return fail("malformed", "EXPR_TYPE_MISMATCH", `len() expects a string, received ${arg.type}`);
          return { ok: true, type: "number" };
        }
        case "matches": {
          const text = typeCheck(node.args[0] as ExprNode, bindings);
          if (text.ok && text.type !== "string") return fail("malformed", "EXPR_TYPE_MISMATCH", `matches() expects a string as its first argument, received ${text.type}`);
          const pattern = node.args[1] as ExprNode;
          if (pattern.kind !== "string") {
            return fail("malformed", "EXPR_PATTERN_NOT_LITERAL", "the pattern argument of matches() must be a string literal");
          }
          const compiled = compileSafeRegex(pattern.value);
          if (!compiled.ok) {
            return fail(compiled.category, compiled.code, `matches() pattern rejected at position ${compiled.position}: ${compiled.message}`);
          }
          return { ok: true, type: "boolean" };
        }
        case "roundHalfUp": {
          for (const [index, label] of ["numerator", "denominator"].entries()) {
            const arg = typeCheck(node.args[index] as ExprNode, bindings);
            if (arg.ok && arg.type !== "number") {
              return fail("malformed", "EXPR_TYPE_MISMATCH", `roundHalfUp() expects a number as its ${label}, received ${arg.type}`);
            }
          }
          return { ok: true, type: "number" };
        }
        case "cents":
        case "fromCents": {
          const arg = typeCheck(node.args[0] as ExprNode, bindings);
          if (arg.ok && arg.type !== "number") {
            return fail("malformed", "EXPR_TYPE_MISMATCH", `${node.name}() expects a number, received ${arg.type}`);
          }
          return { ok: true, type: "number" };
        }
        case "finite": {
          const arg = typeCheck(node.args[0] as ExprNode, bindings);
          if (arg.ok && arg.type !== "number") {
            return fail("malformed", "EXPR_TYPE_MISMATCH", `finite() expects a number, received ${arg.type}`);
          }
          return { ok: true, type: "boolean" };
        }
      }
    }
  }
}
