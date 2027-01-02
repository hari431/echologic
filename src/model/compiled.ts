import { z } from "zod";
import { FUNCTION_NAMES, type ExprNode, type ExprType, type FunctionName } from "./expr/ast.js";
import {
  actionSchema,
  bindingNameSchema,
  evidenceSchema,
  expressionSourceSchema,
  idSchema,
  messageSchema,
  screenSchema,
  sourceSchema,
  textSchema,
  unsupportedSchema,
  variableSchema,
  type Evidence,
  type Message,
  type ModelMeta,
  type ModelSource,
  type Screen,
  type Action,
  type Unsupported,
  type Variable,
} from "./schema.js";

/** Version of the CompiledModel contract produced by the compiler. */
export const COMPILED_MODEL_SCHEMA_VERSION = 1 as const;

export type CompiledGuard =
  | { expr: string; ast: ExprNode }
  | { expr: string; unsupported: { code: string; message: string } };

export type CompiledEffect = { target: string; expr: string; ast: ExprNode };

export type CompiledDerived = { name: string; expr: string; type: ExprType; ast: ExprNode };

export type CompiledTransition = {
  id: string;
  from: string;
  actionId: string;
  to: string;
  guards: CompiledGuard[];
  effects: CompiledEffect[];
  message: Message | null;
  messagePersists: boolean;
  evidence: Evidence | null;
  status: "observed" | "inferred";
};

export type CompiledHypothesis = {
  id: string;
  description: string;
  expr: string;
  ast: ExprNode;
  status: "predicted";
  transitionId?: string;
};

export type CompiledModel = {
  schemaVersion: typeof COMPILED_MODEL_SCHEMA_VERSION;
  compiledFrom: { modelId: string; sourceModelDigest: string };
  source: { neutralLabel: string; recordings: ModelSource["recordings"] };
  initialScreen: string;
  screens: Screen[];
  actions: Action[];
  variables: Variable[];
  derived: CompiledDerived[];
  transitions: CompiledTransition[];
  unsupported: Unsupported[];
  branchHypotheses: CompiledHypothesis[];
  meta: ModelMeta;
};

export const exprNodeSchema: z.ZodType<ExprNode> = z.lazy(() =>
  z.union([
    z.strictObject({ kind: z.literal("number"), value: z.number() }),
    z.strictObject({ kind: z.literal("string"), value: z.string() }),
    z.strictObject({ kind: z.literal("boolean"), value: z.boolean() }),
    z.strictObject({ kind: z.literal("identifier"), name: z.string() }),
    z.strictObject({ kind: z.literal("unary"), operator: z.enum(["!", "-"]), operand: exprNodeSchema }),
    z.strictObject({
      kind: z.literal("binary"),
      operator: z.enum(["||", "&&", "==", "!=", "<", "<=", ">", ">=", "+", "-", "*", "/", "%"]),
      left: exprNodeSchema,
      right: exprNodeSchema,
    }),
    z.strictObject({ kind: z.literal("conditional"), test: exprNodeSchema, consequent: exprNodeSchema, alternate: exprNodeSchema }),
    z.strictObject({
      kind: z.literal("call"),
      name: z.enum(FUNCTION_NAMES as [FunctionName, ...FunctionName[]]),
      args: z.array(exprNodeSchema),
    }),
  ]),
);

export const compiledGuardSchema = z.union([
  z.strictObject({ expr: expressionSourceSchema, ast: exprNodeSchema }),
  z.strictObject({ expr: expressionSourceSchema, unsupported: z.strictObject({ code: z.string(), message: z.string() }) }),
]);

export const compiledDerivedSchema = z.strictObject({
  name: bindingNameSchema,
  expr: expressionSourceSchema,
  type: z.enum(["number", "string", "boolean"]),
  ast: exprNodeSchema,
});

export const compiledTransitionSchema = z.strictObject({
  id: idSchema,
  from: idSchema,
  actionId: idSchema,
  to: idSchema,
  guards: z.array(compiledGuardSchema),
  effects: z.array(z.strictObject({ target: bindingNameSchema, expr: expressionSourceSchema, ast: exprNodeSchema })),
  message: messageSchema.nullable(),
  messagePersists: z.boolean(),
  evidence: evidenceSchema.nullable(),
  status: z.enum(["observed", "inferred"]),
});

export const compiledHypothesisSchema = z.strictObject({
  id: idSchema,
  description: textSchema,
  expr: expressionSourceSchema,
  ast: exprNodeSchema,
  status: z.literal("predicted"),
  transitionId: idSchema.optional(),
});

export const compiledModelSchema = z.strictObject({
  schemaVersion: z.literal(COMPILED_MODEL_SCHEMA_VERSION),
  compiledFrom: z.strictObject({ modelId: idSchema, sourceModelDigest: z.string().regex(/^[0-9a-f]{64}$/) }),
  source: sourceSchema.pick({ neutralLabel: true, recordings: true }),
  initialScreen: idSchema,
  screens: z.array(screenSchema),
  actions: z.array(actionSchema),
  variables: z.array(variableSchema),
  derived: z.array(compiledDerivedSchema),
  transitions: z.array(compiledTransitionSchema),
  unsupported: z.array(unsupportedSchema),
  branchHypotheses: z.array(compiledHypothesisSchema),
  meta: z.strictObject({
    extractedAt: z.string(),
    geminiModel: z.string(),
    promptVersion: z.string(),
  }),
}) as unknown as z.ZodType<CompiledModel>;
