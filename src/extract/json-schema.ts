/**
 * JSON Schema handed to Gemini for structured output.
 *
 * It describes the model body only (`source`, `meta` and `schemaVersion` are bound by the server
 * from neutral metadata). The response is still validated with the Zod contract afterwards; this
 * schema just steers generation.
 */
const idSchema = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  pattern: "^[A-Za-z][A-Za-z0-9._-]*$",
} as const;

const nameSchema = {
  type: "string",
  minLength: 1,
  maxLength: 48,
  pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
} as const;

const exprSchema = { type: "string", minLength: 1, maxLength: 512 } as const;

const scalarSchema = {
  anyOf: [{ type: "number" }, { type: "string", maxLength: 500 }, { type: "boolean" }],
} as const;

const elementSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "label", "kind"],
  properties: {
    id: idSchema,
    label: { type: "string", minLength: 1, maxLength: 500 },
    kind: { type: "string", enum: ["text", "number", "select", "button", "readonly", "message"] },
    variable: nameSchema,
  },
} as const;

const screenSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "title", "kind", "elements"],
  properties: {
    id: idSchema,
    title: { type: "string", minLength: 1, maxLength: 500 },
    kind: { type: "string", enum: ["form", "review", "confirm"] },
    elements: { type: "array", maxItems: 64, items: elementSchema },
  },
} as const;

const actionBase = {
  id: idSchema,
  screenId: idSchema,
  label: { type: "string", minLength: 1, maxLength: 500 },
} as const;

const actionSchema = {
  anyOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["id", "screenId", "kind", "label"],
      properties: { ...actionBase, kind: { type: "string", enum: ["click", "back"] } },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["id", "screenId", "kind", "label", "variable", "inputType"],
      properties: {
        ...actionBase,
        kind: { type: "string", enum: ["input", "select"] },
        variable: nameSchema,
        inputType: { type: "string", enum: ["number", "string", "boolean"] },
      },
    },
  ],
} as const;

const variableSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "type", "initial"],
  properties: {
    name: nameSchema,
    type: { type: "string", enum: ["number", "string", "boolean"] },
    initial: scalarSchema,
    domain: {
      type: "object",
      additionalProperties: false,
      properties: {
        min: { type: "number" },
        max: { type: "number" },
        allowed: { type: "array", minItems: 1, maxItems: 64, items: scalarSchema },
      },
    },
  },
} as const;

const transitionSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "from",
    "actionId",
    "guards",
    "to",
    "effects",
    "message",
    "messagePersists",
    "evidence",
    "status",
  ],
  properties: {
    id: idSchema,
    from: idSchema,
    actionId: idSchema,
    guards: { type: "array", maxItems: 16, items: exprSchema },
    to: idSchema,
    effects: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["target", "expr"],
        properties: { target: nameSchema, expr: exprSchema },
      },
    },
    message: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "text"],
          properties: {
            kind: { type: "string", enum: ["info", "error", "validation", "confirmation"] },
            text: { type: "string", minLength: 1, maxLength: 500 },
          },
        },
      ],
    },
    messagePersists: { type: "boolean" },
    evidence: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["recordingId", "tStartMs", "tEndMs"],
          properties: {
            recordingId: idSchema,
            tStartMs: { type: "integer", minimum: 0 },
            tEndMs: { type: "integer", minimum: 0 },
          },
        },
      ],
    },
    status: { type: "string", enum: ["observed", "inferred"] },
  },
} as const;

export const EXTRACTION_RESPONSE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "initialScreen",
    "screens",
    "actions",
    "variables",
    "derived",
    "transitions",
    "unsupported",
    "branchHypotheses",
  ],
  properties: {
    initialScreen: idSchema,
    screens: { type: "array", minItems: 1, maxItems: 64, items: screenSchema },
    actions: { type: "array", maxItems: 256, items: actionSchema },
    variables: { type: "array", maxItems: 64, items: variableSchema },
    derived: {
      type: "array",
      maxItems: 128,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "expr"],
        properties: { name: nameSchema, expr: exprSchema },
      },
    },
    transitions: { type: "array", maxItems: 1024, items: transitionSchema },
    unsupported: {
      type: "array",
      maxItems: 64,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "description", "reason"],
        properties: {
          id: idSchema,
          description: { type: "string", minLength: 1, maxLength: 500 },
          reason: { type: "string", enum: ["no-evidence", "ambiguous", "out-of-dsl"] },
          relatedTransitionId: idSchema,
        },
      },
    },
    branchHypotheses: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "description", "expr", "status"],
        properties: {
          id: idSchema,
          description: { type: "string", minLength: 1, maxLength: 500 },
          expr: exprSchema,
          status: { type: "string", enum: ["predicted"] },
          transitionId: idSchema,
        },
      },
    },
  },
} as const;
