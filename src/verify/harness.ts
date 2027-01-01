import { compileModel } from "../compiler/compile.js";
import { digestOf, type JsonValue } from "../model/canonical.js";
import { decimalToCents } from "../model/expr/evaluate.js";
import type { CompiledModel } from "../model/compiled.js";
import { simulate, SimulationScriptError } from "../simulator/simulate.js";
import { actionScriptSchema } from "../simulator/script.js";

/**
 * The screen state an action runs on. For step 0 the scenario starts at the model's initial
 * screen, so ambiguous labels shared across screens (for example several "Continue" buttons)
 * can be disambiguated by the initial screen instead of being reported as ambiguous.
 */
function expectedScreenState(
  compiled: CompiledModel,
  alignment: AppAlignment,
  expectedSteps: ExpectedStepLike[],
  stepIndex: number,
): string | null {
  if (stepIndex === 0) return screenStateOf(compiled, alignment, compiled.initialScreen);
  return expectedSteps[stepIndex - 1]?.screen ?? expectedSteps[stepIndex - 1]?.step ?? null;
}

export const VERIFICATION_TIERS = ["recording", "heldout", "unseen", "boundary"] as const;
export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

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

export type TierMetrics = {
  scenarios: number;
  steps: number;
  comparedSteps: number;
  screenMatched: number;
  messageCompared: number;
  messageMatched: number;
  valuesChecked: number;
  valuesMatched: number;
  stepPerfect: number;
  stepPerfectScenarios: number;
  nonAnswers: Record<string, number>;
};

export type Ledger = {
  confirmed: string[];
  refuted: string[];
  unexplored: string[];
  unsupported: string[];
};

export type PredictedBranchScore = {
  hypothesisId: string;
  transitionId: string | null;
  status: "confirmed" | "refuted" | "unexplored";
};

export type AlignmentReport = {
  resolved: number;
  ambiguous: Array<{ scenarioId: string; stepIndex: number; key: string; candidates: string[] }>;
  missing: Array<{ scenarioId: string; stepIndex: number; key: string; reason: string }>;
  screenMappingMissing: Array<{ scenarioId: string; stepIndex: number; modelScreenId: string; title: string }>;
  valueMappingMissing: number;
  valueMappingAmbiguous: number;
};

export type VerificationReport = {
  schemaVersion: 1;
  app: "shopping" | "booking";
  modelId: string;
  compiledDigest: string;
  sourceModelDigest: string;
  promptVersion: string;
  tiers: Record<VerificationTier, TierMetrics>;
  overall: TierMetrics;
  ledger: Ledger;
  predictedBranches: PredictedBranchScore[];
  alignment: AlignmentReport;
  refutations: Array<{ scenarioId: string; stepIndex: number; transitionId: string | null; field: string; expected: unknown; actual: unknown }>;
  reportDigest: string;
};

export class VerificationError extends Error {
  readonly diagnostics: unknown;
  constructor(message: string, diagnostics?: unknown) {
    super(message);
    this.name = "VerificationError";
    this.diagnostics = diagnostics;
  }
}

function normalizeLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stepKey(app: "shopping" | "booking", step: ScenarioStepLike): string {
  if (app === "shopping") {
    if (step.action === "increment" || step.action === "decrement") return `${step.action}:${step.product ?? ""}`;
    if (step.action === "setDelivery") return `setDelivery:${step.method ?? ""}`;
    if (step.action === "setField") return `setField:${step.field ?? ""}`;
    return step.action;
  }
  if (step.action === "selectService") return `selectService:${step.service ?? ""}`;
  if (step.action === "toggleAddon") return `toggleAddon:${step.addon ?? ""}`;
  if (step.action === "setDay") return `setDay:${step.day ?? ""}`;
  if (step.action === "setField") return `setField:${step.field ?? ""}`;
  return step.action;
}

type Resolution =
  | { kind: "resolved"; actionId: string }
  | { kind: "ambiguous"; candidates: string[] }
  | { kind: "missing"; reason: string };

function resolveAction(compiled: CompiledModel, alignment: AppAlignment, key: string, expectedScreenState: string | null = null): Resolution {
  const aliases = (alignment.actionAliases[key] ?? []).map(normalizeLabel);
  if (aliases.length === 0) return { kind: "missing", reason: "no alias is defined for this scenario action" };
  const exact: string[] = [];
  const partial: string[] = [];
  for (const action of compiled.actions) {
    const label = normalizeLabel(action.label);
    if (aliases.includes(label)) exact.push(action.id);
    else if (aliases.some((alias) => alias !== "" && (label.includes(alias) || alias.includes(label)))) partial.push(action.id);
  }
  let candidates = exact.length > 0 ? exact : partial;
  if (candidates.length > 1 && expectedScreenState !== null) {
    const byScreen = candidates.filter((actionId) => {
      const action = compiled.actions.find((entry) => entry.id === actionId);
      return action !== undefined && screenStateOf(compiled, alignment, action.screenId) === expectedScreenState;
    });
    if (byScreen.length > 0) candidates = byScreen;
  }
  if (candidates.length === 1) return { kind: "resolved", actionId: candidates[0] as string };
  if (candidates.length > 1) return { kind: "ambiguous", candidates };
  return { kind: "missing", reason: "no model action label matches the scenario step aliases" };
}

function screenStateOf(compiled: CompiledModel, alignment: AppAlignment, screenId: string): string | null {
  const screen = compiled.screens.find((entry) => entry.id === screenId);
  if (screen === undefined) return null;
  const title = normalizeLabel(screen.title);
  for (const [state, aliases] of Object.entries(alignment.screenTitles)) {
    if (aliases.some((alias) => normalizeLabel(alias) === title)) return state;
  }
  for (const [state, aliases] of Object.entries(alignment.screenTitles)) {
    if (aliases.some((alias) => title.includes(normalizeLabel(alias)) || normalizeLabel(alias).includes(title))) return state;
  }
  return null;
}

function emptyMetrics(): TierMetrics {
  return {
    scenarios: 0,
    steps: 0,
    comparedSteps: 0,
    screenMatched: 0,
    messageCompared: 0,
    messageMatched: 0,
    valuesChecked: 0,
    valuesMatched: 0,
    stepPerfect: 0,
    stepPerfectScenarios: 0,
    nonAnswers: {},
  };
}

function addMetrics(target: TierMetrics, source: TierMetrics): void {
  target.scenarios += source.scenarios;
  target.steps += source.steps;
  target.comparedSteps += source.comparedSteps;
  target.screenMatched += source.screenMatched;
  target.messageCompared += source.messageCompared;
  target.messageMatched += source.messageMatched;
  target.valuesChecked += source.valuesChecked;
  target.valuesMatched += source.valuesMatched;
  target.stepPerfect += source.stepPerfect;
  target.stepPerfectScenarios += source.stepPerfectScenarios;
  for (const [outcome, count] of Object.entries(source.nonAnswers)) {
    target.nonAnswers[outcome] = (target.nonAnswers[outcome] ?? 0) + count;
  }
}

type ExpectedBuckets = {
  recording: Map<string, ExpectedScenarioLike>;
  heldout: Map<string, ExpectedScenarioLike>;
  unseen: Map<string, ExpectedScenarioLike>;
  boundary: Map<string, ExpectedScenarioLike>;
};

function indexExpected(expected: Record<VerificationTier, ExpectedScenarioLike[]>): ExpectedBuckets {
  const buckets: ExpectedBuckets = { recording: new Map(), heldout: new Map(), unseen: new Map(), boundary: new Map() };
  for (const tier of VERIFICATION_TIERS) {
    for (const scenario of expected[tier]) buckets[tier].set(scenario.id, scenario);
  }
  return buckets;
}

export function verifyModel(input: VerifyInput): VerificationReport {
  const compiledResult = compileModel(input.model);
  if (!compiledResult.ok) throw new VerificationError("model did not compile", compiledResult.diagnostics);
  const compiled = compiledResult.compiled;
  const expectedIndex = indexExpected(input.expected);

  const tiers: Record<VerificationTier, TierMetrics> = {
    recording: emptyMetrics(),
    heldout: emptyMetrics(),
    unseen: emptyMetrics(),
    boundary: emptyMetrics(),
  };
  const overall = emptyMetrics();
  const alignment: AlignmentReport = {
    resolved: 0,
    ambiguous: [],
    missing: [],
    screenMappingMissing: [],
    valueMappingMissing: 0,
    valueMappingAmbiguous: 0,
  };
  const refutations: VerificationReport["refutations"] = [];
  const firedOutcomes = new Map<string, { confirmed: boolean; refuted: boolean }>();

  for (const tier of VERIFICATION_TIERS) {
    const metrics = tiers[tier];
    for (const scenario of input.scenarios[tier]) {
      metrics.scenarios += 1;
      const expectedScenario = expectedIndex[tier].get(scenario.id);
      const expectedSteps = expectedScenario?.steps ?? [];

      const scriptSteps: Array<{ actionId: string; value?: string | number | boolean }> = [];
      let stopReason: string | null = null;
      for (const [stepIndex, step] of scenario.steps.entries()) {
        const key = stepKey(input.app, step);
        const resolution = resolveAction(compiled, input.alignment, key, expectedScreenState(compiled, input.alignment, expectedSteps, stepIndex));
        if (resolution.kind === "missing") {
          alignment.missing.push({ scenarioId: scenario.id, stepIndex, key, reason: resolution.reason });
          stopReason = "missing";
          break;
        }
        if (resolution.kind === "ambiguous") {
          alignment.ambiguous.push({ scenarioId: scenario.id, stepIndex, key, candidates: resolution.candidates });
          stopReason = "ambiguous";
          break;
        }
        alignment.resolved += 1;
        scriptSteps.push({
          actionId: resolution.actionId,
          ...(step.value === undefined ? {} : { value: step.value }),
        });
      }

      if (scriptSteps.length === 0) {
        metrics.steps += scenario.steps.length;
        continue;
      }

      const parsedScript = actionScriptSchema.safeParse({ schemaVersion: 1, name: scenario.id, steps: scriptSteps });
      let trace: ReturnType<typeof simulate> | null = null;
      if (parsedScript.success) {
        try {
          trace = simulate(compiled, parsedScript.data);
        } catch (error) {
          if (error instanceof SimulationScriptError) {
            alignment.missing.push({ scenarioId: scenario.id, stepIndex: scriptSteps.length - 1, key: "script", reason: `action kind incompatible: ${error.message}` });
            trace = null;
          } else {
            throw error;
          }
        }
      } else {
        alignment.missing.push({ scenarioId: scenario.id, stepIndex: scriptSteps.length - 1, key: "script", reason: "script did not match the model action contract" });
      }

      metrics.steps += scenario.steps.length;
      if (trace === null) continue;

      let scenarioPerfect = stopReason === null;
      const compared = trace.steps.length;
      for (const [index, traceStep] of trace.steps.entries()) {
        metrics.comparedSteps += 1;
        const expectedStep = expectedSteps[index];
        if (expectedStep === undefined) {
          scenarioPerfect = false;
          continue;
        }
        if (traceStep.outcome !== "ok") {
          metrics.nonAnswers[traceStep.outcome] = (metrics.nonAnswers[traceStep.outcome] ?? 0) + 1;
          scenarioPerfect = false;
          continue;
        }
        let stepPerfect = true;

        const actualState = screenStateOf(compiled, input.alignment, traceStep.toScreen);
        const expectedState = expectedStep.screen ?? expectedStep.step ?? null;
        if (actualState === null) {
          alignment.screenMappingMissing.push({
            scenarioId: scenario.id,
            stepIndex: index,
            modelScreenId: traceStep.toScreen,
            title: compiled.screens.find((screen) => screen.id === traceStep.toScreen)?.title ?? "",
          });
          stepPerfect = false;
        } else if (expectedState === null) {
          stepPerfect = false;
        } else if (actualState === expectedState) {
          metrics.screenMatched += 1;
        } else {
          stepPerfect = false;
          refutations.push({ scenarioId: scenario.id, stepIndex: index, transitionId: traceStep.transitionId, field: "screen", expected: expectedState, actual: actualState });
        }

        metrics.messageCompared += 1;
        const expectedMessage = expectedStep.message === null ? null : expectedStep.message.text;
        if (traceStep.message === expectedMessage) {
          metrics.messageMatched += 1;
        } else {
          stepPerfect = false;
          refutations.push({
            scenarioId: scenario.id,
            stepIndex: index,
            transitionId: traceStep.transitionId,
            field: "message",
            expected: expectedMessage,
            actual: traceStep.message,
          });
        }

        if (input.alignment.valueCheck !== undefined && expectedStep.summary !== undefined) {
          const { oracleField, modelNameInclude, modelNameExclude = [] } = input.alignment.valueCheck;
          const oracleValue = expectedStep.summary[oracleField];
          if (typeof oracleValue === "number") {
            const candidates = Object.entries(traceStep.derived).filter(([name, value]) => {
              if (typeof value !== "number") return false;
              const lower = name.toLowerCase();
              if (!lower.includes(modelNameInclude)) return false;
              return !modelNameExclude.some((exclude) => lower.includes(exclude));
            });
            if (candidates.length === 0) {
              alignment.valueMappingMissing += 1;
            } else {
              const matching = candidates.filter(([, value]) => value === oracleValue || decimalToCents(value as number) === oracleValue);
              const distinctValues = new Set(candidates.map(([, value]) => value));
              if (distinctValues.size > 1) {
                alignment.valueMappingAmbiguous += 1;
                stepPerfect = false;
              } else if (matching.length > 0) {
                metrics.valuesChecked += 1;
                metrics.valuesMatched += 1;
              } else {
                metrics.valuesChecked += 1;
                stepPerfect = false;
                refutations.push({
                  scenarioId: scenario.id,
                  stepIndex: index,
                  transitionId: traceStep.transitionId,
                  field: "value",
                  expected: oracleValue,
                  actual: candidates[0]?.[1] ?? null,
                });
              }
            }
          }
        }

        if (stepPerfect) {
          metrics.stepPerfect += 1;
        } else {
          scenarioPerfect = false;
        }

        if (traceStep.transitionId !== null) {
          const state = firedOutcomes.get(traceStep.transitionId) ?? { confirmed: false, refuted: false };
          if (stepPerfect) state.confirmed = true;
          else state.refuted = true;
          firedOutcomes.set(traceStep.transitionId, state);
        }
      }
      if (compared === 0) scenarioPerfect = false;
      if (scenarioPerfect) {
        metrics.stepPerfectScenarios += 1;
      }
    }
    addMetrics(overall, metrics);
  }

  const ledger: Ledger = { confirmed: [], refuted: [], unexplored: [], unsupported: [] };
  for (const transition of compiled.transitions) {
    const hasUnsupportedGuard = transition.guards.some((guard) => "unsupported" in guard);
    if (hasUnsupportedGuard) {
      ledger.unsupported.push(transition.id);
      continue;
    }
    const fired = firedOutcomes.get(transition.id);
    if (fired === undefined) ledger.unexplored.push(transition.id);
    else if (fired.refuted) ledger.refuted.push(transition.id);
    else if (fired.confirmed) ledger.confirmed.push(transition.id);
    else ledger.unexplored.push(transition.id);
  }

  const predictedBranches: PredictedBranchScore[] = compiled.branchHypotheses.map((hypothesis) => {
    const transitionId = hypothesis.transitionId ?? null;
    if (transitionId === null) return { hypothesisId: hypothesis.id, transitionId, status: "unexplored" as const };
    if (ledger.confirmed.includes(transitionId)) return { hypothesisId: hypothesis.id, transitionId, status: "confirmed" as const };
    if (ledger.refuted.includes(transitionId)) return { hypothesisId: hypothesis.id, transitionId, status: "refuted" as const };
    return { hypothesisId: hypothesis.id, transitionId, status: "unexplored" as const };
  });

  const reportWithoutDigest = {
    schemaVersion: 1 as const,
    app: input.app,
    modelId: compiled.compiledFrom.modelId,
    compiledDigest: compiledResult.digest,
    sourceModelDigest: compiled.compiledFrom.sourceModelDigest,
    promptVersion: compiled.meta.promptVersion,
    tiers,
    overall,
    ledger,
    predictedBranches,
    alignment,
    refutations,
  };
  const reportDigest = digestOf(reportWithoutDigest as unknown as JsonValue);
  return { ...reportWithoutDigest, reportDigest };
}

export type ScenarioComparisonStep = {
  index: number;
  stepKey: string | null;
  actionId: string | null;
  transitionId: string | null;
  outcome: string | null;
  predictedScreen: string | null;
  predictedMessage: string | null;
  predictedDerived: Record<string, string | number | boolean | null>;
  observedStep: ExpectedStepLike | null;
  screenMatched: boolean | null;
  messageMatched: boolean | null;
};

export type ScenarioComparison = {
  scenarioId: string;
  compiledDigest: string;
  alignment: { resolved: number; missing: Array<{ stepIndex: number; key: string; reason: string }>; ambiguous: Array<{ stepIndex: number; key: string; candidates: string[] }> };
  steps: ScenarioComparisonStep[];
  predictedBranch: string | null;
  observed: ExpectedStepLike[];
};

export function compareScenario(input: {
  app: "shopping" | "booking";
  model: unknown;
  alignment: AppAlignment;
  scenario: ScenarioLike;
  expectedScenario?: ExpectedScenarioLike;
}): ScenarioComparison {
  const compiledResult = compileModel(input.model);
  if (!compiledResult.ok) throw new VerificationError("model did not compile", compiledResult.diagnostics);
  const compiled = compiledResult.compiled;
  const expectedSteps = input.expectedScenario?.steps ?? [];
  const alignment: ScenarioComparison["alignment"] = { resolved: 0, missing: [], ambiguous: [] };
  const scriptSteps: Array<{ actionId: string; value?: string | number | boolean }> = [];
  const keys: string[] = [];
  for (const [stepIndex, step] of input.scenario.steps.entries()) {
    const key = stepKey(input.app, step);
    keys.push(`${key}${step.value === undefined ? "" : `=${String(step.value)}`}`);
    const resolution = resolveAction(compiled, input.alignment, key, expectedScreenState(compiled, input.alignment, expectedSteps, stepIndex));
    if (resolution.kind === "missing") {
      alignment.missing.push({ stepIndex, key, reason: resolution.reason });
      break;
    }
    if (resolution.kind === "ambiguous") {
      alignment.ambiguous.push({ stepIndex, key, candidates: resolution.candidates });
      break;
    }
    alignment.resolved += 1;
    scriptSteps.push({ actionId: resolution.actionId, ...(step.value === undefined ? {} : { value: step.value }) });
  }
  const parsed = actionScriptSchema.safeParse({ schemaVersion: 1, name: input.scenario.id, steps: scriptSteps });
  let trace: ReturnType<typeof simulate> | null = null;
  if (parsed.success) {
    try {
      trace = simulate(compiled, parsed.data);
    } catch (error) {
      if (error instanceof SimulationScriptError) {
        alignment.missing.push({ stepIndex: scriptSteps.length - 1, key: "script", reason: `action kind incompatible: ${error.message}` });
      } else {
        throw error;
      }
    }
  }
  const total = Math.max(input.scenario.steps.length, trace?.steps.length ?? 0, expectedSteps.length);
  const steps: ScenarioComparisonStep[] = [];
  for (let index = 0; index < total; index += 1) {
    const traceStep = trace?.steps[index];
    const observedStep = expectedSteps[index] ?? null;
    const predictedScreen = traceStep === undefined ? null : screenStateOf(compiled, input.alignment, traceStep.toScreen);
    const predictedMessage = traceStep?.message ?? null;
    const expectedScreen = observedStep === null ? null : (observedStep.screen ?? observedStep.step ?? null);
    const expectedMessage = observedStep === null ? null : (observedStep.message === null ? null : observedStep.message.text);
    steps.push({
      index,
      stepKey: keys[index] ?? null,
      actionId: traceStep?.actionId ?? null,
      transitionId: traceStep?.transitionId ?? null,
      outcome: traceStep?.outcome ?? null,
      predictedScreen,
      predictedMessage,
      predictedDerived: (traceStep?.derived ?? {}) as Record<string, string | number | boolean | null>,
      observedStep,
      screenMatched: traceStep === undefined || observedStep === null || predictedScreen === null || expectedScreen === null ? null : predictedScreen === expectedScreen,
      messageMatched: traceStep === undefined || observedStep === null ? null : predictedMessage === expectedMessage,
    });
  }
  return {
    scenarioId: input.scenario.id,
    compiledDigest: compiledResult.digest,
    alignment,
    steps,
    predictedBranch: null,
    observed: expectedSteps,
  };
}
