import {
  VERIFICATION_TIERS,
  normalizeScenarioStep,
  type ExpectedScenario,
  type ExpectedState,
  type Scenario,
  type ScenarioStepInput,
  type VerificationProfile,
  type VerificationTier,
} from "./contracts.js";
import {
  compareScenarioWithProfile,
  verifyWithProfile,
  VerificationError,
  type AlignmentReport,
  type Ledger,
  type PredictedBranchScore,
  type ScenarioComparison,
  type ScenarioComparisonStep,
  type TierMetrics,
  type VerificationReport,
} from "./generic.js";
import { loadProfile } from "./profiles.js";

export { VERIFICATION_TIERS, VerificationError };
export type {
  AlignmentReport,
  Ledger,
  PredictedBranchScore,
  ScenarioComparison,
  ScenarioComparisonStep,
  TierMetrics,
  VerificationReport,
  VerificationTier,
};

/**
 * Legacy scenario/expected/alignment shapes used by the EL-02 frozen lab fixtures and the EL-05
 * test suite. They are converted into the generic contracts and declarative profile; no
 * application-specific matching code remains in this module.
 */
export type ScenarioStepLike = {
  action: string;
  product?: string;
  method?: string;
  field?: string;
  service?: string;
  addon?: string;
  day?: string;
  value?: string | number | boolean;
};

export type ScenarioLike = { id: string; tier: VerificationTier; steps: ScenarioStepLike[] };

export type ExpectedStepLike = {
  screen?: string;
  step?: string;
  message: { kind?: string; text: string } | null;
  summary?: Record<string, number | string | null>;
};

export type ExpectedScenarioLike = { id: string; steps: ExpectedStepLike[] };

export type AppAlignment = {
  actionAliases: Record<string, string[]>;
  screenTitles: Record<string, string[]>;
  valueCheck?: { oracleField: string; modelNameInclude: string; modelNameExclude?: string[] };
};

export type AlignmentProfile = {
  app: "shopping" | "booking";
  alignment: AppAlignment;
};

export type VerifyInput = {
  app: "shopping" | "booking";
  model: unknown;
  scenarios: Record<VerificationTier, ScenarioLike[]>;
  expected: Record<VerificationTier, ExpectedScenarioLike[]>;
  alignment: AppAlignment;
};

/**
 * Builds a profile from the legacy alignment payload, keeping the committed step-key templates,
 * screen aliases and value comparison from the declarative profile file for that app.
 */
export function profileFromLegacyAlignment(app: "shopping" | "booking", alignment: AppAlignment): VerificationProfile {
  const base = loadProfile(app);
  return {
    ...base,
    actionAliases: alignment.actionAliases,
    screenTitles: alignment.screenTitles,
    comparisons:
      alignment.valueCheck === undefined
        ? []
        : [
            {
              id: "value",
              expectedPath: `summary.${alignment.valueCheck.oracleField}`,
              modelSource: "derived",
              nameIncludes: alignment.valueCheck.modelNameInclude,
              ...(alignment.valueCheck.modelNameExclude === undefined ? {} : { nameExcludes: alignment.valueCheck.modelNameExclude }),
              compareAs: "cents",
            },
          ],
  };
}

export function verifyModel(input: VerifyInput): VerificationReport {
  const profile = profileFromLegacyAlignment(input.app, input.alignment);
  const scenarios = {} as Record<VerificationTier, Scenario[]>;
  const expected = {} as Record<VerificationTier, ExpectedScenario[]>;
  for (const tier of VERIFICATION_TIERS) {
    scenarios[tier] = input.scenarios[tier].map((scenario) => ({
      id: scenario.id,
      tier,
      steps: scenario.steps.map((step) => normalizeScenarioStep(step as unknown as ScenarioStepInput)),
    }));
    expected[tier] = input.expected[tier].map((scenario) => ({ id: scenario.id, steps: scenario.steps as ExpectedState[] }));
  }
  return verifyWithProfile({ model: input.model, profile, scenarios, expected, appLabel: input.app });
}

export function compareScenario(input: {
  app: "shopping" | "booking";
  model: unknown;
  alignment: AppAlignment;
  scenario: ScenarioLike;
  expectedScenario?: ExpectedScenarioLike;
}): ScenarioComparison {
  const profile = profileFromLegacyAlignment(input.app, input.alignment);
  const scenario: Scenario = {
    id: input.scenario.id,
    tier: input.scenario.tier,
    steps: input.scenario.steps.map((step) => normalizeScenarioStep(step as unknown as ScenarioStepInput)),
  };
  const expectedScenario: ExpectedScenario | undefined =
    input.expectedScenario === undefined ? undefined : { id: input.expectedScenario.id, steps: input.expectedScenario.steps as ExpectedState[] };
  return compareScenarioWithProfile({ model: input.model, profile, scenario, expectedScenario });
}
