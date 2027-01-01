# EL-04 — Compiler Integration and Hardening

**Status: COMPLETE (offline compiler hardening and live-artifact compile).** EL-03-R02 validated the
compiler against an actual Gemini-extracted tip-calculator model (`fixtures/thirdparty/tip-calculator/extracted.model.json`),
which validates, compiles with stable digest `8af99a5156b904dbbd7f765ed5def63badd1db26766f9b1be67cc5d802105cca`
and reproduces offline with the API key unset. Compilation and simulation remain verified offline
with the synthetic fixtures and hardened unit models.
**Repository:** `C:\Muni\echologic` · branch `main`

The EL-01 compiler (`src/compiler/compile.ts`) and expression language (`src/model/expr`) are reused,
not rewritten. EL-04 adds model-level validation, reachability, located diagnostics, the CH-01/02/03
hardening and deterministic digest reproducibility.

## 1. Model validation and linking (added to the existing compiler)

| Diagnostic code | Severity | Meaning |
|---|---|---|
| `MODEL_UNREACHABLE_SCREEN` | error | a screen cannot be reached from `initialScreen` over declared transitions |
| `MODEL_UNREACHABLE_TRANSITION` | error | a transition starts on an unreachable screen (located at `transitions[i].from`, carries `transitionId`) |
| `EXPR_DIVISION_BY_ZERO` | error | `/` or `%` with a constant-zero divisor |
| `EXPR_NON_FINITE_CONSTANT` | error | a whole expression whose constant value is NaN/±Infinity |
| `EXPR_UNSUPPORTED_FUNCTION` / `REGEX_*` | warning | guard parses but is outside the DSL → `unsupported-guard` marker |
| existing `MODEL_*` / `EXPR_*` codes | error/warning | preserved unchanged |

Every diagnostic carries `severity`, `code`, `message`, `path` and, for transition diagnostics,
`transitionId`. Declared references (screens, actions, variables, derived values, recordings,
hypotheses, unsupported links) were already validated by EL-01 and remain enforced.

## 2. CH-01 — deterministic monetary precision

- The DSL gains `cents(x)` (exact decimal conversion of a monetary amount to integer cents using the
  shortest round-trip decimal string, half-up / ties away from zero), `fromCents(c)` (integer cents
  to major units) and `roundHalfUp(n, d)` (integer half-up division matching the EL-02 oracle).
- `cents(1.005) = 101`, `cents(10.075) = 1008`, `cents(2.675) = 268`,
  `roundHalfUp(5400 * 825, 10000) = 446` — identical to the independent oracle.
- `round2` is unchanged for non-money values and its binary-double boundary cases remain documented
  and pinned; the extraction prompt instructs money to be modelled in cents.
- Money models compile and simulate deterministically (see `tests/compiler.el04.test.ts`).

## 3. CH-02 — non-finite arithmetic is an explicit non-answer

- Compile time: constant division/modulo by zero and constant non-finite expressions are rejected
  with located errors.
- Run time: `finite(x)` is added to the DSL; a derived or effect value that evaluates to
  NaN/±Infinity produces the new closed outcome **`non-finite`** and leaves state unchanged. It is
  never reported as a successful transition.
- `OUTCOMES` is now `ok`, `guard-failed`, `unmodelled`, `unknown-action`, `unsupported-guard`,
  `non-finite`, `unsupported-value`, `step-limit`.

## 4. CH-03 — regex resource limits are not silently false

- `matches()` now raises `ExpressionValueError(REGEX_SUBJECT_LIMIT)` when the subject exceeds 256
  code points. In a guard the simulator reports `unsupported-guard`; the previous silent `false`
  behaviour is gone.
- Unsupported regex syntax (lookaround, backreference, repeat bound, etc.) still compiles to a
  located warning with its exact `REGEX_*` code and an `unsupported-guard` marker.
- The extraction prompt lists validated regex shapes (email, postcode, 10-digit phone, promo code).
- The Thompson-NFA no-backtracking guarantee is unchanged.

## 5. CLI and UI diagnostics

- `compile --model <path>` prints each diagnostic with severity, code, path and transition id;
  `simulate` prints the outcome per step including the new non-answers.
- The EL-03 UI renders diagnostics (severity, code, path, message) and the compiled digest for
  every extraction response; the extractor runs Zod + semantic compile before accepting a model.

## 6. Verification

- `npm run typecheck`, `npm run build` — clean.
- `npm test` — **226 tests pass**, including:
  - `tests/compiler.el04.test.ts` (10 tests): reachability, dangling references, valid/malformed/
    unsupported/broken models, deterministic compile + simulation digests with `GEMINI_API_KEY`
    unset.
  - `tests/compiler.findings.test.ts` (11 tests): CH-01 money helpers against oracle values, CH-02
    compile-time + runtime non-finite outcomes, CH-03 explicit regex value errors, unsupported guard
    warnings.
  - `tests/expr.evaluate.test.ts`: updated subject bound test plus new helper evaluations.
  - `tests/fixtures.test.ts`: both synthetic fixtures still compile with the same warnings and
    reproduce the golden trace digests (`booking` unchanged).
- `npm run demo` — identical trace digests across two runs and identical to the EL-01 golden digest.
- Extraction pipeline tests confirm a model that compiles is accepted, and a model that fails
  validation triggers one repair pass with located diagnostics.

## 7. Known limitations

- Compile-time non-finite detection is constant-based; input-dependent non-finite values are caught
  by the simulator's explicit outcome (by design).
- `EXPR_NON_FINITE_CONSTANT` and `EXPR_DIVISION_BY_ZERO` can both be reported for the same constant
  expression; both are located.
- Compilation of an actual Gemini extraction artifact remains untested until EL-03 live extraction
  succeeds (no extraction artifact exists yet).
- EL-01 documents variable `domain` as a compile-time constraint on `initial` only; unchanged.
