# EL-01 — Deterministic Model Core

**Status:** complete. No Gemini call, no API key, no network at any point.
**Repository:** `C:\Muni\echologic` · branch `main` · baseline `764456d`
**Scope delivered:** the versioned model contract, the expression language, the deterministic
compiler and the pure simulator, proven on two synthetic fixtures with a CLI.
**Out of scope and not started:** Gemini extraction (EL-03), demo applications (EL-02), the
verification harness (EL-05), mutation testing (EL-06), the Laboratory UI (EL-08).

---

## 1. What exists now

| Path | Responsibility |
|---|---|
| `src/model/schema.ts` | Zod `BehavioralModel` contract (schemaVersion 1) and its TypeScript types |
| `src/model/compiled.ts` | `CompiledModel` contract (schemaVersion 1) with typed ASTs and the Zod schema for it |
| `src/model/canonical.ts` | Canonical JSON and SHA-256 helpers used by every digest |
| `src/model/limits.ts` | All static bounds (expressions, regex, model sizes, simulation steps) |
| `src/model/expr/tokenizer.ts` | Tokenizer with position tracking and length/escape bounds |
| `src/model/expr/parser.ts` | Recursive-descent parser producing a finite AST; no `eval`, no codegen |
| `src/model/expr/typecheck.ts` | Static type checker and `matches` pattern validation |
| `src/model/expr/evaluate.ts` | Total evaluator (`round2`, `len`, `matches`, ternary, arithmetic, booleans) |
| `src/model/expr/safe-regex.ts` | Safe regex subset compiled to a Thompson NFA; no backtracking |
| `src/compiler/compile.ts` | Schema + semantic validation, expression compilation, located diagnostics, compiled digest |
| `src/simulator/simulate.ts` | Pure simulator, trace, closed outcome set, trace digest |
| `src/simulator/script.ts` | Action script contract (schemaVersion 1) |
| `src/cli/run.ts`, `src/cli/main.ts` | Offline CLI: `demo`, `compile`, `simulate` |
| `fixtures/synthetic/booking/` | Booking-wizard model, script, hand-authored expected trace |
| `fixtures/synthetic/checkout/` | Checkout model, script, hand-authored expected trace |
| `docs/EXPRESSION-DSL.md` | Normative DSL semantics (grammar, types, rounding, regex subset, limits) |
| `tests/` | 10 suites, 111 tests |

## 2. BehavioralModel (schemaVersion 1)

```ts
type BehavioralModel = {
  schemaVersion: 1
  source: { neutralLabel: string; modelId: string; recordings: { recordingId: string; durationMs: number }[] }
  initialScreen: string
  screens: { id: string; title: string; kind: 'form' | 'review' | 'confirm'; elements: Element[] }[]
  actions: Action[]          // click | back | input | select; input/select name the variable they write
  variables: { name; type: 'number' | 'string' | 'boolean'; initial; domain?: { min?, max?, allowed? } }[]
  derived: { name; expr: string }[]
  transitions: {
    id; from; actionId; guards: string[]; to; effects: { target; expr }[];
    message: { kind; text } | null; messagePersists: boolean;
    evidence: { recordingId; tStartMs; tEndMs } | null; status: 'observed' | 'inferred'
  }[]
  unsupported: { id; description; reason: 'no-evidence' | 'ambiguous' | 'out-of-dsl'; relatedTransitionId? }[]
  branchHypotheses: { id; description; expr; status: 'predicted'; transitionId? }[]
  meta: { extractedAt; geminiModel; promptVersion }
}
```

Two additions to the EL-00 sketch are explicit, not implicit: `initialScreen` names the entry screen,
and an `input`/`select` action carries `variable` + `inputType` so a typed input is attributable to
exactly one variable. Both are additive and documented here; `schemaVersion` remains 1.

### 2.1 Semantic validation (the compiler rejects, never repairs)

| Group | Rules |
|---|---|
| Screens | unique ids, unique element ids per screen, `initialScreen` exists, element `variable` refers to a declared variable or derived value |
| Variables | unique names, `initial` matches the declared type, `min ≤ max`, numeric domain holds `initial`, `allowed` values match the type and include `initial` |
| Derived | unique names, must not shadow a variable, expression parses, type-checks and is supported; may reference earlier derived values only |
| Actions | unique ids, `screenId` exists, input/select `variable` exists and its type equals `inputType` |
| Transitions | unique ids, `from`/`to` screens exist, `actionId` exists and `action.screenId === from`, effect targets are declared variables (not derived), effect expression type equals the target type |
| Evidence | `observed` requires evidence and `inferred` forbids it; evidence must cite a declared recording with `0 ≤ tStartMs < tEndMs ≤ durationMs` |
| Hypotheses | unique ids, boolean-parsable and supported expression, `transitionId` (when present) must name an **inferred** transition; every inferred transition must be referenced by at least one hypothesis |
| Unsupported | unique ids, `relatedTransitionId` (when present) must exist |
| Guards | every guard parses and type-checks as boolean; malformed → error, unsupported → warning + `unsupported-guard` marker |

Diagnostics are located (`path`, optional `transitionId`) and carry a stable code (`MODEL_*`,
`EXPR_*`, `REGEX_*`).

### 2.2 CompiledModel (schemaVersion 1)

`compileModel(json)` returns `{ ok: true, compiled, digest, diagnostics }` or
`{ ok: false, diagnostics }`. The compiled model is immutable plain data: every expression is a
typed AST, every reference is resolved, and the same JSON always compiles to the same digest
(`SHA-256` of the canonical JSON, keys sorted, no whitespace). `compiledFrom.sourceModelDigest`
anchors the digest to the source model so a report cannot silently refer to a different model.

## 3. Simulator semantics

State: `{ screen, message: Message | null, variables }`. Derived values are recomputed from the
current variables after every change; they are never stored as mutable state.

For each script step:

1. **Step budget.** If the step index reaches `maxSteps` (default 1000) the run stops with
   `step-limit` and a final trace step is appended.
2. **Action lookup.** An action id the model does not declare → `unknown-action`.
3. **Candidates.** Transitions with `from === current screen` and `actionId === step.actionId`, in
   **declared array order**. No candidates → `unmodelled`.
4. **Input.** `input`/`select` actions write the script value into their declared variable
   (type-checked; a wrong or missing value is a script error, never an outcome).
5. **Guards.** Candidates are tried in order; guards of one candidate are a conjunction evaluated
   left to right. A guard that is `unsupported-guard` stops the scan: the step is
   `unsupported-guard`, because priority order makes "skip it" an invented behaviour. A candidate
   whose earlier guard already failed is skipped even if a later guard is unsupported. If no
   candidate fires → `guard-failed`.
6. **Fire.** Effects apply in declared order, each evaluated against the variables and derived
   values as they stand at that moment. Then the screen becomes `to`.
7. **Message persistence** (explicit in both directions):

   | `message` | `messagePersists` | displayed this step | carried into the next step |
   |---|---|---|---|
   | `X` | `true` | `X` | `X` |
   | `X` | `false` | `X` | `null` |
   | `null` | `true` | previous message | previous message |
   | `null` | `false` | `null` | `null` |

   A transition never clears a message implicitly; clearing is the explicit
   `message: null, messagePersists: false`.

Closed outcome set: `ok`, `guard-failed`, `unmodelled`, `unknown-action`, `unsupported-guard`,
`step-limit`. Each trace step records the outcome, transition id, from/to screen, displayed message,
the state carried forward, all variable values and all derived values; the run records the first
non-`ok` outcome. `traceDigest = SHA-256(canonicalJson(steps))`.

Purity: `src/model`, `src/compiler` and `src/simulator` import no filesystem, network, clock, timer
or random source and never use `eval`, `new Function`, dynamic `import` or `require`. A test scans
those directories and fails on any of them (`tests/purity.test.ts`).

## 4. CLI

```
npm run build
npm run demo                     # booking fixture, compiled and simulated twice, digests compared
node dist/cli/main.js simulate --model <path> --script <path> [--max-steps n] [--json]
node dist/cli/main.js compile  --model <path> [--json]
node dist/cli/main.js demo --model <path> --script <path>
```

`demo` compiles and simulates the same inputs in two independent passes and prints both trace
digests plus `identical: true|false`; it exits non-zero if they differ.

## 5. Fixtures

| Fixture | Model | Script | Demonstrates |
|---|---|---|---|
| `fixtures/synthetic/booking` | `synthetic-booking-v1` | 13 steps | validation guard with an error message, priority order, persistence (`messagePersists: true` carries a stale promo error through typing), an **inferred** branch (`tr-review-group`) backed by the `hyp-group-discount` hypothesis, `round2` on fees and discount |
| `fixtures/synthetic/checkout` | `synthetic-checkout-v1` | 13 steps | quantity and coupon `matches` guards, minimum-order guard with persistence and explicit clear, express shipping, and one guard outside the DSL (`tr-coupon-format`, lookahead) that compiles to `unsupported-guard` |

Both `expected.json` files are hand-authored from the model definition (screen, transition, message,
state message, every variable and every derived value per step) and include the golden trace digest.
They were written independently of simulator output and the simulator was checked against them.

## 6. Tests performed

- `npm run typecheck` (`tsc -p tsconfig.json`, strict, no `any` escape hatches in src) — clean.
- `npm run build` (`tsc -p tsconfig.build.json`) — clean.
- `npm test` (vitest) — **111 tests in 10 files, all passing**:
  - `expr.parser.test.ts` — precedence, associativity, conditionals, calls, malformed codes with
    positions, unsupported classification, length/depth bounds, injection attempts are syntax errors.
  - `expr.typecheck.test.ts` — explicit typing, unknown identifiers, every mismatch class,
    non-literal `matches` pattern, malformed vs unsupported regex pattern.
  - `expr.evaluate.test.ts` — arithmetic, short-circuit, division by zero, `round2` boundary table,
    `len` code points, `matches`, subject-length bound.
  - `expr.regex.test.ts` — supported subset, unanchored search, catastrophic shapes refused,
    lookaround/backreferences refused, malformed patterns, pattern length, linear-time check.
  - `schema.test.ts` — version literal, unknown keys rejected, identifiers, action discriminants,
    explicit `messagePersists`, non-finite numbers, collection bounds.
  - `compile.validation.test.ts` — one test per diagnostic code and group, located malformed guard,
    unsupported guard warning, digest stability and key-order independence.
  - `simulator.test.ts` — the closed outcome set (including `unknown-action`, `guard-failed`,
    `unmodelled`, `unsupported-guard`, `step-limit`), priority order, guard conjunction, the four
    message-persistence cases, effect ordering, untouched state on non-ok, script contract errors,
    digest stability, no input mutation, empty script.
  - `fixtures.test.ts` — both fixtures compile with only the expected warnings, match the
    hand-authored traces step for step, reproduce the golden digest twice.
  - `purity.test.ts` — source scan for forbidden constructs and dependencies.
  - `cli.test.ts` — `demo` twice with identical digests, `simulate`, `--max-steps`, `compile`,
    error exits.
- `npm run demo` — booking fixture: identical trace digest (`2dce5300…`) across two runs; checkout
  fixture: identical digest (`7cbc47c6…`).
- `GEMINI_API_KEY` was never read; `@google/genai` is not a dependency.

## 7. Dependencies and licences

| Package | Version (pinned) | Licence | Used for |
|---|---|---|---|
| `zod` | 4.6.7 | MIT | contract validation |
| `typescript` | 5.9.3 | Apache-2.0 | build/typecheck (dev) |
| `vitest` | 5.1.2 | MIT | tests (dev) |
| `@types/node` | 26.6.12 | MIT | Node typings (dev) |

`package-lock.json` is committed. There is no runtime dependency other than `zod`.

## 8. Known limitations

- **`round2` operates on binary doubles.** `round2(1.005)` is `1`, not `1.01`; see
  `docs/EXPRESSION-DSL.md §4`. Decimal-string arithmetic is not implemented.
- **Non-finite numbers are representable.** `x / 0` yields `Infinity`/`NaN`, propagate as IEEE
  values and are encoded as tagged strings in canonical JSON. They are not clamped or rejected.
- **The regex subset is deliberately small.** No lookaround, backreferences, word boundaries or
  lazy quantifiers; unbounded quantifiers over groups that contain a quantifier or alternation are
  refused. Subjects above 256 code points never match.
- **Variable `domain` is a compile-time constraint on the declared initial value only.** Script
  inputs are type-checked but not range-checked, so out-of-range inputs can reach guards (which is
  how the fixture exercises its validation messages).
- **Input actions need an explicit transition.** Typing a value is modelled as a transition
  (`guards: [], to: <same screen>`); without one the step is `unmodelled`.
- **No cycle or per-step guard-evaluation bound beyond the step budget.** The script is finite and
  each step evaluates at most the declared transitions for that (screen, action) pair.
- **This is EL-01 scope only.** No extraction, demo apps, oracle, verifier, mutation runner or UI.

## 9. Handover

- Branch `main`, single commit on top of `764456d`; `npm test` and `npm run build` pass on a clean
  checkout after `npm ci`.
- EL-02 and later milestones are not started. EL-04 inherits `compileModel` and the EL-01 parser:
  it extends model-level linking and diagnostics without re-implementing the expression language.
