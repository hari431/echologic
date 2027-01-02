import { z } from "zod";

export const VERIFICATION_TIERS = ["recording", "heldout", "unseen", "boundary"] as const;
export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

export const verificationTierSchema = z.enum(VERIFICATION_TIERS);

export const scalarParamSchema = z.union([z.string(), z.number(), z.boolean()]);
export type ScalarParam = z.infer<typeof scalarParamSchema>;

const STEP_RESERVED_KEYS = new Set(["action", "label", "actionId", "params", "value"]);

export const scenarioStepSchema = z.looseObject({
  action: z.string().min(1).max(120),
  label: z.string().min(1).max(160).optional(),
  actionId: z.string().min(1).max(64).optional(),
  params: z.record(z.string().min(1).max(64), scalarParamSchema).optional(),
  value: scalarParamSchema.optional(),
});

export type ScenarioStepInput = z.infer<typeof scenarioStepSchema>;

export type ScenarioStep = {
  action: string;
  label?: string;
  actionId?: string;
  params: Record<string, ScalarParam>;
  value?: ScalarParam;
};

/**
 * Normalises a scenario step into the generic contract. Arbitrary typed parameter maps may be
 * written either under `params` or as top-level scalar fields (the format of the frozen EL-02
 * scenario files), which are merged into `params`. Values found under `params.value` are treated
 * as the step value as well.
 */
export function normalizeScenarioStep(input: ScenarioStepInput): ScenarioStep {
  const params: Record<string, ScalarParam> = {};
  for (const [key, value] of Object.entries(input)) {
    if (STEP_RESERVED_KEYS.has(key)) continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      throw new ScenarioContractError(`scenario step parameter "${key}" must be a string, number or boolean`);
    }
    params[key] = value;
  }
  if (input.params !== undefined) {
    for (const [key, value] of Object.entries(input.params)) params[key] = value;
  }
  const paramValue = params["value"];
  const value = input.value ?? paramValue;
  return {
    action: input.action,
    ...(input.label === undefined ? {} : { label: input.label }),
    ...(input.actionId === undefined ? {} : { actionId: input.actionId }),
    params,
    ...(value === undefined ? {} : { value }),
  };
}

export class ScenarioContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScenarioContractError";
  }
}

export const expectedMessageSchema = z.union([
  z.null(),
  z.object({ kind: z.string().max(40).optional(), text: z.string().max(2000) }),
]);

export const expectedStateSchema = z.looseObject({
  screen: z.string().min(1).max(160).optional(),
  step: z.string().min(1).max(160).optional(),
  message: expectedMessageSchema.optional(),
  summary: z.record(z.string(), z.union([scalarParamSchema, z.null()])).optional(),
  variables: z.record(z.string(), scalarParamSchema).optional(),
  derived: z.record(z.string(), scalarParamSchema).optional(),
});

export type ExpectedState = z.infer<typeof expectedStateSchema>;

export const expectedScenarioSchema = z.strictObject({
  id: z.string().min(1).max(120).regex(/^[A-Za-z0-9._:-]+$/),
  steps: z.array(expectedStateSchema).max(500),
});

export type ExpectedScenarioInput = z.infer<typeof expectedScenarioSchema>;

export type ExpectedScenario = { id: string; steps: ExpectedState[] };

export const scenarioSchema = z.strictObject({
  id: z.string().min(1).max(120).regex(/^[A-Za-z0-9._:-]+$/),
  title: z.string().min(1).max(300).optional(),
  steps: z.array(scenarioStepSchema).min(1).max(200),
});

export type ScenarioInput = z.infer<typeof scenarioSchema>;

export type Scenario = { id: string; tier: VerificationTier; title?: string; steps: ScenarioStep[] };

export const comparisonSchema = z.strictObject({
  id: z.string().min(1).max(80),
  expectedPath: z.string().min(1).max(160),
  modelSource: z.enum(["derived", "values"]).optional(),
  modelName: z.string().min(1).max(80).optional(),
  nameIncludes: z.string().min(1).max(80).optional(),
  nameExcludes: z.array(z.string().min(1).max(80)).max(16).optional(),
  compareAs: z.enum(["exact", "cents"]).optional(),
  // When the expected value is null, compare against this scalar instead of skipping.
  // Supports explicit handling of hidden/not-applicable oracle fields (e.g. per-person when not splitting).
  expectedNullAs: scalarParamSchema.optional(),
});

export type ProfileComparison = z.infer<typeof comparisonSchema>;

export const verificationProfileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  profileId: z.string().min(1).max(80).regex(/^[a-z0-9][a-z0-9-]*$/),
  app: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  stepKeys: z.record(z.string(), z.string().min(1).max(120)).optional(),
  actionAliases: z.record(z.string(), z.array(z.string().max(160)).max(64)).optional(),
  screenTitles: z.record(z.string(), z.array(z.string().max(160)).max(64)).optional(),
  comparisons: z.array(comparisonSchema).max(64).optional(),
  valueBinding: z
    .strictObject({
      param: z.string().min(1).max(40),
      coerceNumericStrings: z.boolean().optional(),
      dropUnsupportedValues: z.boolean().optional(),
    })
    .optional(),
});

export type VerificationProfile = z.infer<typeof verificationProfileSchema>;

function tieredList<T extends z.ZodType>(item: T) {
  return z.object({
    recording: z.array(item).max(300).default([]),
    heldout: z.array(item).max(300).default([]),
    unseen: z.array(item).max(300).default([]),
    boundary: z.array(item).max(300).default([]),
  });
}

export const scenarioEvidenceBundleSchema = z.strictObject({
  schemaVersion: z.literal(1),
  title: z.string().max(300).optional(),
  description: z.string().max(1000).optional(),
  profile: verificationProfileSchema,
  scenarios: tieredList(scenarioSchema),
  expected: tieredList(expectedScenarioSchema),
});

export type ScenarioEvidenceBundleInput = z.infer<typeof scenarioEvidenceBundleSchema>;

export type ScenarioEvidenceBundle = {
  schemaVersion: 1;
  title?: string;
  description?: string;
  profile: VerificationProfile;
  scenarios: Record<VerificationTier, Scenario[]>;
  expected: Record<VerificationTier, ExpectedScenario[]>;
};

export type BundleParseResult =
  | { ok: true; bundle: ScenarioEvidenceBundle; warnings: string[] }
  | { ok: false; issues: Array<{ path: string; message: string }> };

/**
 * Validates an imported scenario-evidence bundle and normalises its steps. Duplicate scenario ids
 * within a tier and bundles without any scenario are rejected.
 */
export function parseScenarioEvidenceBundle(input: unknown): BundleParseResult {
  const parsed = scenarioEvidenceBundleSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
        message: issue.message,
      })),
    };
  }
  const data = parsed.data;
  const warnings: string[] = [];
  const scenarios = {} as Record<VerificationTier, Scenario[]>;
  const expected = {} as Record<VerificationTier, ExpectedScenario[]>;
  let scenarioCount = 0;
  try {
    for (const tier of VERIFICATION_TIERS) {
      const seen = new Set<string>();
      scenarios[tier] = data.scenarios[tier].map((scenario) => {
        if (seen.has(scenario.id)) throw new ScenarioContractError(`duplicate scenario id "${scenario.id}" in tier ${tier}`);
        seen.add(scenario.id);
        scenarioCount += 1;
        return {
          id: scenario.id,
          tier,
          ...(scenario.title === undefined ? {} : { title: scenario.title }),
          steps: scenario.steps.map((step) => normalizeScenarioStep(step)),
        };
      });
      const expectedSeen = new Set<string>();
      expected[tier] = data.expected[tier].map((scenario) => {
        if (expectedSeen.has(scenario.id)) throw new ScenarioContractError(`duplicate expected scenario id "${scenario.id}" in tier ${tier}`);
        expectedSeen.add(scenario.id);
        for (const id of Object.keys(scenario)) {
          if (id !== "id" && id !== "steps") {
            throw new ScenarioContractError(`expected scenario "${scenario.id}" has an unsupported field "${id}"`);
          }
        }
        return { id: scenario.id, steps: scenario.steps };
      });
      for (const id of expectedSeen) {
        if (!seen.has(id)) warnings.push(`expected state for "${id}" in tier ${tier} has no matching scenario`);
      }
    }
  } catch (error) {
    if (error instanceof ScenarioContractError) return { ok: false, issues: [{ path: "scenarios", message: error.message }] };
    throw error;
  }
  if (scenarioCount === 0) {
    return { ok: false, issues: [{ path: "scenarios", message: "the evidence bundle must declare at least one scenario" }] };
  }
  return {
    ok: true,
    warnings,
    bundle: {
      schemaVersion: 1,
      ...(data.title === undefined ? {} : { title: data.title }),
      ...(data.description === undefined ? {} : { description: data.description }),
      profile: data.profile,
      scenarios,
      expected,
    },
  };
}

/** Converts a flat list of legacy scenario inputs (already grouped by tier) into generic scenarios. */
export function normalizeTieredScenarios(input: Record<VerificationTier, ScenarioInput[]>): Record<VerificationTier, Scenario[]> {
  const out = {} as Record<VerificationTier, Scenario[]>;
  for (const tier of VERIFICATION_TIERS) {
    out[tier] = input[tier].map((scenario) => ({
      id: scenario.id,
      tier,
      ...(scenario.title === undefined ? {} : { title: scenario.title }),
      steps: scenario.steps.map((step) => normalizeScenarioStep(step)),
    }));
  }
  return out;
}
