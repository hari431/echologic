import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compileModel, type CompileDiagnostic } from "../compiler/compile.js";
import type { CompiledModel } from "../model/compiled.js";
import { actionScriptSchema, type ActionScript } from "../simulator/script.js";
import { simulate, SimulationScriptError, type SimulationResult } from "../simulator/simulate.js";

const DEFAULT_MODEL = "fixtures/synthetic/booking/model.json";
const DEFAULT_SCRIPT = "fixtures/synthetic/booking/script.json";

const USAGE = `EchoLogic EL-01 — deterministic model core CLI

Usage:
  node dist/cli/main.js demo [--model <path>] [--script <path>]
      Compile and simulate the same model and script twice, then report both trace digests
      and whether they are identical. Defaults to the booking synthetic fixture.

  node dist/cli/main.js compile --model <path> [--json]
      Validate, compile and print the compiled model digest.

  node dist/cli/main.js simulate --model <path> --script <path> [--max-steps <n>] [--json]
      Simulate one script and print the trace and its digest.
`;

class CliError extends Error {}

type ParsedArgs = { command: string; values: Map<string, string>; flags: Set<string> };

const VALUE_FLAGS = new Set(["model", "script", "max-steps"]);
const BOOLEAN_FLAGS = new Set(["json", "help"]);

function parseArgs(argv: string[]): ParsedArgs {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (BOOLEAN_FLAGS.has(name)) {
        flags.add(name);
        continue;
      }
      if (!VALUE_FLAGS.has(name)) throw new CliError(`unknown option --${name}`);
      const value = argv[index + 1];
      if (value === undefined) throw new CliError(`option --${name} needs a value`);
      values.set(name, value);
      index += 1;
      continue;
    }
    positional.push(arg);
  }
  return { command: positional[0] ?? "", values, flags };
}

function readJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(resolve(path), "utf8");
  } catch {
    throw new CliError(`cannot read ${path}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new CliError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
}

function formatDiagnostics(diagnostics: CompileDiagnostic[]): string {
  return diagnostics
    .map((d) => `  ${d.severity.toUpperCase()} ${d.code} at ${d.path}: ${d.message}`)
    .join("\n");
}

function compileFile(path: string): { compiled: CompiledModel; digest: string; diagnostics: CompileDiagnostic[] } {
  const result = compileModel(readJson(path));
  if (!result.ok) throw new CliError(`model rejected:\n${formatDiagnostics(result.diagnostics)}`);
  return { compiled: result.compiled, digest: result.digest, diagnostics: result.diagnostics };
}

function loadScript(path: string): ActionScript {
  const parsed = actionScriptSchema.safeParse(readJson(path));
  if (!parsed.success) {
    throw new CliError(`script rejected: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
  }
  return parsed.data;
}

function describeResult(result: SimulationResult): string {
  const lines: string[] = [];
  for (const step of result.steps) {
    const message = step.message === null ? "" : ` message=${JSON.stringify(step.message)}`;
    const transition = step.transitionId === null ? "" : ` [${step.transitionId}]`;
    lines.push(`  ${String(step.index + 1).padStart(2)}. ${step.actionId} -> ${step.outcome}${transition} screen=${step.toScreen}${message}`);
  }
  return lines.join("\n");
}

function runOne(modelPath: string, scriptPath: string, maxSteps?: number): { result: SimulationResult; digest: string } {
  const { compiled, digest } = compileFile(modelPath);
  const script = loadScript(scriptPath);
  const result = simulate(compiled, script, maxSteps === undefined ? {} : { maxSteps });
  return { result, digest };
}

function commandDemo(args: ParsedArgs): number {
  const modelPath = args.values.get("model") ?? DEFAULT_MODEL;
  const scriptPath = args.values.get("script") ?? DEFAULT_SCRIPT;
  const first = runOne(modelPath, scriptPath);
  const second = runOne(modelPath, scriptPath);
  const identical = first.digest === second.digest && first.result.traceDigest === second.result.traceDigest && JSON.stringify(first.result) === JSON.stringify(second.result);

  console.log("EchoLogic EL-01 — deterministic execution demo");
  console.log(`model:  ${modelPath} (${first.result.modelId})`);
  console.log(`script: ${scriptPath}`);
  console.log(`compiled model digest: ${first.digest}`);
  console.log(`run 1 trace digest:    ${first.result.traceDigest}`);
  console.log(`run 2 trace digest:    ${second.result.traceDigest}`);
  console.log(`identical:             ${identical}`);
  console.log(`outcome:               ${first.result.outcome}`);
  console.log(`final state:           screen=${first.result.finalState.screen} message=${JSON.stringify(first.result.finalState.message)}`);
  console.log(describeResult(first.result));
  if (args.flags.has("json")) console.log(JSON.stringify(first.result, null, 2));
  return identical ? 0 : 1;
}

function commandCompile(args: ParsedArgs): number {
  const modelPath = args.values.get("model");
  if (modelPath === undefined) throw new CliError("compile needs --model <path>");
  const { compiled, digest, diagnostics } = compileFile(modelPath);
  console.log(`model:  ${compiled.compiledFrom.modelId} (schemaVersion ${compiled.schemaVersion})`);
  console.log(`source digest: ${compiled.compiledFrom.sourceModelDigest}`);
  console.log(`compiled digest: ${digest}`);
  console.log(`transitions: ${compiled.transitions.length}, derived: ${compiled.derived.length}, hypotheses: ${compiled.branchHypotheses.length}`);
  if (diagnostics.length > 0) console.log(`diagnostics:\n${formatDiagnostics(diagnostics)}`);
  if (args.flags.has("json")) console.log(JSON.stringify(compiled, null, 2));
  return 0;
}

function commandSimulate(args: ParsedArgs): number {
  const modelPath = args.values.get("model");
  const scriptPath = args.values.get("script");
  if (modelPath === undefined || scriptPath === undefined) throw new CliError("simulate needs --model <path> and --script <path>");
  const maxStepsText = args.values.get("max-steps");
  const maxSteps = maxStepsText === undefined ? undefined : Number.parseInt(maxStepsText, 10);
  if (maxSteps !== undefined && (!Number.isInteger(maxSteps) || maxSteps < 1)) throw new CliError("--max-steps must be a positive integer");
  const { result, digest } = runOne(modelPath, scriptPath, maxSteps);
  console.log(`compiled model digest: ${digest}`);
  console.log(`outcome: ${result.outcome}`);
  console.log(describeResult(result));
  console.log(`trace digest: ${result.traceDigest}`);
  if (args.flags.has("json")) console.log(JSON.stringify(result, null, 2));
  return 0;
}

export function main(argv: string[]): number {
  try {
    const args = parseArgs(argv);
    if (args.flags.has("help") || args.command === "" || args.command === "help") {
      console.log(USAGE);
      return 0;
    }
    switch (args.command) {
      case "demo":
        return commandDemo(args);
      case "compile":
        return commandCompile(args);
      case "simulate":
        return commandSimulate(args);
      default:
        throw new CliError(`unknown command "${args.command}"`);
    }
  } catch (error) {
    if (error instanceof CliError || error instanceof SimulationScriptError) {
      console.error(`error: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

