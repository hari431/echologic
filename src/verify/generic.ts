import { compileModel } from "../compiler/compile.js";
import { digestOf, type JsonValue } from "../model/canonical.js";
import { decimalToCents } from "../model/expr/evaluate.js";
import type { CompiledModel } from "../model/compiled.js";
import { simulate, SimulationScriptError } from "../simulator/simulate.js";
import { actionScriptSchema } from "../simulator/script.js";
import {
  VERIFICATION_TIERS,
  type ExpectedScenario,
  type ExpectedState,
  type ProfileComparison,
  type ScalarParam,
  type Scenario,
  type ScenarioStep,
  type VerificationProfile,
  type VerificationTier,
} from "./contracts.js";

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

export type Refutation = {
  scenarioId: string;
  stepIndex: number;
  transitionId: string | null;
  field: string;
  expected: unknown;
  actual: unknown;
};

export type VerificationReport = {
  schemaVersion: 1;
  app: string;
  modelId: string;
  compiledDigest: string;
  sourceModelDigest: string;
  promptVersion: string;
  tiers: Record<VerificationTier, TierMetrics>;
  overall: TierMetrics;
  ledger: Ledger;
  predictedBranches: PredictedBranchScore[];
  alignment: AlignmentReport;
  refutations: Refutation[];
  reportDigest: string;
};

export type GenericVerifyInput = {
  model: unknown;
  profile: VerificationProfile;
  scenarios: Record<VerificationTier, Scenario[]>;
  expected: Record<VerificationTier, ExpectedScenario[]>;
  /** Report "app" label. Defaults to the profile app or profileId. */
  appLabel?: string;
  /** Extra fields merged into the report before its digest is computed (e.g. the tool's modelActions list). */
  reportExtras?: Record<string, unknown>;
};

export class VerificationError extends Error {
  readonly diagnostics: unknown;
  constructor(message: string, diagnostics?: unknown) {
    super(message);
    this.name = "VerificationError";
    this.diagnostics = diagnostics;
  }
}

export function normalizeLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Expands `{param}` placeholders in a step-key template or label alias from the step's parameters. */
export function renderTemplate(template: string, step: ScenarioStep): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => {
    if (name === "action") return step.action;
    if (name === "value") return step.value === undefined ? "" : String(step.value);
    const value = step.params[name];
    return value === undefined ? "" : String(value);
  });
}

export function stepKeyOf(profile: VerificationProfile, step: ScenarioStep): string {
  const templates = profile.stepKeys ?? {};
  const template = templates[step.action] ?? templates["default"] ?? "{action}";
  return renderTemplate(template, step);
}

type Resolution =
  | { kind: "resolved"; actionId: string }
  | { kind: "ambiguous"; candidates: string[] }
  | { kind: "missing"; reason: string };

/**
 * Resolves a scenario step to a compiled model action. A step may name a model action identifier
 * directly (`actionId`, or `action` when no alias profile entry exists), or a visible label /
 * profile alias. Ambiguity is reported, never guessed.
 */
export function resolveAction(
  compiled: CompiledModel,
  profile: VerificationProfile,
  step: ScenarioStep,
  expectedScreenState: string | null = null,
): Resolution {
  if (step.actionId !== undefined) {
    const direct = compiled.actions.find((action) => action.id === step.actionId);
    return direct === undefined
      ? { kind: "missing", reason: `action identifier "${step.actionId}" is not declared in the model` }
      : { kind: "resolved", actionId: direct.id };
  }
  const key = stepKeyOf(profile, step);
  const profileAliases = profile.actionAliases?.[key];
  const labelAliases = profileAliases === undefined || profileAliases.length === 0 ? (step.label === undefined ? undefined : [step.label]) : profileAliases;
  if (labelAliases === undefined || labelAliases.length === 0) {
    const direct = compiled.actions.find((action) => action.id === step.action);
    if (direct !== undefined) return { kind: "resolved", actionId: direct.id };
    return { kind: "missing", reason: `model has no action for ${step.action}` };
  }
  const aliases = labelAliases.map((alias) => normalizeLabel(renderTemplate(alias, step))).filter((alias) => alias !== "");
  if (aliases.length === 0) return { kind: "missing", reason: "no alias is defined for this scenario action" };
  const exact: string[] = [];
  const partial: string[] = [];
  for (const action of compiled.actions) {
    const label = normalizeLabel(action.label);
    if (aliases.includes(label)) exact.push(action.id);
    else if (aliases.some((alias) => label.includes(alias) || alias.includes(label))) partial.push(action.id);
  }
  let candidates = exact.length > 0 ? exact : partial;
  if (candidates.length > 1 && expectedScreenState !== null) {
    const byScreen = candidates.filter((actionId) => {
      const action = compiled.actions.find((entry) => entry.id === actionId);
      return action !== undefined && screenStateOf(compiled, profile, action.screenId) === expectedScreenState;
    });
    if (byScreen.length > 0) candidates = byScreen;
  }
  if (candidates.length === 1) return { kind: "resolved", actionId: candidates[0] as string };
  if (candidates.length > 1) return { kind: "ambiguous", candidates };
  return { kind: "missing", reason: "no model action label matches the scenario step aliases" };
}

export function screenStateOf(compiled: CompiledModel, profile: VerificationProfile, screenId: string): string | null {
  const screen = compiled.screens.find((entry) => entry.id === screenId);
  if (screen === undefined) return null;
  const title = normalizeLabel(screen.title);
  const titles = profile.screenTitles ?? {};
  for (const [state, aliases] of Object.entries(titles)) {
    if (aliases.some((alias) => normalizeLabel(alias) === title)) return state;
  }
  for (const [state, aliases] of Object.entries(titles)) {
    if (aliases.some((alias) => title.includes(normalizeLabel(alias)) || normalizeLabel(alias).includes(title))) return state;
  }
  return null;
}

function expectedScreenState(
  compiled: CompiledModel,
  profile: VerificationProfile,
  expectedSteps: ExpectedState[],
  stepIndex: number,
): string | null {
  if (stepIndex === 0) return screenStateOf(compiled, profile, compiled.initialScreen);
  return expectedSteps[stepIndex - 1]?.screen ?? expectedSteps[stepIndex - 1]?.step ?? null;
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

function indexExpected(expected: Record<VerificationTier, ExpectedScenario[]>): Record<VerificationTier, Map<string, ExpectedScenario>> {
  const buckets = {} as Record<VerificationTier, Map<string, ExpectedScenario>>;
  for (const tier of VERIFICATION_TIERS) {
    buckets[tier] = new Map(expected[tier].map((scenario) => [scenario.id, scenario]));
  }
  return buckets;
}

function expectedValueAt(state: ExpectedState, path: string): unknown {
  const segments = path.split(".");
  let current: unknown = state;
  for (const segment of segments) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function compareValues(actual: unknown, expected: unknown, mode: "exact" | "cents"): boolean {
  if (actual === expected) return true;
  if (mode === "cents" && typeof actual === "number" && typeof expected === "number") {
    return decimalToCents(actual) === expected;
  }
  return false;
}

function comparisonMode(comparison: ProfileComparison, expected: unknown): "exact" | "cents" {
  if (comparison.compareAs !== undefined) return comparison.compareAs;
  return typeof expected === "number" ? "cents" : "exact";
}

type StepCheckAccumulator = {
  valuesChecked: number;
  valuesMatched: number;
  valueMappingMissing: number;
  valueMappingAmbiguous: number;
  failures: Array<{ field: string; expected: unknown; actual: unknown }>;
  stepPerfect: boolean;
};

function checkValue(
  accumulator: StepCheckAccumulator,
  field: string,
  actual: unknown,
  expected: unknown,
  mode: "exact" | "cents",
): void {
  accumulator.valuesChecked += 1;
  if (compareValues(actual, expected, mode)) {
    accumulator.valuesMatched += 1;
  } else {
    accumulator.stepPerfect = false;
    accumulator.failures.push({ field, expected, actual });
  }
}

function compareStepValues(
  profile: VerificationProfile,
  expectedStep: ExpectedState,
  values: Record<string, unknown>,
  derived: Record<string, unknown>,
): StepCheckAccumulator {
  const accumulator: StepCheckAccumulator = {
    valuesChecked: 0,
    valuesMatched: 0,
    valueMappingMissing: 0,
    valueMappingAmbiguous: 0,
    failures: [],
    stepPerfect: true,
  };

  for (const comparison of profile.comparisons ?? []) {
    const expected = expectedValueAt(expectedStep, comparison.expectedPath);
    if (expected === undefined || expected === null) continue;
    const source = comparison.modelSource ?? "derived";
    const table = source === "values" ? values : derived;
    const mode = comparisonMode(comparison, expected);
    if (comparison.modelName !== undefined) {
      const actual = table[comparison.modelName];
      if (actual === undefined) {
        accumulator.valueMappingMissing += 1;
        continue;
      }
      checkValue(accumulator, comparison.id, actual, expected, mode);
      continue;
    }
    if (comparison.nameIncludes === undefined) {
      accumulator.valueMappingMissing += 1;
      continue;
    }
    const excludes = comparison.nameExcludes ?? [];
    const candidates = Object.entries(table).filter(([name, value]) => {
      if (typeof value !== "number") return false;
      const lower = name.toLowerCase();
      if (!lower.includes(comparison.nameIncludes as string)) return false;
      return !excludes.some((exclude) => lower.includes(exclude.toLowerCase()));
    });
    if (candidates.length === 0) {
      accumulator.valueMappingMissing += 1;
      continue;
    }
    const distinct = new Set(candidates.map(([, value]) => value));
    if (distinct.size > 1) {
      accumulator.valueMappingAmbiguous += 1;
      accumulator.stepPerfect = false;
      continue;
    }
    const actual = candidates[0]?.[1];
    checkValue(accumulator, comparison.id, actual, expected, mode);
  }

  for (const [name, expected] of Object.entries(expectedStep.variables ?? {})) {
    const actual = values[name];
    if (actual === undefined) {
      accumulator.valueMappingMissing += 1;
      accumulator.stepPerfect = false;
      continue;
    }
    checkValue(accumulator, `variables.${name}`, actual, expected, "exact");
  }
  for (const [name, expected] of Object.entries(expectedStep.derived ?? {})) {
    const actual = derived[name];
    if (actual === undefined) {
      accumulator.valueMappingMissing += 1;
      accumulator.stepPerfect = false;
      continue;
    }
    checkValue(accumulator, `derived.${name}`, actual, expected, "exact");
  }
  return accumulator;
}

type ScriptStepInput = { actionId: string; value?: ScalarParam };

/**
 * Runs the profile-driven verification engine. It contains no application-specific branches: every
 * app-specific mapping (step keys, action aliases or identifiers, screen titles and value
 * comparisons) comes from the declarative profile, and every scenario/expected-state shape comes
 * from the validated contracts.
 */
export function verifyWithProfile(input: GenericVerifyInput): VerificationReport {
  const compiledResult = compileModel(input.model);
  if (!compiledResult.ok) throw new VerificationError("model did not compile", compiledResult.diagnostics);
  const compiled = compiledResult.compiled;
  const profile = input.profile;
  const expectedIndex = indexExpected(input.expected);
  const valueParam = profile.valueBinding?.param ?? "value";
  const coerceNumericStrings = profile.valueBinding?.coerceNumericStrings ?? false;
  const dropUnsupportedValues = profile.valueBinding?.dropUnsupportedValues ?? false;
  const actionById = new Map(compiled.actions.map((action) => [action.id, action]));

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
  const refutations: Refutation[] = [];
  const firedOutcomes = new Map<string, { confirmed: boolean; refuted: boolean }>();

  for (const tier of VERIFICATION_TIERS) {
    const metrics = tiers[tier];
    for (const scenario of input.scenarios[tier]) {
      metrics.scenarios += 1;
      const expectedScenario = expectedIndex[tier].get(scenario.id);
      const expectedSteps = expectedScenario?.steps ?? [];

      const scriptSteps: ScriptStepInput[] = [];
      let stopReason: string | null = null;
      for (const [stepIndex, step] of scenario.steps.entries()) {
        const key = stepKeyOf(profile, step);
        const resolution = resolveAction(compiled, profile, step, expectedScreenState(compiled, profile, expectedSteps, stepIndex));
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
        const action = actionById.get(resolution.actionId);
        const rawValue = step.value ?? step.params[valueParam];
        let value: ScalarParam | undefined;
        const takesValue = action !== undefined && (action.kind === "input" || action.kind === "select");
        if (rawValue !== undefined && (takesValue || !dropUnsupportedValues)) {
          value = rawValue;
          if (takesValue && coerceNumericStrings && action.inputType === "number" && typeof value === "string") {
            const numeric = Number(value);
            if (Number.isFinite(numeric)) value = numeric;
          }
          if (takesValue && action.inputType === "boolean" && typeof value === "string") {
            if (value === "true") value = true;
            else if (value === "false") value = false;
          }
        }
        scriptSteps.push({ actionId: resolution.actionId, ...(value === undefined ? {} : { value }) });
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

        const actualState = screenStateOf(compiled, profile, traceStep.toScreen);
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
        const expectedMessage = expectedStep.message === null || expectedStep.message === undefined ? null : expectedStep.message.text;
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

        const valueCheck = compareStepValues(profile, expectedStep, traceStep.values, traceStep.derived);
        metrics.valuesChecked += valueCheck.valuesChecked;
        metrics.valuesMatched += valueCheck.valuesMatched;
        alignment.valueMappingMissing += valueCheck.valueMappingMissing;
        alignment.valueMappingAmbiguous += valueCheck.valueMappingAmbiguous;
        if (!valueCheck.stepPerfect) stepPerfect = false;
        for (const failure of valueCheck.failures) {
          refutations.push({
            scenarioId: scenario.id,
            stepIndex: index,
            transitionId: traceStep.transitionId,
            field: failure.field,
            expected: failure.expected,
            actual: failure.actual,
          });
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
    app: input.appLabel ?? profile.app ?? profile.profileId,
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
    ...(input.reportExtras ?? {}),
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
  observedStep: ExpectedState | null;
  screenMatched: boolean | null;
  messageMatched: boolean | null;
};

export type ScenarioComparison = {
  scenarioId: string;
  compiledDigest: string;
  alignment: {
    resolved: number;
    missing: Array<{ stepIndex: number; key: string; reason: string }>;
    ambiguous: Array<{ stepIndex: number; key: string; candidates: string[] }>;
  };
  steps: ScenarioComparisonStep[];
  predictedBranch: string | null;
  observed: ExpectedState[];
};

export function compareScenarioWithProfile(input: {
  model: unknown;
  profile: VerificationProfile;
  scenario: Scenario;
  expectedScenario?: ExpectedScenario;
}): ScenarioComparison {
  const compiledResult = compileModel(input.model);
  if (!compiledResult.ok) throw new VerificationError("model did not compile", compiledResult.diagnostics);
  const compiled = compiledResult.compiled;
  const profile = input.profile;
  const expectedSteps = input.expectedScenario?.steps ?? [];
  const valueParam = profile.valueBinding?.param ?? "value";
  const coerceNumericStrings = profile.valueBinding?.coerceNumericStrings ?? false;
  const dropUnsupportedValues = profile.valueBinding?.dropUnsupportedValues ?? false;
  const actionById = new Map(compiled.actions.map((action) => [action.id, action]));
  const alignment: ScenarioComparison["alignment"] = { resolved: 0, missing: [], ambiguous: [] };
  const scriptSteps: ScriptStepInput[] = [];
  const keys: string[] = [];
  for (const [stepIndex, step] of input.scenario.steps.entries()) {
    const key = stepKeyOf(profile, step);
    keys.push(`${key}${step.value === undefined ? "" : `=${String(step.value)}`}`);
    const resolution = resolveAction(compiled, profile, step, expectedScreenState(compiled, profile, expectedSteps, stepIndex));
    if (resolution.kind === "missing") {
      alignment.missing.push({ stepIndex, key, reason: resolution.reason });
      break;
    }
    if (resolution.kind === "ambiguous") {
      alignment.ambiguous.push({ stepIndex, key, candidates: resolution.candidates });
      break;
    }
    alignment.resolved += 1;
    const action = actionById.get(resolution.actionId);
    const rawValue = step.value ?? step.params[valueParam];
    let value: ScalarParam | undefined;
    const takesValue = action !== undefined && (action.kind === "input" || action.kind === "select");
    if (rawValue !== undefined && (takesValue || !dropUnsupportedValues)) {
      value = rawValue;
      if (takesValue && coerceNumericStrings && action.inputType === "number" && typeof value === "string") {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) value = numeric;
      }
      if (takesValue && action.inputType === "boolean" && typeof value === "string") {
        if (value === "true") value = true;
        else if (value === "false") value = false;
      }
    }
    scriptSteps.push({ actionId: resolution.actionId, ...(value === undefined ? {} : { value }) });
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
    const predictedScreen = traceStep === undefined ? null : screenStateOf(compiled, profile, traceStep.toScreen);
    const predictedMessage = traceStep?.message ?? null;
    const expectedScreen = observedStep === null ? null : (observedStep.screen ?? observedStep.step ?? null);
    const expectedMessage = observedStep === null ? null : (observedStep.message === null || observedStep.message === undefined ? null : observedStep.message.text);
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
