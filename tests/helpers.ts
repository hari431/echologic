import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compileModel, type CompileResult } from "../src/compiler/compile.js";
import type { CompiledModel } from "../src/model/compiled.js";
import { actionScriptSchema, type ActionScript } from "../src/simulator/script.js";

export const REPO_ROOT = process.cwd();

export function fixturePath(relativePath: string): string {
  return resolve(REPO_ROOT, "fixtures", relativePath);
}

export function fixtureJson<T = unknown>(relativePath: string): T {
  return JSON.parse(readFileSync(fixturePath(relativePath), "utf8")) as T;
}

export function fixtureScript(relativePath: string): ActionScript {
  const parsed = actionScriptSchema.safeParse(fixtureJson(relativePath));
  if (!parsed.success) throw new Error(`fixture script ${relativePath} is invalid`);
  return parsed.data;
}

/** A minimal valid model used as the base for inline unit tests. */
export function tinyModel(): any {
  return {
    schemaVersion: 1,
    source: {
      neutralLabel: "tiny-synthetic",
      modelId: "tiny-model",
      recordings: [{ recordingId: "rec-1", durationMs: 10000 }],
    },
    initialScreen: "scr-a",
    screens: [
      { id: "scr-a", title: "Screen A", kind: "form", elements: [{ id: "el-x", label: "X", kind: "number", variable: "x" }] },
      { id: "scr-b", title: "Screen B", kind: "confirm", elements: [] },
    ],
    actions: [
      { id: "act-set-x", screenId: "scr-a", kind: "input", label: "Set x", variable: "x", inputType: "number" },
      { id: "act-go", screenId: "scr-a", kind: "click", label: "Go" },
      { id: "act-back", screenId: "scr-b", kind: "back", label: "Back" },
    ],
    variables: [{ name: "x", type: "number", initial: 1 }],
    derived: [{ name: "doubled", expr: "x * 2" }],
    transitions: [
      {
        id: "tr-set-x",
        from: "scr-a",
        actionId: "act-set-x",
        guards: [],
        to: "scr-a",
        effects: [],
        message: null,
        messagePersists: true,
        evidence: { recordingId: "rec-1", tStartMs: 100, tEndMs: 200 },
        status: "observed",
      },
      {
        id: "tr-go",
        from: "scr-a",
        actionId: "act-go",
        guards: ["x > 0"],
        to: "scr-b",
        effects: [],
        message: { kind: "info", text: "Went." },
        messagePersists: false,
        evidence: { recordingId: "rec-1", tStartMs: 300, tEndMs: 400 },
        status: "observed",
      },
      {
        id: "tr-back",
        from: "scr-b",
        actionId: "act-back",
        guards: [],
        to: "scr-a",
        effects: [],
        message: null,
        messagePersists: true,
        evidence: { recordingId: "rec-1", tStartMs: 500, tEndMs: 600 },
        status: "observed",
      },
    ],
    unsupported: [],
    branchHypotheses: [],
    meta: { extractedAt: "2027-01-01T00:00:00.000Z", geminiModel: "none", promptVersion: "test-1" },
  };
}

export function buildModel(mutate?: (model: any) => void): any {
  const model = tinyModel();
  if (mutate) mutate(model);
  return model;
}

export function compileOrThrow(input: unknown): { compiled: CompiledModel; digest: string; diagnostics: any[] } {
  const result = compileModel(input);
  if (!result.ok) throw new Error(`expected the model to compile but got: ${JSON.stringify(result.diagnostics, null, 2)}`);
  return result;
}

export function compileResult(input: unknown): CompileResult {
  return compileModel(input);
}

export function script(name: string, steps: Array<{ actionId: string; value?: string | number | boolean }>): ActionScript {
  return actionScriptSchema.parse({ schemaVersion: 1, name, steps });
}
