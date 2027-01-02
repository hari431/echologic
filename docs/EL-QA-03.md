# EL-QA-03 — Compiler & Simulator Integrity

**Status: local PASS (2027-01-02; independent acceptance pending).**
Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `96ac5bd7eee0cd2a9235fc5962b79bc08bfb70ac` (`fix(EL-QA-02): stabilize extraction reliability and provider failure handling`).
Baseline validation: 399 passing tests across 32 test files.
Final validation (clean candidate checkout): **435 passing tests across 34 test files** (all 399 baseline tests plus 36 new regression tests), typecheck, build and web build pass.

Zero real Gemini requests were made; the durable budget remains `17/17` used (17 ledger records). No model,
provider, dependency, prompt, schema, oracle, scenario, historical report, UI or deployment change was made.

Pre-existing, unrelated working-tree modifications to `src/verify/contracts.ts`, `src/verify/generic.ts`
and `fixtures/verify/profiles/tip-calculator.json` were preserved untouched and excluded from this
milestone commit. Because two of those files belong to the generic verification engine and alter a
committed verification report digest, all EL-QA-03 validation was performed in an isolated clean
candidate copy of the repository in which the three unrelated files were restored to their baseline
content while the EL-QA-03 changes were applied on top; validation does not depend on them.

---

## 1. Coverage matrix

### Compiler (`src/compiler/compile.ts`, `src/model/expr/*`, `src/model/schema.ts`)

| Behaviour | Existing coverage | New EL-QA-03 coverage (`tests/compiler.qa03.test.ts`) |
|---|---|---|
| Valid application model compiles with no diagnostics | `compile.validation.test.ts`, `compiler.el04.test.ts` | Synthetic fine-notice app model compiles with zero diagnostics; typed derived list and transition order asserted |
| Missing required model fields / unknown constructs | `schema.test.ts` | Missing `messagePersists`/`meta.promptVersion`, unknown top-level key, unknown action kind, unknown variable type → located `MODEL_SCHEMA` errors with paths |
| Duplicate identifiers (screens, elements, variables, derived, actions, transitions, hypotheses, unsupported) | `compile.validation.test.ts` | All collections re-checked on the synthetic model; **duplicate recording id** regression (defect 4) |
| Invalid state, action, transition and effect references | `compile.validation.test.ts`, `compiler.el04.test.ts` | Every dangling-reference code re-asserted on the synthetic model (screen, action, action-screen mismatch, input variable, element variable, effect target including derived target) |
| Invalid initial states, variable types and assignments | `compile.validation.test.ts` | Initial type/domain bounds (min/max, allowed list), domain type mismatch, action `inputType` mismatch, effect type mismatch, derived-shadows-variable |
| Unsupported operators and expressions | `expr.parser.test.ts`, `compile.validation.test.ts` | `**`, `&`, unknown function, `null`, array literal, member and index access, non-literal `matches` pattern: all rejected as located errors; unsupported guard compiles to warning + `unsupported-guard` marker |
| Invalid guard definitions | `compile.validation.test.ts` | Malformed, non-boolean, unknown-identifier and constant-division guards; located `transitionId` and path |
| Undeclared identifiers colliding with `Object.prototype` | None | Regression for defect 1: `toString == toString` guard and bare `toString`/`constructor`/`hasOwnProperty`/`valueOf`/`__proto__` identifiers rejected with `EXPR_UNKNOWN_IDENTIFIER`; declared `__proto__`/`toString` variables compile and keep their declared types |
| Ambiguous / conflicting transitions | Partial (`simulator.test.ts` priority) | Two transitions for the same (screen, action) compile and keep declared order; duplicate transition id rejected |
| Deterministic compilation of identical inputs | `compile.validation.test.ts`, `compiler.el04.test.ts` | Synthetic model compiled twice and with reordered top-level JSON keys → identical digest and artifact; behaviour-changing guard alters the digest |
| Explicit rejection of unsupported model constructs | `schema.test.ts` | Unknown keys/kinds/versions rejected; evidence, hypothesis and reachability consistency re-asserted |
| Compiled artifact contract | `schema.test.ts` | Regression for defect 2: compiled models using `roundHalfUp`/`cents`/`fromCents`/`finite` and the frozen R08 extracted model validate against `compiledModelSchema`; mutated artifact with an unknown function node is rejected; R08 compiled digest unchanged (`b5c79678…`) |

### Simulator (`src/simulator/simulate.ts`, `src/simulator/script.ts`)

| Behaviour | Existing coverage | New EL-QA-03 coverage (`tests/simulator.qa03.test.ts`) |
|---|---|---|
| Correct initial state and variable initialization | `simulator.test.ts` (partial) | Empty script → initial screen, all variables and derived values asserted exactly |
| Valid and invalid action execution | `simulator.test.ts` | Multi-step student flow, waiver confirmation and restart; unknown action → `unknown-action`; unavailable action → `unmodelled` |
| Guard evaluation and blocked transitions | `simulator.test.ts` | First-candidate match, fall-through to second candidate, `guard-failed`, blocked input transition keeps prior state, unsupported guard stops scan, earlier-failed guard skipped |
| State updates and transition ordering | `simulator.test.ts` | Declared candidate priority on synthetic model; effects applied in order (`waived` then `fineCents`) |
| Arithmetic and numeric precision | `compiler.findings.test.ts`, `expr.evaluate.test.ts` | `cents(1.005)=101`, `roundHalfUp(1875,100)=19`, `round2(2.675)=2.68`, `fromCents(106)=1.06` through the simulator, plus 25/15% flow arithmetic |
| Null, missing and invalid values | `simulator.test.ts` (script errors) | Missing value, wrong type, unexpected value, raw `null`, invalid `maxSteps`; regression for defect 3: raw `NaN`/`±Infinity` script values rejected with `SimulationScriptError` |
| Boundary conditions | Partial | Guard boundaries 0, 30, 31 and negative input; step budget boundary |
| Division by zero and invalid numeric results | `compiler.findings.test.ts` | Runtime non-finite derived and effect → `non-finite`; `roundHalfUp(x, 0)` and mid-effect failure → `unsupported-value` |
| Repeated actions and state consistency | None | Repeated input steps, consistent final state and digests tied to inputs |
| Reset and replay behaviour | None | `act-reset` clears message and `fineCents`, returns to entry; identical replay trace digest |
| Isolation between simulation sessions | None | Two sessions on one compiled model do not affect each other; compiled model and script inputs not mutated |
| Deterministic execution of identical action sequences | `simulator.test.ts`, `compiler.el04.test.ts` | Repeated runs identical JSON and trace digest; different script changes digest, not compiled digest |
| Failed actions cannot corrupt state | Partial (non-ok step) | Guard-blocked input, non-finite effect, and partially applied effects all leave variables, screen and message unchanged |

`tests/qa03-models.ts` defines the new synthetic offline application model ("late return fine notice"):
three screens, six actions, four variables (number/string/boolean with an allowed-list domain), four
derived values, eight transitions, 25 cents per late day, a 15% student discount and a staff/student
waiver rule. It shares no identifiers, formulas or expected outputs with the tip-calculator benchmark or
the EL-01/EL-02 lab fixtures.

---

## 2. Generic runtime hardcoding audit

Inspected: `src/model/**` (schema, canonical JSON, limits, expression DSL), `src/compiler/compile.ts`,
`src/simulator/**`, and the generic verification engine `src/verify/generic.ts` / `contracts.ts`.

- **No application-specific execution logic.** No file in `src/model`, `src/compiler` or `src/simulator`
  mentions `tip`, `shopping`, `booking`, `checkout`, `parcel`, or any application variable/action name
  or fixture filename (grep audit). Behaviour is derived exclusively from the supplied model: screens,
  actions, variables, derived expressions, transitions, guards, effects and messages.
- **Language semantics and safety constants are not hardcoding.** The built-in functions (`round2`,
  `roundHalfUp`, `cents`, `fromCents`, `finite`, `len`, `matches`) and the bounds in
  `src/model/limits.ts` are generic DSL semantics and resource-safety caps; they contain no expected
  answers or application formulas.
- **Unknown applications execute through the same pipeline.** The synthetic fine-notice model compiles,
  simulates, resets, replays and produces digests with no application identifier or filename anywhere in
  the generic path.
- **Benchmark fixtures and oracles stay isolated.** `fixtures/thirdparty/tip-calculator/*`,
  `reports/el-03-*` and `fixtures/lab/*` are data; `src/verify/representative.ts` (which contains
  tip-calculator field mappings) is a benchmark-oracle helper imported only by
  `tools/thirdparty/evaluate-r09.mjs` and `tests/benchmark.integrity.test.ts`, never by the compiler,
  simulator, generic verification engine or application runtime. `src/verify/harness.ts` keeps legacy
  shopping/booking helpers that are driven by frozen lab fixtures and alignment JSON, not by model
  identifiers. `src/verify/generic.ts` is profile-driven and contains only a comment mentioning
  `tip_cents`/`tipCents` as an example of normalized identifier matching.
- **No hidden dispatch by identifier or filename** exists in `src/compiler`, `src/simulator` or
  `src/model`.

---

## 3. Confirmed defects and root causes

1. **Prototype-chain identifier resolution (compiler + simulator) — invalid models could compile to
   apparently valid artifacts.** `typeCheck` and `evaluate` read identifiers with `bindings[name]` from
   ordinary objects; `Object.prototype` members (`toString`, `constructor`, `hasOwnProperty`, `valueOf`,
   …) were therefore treated as declared bindings. A guard `toString == toString` compiled with no
   diagnostic and simulated to `ok` (firing a transition); a derived expression `toString` compiled and
   put a host function into simulation state. `bindingTypes` and the simulator environment were also
   plain objects, so a declared variable named `__proto__` could not be stored and failed to resolve.
   Root cause: property lookups traversed the prototype chain and assignment to `__proto__` was special.
2. **`compiledModelSchema` rejected compiled artifacts produced by the current compiler.** The
   `exprNodeSchema` call-name enum still listed only `round2`, `len`, `matches`, while the EL-04 DSL
   added `roundHalfUp`, `cents`, `fromCents` and `finite`. The frozen extracted R08 model (which uses
   `roundHalfUp` and `cents`) compiled to `b5c79678…` but failed `compiledModelSchema.safeParse`.
   Root cause: a duplicated, stale function-name list in `src/model/compiled.ts`.
3. **Non-finite numeric script values were accepted by `validateScript`.** `validateScript` checked only
   `typeof step.value`, so a caller that passed a script without Zod validation could inject `NaN` or
   `±Infinity`. On a model without derived values the step returned `ok` and stored `NaN` in variable
   state. Root cause: the finite-number rule from `scalarSchema` was not enforced on the simulator's
   own script contract.
4. **Duplicate recording identifiers were accepted by the compiler.** `source.recordings` duplicates
   were silently collapsed into a last-wins duration map, so evidence range validation depended on which
   duplicate won. Root cause: recording ids were never checked for uniqueness (unlike screens, actions,
   variables, transitions, hypotheses and unsupported entries).

All other checked behaviours matched their documented semantics; no change was needed.

---

## 4. Implemented fixes

- `src/model/expr/typecheck.ts`, `src/model/expr/evaluate.ts`: identifier resolution uses
  `Object.hasOwn(bindings, name)` so only declared bindings resolve.
- `src/compiler/compile.ts`: `bindingTypes` is created with `Object.create(null)` (declared `__proto__`
  works); adds `MODEL_DUPLICATE_RECORDING` located at `source.recordings[i].recordingId`.
- `src/simulator/simulate.ts`: the derived-evaluation environment uses `Object.create(null)`;
  `validateScript` rejects non-finite number values with `SimulationScriptError`.
- `src/model/compiled.ts`: `exprNodeSchema` derives its call-name enum from `FUNCTION_NAMES`.
- `tests/qa03-models.ts`, `tests/compiler.qa03.test.ts` (14 tests), `tests/simulator.qa03.test.ts`
  (22 tests): new synthetic model and regression coverage.

No model-language extension, runtime capability, dependency, schema shape or UI change was introduced.

---

## 5. Synthetic model test results

The fine-notice model passes its full compiler and simulator suite: clean compile with deterministic
digest, 25 cents/day arithmetic with 15% student discount (`daysLate=5, student → 125 / 19 / 106`),
waiver eligibility, reset, replay, session isolation, blocked/failed state preservation, explicit
non-finite and invalid-value outcomes, and rejection of the prototype-identifier and duplicate-recording
regressions.

---

## 6. Offline benchmark results

Rerun in the clean candidate checkout against the unchanged frozen R08 model and frozen scenarios:

| Check | Result |
|---|---|
| `node tools/thirdparty/verify-model.mjs --model reports/el-03-r08/tip-calculator.compact.model.json --verification-version el-verify-v2-r09` | Report identical to committed R09 report; digest `fbfa3123…`; **10/10 scenarios, 34/34 authored steps, 136/136 declared value comparisons**; ledger 9 confirmed / 0 refuted / 3 unexplored / 0 unsupported |
| `node tools/thirdparty/evaluate-r09.mjs` | Regenerated `evaluation.json` identical to committed; aggregate metrics 10/10 scenarios, 34/34 steps; **4/4 representative examples matched**; **mutation 5/6 detected (0 missed, 1 inconclusive)** from the unchanged mutation report digest `0eab3229…` |
| Compiled model digest | `b5c7967823b098b78ad513f00b79f8db9f933b7b7c24dd486aae48d9b00a7f35` (unchanged) |

Live mutation re-execution was not performed (it requires driving the live lab app and browser); the
existing mutation evidence report was verified unchanged and its totals recomputed. No compiler or
simulator defect changed these benchmark results.

---

## 7. Validation results

Clean candidate copy: baseline commit + EL-QA-03 changes only (unrelated `src/verify/contracts.ts`,
`src/verify/generic.ts`, `fixtures/verify/profiles/tip-calculator.json` restored to baseline).

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm test` | PASS — **435 tests across 34 files** (399 baseline + 36 new) |
| `npm run build` | PASS (exit 0) |
| `npm run web:build` | PASS (exit 0) |
| Focused `vitest run tests/compiler.qa03.test.ts tests/simulator.qa03.test.ts` | PASS (36 tests) |
| `node tools/thirdparty/verify-model.mjs …` | PASS — report identical to committed R09 digest |
| `node tools/thirdparty/evaluate-r09.mjs` | PASS — evaluation identical to committed |

In the primary working tree the same suite shows 434 passing and one failure in
`tests/verify.generic.test.ts` that is caused exclusively by the pre-existing unrelated working-tree
changes to the generic verification engine/profile (present before any EL-QA-03 edit and absent in the
clean candidate checkout); it is not part of or affected by this milestone.

---

## 8. Protected evidence and budget verification

SHA-256 digests verified unchanged against baseline (identical before and after):

| Artifact | SHA-256 |
|---|---|
| `reports/el-03-r08/tip-calculator.compact.model.json` | `7c5c1de6a7123c1261d133ca73b591631cd0db1f8c025da631fd996a1a2a63d4` |
| `reports/el-03-r08/application-c-compact.verify.json` | `daf35c6d92d5654243ca0a09833ec9cf6f8e26c1af54104493ac77c0cf8f47d9` |
| `reports/el-03-r09/application-c-compact.verify.json` | `8b396adf83817377a67edd6bd858caeba459cf56c243948b7614781e949784f5` |
| `reports/el-03-r09/tip-calculator.compact.mutations.json` | `ed666e7cccdf06c20ab2f7bcd1584abda9cbfc2324eff3f7e13d57917a4071ea` |
| `reports/el-03-r09/evaluation.json` | `34ac5fb39a9df4aa6e9672594ee6bd6f682ebf4d6a7da76d108ecdcedd0724a7` |
| `fixtures/thirdparty/tip-calculator/scenarios.json` | `15a760337406a3e871f1ff5dd2c76deae4f3355ce9a2f644b3ddf07e3b7f6362` |
| `fixtures/thirdparty/tip-calculator/expected.json` | `17af8eedd80de035713e644b9e572f3329812b4f688a60b5a0ccda48f86876e9` |
| `fixtures/lab/frozen.json` | `d99dfa76b6660203422b3a1fd9892953784a82fd316dc3db8093ae4c582a046a` |

- `data/generation-budget.json` SHA-256 unchanged: `a1486af2e393c54b0b4fa19513cb1bb0e7cae698a1b605a5ec6ce45c25f3edac`
  (baselineUsed 13, reserved 4 → 17/17 used).
- `data/extraction-usage.jsonl` unchanged: 17 records, SHA-256
  `64a51c9209365386154e13cc64e7bc1aad96b7f0853d405c93996767a995d423`.
- No dependencies added or changed; package manifests and lockfile untouched.

---

## 9. Remaining limitations

- Variable `domain` remains a compile-time constraint on the declared initial value only; script inputs
  are type-checked (and now finite-checked) but not range-checked (documented in EL-01).
- Non-finite intermediate values inside guard comparisons follow documented IEEE-754 semantics
  (`EXPRESSION-DSL.md §3`); explicit non-answer is produced for non-finite derived/effect values and
  invalid numeric helper arguments.
- `docs/EXPRESSION-DSL.md §5` still states the pre-EL-04 "subject longer than 256 code points never
  matches" rule, while the implemented behaviour (pinned by tests) is an explicit `ExpressionValueError`
  that surfaces as `unsupported-guard` / `unsupported-value`; documentation drift only, no runtime defect.
- Unsupported guards compile with a warning and stop the candidate scan when reached; unsupported
  expressions in derived/effects/hypotheses remain compile errors.
- Live mutation detection and browser-driven lab verification were not rerun (offline milestone);
  their committed evidence digests were verified unchanged.
- `tests/budget.durable.test.ts` is a pre-existing two-process timing-sensitive test; it passed on all
  repeated clean-checkout runs of this milestone.

## 10. Verdict

**Local PASS** — compiler and simulator integrity, generic-runtime neutrality and benchmark preservation
verified in a clean candidate checkout; independent acceptance pending.
