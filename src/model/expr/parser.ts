import { EXPRESSION_LIMITS } from "../limits.js";
import { FUNCTION_ARITY, FUNCTION_NAMES, type BinaryOperator, type ExprNode, type FunctionName } from "./ast.js";
import { ExpressionSyntaxError, tokenize, type Token } from "./tokenizer.js";

/**
 * Recursive-descent parser for the closed expression DSL. No dynamic code generation: the source
 * text becomes a finite AST of literal, identifier, unary, binary, conditional and call nodes.
 *
 * Grammar (lowest precedence first):
 *   ternary    := or ( "?" ternary ":" ternary )?
 *   or         := and ( "||" and )*
 *   and        := equality ( "&&" equality )*
 *   equality   := relational ( ("==" | "!=") relational )*
 *   relational := additive ( ("<" | "<=" | ">" | ">=") additive )*
 *   additive   := multiplicative ( ("+" | "-") multiplicative )*
 *   multiplicative := unary ( ("*" | "/" | "%") unary )*
 *   unary      := ("!" | "-") unary | postfix
 *   postfix    := primary ( "(" args ")" )?      (only directly after an identifier)
 *   primary    := number | string | "true" | "false" | identifier | "(" ternary ")"
 *
 * A syntactically valid construct outside the DSL (unknown function, member or index access,
 * array or object literal) is reported as category "unsupported" so the compiler can mark the
 * guard `unsupported-guard` instead of rejecting it as malformed.
 */

class ExprParser {
  private position = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): ExprNode {
    if (this.peek().kind === "eof") {
      throw new ExpressionSyntaxError("malformed", "EXPR_EMPTY", "expression is empty", 0);
    }
    const node = this.parseTernary();
    const trailing = this.peek();
    if (trailing.kind !== "eof") {
      throw new ExpressionSyntaxError(
        "malformed",
        "EXPR_TRAILING_TOKENS",
        `unexpected ${describeToken(trailing)} after the end of the expression`,
        trailing.start,
      );
    }
    const { nodes, depth } = measure(node);
    if (nodes > EXPRESSION_LIMITS.maxNodes) {
      throw new ExpressionSyntaxError("malformed", "EXPR_TOO_COMPLEX", `expression has more than ${EXPRESSION_LIMITS.maxNodes} nodes`, 0);
    }
    if (depth > EXPRESSION_LIMITS.maxDepth) {
      throw new ExpressionSyntaxError("malformed", "EXPR_TOO_DEEP", `expression nesting exceeds ${EXPRESSION_LIMITS.maxDepth}`, 0);
    }
    return node;
  }

  private peek(): Token {
    return this.tokens[this.position] as Token;
  }

  private next(): Token {
    const token = this.peek();
    this.position += 1;
    return token;
  }

  private isOperator(value: string): boolean {
    const token = this.peek();
    return token.kind === "operator" && token.value === value;
  }

  private matchOperator(value: string): boolean {
    if (!this.isOperator(value)) return false;
    this.position += 1;
    return true;
  }

  private expectOperator(value: string, context: string): Token {
    const token = this.peek();
    if (token.kind !== "operator" || token.value !== value) {
      throw new ExpressionSyntaxError(
        "malformed",
        "EXPR_EXPECTED_TOKEN",
        `expected "${value}" ${context} but found ${describeToken(token)}`,
        token.start,
      );
    }
    this.position += 1;
    return token;
  }

  private parseTernary(): ExprNode {
    const test = this.parseOr();
    if (!this.matchOperator("?")) return test;
    const consequent = this.parseTernary();
    this.expectOperator(":", "in a conditional expression");
    const alternate = this.parseTernary();
    return { kind: "conditional", test, consequent, alternate };
  }

  private parseBinaryLevel(operators: readonly BinaryOperator[], next: () => ExprNode): ExprNode {
    let left = next();
    for (;;) {
      const token = this.peek();
      if (token.kind !== "operator") return left;
      const operator = operators.find((candidate) => candidate === token.value);
      if (operator === undefined) return left;
      this.position += 1;
      const right = next();
      left = { kind: "binary", operator, left, right };
    }
  }

  private parseOr(): ExprNode {
    return this.parseBinaryLevel(["||"], () => this.parseAnd());
  }

  private parseAnd(): ExprNode {
    return this.parseBinaryLevel(["&&"], () => this.parseEquality());
  }

  private parseEquality(): ExprNode {
    return this.parseBinaryLevel(["==", "!="], () => this.parseRelational());
  }

  private parseRelational(): ExprNode {
    return this.parseBinaryLevel(["<", "<=", ">", ">="], () => this.parseAdditive());
  }

  private parseAdditive(): ExprNode {
    return this.parseBinaryLevel(["+", "-"], () => this.parseMultiplicative());
  }

  private parseMultiplicative(): ExprNode {
    return this.parseBinaryLevel(["*", "/", "%"], () => this.parseUnary());
  }

  private parseUnary(): ExprNode {
    const token = this.peek();
    if (token.kind === "operator" && (token.value === "!" || token.value === "-")) {
      this.position += 1;
      const operand = this.parseUnary();
      return { kind: "unary", operator: token.value, operand };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): ExprNode {
    let node = this.parsePrimary();
    for (;;) {
      const token = this.peek();
      if (token.kind !== "operator") return node;
      if (token.value === "(") {
        if (node.kind !== "identifier") {
          throw new ExpressionSyntaxError("malformed", "EXPR_UNEXPECTED_TOKEN", "only a function name may be called", token.start);
        }
        node = this.parseCall(node.name, token);
        continue;
      }
      if (token.value === ".") {
        if (node.kind !== "identifier") {
          throw new ExpressionSyntaxError("malformed", "EXPR_UNEXPECTED_TOKEN", 'unexpected "."', token.start);
        }
        throw new ExpressionSyntaxError("unsupported", "EXPR_UNSUPPORTED_MEMBER_ACCESS", "member access is not part of the expression DSL", token.start);
      }
      if (token.value === "[") {
        throw new ExpressionSyntaxError("unsupported", "EXPR_UNSUPPORTED_INDEX_ACCESS", "index access is not part of the expression DSL", token.start);
      }
      return node;
    }
  }

  private parseCall(name: string, open: Token): ExprNode {
    this.position += 1;
    const args: ExprNode[] = [];
    if (!this.isOperator(")")) {
      for (;;) {
        args.push(this.parseTernary());
        if (this.matchOperator(",")) continue;
        break;
      }
    }
    const close = this.peek();
    if (close.kind !== "operator" || close.value !== ")") {
      throw new ExpressionSyntaxError("malformed", "EXPR_EXPECTED_TOKEN", `expected ")" to close the call to ${name}()`, close.start);
    }
    this.position += 1;
    if (!FUNCTION_NAMES.includes(name as FunctionName)) {
      throw new ExpressionSyntaxError(
        "unsupported",
        "EXPR_UNSUPPORTED_FUNCTION",
        `function ${name}() is not part of the expression DSL; supported functions are ${FUNCTION_NAMES.join(", ")}`,
        open.start,
      );
    }
    const fn = name as FunctionName;
    const arity = FUNCTION_ARITY[fn];
    if (args.length !== arity) {
      throw new ExpressionSyntaxError(
        "malformed",
        "EXPR_ARITY",
        `${fn}() takes ${arity} argument${arity === 1 ? "" : "s"} but received ${args.length}`,
        open.start,
      );
    }
    return { kind: "call", name: fn, args };
  }

  private parsePrimary(): ExprNode {
    const token = this.next();
    switch (token.kind) {
      case "number":
        return { kind: "number", value: token.value };
      case "string":
        return { kind: "string", value: token.value };
      case "identifier":
        if (token.value === "true") return { kind: "boolean", value: true };
        if (token.value === "false") return { kind: "boolean", value: false };
        if (token.value === "null") {
          throw new ExpressionSyntaxError("unsupported", "EXPR_UNSUPPORTED_LITERAL", "null is not part of the expression DSL", token.start);
        }
        return { kind: "identifier", name: token.value };
      case "operator": {
        if (token.value === "(") {
          const inner = this.parseTernary();
          this.expectOperator(")", "to close the grouped expression");
          return inner;
        }
        if (token.value === "[" || token.value === "{") {
          throw new ExpressionSyntaxError("unsupported", "EXPR_UNSUPPORTED_LITERAL", "array and object literals are not part of the expression DSL", token.start);
        }
        throw new ExpressionSyntaxError("malformed", "EXPR_UNEXPECTED_TOKEN", `unexpected ${describeToken(token)}`, token.start);
      }
      case "eof":
        throw new ExpressionSyntaxError("malformed", "EXPR_UNEXPECTED_END", "expression ends unexpectedly", token.start);
    }
  }
}

function describeToken(token: Token): string {
  switch (token.kind) {
    case "eof":
      return "end of expression";
    case "number":
      return `number "${token.text}"`;
    case "string":
      return "string literal";
    case "identifier":
      return `identifier "${token.value}"`;
    case "operator":
      return `"${token.value}"`;
  }
}

function measure(node: ExprNode): { nodes: number; depth: number } {
  switch (node.kind) {
    case "number":
    case "string":
    case "boolean":
    case "identifier":
      return { nodes: 1, depth: 1 };
    case "unary": {
      const inner = measure(node.operand);
      return { nodes: inner.nodes + 1, depth: inner.depth + 1 };
    }
    case "binary": {
      const left = measure(node.left);
      const right = measure(node.right);
      return { nodes: left.nodes + right.nodes + 1, depth: Math.max(left.depth, right.depth) + 1 };
    }
    case "conditional": {
      const test = measure(node.test);
      const consequent = measure(node.consequent);
      const alternate = measure(node.alternate);
      return {
        nodes: test.nodes + consequent.nodes + alternate.nodes + 1,
        depth: Math.max(test.depth, consequent.depth, alternate.depth) + 1,
      };
    }
    case "call": {
      let nodes = 1;
      let depth = 1;
      for (const arg of node.args) {
        const inner = measure(arg);
        nodes += inner.nodes;
        depth = Math.max(depth, inner.depth + 1);
      }
      return { nodes, depth };
    }
  }
}

export type ParseOutcome =
  | { ok: true; ast: ExprNode }
  | { ok: false; category: "malformed" | "unsupported"; code: string; message: string; position: number };

/** Tokenizes and parses one expression. Never throws for bad input; returns a located failure. */
export function parseExpression(source: string): ParseOutcome {
  try {
    const tokens = tokenize(source);
    const ast = new ExprParser(tokens).parse();
    return { ok: true, ast };
  } catch (error) {
    if (error instanceof ExpressionSyntaxError) {
      return { ok: false, category: error.category, code: error.code, message: error.message, position: error.position };
    }
    throw error;
  }
}
