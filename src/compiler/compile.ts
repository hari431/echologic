import { digestOf, type JsonValue } from "../model/canonical.js";
import {
  COMPILED_MODEL_SCHEMA_VERSION,
  type CompiledDerived,
  type CompiledEffect,
  type CompiledGuard,
  type CompiledHypothesis,
  type CompiledModel,
  type CompiledTransition,
} from "../model/compiled.js";
import { analyzeExpression, findStaticValueIssues, type ExprNode, type ExprType } from "../model/expr/index.js";
import { behavioralModelSchema, type Action, type BehavioralModel } from "../model/schema.js";

export type DiagnosticSeverity = "error" | "warning";

export type CompileDiagnostic = {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  path: string;
  transitionId?: string;
};

export type CompileSuccess = { ok: true; compiled: CompiledModel; digest: string; diagnostics: CompileDiagnostic[] };
export type CompileFailure = { ok: false; diagnostics: CompileDiagnostic[] };
export type CompileResult = CompileSuccess | CompileFailure;

/** SHA-256 of the canonical JSON of a compiled model. */
export function compileDigest(compiled: CompiledModel): string {
  return digestOf(compiled as unknown as JsonValue);
}

/**
 * Validates a BehavioralModel (Zod shape + semantic rules), compiles every expression to a typed
 * AST and produces the immutable CompiledModel and its digest.
 *
 * Malformed expressions are errors: the model is rejected with a located diagnostic.
 * Valid-but-unsupported guards are warnings: the transition compiles with an `unsupported-guard`
 * marker and simulation returns that non-answer instead of guessing.
 */
export function compileModel(input: unknown): CompileResult {
  const parsed = behavioralModelSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      diagnostics: parsed.error.issues.map((issue) => ({
        severity: "error" as const,
        code: "MODEL_SCHEMA",
        message: issue.message,
        path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
      })),
    };
  }
  return compileValidatedModel(parsed.data);
}

export function compileValidatedModel(model: BehavioralModel): CompileResult {
  const diagnostics: CompileDiagnostic[] = [];
  const error = (code: string, message: string, path: string, transitionId?: string): void => {
    diagnostics.push({ severity: "error", code, message, path, ...(transitionId === undefined ? {} : { transitionId }) });
  };
  const warning = (code: string, message: string, path: string, transitionId?: string): void => {
    diagnostics.push({ severity: "warning", code, message, path, ...(transitionId === undefined ? {} : { transitionId }) });
  };

  const recordingDurations = new Map<string, number>();
  model.source.recordings.forEach((recording, index) => {
    if (recordingDurations.has(recording.recordingId)) {
      error("MODEL_DUPLICATE_RECORDING", `recording "${recording.recordingId}" is declared more than once`, `source.recordings[${index}].recordingId`);
    }
    recordingDurations.set(recording.recordingId, recording.durationMs);
  });

  // screens
  const screenIds = new Set<string>();
  model.screens.forEach((screen, index) => {
    if (screenIds.has(screen.id)) error("MODEL_DUPLICATE_SCREEN", `screen "${screen.id}" is declared more than once`, `screens[${index}].id`);
    screenIds.add(screen.id);
    const elementIds = new Set<string>();
    screen.elements.forEach((element, elementIndex) => {
      if (elementIds.has(element.id)) {
        error("MODEL_DUPLICATE_ELEMENT", `element "${element.id}" is declared more than once on screen "${screen.id}"`, `screens[${index}].elements[${elementIndex}].id`);
      }
      elementIds.add(element.id);
    });
  });
  if (!screenIds.has(model.initialScreen)) {
    error("MODEL_UNKNOWN_INITIAL_SCREEN", `initial screen "${model.initialScreen}" is not declared`, "initialScreen");
  }

  // variables
  const variableTypes = new Map<string, ExprType>();
  model.variables.forEach((variable, index) => {
    const path = `variables[${index}]`;
    if (variableTypes.has(variable.name)) error("MODEL_DUPLICATE_VARIABLE", `variable "${variable.name}" is declared more than once`, `${path}.name`);
    variableTypes.set(variable.name, variable.type);
    if (typeof variable.initial !== variable.type) {
      error(
        "MODEL_VARIABLE_INITIAL_TYPE",
        `variable "${variable.name}" is declared ${variable.type} but its initial value is a ${typeof variable.initial}`,
        `${path}.initial`,
      );
      return;
    }
    const domain = variable.domain;
    if (domain === undefined) return;
    if (variable.type === "number") {
      if (domain.allowed !== undefined) {
        error("MODEL_VARIABLE_DOMAIN", `number variable "${variable.name}" cannot declare an allowed list`, `${path}.domain.allowed`);
      }
      const initial = variable.initial as number;
      if (domain.min !== undefined && domain.max !== undefined && domain.min > domain.max) {
        error("MODEL_VARIABLE_DOMAIN", `variable "${variable.name}" has min greater than max`, `${path}.domain`);
      }
      if (domain.min !== undefined && initial < domain.min) {
        error("MODEL_VARIABLE_INITIAL_DOMAIN", `initial value of "${variable.name}" is below its minimum ${domain.min}`, `${path}.initial`);
      }
      if (domain.max !== undefined && initial > domain.max) {
        error("MODEL_VARIABLE_INITIAL_DOMAIN", `initial value of "${variable.name}" is above its maximum ${domain.max}`, `${path}.initial`);
      }
      return;
    }
    if (domain.min !== undefined || domain.max !== undefined) {
      error("MODEL_VARIABLE_DOMAIN", `only number variables can declare min/max bounds ("${variable.name}")`, `${path}.domain`);
    }
    if (domain.allowed !== undefined) {
      let typeMismatch = false;
      for (const allowed of domain.allowed) {
        if (typeof allowed !== variable.type) {
          error("MODEL_VARIABLE_DOMAIN_TYPE", `allowed value ${JSON.stringify(allowed)} of "${variable.name}" is not a ${variable.type}`, `${path}.domain.allowed`);
          typeMismatch = true;
        }
      }
      if (!typeMismatch && !domain.allowed.includes(variable.initial)) {
        error("MODEL_VARIABLE_INITIAL_DOMAIN", `initial value of "${variable.name}" is not in its allowed list`, `${path}.initial`);
      }
    }
  });

  // bindings visible to expressions: variables first, then derived declared in order
  const bindingTypes: Record<string, ExprType> = Object.create(null);
  for (const [name, type] of variableTypes) bindingTypes[name] = type;

  const derivedTypes = new Map<string, ExprType>();
  const compiledDerived: CompiledDerived[] = [];
  model.derived.forEach((derived, index) => {
    const path = `derived[${index}]`;
    if (variableTypes.has(derived.name)) {
      error("MODEL_DERIVED_SHADOWS_VARIABLE", `derived "${derived.name}" has the same name as a declared variable`, `${path}.name`);
      return;
    }
    if (derivedTypes.has(derived.name)) {
      error("MODEL_DUPLICATE_DERIVED", `derived "${derived.name}" is declared more than once`, `${path}.name`);
      return;
    }
    const analysis = analyzeExpression(derived.expr, bindingTypes);
    if (!analysis.ok) {
      error(analysis.code, `derived "${derived.name}": ${analysis.message}`, `${path}.expr`);
      return;
    }
    for (const issue of findStaticValueIssues(analysis.ast)) {
      error(issue.code, `derived "${derived.name}": ${issue.message}`, `${path}.expr`);
    }
    derivedTypes.set(derived.name, analysis.type);
    bindingTypes[derived.name] = analysis.type;
    compiledDerived.push({ name: derived.name, expr: derived.expr, type: analysis.type, ast: analysis.ast });
  });

  // action-element variable references
  model.screens.forEach((screen, screenIndex) => {
    screen.elements.forEach((element, elementIndex) => {
      if (element.variable !== undefined && bindingTypes[element.variable] === undefined) {
        error(
          "MODEL_UNKNOWN_ELEMENT_VARIABLE",
          `element "${element.id}" on screen "${screen.id}" references undeclared variable or derived value "${element.variable}"`,
          `screens[${screenIndex}].elements[${elementIndex}].variable`,
        );
      }
    });
  });

  // actions
  const actionById = new Map<string, Action>();
  model.actions.forEach((action, index) => {
    const path = `actions[${index}]`;
    if (actionById.has(action.id)) error("MODEL_DUPLICATE_ACTION", `action "${action.id}" is declared more than once`, `${path}.id`);
    actionById.set(action.id, action);
    if (!screenIds.has(action.screenId)) {
      error("MODEL_UNKNOWN_ACTION_SCREEN", `action "${action.id}" belongs to undeclared screen "${action.screenId}"`, `${path}.screenId`);
    }
    if (action.kind === "input" || action.kind === "select") {
      const targetType = variableTypes.get(action.variable);
      if (targetType === undefined) {
        error("MODEL_UNKNOWN_ACTION_VARIABLE", `action "${action.id}" writes to undeclared variable "${action.variable}"`, `${path}.variable`);
      } else if (targetType !== action.inputType) {
        error(
          "MODEL_ACTION_INPUT_TYPE",
          `action "${action.id}" declares inputType ${action.inputType} but variable "${action.variable}" is ${targetType}`,
          `${path}.inputType`,
        );
      }
    }
  });

  // branch hypotheses: expressions and transition links
  const hypothesisIds = new Set<string>();
  const hypothesisAsts = new Map<string, ExprNode>();
  model.branchHypotheses.forEach((hypothesis, index) => {
    const path = `branchHypotheses[${index}]`;
    if (hypothesisIds.has(hypothesis.id)) error("MODEL_DUPLICATE_HYPOTHESIS", `branch hypothesis "${hypothesis.id}" is declared more than once`, `${path}.id`);
    hypothesisIds.add(hypothesis.id);
    const analysis = analyzeExpression(hypothesis.expr, bindingTypes, "boolean");
    if (!analysis.ok) {
      error(analysis.code, `branch hypothesis "${hypothesis.id}": ${analysis.message}`, `${path}.expr`);
    } else {
      for (const issue of findStaticValueIssues(analysis.ast)) {
        error(issue.code, `branch hypothesis "${hypothesis.id}": ${issue.message}`, `${path}.expr`);
      }
      hypothesisAsts.set(hypothesis.id, analysis.ast);
    }
  });

  // transitions
  const transitionIds = new Set<string>();
  const transitionStatus = new Map<string, "observed" | "inferred">();
  const compiledTransitions: CompiledTransition[] = [];
  model.transitions.forEach((transition, index) => {
    const path = `transitions[${index}]`;
    const id = transition.id;
    if (transitionIds.has(id)) error("MODEL_DUPLICATE_TRANSITION", `transition "${id}" is declared more than once`, `${path}.id`, id);
    transitionIds.add(id);
    transitionStatus.set(id, transition.status);

    if (!screenIds.has(transition.from)) {
      error("MODEL_UNKNOWN_TRANSITION_SCREEN", `transition "${id}" starts on undeclared screen "${transition.from}"`, `${path}.from`, id);
    }
    if (!screenIds.has(transition.to)) {
      error("MODEL_UNKNOWN_TRANSITION_SCREEN", `transition "${id}" ends on undeclared screen "${transition.to}"`, `${path}.to`, id);
    }
    const action = actionById.get(transition.actionId);
    if (action === undefined) {
      error("MODEL_UNKNOWN_TRANSITION_ACTION", `transition "${id}" references undeclared action "${transition.actionId}"`, `${path}.actionId`, id);
    } else if (action.screenId !== transition.from) {
      error(
        "MODEL_TRANSITION_ACTION_SCREEN",
        `transition "${id}" starts on "${transition.from}" but action "${transition.actionId}" belongs to screen "${action.screenId}"`,
        `${path}.from`,
        id,
      );
    }

    if (transition.status === "observed" && transition.evidence === null) {
      error("MODEL_MISSING_EVIDENCE", `transition "${id}" is marked observed but carries no evidence`, `${path}.evidence`, id);
    }
    if (transition.status === "inferred" && transition.evidence !== null) {
      error("MODEL_UNEXPECTED_EVIDENCE", `transition "${id}" is marked inferred but carries evidence`, `${path}.evidence`, id);
    }
    if (transition.evidence !== null) {
      const duration = recordingDurations.get(transition.evidence.recordingId);
      if (duration === undefined) {
        error(
          "MODEL_EVIDENCE_RECORDING",
          `transition "${id}" cites unknown recording "${transition.evidence.recordingId}"`,
          `${path}.evidence.recordingId`,
          id,
        );
      } else if (transition.evidence.tEndMs <= transition.evidence.tStartMs) {
        error("MODEL_EVIDENCE_RANGE", `transition "${id}" evidence ends before it starts`, `${path}.evidence`, id);
      } else if (transition.evidence.tEndMs > duration) {
        error("MODEL_EVIDENCE_RANGE", `transition "${id}" evidence ends after recording "${transition.evidence.recordingId}" (${duration} ms)`, `${path}.evidence`, id);
      }
    }

    const guards: CompiledGuard[] = [];
    transition.guards.forEach((source, guardIndex) => {
      const analysis = analyzeExpression(source, bindingTypes, "boolean");
      if (analysis.ok) {
        const issues = findStaticValueIssues(analysis.ast);
        if (issues.length === 0) {
          guards.push({ expr: source, ast: analysis.ast });
          return;
        }
        for (const issue of issues) {
          error(issue.code, `malformed guard: ${issue.message}`, `${path}.guards[${guardIndex}]`, id);
        }
        return;
      }
      const position = analysis.position === null ? "" : ` (position ${analysis.position})`;
      if (analysis.category === "unsupported") {
        warning(analysis.code, `guard compiles to unsupported-guard: ${analysis.message}${position}`, `${path}.guards[${guardIndex}]`, id);
        guards.push({ expr: source, unsupported: { code: analysis.code, message: analysis.message } });
      } else {
        error(analysis.code, `malformed guard: ${analysis.message}${position}`, `${path}.guards[${guardIndex}]`, id);
      }
    });

    const effects: CompiledEffect[] = [];
    transition.effects.forEach((effect, effectIndex) => {
      const targetType = variableTypes.get(effect.target);
      if (targetType === undefined) {
        const message = derivedTypes.has(effect.target)
          ? `effect target "${effect.target}" is a derived value, not a variable`
          : `effect target "${effect.target}" is not a declared variable`;
        error("MODEL_UNKNOWN_EFFECT_TARGET", message, `${path}.effects[${effectIndex}].target`, id);
        return;
      }
      const analysis = analyzeExpression(effect.expr, bindingTypes, targetType);
      if (!analysis.ok) {
        error(analysis.code, `effect on "${effect.target}": ${analysis.message}`, `${path}.effects[${effectIndex}].expr`, id);
        return;
      }
      const effectIssues = findStaticValueIssues(analysis.ast);
      if (effectIssues.length > 0) {
        for (const issue of effectIssues) {
          error(issue.code, `effect on "${effect.target}": ${issue.message}`, `${path}.effects[${effectIndex}].expr`, id);
        }
        return;
      }
      effects.push({ target: effect.target, expr: effect.expr, ast: analysis.ast });
    });

    compiledTransitions.push({
      id,
      from: transition.from,
      actionId: transition.actionId,
      to: transition.to,
      guards,
      effects,
      message: transition.message,
      messagePersists: transition.messagePersists,
      evidence: transition.evidence,
      status: transition.status,
    });
  });

  // hypothesis -> transition links
  const inferredReferenced = new Set<string>();
  model.branchHypotheses.forEach((hypothesis, index) => {
    if (hypothesis.transitionId === undefined) return;
    const status = transitionStatus.get(hypothesis.transitionId);
    if (status === undefined) {
      error(
        "MODEL_HYPOTHESIS_TRANSITION",
        `branch hypothesis "${hypothesis.id}" refers to unknown transition "${hypothesis.transitionId}"`,
        `branchHypotheses[${index}].transitionId`,
      );
      return;
    }
    if (status !== "inferred") {
      error(
        "MODEL_HYPOTHESIS_TRANSITION",
        `branch hypothesis "${hypothesis.id}" refers to transition "${hypothesis.transitionId}", which is observed rather than inferred`,
        `branchHypotheses[${index}].transitionId`,
      );
    }
    inferredReferenced.add(hypothesis.transitionId);
  });
  model.transitions.forEach((transition, index) => {
    if (transition.status === "inferred" && !inferredReferenced.has(transition.id)) {
      error(
        "MODEL_INFERRED_WITHOUT_HYPOTHESIS",
        `inferred transition "${transition.id}" is not referenced by any branch hypothesis`,
        `transitions[${index}].status`,
        transition.id,
      );
    }
  });

  // unsupported declarations
  const unsupportedIds = new Set<string>();
  model.unsupported.forEach((item, index) => {
    const path = `unsupported[${index}]`;
    if (unsupportedIds.has(item.id)) error("MODEL_DUPLICATE_UNSUPPORTED", `unsupported entry "${item.id}" is declared more than once`, `${path}.id`);
    unsupportedIds.add(item.id);
    if (item.relatedTransitionId !== undefined && !transitionIds.has(item.relatedTransitionId)) {
      error(
        "MODEL_UNKNOWN_UNSUPPORTED_TRANSITION",
        `unsupported entry "${item.id}" refers to unknown transition "${item.relatedTransitionId}"`,
        `${path}.relatedTransitionId`,
      );
    }
  });

  // reachability from the initial screen over declared transitions
  const adjacency = new Map<string, string[]>();
  for (const transition of model.transitions) {
    if (!screenIds.has(transition.from) || !screenIds.has(transition.to)) continue;
    const list = adjacency.get(transition.from);
    if (list === undefined) adjacency.set(transition.from, [transition.to]);
    else list.push(transition.to);
  }
  const reachable = new Set<string>();
  if (screenIds.has(model.initialScreen)) {
    const queue = [model.initialScreen];
    reachable.add(model.initialScreen);
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const next of adjacency.get(current) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }
  }
  model.screens.forEach((screen, index) => {
    if (!reachable.has(screen.id)) {
      error("MODEL_UNREACHABLE_SCREEN", `screen "${screen.id}" is not reachable from initialScreen "${model.initialScreen}"`, `screens[${index}].id`);
    }
  });
  model.transitions.forEach((transition, index) => {
    if (screenIds.has(transition.from) && !reachable.has(transition.from)) {
      error(
        "MODEL_UNREACHABLE_TRANSITION",
        `transition "${transition.id}" starts on unreachable screen "${transition.from}"`,
        `transitions[${index}].from`,
        transition.id,
      );
    }
  });

  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    return { ok: false, diagnostics };
  }

  const compiledHypotheses: CompiledHypothesis[] = model.branchHypotheses.map((hypothesis) => {
    const ast = hypothesisAsts.get(hypothesis.id) as ExprNode;
    return {
      id: hypothesis.id,
      description: hypothesis.description,
      expr: hypothesis.expr,
      ast,
      status: hypothesis.status,
      ...(hypothesis.transitionId === undefined ? {} : { transitionId: hypothesis.transitionId }),
    };
  });

  const compiled: CompiledModel = {
    schemaVersion: COMPILED_MODEL_SCHEMA_VERSION,
    compiledFrom: {
      modelId: model.source.modelId,
      sourceModelDigest: digestOf(model as unknown as JsonValue),
    },
    source: { neutralLabel: model.source.neutralLabel, recordings: model.source.recordings },
    initialScreen: model.initialScreen,
    screens: model.screens,
    actions: model.actions,
    variables: model.variables,
    derived: compiledDerived,
    transitions: compiledTransitions,
    unsupported: model.unsupported,
    branchHypotheses: compiledHypotheses,
    meta: model.meta,
  };

  return { ok: true, compiled, digest: compileDigest(compiled), diagnostics };
}
