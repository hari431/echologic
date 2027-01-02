import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compileModel } from "../src/compiler/compile.js";
import { compiledModelSchema } from "../src/model/compiled.js";
import { analyzeExpression } from "../src/model/expr/index.js";
import { REPO_ROOT } from "./helpers.js";
import { fineModel } from "./qa03-models.js";

function diagnosticsOf(input: unknown) {
  const result = compileModel(input);
  expect(result.ok, "the model should be rejected").toBe(false);
  return result.ok ? [] : result.diagnostics;
}

function codesOf(input: unknown): string[] {
  return diagnosticsOf(input).map((diagnostic) => diagnostic.code);
}

function compiles(input: unknown) {
  const result = compileModel(input);
  expect(result.ok, JSON.stringify(result.ok ? [] : result.diagnostics)).toBe(true);
  if (!result.ok) throw new Error("unreachable");
  return result;
}

describe("EL-QA-03 compiler: valid models and deterministic compilation", () => {
  it("compiles a new synthetic application model with no diagnostics", () => {
    const { compiled, digest, diagnostics } = compiles(fineModel());
    expect(diagnostics).toEqual([]);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(compiled.initialScreen).toBe("screen-entry");
    expect(compiled.derived.map((entry) => [entry.name, entry.type])).toEqual([
      ["baseCents", "number"],
      ["discountCents", "number"],
      ["payableCents", "number"],
      ["eligibleForWaiver", "boolean"],
    ]);
    expect(compiled.transitions.map((transition) => transition.id)).toEqual([
      "tr-set-days",
      "tr-set-card",
      "tr-calc",
      "tr-calc-reject",
      "tr-waive",
      "tr-waive-reject",
      "tr-reset",
      "tr-restart",
    ]);
  });

  it("produces identical artifacts and digests for identical inputs and JSON key orders", () => {
    const first = compiles(fineModel());
    const second = compiles(JSON.parse(JSON.stringify(fineModel())));
    expect(first.digest).toBe(second.digest);
    expect(JSON.stringify(first.compiled)).toBe(JSON.stringify(second.compiled));

    const original = fineModel();
    const shuffled = {
      meta: original.meta,
      branchHypotheses: original.branchHypotheses,
      unsupported: original.unsupported,
      transitions: original.transitions,
      derived: original.derived,
      variables: original.variables,
      actions: original.actions,
      screens: original.screens,
      initialScreen: original.initialScreen,
      source: original.source,
      schemaVersion: original.schemaVersion,
    };
    expect(compiles(shuffled).digest).toBe(first.digest);

    const changed = compiles(fineModel((model) => (model.transitions[2].guards = ["daysLate > 1", "daysLate <= 30"])));
    expect(changed.digest).not.toBe(first.digest);
  });

  it("keeps genuinely ambiguous transitions in declared order instead of rejecting them", () => {
    const result = compiles(fineModel());
    const candidates = result.compiled.transitions.filter((transition) => transition.from === "screen-entry" && transition.actionId === "act-calc");
    expect(candidates.map((transition) => transition.id)).toEqual(["tr-calc", "tr-calc-reject"]);
  });

  it("compiles the frozen extracted model to its unchanged digest", () => {
    const source = JSON.parse(readFileSync(resolve(REPO_ROOT, "reports/el-03-r08/tip-calculator.compact.model.json"), "utf8"));
    const result = compileModel(source);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.digest).toBe("b5c7967823b098b78ad513f00b79f8db9f933b7b7c24dd486aae48d9b00a7f35");
    expect(compiledModelSchema.safeParse(result.compiled).success).toBe(true);
  });
});

describe("EL-QA-03 compiler: structural rejection", () => {
  it("reports missing required fields and unknown constructs with located MODEL_SCHEMA diagnostics", () => {
    const missing = diagnosticsOf(
      fineModel((model) => {
        delete model.transitions[2].messagePersists;
        delete model.meta.promptVersion;
      }),
    );
    expect(missing.every((diagnostic) => diagnostic.code === "MODEL_SCHEMA")).toBe(true);
    expect(missing.map((diagnostic) => diagnostic.path)).toEqual(
      expect.arrayContaining(["transitions.2.messagePersists", "meta.promptVersion"]),
    );
    expect(missing.every((diagnostic) => diagnostic.message.length > 0)).toBe(true);

    expect(codesOf(fineModel((model) => (model.schemaVersion = 2)))).toContain("MODEL_SCHEMA");
    expect(codesOf(fineModel((model) => (model.extraConstruct = { kind: "loop" })))).toContain("MODEL_SCHEMA");
    expect(codesOf(fineModel((model) => (model.actions[2].kind = "hover")))).toContain("MODEL_SCHEMA");
    expect(codesOf(fineModel((model) => (model.variables[0].type = "date")))).toContain("MODEL_SCHEMA");
  });

  it("rejects duplicate identifiers in every declared collection, including recording ids", () => {
    expect(codesOf(fineModel((model) => model.screens.push({ ...model.screens[0] })))).toContain("MODEL_DUPLICATE_SCREEN");
    expect(codesOf(fineModel((model) => model.screens[0].elements.push({ ...model.screens[0].elements[0] })))).toContain("MODEL_DUPLICATE_ELEMENT");
    expect(codesOf(fineModel((model) => model.variables.push({ ...model.variables[0] })))).toContain("MODEL_DUPLICATE_VARIABLE");
    expect(codesOf(fineModel((model) => model.derived.push({ ...model.derived[0] })))).toContain("MODEL_DUPLICATE_DERIVED");
    expect(codesOf(fineModel((model) => model.actions.push({ ...model.actions[2] })))).toContain("MODEL_DUPLICATE_ACTION");
    expect(codesOf(fineModel((model) => model.transitions.push({ ...model.transitions[2] })))).toContain("MODEL_DUPLICATE_TRANSITION");
    expect(
      codesOf(
        fineModel((model) => {
          model.branchHypotheses.push({ id: "hyp-a", description: "a", expr: "daysLate > 0", status: "predicted" });
          model.branchHypotheses.push({ id: "hyp-a", description: "b", expr: "daysLate > 1", status: "predicted" });
        }),
      ),
    ).toContain("MODEL_DUPLICATE_HYPOTHESIS");
    expect(
      codesOf(
        fineModel((model) => {
          model.unsupported.push({ id: "u-a", description: "a", reason: "no-evidence" });
          model.unsupported.push({ id: "u-a", description: "b", reason: "no-evidence" });
        }),
      ),
    ).toContain("MODEL_DUPLICATE_UNSUPPORTED");

    const duplicateRecording = diagnosticsOf(
      fineModel((model) => model.source.recordings.push({ recordingId: "rec-a", durationMs: 20000 })),
    );
    expect(duplicateRecording.map((diagnostic) => diagnostic.code)).toEqual(["MODEL_DUPLICATE_RECORDING"]);
    expect(duplicateRecording[0]?.path).toBe("source.recordings[1].recordingId");
  });

  it("rejects invalid state, action, transition and effect references", () => {
    expect(codesOf(fineModel((model) => (model.initialScreen = "screen-ghost")))).toContain("MODEL_UNKNOWN_INITIAL_SCREEN");
    expect(codesOf(fineModel((model) => (model.transitions[2].from = "screen-ghost")))).toContain("MODEL_UNKNOWN_TRANSITION_SCREEN");
    expect(codesOf(fineModel((model) => (model.transitions[2].to = "screen-ghost")))).toContain("MODEL_UNKNOWN_TRANSITION_SCREEN");
    expect(codesOf(fineModel((model) => (model.transitions[2].actionId = "act-ghost")))).toContain("MODEL_UNKNOWN_TRANSITION_ACTION");
    expect(codesOf(fineModel((model) => (model.transitions[2].from = "screen-summary")))).toContain("MODEL_TRANSITION_ACTION_SCREEN");
    expect(codesOf(fineModel((model) => (model.actions[2].screenId = "screen-ghost")))).toContain("MODEL_UNKNOWN_ACTION_SCREEN");
    expect(codesOf(fineModel((model) => (model.actions[0].variable = "ghost")))).toContain("MODEL_UNKNOWN_ACTION_VARIABLE");
    expect(codesOf(fineModel((model) => (model.screens[0].elements[0].variable = "ghost")))).toContain("MODEL_UNKNOWN_ELEMENT_VARIABLE");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "ghost", expr: "1" }])))).toContain("MODEL_UNKNOWN_EFFECT_TARGET");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "payableCents", expr: "1" }])))).toContain("MODEL_UNKNOWN_EFFECT_TARGET");
  });

  it("rejects invalid initial states, variable types and assignments", () => {
    expect(codesOf(fineModel((model) => (model.variables[0].initial = "zero")))).toContain("MODEL_VARIABLE_INITIAL_TYPE");
    expect(codesOf(fineModel((model) => (model.variables[2].domain = { min: 10, max: 1 })))).toContain("MODEL_VARIABLE_DOMAIN");
    expect(codesOf(fineModel((model) => (model.variables[2].initial = -1)))).toContain("MODEL_VARIABLE_INITIAL_DOMAIN");
    expect(codesOf(fineModel((model) => (model.variables[2].initial = 100001)))).toContain("MODEL_VARIABLE_INITIAL_DOMAIN");
    expect(codesOf(fineModel((model) => (model.variables[2].domain = { allowed: [0] })))).toContain("MODEL_VARIABLE_DOMAIN");
    expect(codesOf(fineModel((model) => (model.variables[1].initial = "guest")))).toContain("MODEL_VARIABLE_INITIAL_DOMAIN");
    expect(codesOf(fineModel((model) => (model.variables[1].domain = { allowed: ["student", 3] })))).toContain("MODEL_VARIABLE_DOMAIN_TYPE");
    expect(codesOf(fineModel((model) => (model.actions[0].inputType = "string")))).toContain("MODEL_ACTION_INPUT_TYPE");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "fineCents", expr: "'free'" }])))).toContain("EXPR_TYPE_MISMATCH");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "waived", expr: "fineCents" }])))).toContain("EXPR_TYPE_MISMATCH");
    expect(codesOf(fineModel((model) => model.variables.push({ name: "baseCents", type: "number", initial: 0 })))).toContain(
      "MODEL_DERIVED_SHADOWS_VARIABLE",
    );
  });

  it("rejects malformed, ill-typed and out-of-DSL guards", () => {
    const malformed = diagnosticsOf(fineModel((model) => (model.transitions[2].guards = ["daysLate >"])));
    expect(malformed.find((diagnostic) => diagnostic.code === "EXPR_UNEXPECTED_END")).toMatchObject({
      severity: "error",
      path: "transitions[2].guards[0]",
      transitionId: "tr-calc",
    });
    expect(codesOf(fineModel((model) => (model.transitions[2].guards = ["daysLate * 2"])))).toContain("EXPR_TYPE_MISMATCH");
    expect(codesOf(fineModel((model) => (model.transitions[2].guards = ["ghost > 0"])))).toContain("EXPR_UNKNOWN_IDENTIFIER");
    expect(codesOf(fineModel((model) => (model.transitions[2].guards = ["daysLate / 0 > 1"])))).toContain("EXPR_DIVISION_BY_ZERO");
    expect(codesOf(fineModel((model) => (model.transitions[2].guards = ["daysLate && true"])))).toContain("EXPR_TYPE_MISMATCH");

    const unsupported = compiles(fineModel((model) => (model.transitions[2].guards = ["lower(cardStatus) == 'x'", "daysLate >= 0"])));
    const warnings = unsupported.diagnostics;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ severity: "warning", code: "EXPR_UNSUPPORTED_FUNCTION", path: "transitions[2].guards[0]", transitionId: "tr-calc" });
    expect(unsupported.compiled.transitions[2]?.guards[0]).toMatchObject({ unsupported: { code: "EXPR_UNSUPPORTED_FUNCTION" } });
  });

  it("rejects unsupported operators and expressions outside the DSL explicitly", () => {
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "daysLate ** 2")))).toContain("EXPR_UNEXPECTED_TOKEN");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "daysLate & 1")))).toContain("EXPR_UNEXPECTED_CHARACTER");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "lower(cardStatus)")))).toContain("EXPR_UNSUPPORTED_FUNCTION");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "null")))).toContain("EXPR_UNSUPPORTED_LITERAL");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "[1, 2]")))).toContain("EXPR_UNSUPPORTED_LITERAL");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "cardStatus.length")))).toContain("EXPR_UNSUPPORTED_MEMBER_ACCESS");
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "daysLate[0]")))).toContain("EXPR_UNSUPPORTED_INDEX_ACCESS");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "fineCents", expr: "daysLate ? 1 : 2" }])))).toContain(
      "EXPR_TYPE_MISMATCH",
    );
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "matches(cardStatus, cardStatus)")))).toContain("EXPR_PATTERN_NOT_LITERAL");
  });

  it("rejects undeclared identifiers that also exist on Object.prototype", () => {
    for (const name of ["toString", "constructor", "hasOwnProperty", "valueOf", "__proto__"]) {
      const analysis = analyzeExpression(name, {});
      expect(analysis.ok, name).toBe(false);
      if (!analysis.ok) expect(analysis.code).toBe("EXPR_UNKNOWN_IDENTIFIER");
    }

    const guard = diagnosticsOf(fineModel((model) => (model.transitions[2].guards = ["toString == toString"])));
    expect(guard.find((diagnostic) => diagnostic.code === "EXPR_UNKNOWN_IDENTIFIER")).toMatchObject({
      path: "transitions[2].guards[0]",
      transitionId: "tr-calc",
    });
    expect(codesOf(fineModel((model) => (model.derived[2].expr = "constructor")))).toContain("EXPR_UNKNOWN_IDENTIFIER");
    expect(codesOf(fineModel((model) => (model.transitions[2].effects = [{ target: "fineCents", expr: "valueOf + 1" }])))).toContain(
      "EXPR_UNKNOWN_IDENTIFIER",
    );

    const declared = compiles(
      fineModel((model) => {
        model.variables.push({ name: "__proto__", type: "number", initial: 7 });
        model.derived.push({ name: "protoNext", expr: "__proto__ + 1" });
        model.variables.push({ name: "toString", type: "string", initial: "listed" });
        model.derived.push({ name: "hasLabel", expr: "toString == 'listed'" });
      }),
    );
    expect(declared.compiled.derived.find((entry) => entry.name === "protoNext")?.type).toBe("number");
    expect(declared.compiled.derived.find((entry) => entry.name === "hasLabel")?.type).toBe("boolean");
  });

  it("requires evidence, hypotheses and reachability to stay consistent", () => {
    expect(codesOf(fineModel((model) => (model.transitions[2].evidence = null)))).toContain("MODEL_MISSING_EVIDENCE");
    expect(
      codesOf(
        fineModel((model) => {
          model.transitions[2].status = "inferred";
        }),
      ),
    ).toContain("MODEL_UNEXPECTED_EVIDENCE");
    expect(
      codesOf(
        fineModel((model) => {
          model.transitions[2].status = "inferred";
          model.transitions[2].evidence = null;
        }),
      ),
    ).toContain("MODEL_INFERRED_WITHOUT_HYPOTHESIS");
    expect(
      codesOf(
        fineModel((model) => {
          model.branchHypotheses.push({ id: "hyp-x", description: "x", expr: "daysLate > 0", status: "predicted", transitionId: "tr-calc" });
        }),
      ),
    ).toContain("MODEL_HYPOTHESIS_TRANSITION");
    expect(codesOf(fineModel((model) => (model.transitions[2].evidence.tEndMs = 999999)))).toContain("MODEL_EVIDENCE_RANGE");
    expect(codesOf(fineModel((model) => (model.transitions[2].evidence.recordingId = "rec-ghost")))).toContain("MODEL_EVIDENCE_RECORDING");
    expect(
      codesOf(
        fineModel((model) => {
          model.branchHypotheses.push({ id: "hyp-u", description: "u", expr: "daysLate +", status: "predicted" });
        }),
      ),
    ).toContain("EXPR_UNEXPECTED_END");
    expect(codesOf(fineModel((model) => model.screens.push({ id: "screen-orphan", title: "Orphan", kind: "form", elements: [] })))).toContain(
      "MODEL_UNREACHABLE_SCREEN",
    );
    expect(
      codesOf(
        fineModel((model) => model.unsupported.push({ id: "u-link", description: "link", reason: "ambiguous", relatedTransitionId: "tr-ghost" })),
      ),
    ).toContain("MODEL_UNKNOWN_UNSUPPORTED_TRANSITION");
  });
});

describe("EL-QA-03 compiler: compiled artifact contract", () => {
  it("validates compiled models that use the EL-04 expression functions against compiledModelSchema", () => {
    const result = compiles(
      fineModel((model) => {
        model.derived.push({ name: "decimalCents", expr: "cents(daysLate * 1.005)" });
        model.derived.push({ name: "roundTrip", expr: "fromCents(roundHalfUp(baseCents * 15, 100))" });
        model.derived.push({ name: "finitePayable", expr: "finite(payableCents)" });
      }),
    );
    const parsed = compiledModelSchema.safeParse(result.compiled);
    expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues[0])).toBe(true);
    expect(result.compiled.derived.map((entry) => entry.type)).toEqual([
      "number",
      "number",
      "number",
      "boolean",
      "number",
      "number",
      "boolean",
    ]);
  });

  it("validates the compiled synthetic model and rejects an artifact with an unknown function node", () => {
    const result = compiles(fineModel());
    expect(compiledModelSchema.safeParse(result.compiled).success).toBe(true);
    const mutated = JSON.parse(JSON.stringify(result.compiled));
    mutated.derived[0].ast = { kind: "call", name: "execute", args: [] };
    expect(compiledModelSchema.safeParse(mutated).success).toBe(false);
  });
});
