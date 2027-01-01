import { compileDigest } from "../compiler/compile.js";
import { digestOf, type JsonValue } from "../model/canonical.js";
import type { CompiledModel, CompiledTransition } from "../model/compiled.js";
import { evaluate, type Scalar } from "../model/expr/index.js";
import { SIMULATION_LIMITS } from "../model/limits.js";
import type { ActionScript } from "./script.js";

/** The closed set of simulator outcomes. Nothing else is ever returned. */
export const OUTCOMES = ["ok", "guard-failed", "unmodelled", "unknown-action", "unsupported-guard", "step-limit"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type TraceStep = {
  index: number;
  actionId: string;
  outcome: Outcome;
  transitionId: string | null;
  fromScreen: string;
  toScreen: string;
  /** Message displayed as the result of this step. */
  message: string | null;
  /** State carried into the next step: the screen and the persisted message. */
  state: { screen: string; message: string | null };
  values: Record<string, Scalar>;
  derived: Record<string, Scalar>;
};

export type SimulationResult = {
  schemaVersion: 1;
  modelId: string;
  compiledDigest: string;
  scriptDigest: string;
  outcome: Outcome;
  steps: TraceStep[];
  traceDigest: string;
  finalState: { screen: string; message: string | null; values: Record<string, Scalar>; derived: Record<string, Scalar> };
};

export type SimulateOptions = { maxSteps?: number };

/** Raised when the script does not fit the model's action contract (a caller error, not an outcome). */
export class SimulationScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SimulationScriptError";
  }
}

function transitionKey(screen: string, actionId: string): string {
  return `${screen}\u0000${actionId}`;
}

function sortedRecord(entries: Iterable<[string, Scalar]>): Record<string, Scalar> {
  const out: Record<string, Scalar> = {};
  for (const [key, value] of [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) out[key] = value;
  return out;
}

/**
 * Checks that every script value matches the action that receives it. Unknown actions are not a
 * script error: they are the `unknown-action` outcome at simulation time.
 */
export function validateScript(compiled: CompiledModel, script: ActionScript): void {
  const actions = new Map(compiled.actions.map((action) => [action.id, action]));
  script.steps.forEach((step, index) => {
    const action = actions.get(step.actionId);
    if (action === undefined) return;
    if (action.kind === "input" || action.kind === "select") {
      if (step.value === undefined) throw new SimulationScriptError(`step ${index}: action "${action.id}" requires a value`);
      if (typeof step.value !== action.inputType) {
        throw new SimulationScriptError(
          `step ${index}: action "${action.id}" expects a ${action.inputType} value but received a ${typeof step.value}`,
        );
      }
    } else if (step.value !== undefined) {
      throw new SimulationScriptError(`step ${index}: action "${action.id}" does not accept a value`);
    }
  });
}

function bindingsOf(variables: ReadonlyMap<string, Scalar>, compiled: CompiledModel): Record<string, Scalar> {
  const env: Record<string, Scalar> = {};
  for (const [name, value] of variables) env[name] = value;
  for (const derived of compiled.derived) env[derived.name] = evaluate(derived.ast, env);
  return env;
}

function snapshot(variables: ReadonlyMap<string, Scalar>, compiled: CompiledModel): { values: Record<string, Scalar>; derived: Record<string, Scalar> } {
  const env = bindingsOf(variables, compiled);
  const derivedEntries: Array<[string, Scalar]> = [];
  for (const derived of compiled.derived) derivedEntries.push([derived.name, env[derived.name] as Scalar]);
  return { values: sortedRecord(variables.entries()), derived: sortedRecord(derivedEntries) };
}

/**
 * Pure, deterministic simulation of a compiled model against an action script.
 *
 * - candidates are the transitions declared for (current screen, action), in declared array order
 * - guards are a conjunction evaluated in order; the first transition whose guards all hold fires
 * - a guard outside the DSL stops evaluation: the step is `unsupported-guard`, never a guess
 * - a transition never clears a message implicitly: `messagePersists` decides what carries over
 * - no network, no clock, no randomness, no filesystem
 */
export function simulate(compiled: CompiledModel, script: ActionScript, options: SimulateOptions = {}): SimulationResult {
  validateScript(compiled, script);
  const limit = options.maxSteps ?? SIMULATION_LIMITS.maxSteps;
  if (!Number.isInteger(limit) || limit < 1) throw new SimulationScriptError("maxSteps must be a positive integer");

  const actionById = new Map(compiled.actions.map((action) => [action.id, action]));
  const transitionsByKey = new Map<string, CompiledTransition[]>();
  for (const transition of compiled.transitions) {
    const key = transitionKey(transition.from, transition.actionId);
    const list = transitionsByKey.get(key);
    if (list === undefined) transitionsByKey.set(key, [transition]);
    else list.push(transition);
  }

  let screen = compiled.initialScreen;
  let message: string | null = null;
  let variables = new Map<string, Scalar>();
  for (const variable of compiled.variables) variables.set(variable.name, variable.initial);

  const steps: TraceStep[] = [];
  let outcome: Outcome = "ok";

  const record = (
    index: number,
    actionId: string,
    stepOutcome: Outcome,
    transitionId: string | null,
    fromScreen: string,
    displayedMessage: string | null,
    persistedMessage: string | null,
  ): void => {
    const current = snapshot(variables, compiled);
    steps.push({
      index,
      actionId,
      outcome: stepOutcome,
      transitionId,
      fromScreen,
      toScreen: screen,
      message: displayedMessage,
      state: { screen, message: persistedMessage },
      values: current.values,
      derived: current.derived,
    });
    if (outcome === "ok" && stepOutcome !== "ok") outcome = stepOutcome;
  };

  for (let index = 0; index < script.steps.length; index += 1) {
    const scriptStep = script.steps[index] as ActionScript["steps"][number];
    if (index >= limit) {
      record(index, scriptStep.actionId, "step-limit", null, screen, message, message);
      break;
    }
    const action = actionById.get(scriptStep.actionId);
    if (action === undefined) {
      record(index, scriptStep.actionId, "unknown-action", null, screen, message, message);
      continue;
    }
    const candidates = transitionsByKey.get(transitionKey(screen, action.id));
    if (candidates === undefined || candidates.length === 0) {
      record(index, action.id, "unmodelled", null, screen, message, message);
      continue;
    }

    const nextVariables = new Map(variables);
    if (action.kind === "input" || action.kind === "select") nextVariables.set(action.variable, scriptStep.value as Scalar);

    const env = bindingsOf(nextVariables, compiled);
    let fired: CompiledTransition | null = null;
    let blocked: CompiledTransition | null = null;
    for (const candidate of candidates) {
      let unsupported = false;
      let passes = true;
      for (const guard of candidate.guards) {
        if ("unsupported" in guard) {
          unsupported = true;
          break;
        }
        if (evaluate(guard.ast, env) !== true) {
          passes = false;
          break;
        }
      }
      if (unsupported) {
        blocked = candidate;
        break;
      }
      if (passes) {
        fired = candidate;
        break;
      }
    }

    if (fired === null) {
      record(index, action.id, blocked === null ? "guard-failed" : "unsupported-guard", null, screen, message, message);
      continue;
    }

    for (const effect of fired.effects) {
      const value = evaluate(effect.ast, bindingsOf(nextVariables, compiled));
      nextVariables.set(effect.target, value);
    }
    const displayed: string | null = fired.message !== null ? fired.message.text : fired.messagePersists ? message : null;
    const persisted: string | null = fired.messagePersists ? displayed : null;
    const fromScreen = screen;
    variables = nextVariables;
    screen = fired.to;
    message = persisted;
    record(index, action.id, "ok", fired.id, fromScreen, displayed, persisted);
  }

  const finalSnap = snapshot(variables, compiled);
  return {
    schemaVersion: 1,
    modelId: compiled.compiledFrom.modelId,
    compiledDigest: compileDigest(compiled),
    scriptDigest: digestOf(script as unknown as JsonValue),
    outcome,
    steps,
    traceDigest: digestOf(steps as unknown as JsonValue),
    finalState: { screen, message, values: finalSnap.values, derived: finalSnap.derived },
  };
}
