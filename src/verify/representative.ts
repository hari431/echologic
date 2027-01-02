import type { CompiledModel } from "../model/compiled.js";
import type { ActionScript, Scalar } from "../simulator/script.js";
import { simulate } from "../simulator/simulate.js";
import { normalizedIdentifier } from "./generic.js";

export type FrozenScenarioStep = { action: string; value?: string };
export type FrozenScenario = { id: string; title: string; steps: FrozenScenarioStep[] };
export type FrozenScenarioFile = { tiers: Record<string, FrozenScenario[]> };
export type FrozenExpectedStep = { screen: string; message: string | null; summary: Record<string, unknown> };
export type FrozenExpectedFile = {
  scenarios: Record<string, { tier: string; title: string; steps: FrozenExpectedStep[] }>;
};
export type ActionAliasProfile = { actionAliases: Record<string, string[]> };
export type RepresentativeCase = { name: string; scenarioId: string; stepIndex: number };

type FieldBinding = {
  source: "values" | "derived";
  name: string;
  unit: "cents" | "base" | "count" | "boolean";
  nullable?: boolean;
};

const SUMMARY_FIELDS: Record<string, FieldBinding> = {
  tipCents: { source: "derived", name: "tip_cents", unit: "cents" },
  totalCents: { source: "derived", name: "total_cents", unit: "cents" },
  perPersonCents: { source: "derived", name: "per_person_cents", unit: "cents", nullable: true },
  bill: { source: "values", name: "bill_amount", unit: "base" },
  tipPercent: { source: "values", name: "tip_pct", unit: "base" },
  people: { source: "values", name: "num_people", unit: "count" },
  splitting: { source: "values", name: "is_split", unit: "boolean" },
};

export type RepresentativeCheck = {
  field: string;
  modelField: string | null;
  unit: string;
  expected: unknown;
  actual: unknown;
  comparable: boolean;
  matched: boolean | null;
  status:
    | "matched"
    | "mismatch"
    | "missing-expected"
    | "missing-actual"
    | "unmapped-expected"
    | "not-applicable";
};

export type FrozenActionTrace = {
  stepIndex: number;
  action: string;
  value: string | null;
  actionId: string;
  scriptValue: Scalar | null;
};

export type RepresentativeRun = {
  name: string;
  scenarioId: string;
  scenarioTitle: string;
  tier: string;
  stepIndex: number;
  frozenActionSequence: FrozenActionTrace[];
  outcome: string;
  traceDigest: string;
  predictedMessage: string | null;
  expectedMessage: string | null;
  predictedValues: Record<string, Scalar>;
  predictedDerived: Record<string, Scalar>;
  expectedSummary: Record<string, unknown>;
  checks: RepresentativeCheck[];
  allComparableMatched: boolean;
  status: "matched" | "mismatch";
};

type ResolvedFrozenStep = { actionId: string; value?: Scalar };

function coerceStepValue(action: CompiledModel["actions"][number], step: FrozenScenarioStep, scenarioId: string, index: number): Scalar | undefined {
  if (action.kind !== "input" && action.kind !== "select") return undefined;
  if (step.value === undefined) throw new Error(`${scenarioId} step ${index}: action "${step.action}" requires a value`);
  if (action.inputType === "number") {
    const numeric = Number(step.value);
    if (!Number.isFinite(numeric)) {
      throw new Error(`${scenarioId} step ${index}: action "${step.action}" requires a finite numeric value, got "${step.value}"`);
    }
    return numeric;
  }
  if (action.inputType === "boolean") return step.value === "true";
  return step.value;
}

function resolveFrozenStep(
  compiledModel: CompiledModel,
  profile: ActionAliasProfile,
  scenarioId: string,
  index: number,
  step: FrozenScenarioStep,
): ResolvedFrozenStep {
  const templates = profile.actionAliases[step.action] ?? [step.action];
  const aliases = templates.map((template) => template.replaceAll("{value}", step.value ?? ""));
  if (aliases.some((alias) => alias.includes("{value}"))) {
    throw new Error(`${scenarioId} step ${index}: action "${step.action}" is missing a value for its alias template`);
  }
  const matches = compiledModel.actions.filter((action) => {
    const label = action.label.trim();
    const normalizedLabel = normalizedIdentifier(label);
    return aliases.some((alias) => {
      const trimmedAlias = alias.trim();
      const normalizedAlias = normalizedIdentifier(alias);
      if (label.toLowerCase() === trimmedAlias.toLowerCase()) return true;
      if (normalizedAlias === "") return false;
      return (
        normalizedLabel === normalizedAlias ||
        (normalizedLabel !== "" && normalizedLabel.includes(normalizedAlias)) ||
        (normalizedLabel !== "" && normalizedAlias.includes(normalizedLabel))
      );
    });
  });
  if (matches.length === 0) {
    throw new Error(`${scenarioId} step ${index}: no model action matches frozen action "${step.action}" (${aliases.join(", ")})`);
  }
  if (matches.length > 1) {
    throw new Error(
      `${scenarioId} step ${index}: ambiguous model actions for frozen action "${step.action}": ${matches.map((a) => a.id).join(", ")}`,
    );
  }
  const action = matches[0] as CompiledModel["actions"][number];
  const value = coerceStepValue(action, step, scenarioId, index);
  return value === undefined ? { actionId: action.id } : { actionId: action.id, value };
}

function compareField(
  field: string,
  binding: FieldBinding,
  expectedSummary: Record<string, unknown>,
  values: Record<string, Scalar>,
  derived: Record<string, Scalar>,
): RepresentativeCheck {
  const base = { field, modelField: `${binding.source}.${binding.name}`, unit: binding.unit };
  if (!Object.prototype.hasOwnProperty.call(expectedSummary, field)) {
    return { ...base, expected: null, actual: null, comparable: false, matched: null, status: "missing-expected" };
  }
  const expected = expectedSummary[field];
  const source = binding.source === "values" ? values : derived;
  if (!Object.prototype.hasOwnProperty.call(source, binding.name)) {
    return { ...base, expected, actual: null, comparable: true, matched: false, status: "missing-actual" };
  }
  const actual = source[binding.name] as unknown;
  if (expected === null) {
    if (binding.nullable) {
      return { ...base, expected, actual, comparable: false, matched: null, status: "not-applicable" };
    }
    return { ...base, expected, actual, comparable: true, matched: false, status: "mismatch" };
  }
  let matched = false;
  if (typeof expected === "number" && typeof actual === "number") {
    matched =
      Number.isFinite(expected) &&
      Number.isFinite(actual) &&
      expected === actual &&
      (binding.unit !== "cents" || (Number.isInteger(expected) && Number.isInteger(actual)));
  } else if (typeof expected === "boolean" && typeof actual === "boolean") {
    matched = expected === actual;
  } else if (typeof expected === "string" && typeof actual === "string") {
    matched = expected === actual;
  }
  return { ...base, expected, actual, comparable: true, matched, status: matched ? "matched" : "mismatch" };
}

function findScenario(scenarios: FrozenScenarioFile, scenarioId: string): { tier: string; scenario: FrozenScenario } {
  for (const [tier, list] of Object.entries(scenarios.tiers)) {
    const scenario = list.find((entry) => entry.id === scenarioId);
    if (scenario !== undefined) return { tier, scenario };
  }
  throw new Error(`frozen scenario "${scenarioId}" was not found`);
}

export function buildRepresentativeRuns(options: {
  compiledModel: CompiledModel;
  scenarios: FrozenScenarioFile;
  expected: FrozenExpectedFile;
  profile: ActionAliasProfile;
  cases: RepresentativeCase[];
}): RepresentativeRun[] {
  const { compiledModel, scenarios, expected, profile, cases } = options;
  return cases.map((representativeCase) => {
    const { tier, scenario } = findScenario(scenarios, representativeCase.scenarioId);
    const expectedScenario = expected.scenarios[representativeCase.scenarioId];
    if (expectedScenario === undefined) {
      throw new Error(`frozen expected state for scenario "${representativeCase.scenarioId}" was not found`);
    }
    if (scenario.steps.length !== expectedScenario.steps.length) {
      throw new Error(
        `scenario-step mismatch for "${representativeCase.scenarioId}": scenario has ${scenario.steps.length} steps, expected state has ${expectedScenario.steps.length}`,
      );
    }
    if (
      !Number.isInteger(representativeCase.stepIndex) ||
      representativeCase.stepIndex < 0 ||
      representativeCase.stepIndex >= scenario.steps.length
    ) {
      throw new Error(
        `scenario-step mismatch for "${representativeCase.scenarioId}": step index ${representativeCase.stepIndex} is outside 0..${scenario.steps.length - 1}`,
      );
    }
    const resolved = scenario.steps.map((step, index) =>
      resolveFrozenStep(compiledModel, profile, representativeCase.scenarioId, index, step),
    );
    const frozenActionSequence: FrozenActionTrace[] = resolved.map((step, index) => {
      const frozen = scenario.steps[index] as FrozenScenarioStep;
      return {
        stepIndex: index,
        action: frozen.action,
        value: frozen.value ?? null,
        actionId: step.actionId,
        scriptValue: step.value ?? null,
      };
    });
    const prefix: ActionScript["steps"] = resolved.slice(0, representativeCase.stepIndex + 1);
    const trace = simulate(compiledModel, { schemaVersion: 1, name: representativeCase.name, steps: prefix });
    const step = trace.steps[representativeCase.stepIndex];
    if (step === undefined) {
      throw new Error(`scenario-step mismatch for "${representativeCase.scenarioId}": simulation produced no step ${representativeCase.stepIndex}`);
    }
    const expectedStep = expectedScenario.steps[representativeCase.stepIndex] as FrozenExpectedStep;
    const checks: RepresentativeCheck[] = Object.entries(SUMMARY_FIELDS).map(([field, binding]) =>
      compareField(field, binding, expectedStep.summary, step.values, step.derived),
    );
    for (const field of Object.keys(expectedStep.summary)) {
      if (Object.prototype.hasOwnProperty.call(SUMMARY_FIELDS, field)) continue;
      checks.push({
        field,
        modelField: null,
        unit: "unknown",
        expected: expectedStep.summary[field],
        actual: null,
        comparable: true,
        matched: false,
        status: "unmapped-expected",
      });
    }
    const allComparableMatched = checks.every((check) => !check.comparable || check.matched === true);
    const status = allComparableMatched && trace.outcome === "ok" ? "matched" : "mismatch";
    return {
      name: representativeCase.name,
      scenarioId: representativeCase.scenarioId,
      scenarioTitle: scenario.title,
      tier,
      stepIndex: representativeCase.stepIndex,
      frozenActionSequence,
      outcome: trace.outcome,
      traceDigest: trace.traceDigest,
      predictedMessage: step.message,
      expectedMessage: expectedStep.message,
      predictedValues: step.values,
      predictedDerived: step.derived,
      expectedSummary: expectedStep.summary,
      checks,
      allComparableMatched,
      status,
    };
  });
}
