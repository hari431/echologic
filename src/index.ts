export { compileDigest, compileModel, compileValidatedModel, type CompileDiagnostic, type CompileResult } from "./compiler/compile.js";
export { BEHAVIORAL_MODEL_SCHEMA_VERSION, behavioralModelSchema, type BehavioralModel } from "./model/schema.js";
export { COMPILED_MODEL_SCHEMA_VERSION, compiledModelSchema, type CompiledModel } from "./model/compiled.js";
export {
  analyzeExpression,
  compileSafeRegex,
  decimalToCents,
  evaluate,
  parseExpression,
  round2,
  roundHalfUp,
  testSafeRegex,
} from "./model/expr/index.js";
export { canonicalJson, digestOf, sha256Hex } from "./model/canonical.js";
export { actionScriptSchema, simulate, OUTCOMES } from "./simulator/index.js";
export type { ActionScript, Outcome, SimulationResult, TraceStep } from "./simulator/index.js";
