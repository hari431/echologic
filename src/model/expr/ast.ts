export type ExprType = "number" | "string" | "boolean";

export type BinaryOperator = "||" | "&&" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "+" | "-" | "*" | "/" | "%";

export type FunctionName = "round2" | "len" | "matches" | "roundHalfUp" | "cents" | "fromCents" | "finite";

export const FUNCTION_NAMES: readonly FunctionName[] = ["round2", "len", "matches", "roundHalfUp", "cents", "fromCents", "finite"];

export const FUNCTION_ARITY: Readonly<Record<FunctionName, number>> = {
  round2: 1,
  len: 1,
  matches: 2,
  roundHalfUp: 2,
  cents: 1,
  fromCents: 1,
  finite: 1,
};

export type ExprNode =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "identifier"; name: string }
  | { kind: "unary"; operator: "!" | "-"; operand: ExprNode }
  | { kind: "binary"; operator: BinaryOperator; left: ExprNode; right: ExprNode }
  | { kind: "conditional"; test: ExprNode; consequent: ExprNode; alternate: ExprNode }
  | { kind: "call"; name: FunctionName; args: ExprNode[] };

export type Scalar = number | string | boolean;
