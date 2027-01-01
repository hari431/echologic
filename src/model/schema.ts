import { z } from "zod";
import { EXPRESSION_LIMITS, MODEL_LIMITS } from "./limits.js";

/** Version of the BehavioralModel contract. A model declares it in `schemaVersion`. */
export const BEHAVIORAL_MODEL_SCHEMA_VERSION = 1 as const;

export const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9._-]*$/, "id must start with a letter and use letters, digits, '.', '_' or '-'");

export const bindingNameSchema = z
  .string()
  .min(1)
  .max(EXPRESSION_LIMITS.maxBindingNameLength)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "name must be an identifier usable in expressions");

export const textSchema = z.string().min(1).max(MODEL_LIMITS.maxTextLength);

export const expressionSourceSchema = z.string().min(1).max(EXPRESSION_LIMITS.maxSourceLength);

export const finiteNumberSchema = z.number().refine(Number.isFinite, "must be a finite number");

export const scalarSchema = z.union([finiteNumberSchema, z.string().max(MODEL_LIMITS.maxTextLength), z.boolean()]);

export const recordingRefSchema = z.strictObject({
  recordingId: idSchema,
  durationMs: z.number().int().min(1).max(MODEL_LIMITS.maxRecordingDurationMs),
});

export const elementSchema = z.strictObject({
  id: idSchema,
  label: textSchema,
  kind: z.enum(["text", "number", "select", "button", "readonly", "message"]),
  variable: bindingNameSchema.optional(),
});

export const screenSchema = z.strictObject({
  id: idSchema,
  title: textSchema,
  kind: z.enum(["form", "review", "confirm"]),
  elements: z.array(elementSchema).max(MODEL_LIMITS.maxElementsPerScreen),
});

const actionBase = {
  id: idSchema,
  screenId: idSchema,
  label: textSchema,
};

export const actionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...actionBase, kind: z.literal("click") }),
  z.strictObject({ ...actionBase, kind: z.literal("back") }),
  z.strictObject({ ...actionBase, kind: z.literal("input"), variable: bindingNameSchema, inputType: z.enum(["number", "string", "boolean"]) }),
  z.strictObject({ ...actionBase, kind: z.literal("select"), variable: bindingNameSchema, inputType: z.enum(["number", "string", "boolean"]) }),
]);

export const domainSchema = z.strictObject({
  min: finiteNumberSchema.optional(),
  max: finiteNumberSchema.optional(),
  allowed: z.array(scalarSchema).min(1).max(64).optional(),
});

export const variableSchema = z.strictObject({
  name: bindingNameSchema,
  type: z.enum(["number", "string", "boolean"]),
  initial: scalarSchema,
  domain: domainSchema.optional(),
});

export const derivedSchema = z.strictObject({
  name: bindingNameSchema,
  expr: expressionSourceSchema,
});

export const effectSchema = z.strictObject({
  target: bindingNameSchema,
  expr: expressionSourceSchema,
});

export const messageSchema = z.strictObject({
  kind: z.enum(["info", "error", "validation", "confirmation"]),
  text: textSchema,
});

export const evidenceSchema = z.strictObject({
  recordingId: idSchema,
  tStartMs: z.number().int().min(0),
  tEndMs: z.number().int().min(0),
});

export const transitionSchema = z.strictObject({
  id: idSchema,
  from: idSchema,
  actionId: idSchema,
  guards: z.array(expressionSourceSchema).max(MODEL_LIMITS.maxGuardsPerTransition),
  to: idSchema,
  effects: z.array(effectSchema).max(MODEL_LIMITS.maxEffectsPerTransition),
  message: messageSchema.nullable(),
  messagePersists: z.boolean(),
  evidence: evidenceSchema.nullable(),
  status: z.enum(["observed", "inferred"]),
});

export const unsupportedSchema = z.strictObject({
  id: idSchema,
  description: textSchema,
  reason: z.enum(["no-evidence", "ambiguous", "out-of-dsl"]),
  relatedTransitionId: idSchema.optional(),
});

export const hypothesisSchema = z.strictObject({
  id: idSchema,
  description: textSchema,
  expr: expressionSourceSchema,
  status: z.literal("predicted"),
  transitionId: idSchema.optional(),
});

export const metaSchema = z.strictObject({
  extractedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, "extractedAt must be an ISO-8601 UTC timestamp"),
  geminiModel: z.string().min(1).max(120),
  promptVersion: z.string().min(1).max(120),
});

export const sourceSchema = z.strictObject({
  neutralLabel: textSchema,
  modelId: idSchema,
  recordings: z.array(recordingRefSchema).max(MODEL_LIMITS.maxRecordings),
});

export const behavioralModelSchema = z.strictObject({
  schemaVersion: z.literal(BEHAVIORAL_MODEL_SCHEMA_VERSION),
  source: sourceSchema,
  initialScreen: idSchema,
  screens: z.array(screenSchema).min(1).max(MODEL_LIMITS.maxScreens),
  actions: z.array(actionSchema).max(MODEL_LIMITS.maxActions),
  variables: z.array(variableSchema).max(MODEL_LIMITS.maxVariables),
  derived: z.array(derivedSchema).max(MODEL_LIMITS.maxDerived),
  transitions: z.array(transitionSchema).max(MODEL_LIMITS.maxTransitions),
  unsupported: z.array(unsupportedSchema).max(MODEL_LIMITS.maxUnsupported),
  branchHypotheses: z.array(hypothesisSchema).max(MODEL_LIMITS.maxHypotheses),
  meta: metaSchema,
});

export type Scalar = z.infer<typeof scalarSchema>;
export type RecordingRef = z.infer<typeof recordingRefSchema>;
export type Element = z.infer<typeof elementSchema>;
export type Screen = z.infer<typeof screenSchema>;
export type Action = z.infer<typeof actionSchema>;
export type Domain = z.infer<typeof domainSchema>;
export type Variable = z.infer<typeof variableSchema>;
export type Derived = z.infer<typeof derivedSchema>;
export type Effect = z.infer<typeof effectSchema>;
export type Message = z.infer<typeof messageSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Transition = z.infer<typeof transitionSchema>;
export type Unsupported = z.infer<typeof unsupportedSchema>;
export type Hypothesis = z.infer<typeof hypothesisSchema>;
export type ModelMeta = z.infer<typeof metaSchema>;
export type ModelSource = z.infer<typeof sourceSchema>;
export type BehavioralModel = z.infer<typeof behavioralModelSchema>;
