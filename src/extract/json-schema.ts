/**
 * JSON Schema historically handed to Gemini for structured output (v1).
 *
 * It describes the model body only (`source`, `meta` and `schemaVersion` are bound by the server
 * from neutral metadata). Kept for reference and offline replay of legacy responses; the live
 * pipeline now sends GEMINI_EXTRACTION_SCHEMA, which strips the complexity contributors that
 * Gemini's constrained decoder rejected on a three-recording prompt (HTTP 400 "too many states").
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

/**
 * Simplified Gemini-facing extraction schema (v2).
 *
 * Derived from the same contract but stripped of the state-space contributors Gemini's
 * constrained-decoding compiler rejects or inflates:
 *   - no `pattern`, `minLength`, `maxLength`, `minimum`, `maximum` (unforced or state-inflating);
 *   - no nested `maxItems`/`minItems` bounds (each bound duplicates item states);
 *   - no `anyOf` union on actions (a single object with optional `variable`/`inputType` instead);
 *   - `message` and `evidence` use `nullable` instead of a null-or-object union;
 *   - compact top-level keys (`initial`, `vars`, `hypotheses`) for the alias-mapped fields.
 *
 * The deterministic adapter (src/extract/adapter.ts) maps this shape back into the strict
 * BehavioralModel body; no constraint is enforced less strictly by the contract afterwards.
 */
const gString = { type: "string" } as const;
const gNumber = { type: "number" } as const;
const gBoolean = { type: "boolean" } as const;
const gScalar = { anyOf: [gNumber, gString, gBoolean] } as const;

const gElementSchema = {
  type: "object",
  required: ["id", "label", "kind"],
  properties: {
    id: gString,
    label: gString,
    kind: { type: "string", enum: ["text", "number", "select", "button", "readonly", "message"] },
    variable: gString,
  },
} as const;

const gScreenSchema = {
  type: "object",
  required: ["id", "title", "kind", "elements"],
  properties: {
    id: gString,
    title: gString,
    kind: { type: "string", enum: ["form", "review", "confirm"] },
    elements: { type: "array", items: gElementSchema },
  },
} as const;

const gActionSchema = {
  type: "object",
  required: ["id", "screenId", "kind", "label"],
  properties: {
    id: gString,
    screenId: gString,
    kind: { type: "string", enum: ["click", "input", "select", "back"] },
    label: gString,
    variable: gString,
    inputType: { type: "string", enum: ["number", "string", "boolean"] },
  },
} as const;

const gVariableSchema = {
  type: "object",
  required: ["name", "type", "initial"],
  properties: {
    name: gString,
    type: { type: "string", enum: ["number", "string", "boolean"] },
    initial: gScalar,
    domain: {
      type: "object",
      properties: {
        min: gNumber,
        max: gNumber,
        allowed: { type: "array", items: gScalar },
      },
    },
  },
} as const;

const gDerivedSchema = {
  type: "object",
  required: ["name", "expr"],
  properties: { name: gString, expr: gString },
} as const;

const gTransitionSchema = {
  type: "object",
  required: ["id", "from", "actionId", "guards", "to", "effects", "message", "messagePersists", "evidence", "status"],
  properties: {
    id: gString,
    from: gString,
    actionId: gString,
    guards: { type: "array", items: gString },
    to: gString,
    effects: {
      type: "array",
      items: {
        type: "object",
        required: ["target", "expr"],
        properties: { target: gString, expr: gString },
      },
    },
    message: {
      type: "object",
      nullable: true,
      required: ["kind", "text"],
      properties: {
        kind: { type: "string", enum: ["info", "error", "validation", "confirmation"] },
        text: gString,
      },
    },
    messagePersists: gBoolean,
    evidence: {
      type: "object",
      nullable: true,
      required: ["recordingId", "tStartMs", "tEndMs"],
      properties: { recordingId: gString, tStartMs: { type: "integer" }, tEndMs: { type: "integer" } },
    },
    status: { type: "string", enum: ["observed", "inferred"] },
  },
} as const;

const gUnsupportedSchema = {
  type: "object",
  required: ["id", "description", "reason"],
  properties: {
    id: gString,
    description: gString,
    reason: { type: "string", enum: ["no-evidence", "ambiguous", "out-of-dsl"] },
    relatedTransitionId: gString,
  },
} as const;

const gHypothesisSchema = {
  type: "object",
  required: ["id", "description", "expr", "status"],
  properties: {
    id: gString,
    description: gString,
    expr: gString,
    status: { type: "string", enum: ["predicted"] },
    transitionId: gString,
  },
} as const;

export const GEMINI_EXTRACTION_SCHEMA = {
  type: "object",
  required: ["initial", "screens", "actions", "vars", "derived", "transitions", "unsupported", "hypotheses"],
  properties: {
    initial: gString,
    screens: { type: "array", items: gScreenSchema },
    actions: { type: "array", items: gActionSchema },
    vars: { type: "array", items: gVariableSchema },
    derived: { type: "array", items: gDerivedSchema },
    transitions: { type: "array", items: gTransitionSchema },
    unsupported: { type: "array", items: gUnsupportedSchema },
    hypotheses: { type: "array", items: gHypothesisSchema },
  },
} as const;

export type SchemaComplexity = {
  /** Weighted estimate of constrained-decoding state pressure; lower is simpler. */
  score: number;
  nodes: number;
  propertyNameCharacters: number;
  optionalProperties: number;
  unions: number;
  boundedArrays: number;
  numericBounds: number;
  stringConstraints: number;
};

/**
 * Deterministic, offline complexity estimate for a response schema. It is not a provider
 * simulation; it counts the constructs the Gemini documentation names as state-space
 * contributors (long property names, array length limits, union branches, optional properties,
 * numeric bounds and string constraints).
 */
export function measureSchemaComplexity(schema: unknown): SchemaComplexity {
  const result: SchemaComplexity = {
    score: 0,
    nodes: 0,
    propertyNameCharacters: 0,
    optionalProperties: 0,
    unions: 0,
    boundedArrays: 0,
    numericBounds: 0,
    stringConstraints: 0,
  };
  const walk = (node: unknown, depth: number): void => {
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    result.nodes += 1;
    if (Array.isArray(record["anyOf"])) {
      result.unions += 1;
      result.score += 25 * depth;
      for (const branch of record["anyOf"] as unknown[]) walk(branch, depth + 1);
    }
    if (record["type"] === "object" && typeof record["properties"] === "object" && record["properties"] !== null) {
      const properties = record["properties"] as Record<string, unknown>;
      const required = new Set(Array.isArray(record["required"]) ? (record["required"] as string[]) : []);
      for (const [name, child] of Object.entries(properties)) {
        result.propertyNameCharacters += name.length;
        result.score += name.length * 2;
        if (!required.has(name)) {
          result.optionalProperties += 1;
          result.score += 8;
        }
        walk(child, depth + 1);
      }
    }
    if (record["type"] === "array") {
      const maxItems = record["maxItems"];
      if (typeof maxItems === "number") {
        result.boundedArrays += 1;
        result.score += maxItems * 4 * (depth + 1);
      }
      if (record["minItems"] !== undefined) {
        result.boundedArrays += 1;
        result.score += 4;
      }
      walk(record["items"], depth + 1);
    }
    if (record["minimum"] !== undefined || record["maximum"] !== undefined) {
      result.numericBounds += 1;
      result.score += 15;
    }
    for (const key of ["pattern", "minLength", "maxLength", "format"]) {
      if (record[key] !== undefined) {
        result.stringConstraints += 1;
        result.score += 10;
        break;
      }
    }
  };
  walk(schema, 0);
  return result;
}
