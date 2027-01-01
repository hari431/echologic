import { z } from "zod";
import { idSchema, scalarSchema, type Scalar } from "../model/schema.js";

export const ACTION_SCRIPT_SCHEMA_VERSION = 1 as const;

/** An action script is the only input to the simulator besides the compiled model. */
export const actionScriptSchema = z.strictObject({
  schemaVersion: z.literal(ACTION_SCRIPT_SCHEMA_VERSION),
  name: z.string().min(1).max(120),
  steps: z
    .array(
      z.strictObject({
        actionId: idSchema,
        value: scalarSchema.optional(),
      }),
    )
    .max(10000),
});

export type ActionScript = z.infer<typeof actionScriptSchema>;
export type ScriptStep = ActionScript["steps"][number];
export type { Scalar };
