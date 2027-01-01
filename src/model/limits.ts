/** Static bounds applied to expressions, regular expressions, models and simulation runs. */
export const MODEL_LIMITS = {
  maxScreens: 64,
  maxElementsPerScreen: 64,
  maxActions: 256,
  maxVariables: 64,
  maxDerived: 128,
  maxTransitions: 1024,
  maxGuardsPerTransition: 16,
  maxEffectsPerTransition: 32,
  maxRecordings: 8,
  maxUnsupported: 64,
  maxHypotheses: 32,
  maxTextLength: 500,
  maxRecordingDurationMs: 3 * 60 * 1000,
} as const;

/** Bounds applied while parsing and type-checking one expression. */
export const EXPRESSION_LIMITS = {
  maxSourceLength: 512,
  maxTokens: 256,
  maxDepth: 32,
  maxNodes: 512,
  maxStringLiteralLength: 200,
  maxBindingNameLength: 48,
} as const;

/** Bounds applied to the safe regular-expression subset used by `matches`. */
export const REGEX_LIMITS = {
  maxPatternLength: 128,
  maxSubjectLength: 256,
  maxStates: 2048,
  maxRepeatBound: 32,
  maxGroupDepth: 8,
} as const;

/** Bounds applied to one simulation run. */
export const SIMULATION_LIMITS = {
  maxSteps: 1000,
} as const;
