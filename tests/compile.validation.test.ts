import { describe, expect, it } from "vitest";
import { compileModel, compileValidatedModel, type CompileDiagnostic } from "../src/compiler/compile.js";
import { buildModel, compileOrThrow } from "./helpers.js";

function errors(mutate: (model: any) => void): CompileDiagnostic[] {
  const result = compileModel(buildModel(mutate));
  expect(result.ok, "the model should be rejected").toBe(false);
  return result.ok ? [] : result.diagnostics.filter((d) => d.severity === "error");
}

function accepted(mutate: (model: any) => void): CompileDiagnostic[] {
  const result = compileModel(buildModel(mutate));
  expect(result.ok, "the model should compile").toBe(true);
  return result.ok ? result.diagnostics : [];
}

function codes(mutate: (model: any) => void): string[] {
  return errors(mutate).map((d) => d.code);
}

describe("compiler: structural and semantic validation", () => {
  it("compiles the minimal model with no diagnostics", () => {
    const { compiled, digest, diagnostics } = compileOrThrow(buildModel());
    expect(diagnostics).toEqual([]);
    expect(compiled.schemaVersion).toBe(1);
    expect(compiled.compiledFrom.sourceModelDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(compiled.derived[0]?.ast.kind).toBe("binary");
  });

  it("rejects schema-invalid documents with a located MODEL_SCHEMA diagnostic", () => {
    const result = compileModel({ ...buildModel(), schemaVersion: 99 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe("MODEL_SCHEMA");
    expect(result.diagnostics[0]?.path).toBe("schemaVersion");
  });

  it("checks screen references", () => {
    expect(codes((m) => (m.initialScreen = "scr-missing"))).toContain("MODEL_UNKNOWN_INITIAL_SCREEN");
    expect(codes((m) => m.screens.push({ ...m.screens[0] }))).toContain("MODEL_DUPLICATE_SCREEN");
    expect(codes((m) => m.screens[0].elements.push({ ...m.screens[0].elements[0] }))).toContain("MODEL_DUPLICATE_ELEMENT");
    expect(codes((m) => (m.screens[0].elements[0].variable = "nope"))).toContain("MODEL_UNKNOWN_ELEMENT_VARIABLE");
  });

  it("checks variables and their domains", () => {
    expect(codes((m) => m.variables.push({ ...m.variables[0] }))).toContain("MODEL_DUPLICATE_VARIABLE");
    expect(codes((m) => (m.variables[0].initial = "one"))).toContain("MODEL_VARIABLE_INITIAL_TYPE");
    expect(codes((m) => (m.variables[0].domain = { min: 5, max: 1 }))).toContain("MODEL_VARIABLE_DOMAIN");
    expect(codes((m) => (m.variables[0].domain = { min: 10 }))).toContain("MODEL_VARIABLE_INITIAL_DOMAIN");
    expect(codes((m) => (m.variables[0].domain = { allowed: ["a"] }))).toContain("MODEL_VARIABLE_DOMAIN");
    expect(
      accepted((m) => {
        m.variables.push({ name: "code", type: "string", initial: "A", domain: { allowed: ["A", "B"] } });
      }),
    ).toEqual([]);
    expect(
      codes((m) => {
        m.variables.push({ name: "code", type: "string", initial: "C", domain: { allowed: ["A", "B"] } });
      }),
    ).toContain("MODEL_VARIABLE_INITIAL_DOMAIN");
    expect(
      codes((m) => {
        m.variables.push({ name: "code", type: "string", initial: "A", domain: { allowed: ["A", 2] } });
      }),
    ).toContain("MODEL_VARIABLE_DOMAIN_TYPE");
  });

  it("checks derived declarations and expressions", () => {
    expect(codes((m) => m.derived.push({ name: "x", expr: "1" }))).toContain("MODEL_DERIVED_SHADOWS_VARIABLE");
    expect(codes((m) => m.derived.push({ name: "doubled", expr: "1" }))).toContain("MODEL_DUPLICATE_DERIVED");
    expect(codes((m) => (m.derived[0].expr = "y * 2"))).toContain("EXPR_UNKNOWN_IDENTIFIER");
    expect(codes((m) => (m.derived[0].expr = "lower(x)"))).toContain("EXPR_UNSUPPORTED_FUNCTION");
    expect(codes((m) => (m.derived[0].expr = "x *"))).toContain("EXPR_UNEXPECTED_END");
  });

  it("checks actions", () => {
    expect(codes((m) => m.actions.push({ ...m.actions[1] }))).toContain("MODEL_DUPLICATE_ACTION");
    expect(codes((m) => (m.actions[1].screenId = "scr-missing"))).toContain("MODEL_UNKNOWN_ACTION_SCREEN");
    expect(codes((m) => (m.actions[0].variable = "nope"))).toContain("MODEL_UNKNOWN_ACTION_VARIABLE");
    expect(codes((m) => (m.actions[0].inputType = "string"))).toContain("MODEL_ACTION_INPUT_TYPE");
  });

  it("checks transition references", () => {
    expect(codes((m) => m.transitions.push({ ...m.transitions[1] }))).toContain("MODEL_DUPLICATE_TRANSITION");
    expect(codes((m) => (m.transitions[1].from = "scr-missing"))).toContain("MODEL_UNKNOWN_TRANSITION_SCREEN");
    expect(codes((m) => (m.transitions[1].to = "scr-missing"))).toContain("MODEL_UNKNOWN_TRANSITION_SCREEN");
    expect(codes((m) => (m.transitions[1].actionId = "act-missing"))).toContain("MODEL_UNKNOWN_TRANSITION_ACTION");
    expect(codes((m) => (m.transitions[1].from = "scr-b"))).toContain("MODEL_TRANSITION_ACTION_SCREEN");
  });

  it("checks evidence against recordings and status", () => {
    expect(codes((m) => (m.transitions[0].evidence = null))).toContain("MODEL_MISSING_EVIDENCE");
    expect(
      codes((m) => {
        m.transitions[0].status = "inferred";
      }),
    ).toContain("MODEL_UNEXPECTED_EVIDENCE");
    expect(codes((m) => (m.transitions[0].evidence.recordingId = "rec-missing"))).toContain("MODEL_EVIDENCE_RECORDING");
    expect(codes((m) => (m.transitions[0].evidence.tEndMs = 100))).toContain("MODEL_EVIDENCE_RANGE");
    expect(codes((m) => (m.transitions[0].evidence.tEndMs = 999_999))).toContain("MODEL_EVIDENCE_RANGE");
  });

  it("requires every inferred transition to be backed by a branch hypothesis", () => {
    const mutate = (m: any): void => {
      m.transitions[1].status = "inferred";
      m.transitions[1].evidence = null;
    };
    expect(codes(mutate)).toContain("MODEL_INFERRED_WITHOUT_HYPOTHESIS");

    const withHypothesis = (m: any): void => {
      mutate(m);
      m.branchHypotheses.push({ id: "hyp-go", description: "Go is accepted above zero", expr: "x > 5", status: "predicted", transitionId: "tr-go" });
    };
    expect(accepted(withHypothesis)).toEqual([]);
    const compiled = compileModel(buildModel(withHypothesis));
    expect(compiled.ok).toBe(true);

    expect(
      codes((m) => {
        m.branchHypotheses.push({ id: "hyp-x", description: "refers to an unknown transition", expr: "x > 5", status: "predicted", transitionId: "tr-missing" });
      }),
    ).toContain("MODEL_HYPOTHESIS_TRANSITION");
    expect(
      codes((m) => {
        m.branchHypotheses.push({ id: "hyp-x", description: "refers to an observed transition", expr: "x > 5", status: "predicted", transitionId: "tr-go" });
      }),
    ).toContain("MODEL_HYPOTHESIS_TRANSITION");
    expect(
      codes((m) => {
        m.branchHypotheses.push({ id: "hyp-a", description: "a", expr: "x > 5", status: "predicted" });
        m.branchHypotheses.push({ id: "hyp-a", description: "b", expr: "x > 6", status: "predicted" });
      }),
    ).toContain("MODEL_DUPLICATE_HYPOTHESIS");
    expect(codes((m) => m.branchHypotheses.push({ id: "hyp-t", description: "bad expr", expr: "x +", status: "predicted" }))).toContain("EXPR_UNEXPECTED_END");
    expect(codes((m) => m.branchHypotheses.push({ id: "hyp-u", description: "unsupported", expr: "contains(x, 1)", status: "predicted" }))).toContain(
      "EXPR_UNSUPPORTED_FUNCTION",
    );
  });

  it("checks effects", () => {
    expect(codes((m) => (m.transitions[1].effects = [{ target: "nope", expr: "1" }]))).toContain("MODEL_UNKNOWN_EFFECT_TARGET");
    expect(codes((m) => (m.transitions[1].effects = [{ target: "doubled", expr: "1" }]))).toContain("MODEL_UNKNOWN_EFFECT_TARGET");
    expect(codes((m) => (m.transitions[1].effects = [{ target: "x", expr: "'text'" }]))).toContain("EXPR_TYPE_MISMATCH");
    expect(codes((m) => (m.transitions[1].effects = [{ target: "x", expr: "x +" }]))).toContain("EXPR_UNEXPECTED_END");
  });

  it("checks unsupported declarations", () => {
    expect(
      codes((m) => {
        m.unsupported.push({ id: "u1", description: "a", reason: "no-evidence" });
        m.unsupported.push({ id: "u1", description: "b", reason: "no-evidence" });
      }),
    ).toContain("MODEL_DUPLICATE_UNSUPPORTED");
    expect(codes((m) => m.unsupported.push({ id: "u2", description: "a", reason: "no-evidence", relatedTransitionId: "tr-missing" }))).toContain(
      "MODEL_UNKNOWN_UNSUPPORTED_TRANSITION",
    );
    expect(accepted((m) => m.unsupported.push({ id: "u3", description: "a", reason: "no-evidence", relatedTransitionId: "tr-go" }))).toEqual([]);
  });

  it("rejects malformed guards with a located diagnostic and never evaluates them", () => {
    const diagnostics = errors((m) => {
      m.transitions[1].guards = ["x >"];
    });
    const guardError = diagnostics.find((d) => d.code === "EXPR_UNEXPECTED_END");
    expect(guardError).toBeDefined();
    expect(guardError?.path).toBe("transitions[1].guards[0]");
    expect(guardError?.transitionId).toBe("tr-go");
    expect(guardError?.message).toContain("malformed guard");
  });

  it("rejects guards that are not boolean or reference undeclared variables", () => {
    expect(codes((m) => (m.transitions[1].guards = ["x * 2"]))).toContain("EXPR_TYPE_MISMATCH");
    expect(codes((m) => (m.transitions[1].guards = ["y > 0"]))).toContain("EXPR_UNKNOWN_IDENTIFIER");
  });

  it("compiles valid-but-unsupported guards to unsupported-guard with a warning", () => {
    const result = compileModel(
      buildModel((m) => {
        m.transitions[1].guards = ["lower(x) == 'a'"];
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const guard = result.compiled.transitions[1]?.guards[0] as any;
    expect(guard.unsupported.code).toBe("EXPR_UNSUPPORTED_FUNCTION");
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.severity).toBe("warning");
    expect(result.diagnostics[0]?.code).toBe("EXPR_UNSUPPORTED_FUNCTION");
    expect(result.diagnostics[0]?.transitionId).toBe("tr-go");
    expect(typeof result.digest).toBe("string");
  });

  it("produces a stable digest for the same JSON and a different digest after any change", () => {
    const a = compileModel(buildModel());
    const b = compileModel(buildModel());
    const c = compileModel(
      buildModel((m) => {
        m.transitions[1].guards = ["x >= 0"];
      }),
    );
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(a.digest).toBe(b.digest);
    expect(a.digest).not.toBe(c.digest);
    expect(a.compiled.compiledFrom.sourceModelDigest).not.toBe(c.compiled.compiledFrom.sourceModelDigest);
  });

  it("keeps compilation independent of object key order", () => {
    const reordered = buildModel();
    const shuffled = {
      meta: reordered.meta,
      branchHypotheses: reordered.branchHypotheses,
      unsupported: reordered.unsupported,
      transitions: reordered.transitions,
      derived: reordered.derived,
      variables: reordered.variables,
      actions: reordered.actions,
      screens: reordered.screens,
      initialScreen: reordered.initialScreen,
      source: reordered.source,
      schemaVersion: reordered.schemaVersion,
    };
    const a = compileModel(reordered);
    const b = compileModel(shuffled);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.digest).toBe(b.digest);
  });

  it("compiles a model that was already validated", () => {
    const result = compileValidatedModel(buildModel() as never);
    expect(result.ok).toBe(true);
  });
});
