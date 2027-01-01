# Compiler Hardening Findings (from EL-02)

**Status:** RESOLVED in EL-04 (2027-01-01) — CH-01 and CH-02/CH-03 hardened; see
[docs/EL-04-COMPILER.md](EL-04-COMPILER.md). The EL-02 records below are kept as history.
**Source:** EL-02 demo-application work and the EL-01 handover limitations.
**Pinned by:** `tests/compiler.findings.test.ts` (records current behaviour; change these tests
only together with the hardening change).

These findings do not affect the correctness of the EL-02 demo applications: both applications
keep money in integer cents and round with explicit half-up integer arithmetic. They matter when
an extracted behavioral model (EL-03) is compiled and verified (EL-04/EL-05), because such models
will be authored in the EL-01 expression DSL using binary-double arithmetic.

---

## CH-01 — `round2` operates on IEEE-754 binary doubles, not decimal cents

**Observed (EL-01):** `round2(x)` = `sign(x) × floor(|x| × 100 + 0.5) / 100`, applied to the
binary double value.

- `round2(1.005)` → `1` (not `1.01`)
- `round2(10.075)` → `10.07` (not `10.08`)
- `round2(2.675)` → `2.68`
- `round2(42 * 0.0825)` → `3.47` while the integer-cent oracle computes `roundHalfUp(4200 * 825,
  10000) = 347` cents = `$3.47` (same here, but ties are not guaranteed to agree)
- `round2(54 * 0.0825)` → `4.46` while `roundHalfUp(5400 * 825, 10000) = 446` cents = `$4.46`

The EL-02 oracle and demo cores use integer cents with `roundHalfUp(numerator, denominator)` and
basis-point tax (`roundHalfUp(cents * 825, 10000)`), so they never depend on binary ties. A model
extracted from a recording of these apps may model prices in dollars and use `round2`, which can
disagree with the oracle at half-cent ties.

**Impact:** potential recorded/held-out mismatches that look like model errors but are really
representation errors; hard to diagnose in a ledger.

**Recommended hardening (EL-04):**

1. Add an integer or decimal-money helper to the DSL (for example `roundHalfUpInt(n, d)` or
   `cents(x)`), or define money as integer minor units in the model contract.
2. Keep `round2` for non-money values but document that money derived values should use cents.
3. Ensure the EL-03 prompt tells extraction that the demo apps use currency with two decimals and
   that threshold/total comparisons are exact at the cent.
4. Add a compile-time diagnostic when a model mixes `round2` money-derived values with exact
   cent thresholds, or make the verifier report tie-boundary mismatches separately.

---

## CH-02 — Non-finite arithmetic is representable and propagates

**Observed (EL-01):** the evaluator is total on division and modulo by zero.

- `5 / 0` → `+Infinity`, `-5 / 0` → `-Infinity`, `0 / 0` → `NaN`
- comparisons involving `NaN` are false (`(0/0) > 1` is false, `(0/0) == (0/0)` is false)
- `(5/0) > 0` is true; `(5/0) - (5/0)` is `NaN`
- canonical JSON encodes non-finite numbers as tagged strings `"NaN"`, `"Infinity"`,
  `"-Infinity"`, so digests remain stable
- values are not clamped, rejected or reported as an outcome

**Impact:** a malformed or adversarial extracted model can produce `NaN`/`Infinity` derived values
without a diagnostic. A guard such as `total > 0` silently becomes false, turning a validation
branch into a different branch instead of an explicit non-answer. A report may score that as a
model disagreement rather than flagging the model as ill-formed.

**Recommended hardening (EL-04/EL-05):**

1. Reject non-finite values at compile time when they arise from constant expressions, or add a
   total `finite(x)` guard and a documented non-answer (`unsupported-value`) when a derived value
   is non-finite.
2. Treat a non-finite derived value in the simulator as an explicit non-answer counted in the
   ledger, never as a normal numeric state.
3. Add an invariant test that every derived value in a verified trace is finite for the demo
   apps' money variables; report violations separately.
4. Consider bounded numeric literals/variables and a division/modulo-by-zero policy for the money
   DSL subset.

---

## CH-03 — Regex subset and limits are strict and sometimes silently false

**Observed (EL-01):** `matches(text, pattern)` uses a Thompson-NFA safe subset with:

- pattern source length cap 128 (`REGEX_LIMITS.maxPatternLength`), subject length cap 256
  (`REGEX_LIMITS.maxSubjectLength`), max 2048 NFA states, repeat bound 32, group depth 8;
- lookaround (`(?=`, `(?!`, `(?<=`, `(?<!`) is `unsupported`; backreferences (`\1`) are
  `unsupported`; word boundaries (`\b`, `\B`) are `unsupported`; class shorthands inside `[...]`
  are `unsupported`; lazy quantifiers are `unsupported`; unbounded quantifiers over groups with a
  quantifier or alternation are `unsupported`; repetition bounds above 32 are `unsupported`
  (`REGEX_REPEAT_BOUND`);
- a subject longer than 256 code points returns **`false` silently** from `evaluate()` (`matches`
  does not report an explicit non-answer).

**Impact:** extracted models that use ordinary JavaScript patterns for email/postcode/promo
validation may compile to `unsupported-guard` (correctly abstaining, but reducing coverage), and
any pattern applied to a long free-text field (for example a 120-character notes field is within
the 256 limit, but longer notes or pasted text) will return `false` rather than an explicit
non-answer. The way the demo apps implement validation is documented in
`docs/EL-02-DEMO-APPS.md` so EL-03 can favour supported patterns.

**Recommended hardening (EL-04/EL-05):**

1. Make an over-limit subject an explicit `unsupported-guard` (or a typed non-answer) rather than
   silently `false`, and count it in the verifier ledger.
2. Surface the exact unsupported reason for regex patterns as a located compiler diagnostic so
   the extraction repair pass can rewrite `\b`, lookahead or class shorthands.
3. Provide a small allowlist of pre-validated patterns for common validation shapes (email,
   digits-length, promo code) in the extraction prompt/schema helper.
4. Keep the no-backtracking NFA guarantee; do not relax it to Node's native regex engine.

---

## Tracking

| Id | Area | Status | Owner milestone |
|---|---|---|---|
| CH-01 | Numeric precision / `round2` | Resolved (EL-04): `cents`, `fromCents`, `roundHalfUp` exact money helpers | EL-04 |
| CH-02 | Non-finite arithmetic | Resolved (EL-04): compile-time rejection + explicit `non-finite` outcome + `finite()` | EL-04 |
| CH-03 | Regex subset and limits | Resolved (EL-04): explicit `REGEX_SUBJECT_LIMIT` value error → `unsupported-guard` | EL-04 |
