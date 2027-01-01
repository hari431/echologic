# EL-05 — Offline Verification Harness and Conformance Ledger

**Status: harness implemented and offline-validated on a clearly labelled reference model; one
actual Gemini-extracted model now exists (third-party tip calculator) and is scored in
`reports/tip-calculator.verify.json`. EL-03-R03 corrected step accuracy (all authored steps,
including unresolved/unmodelled failures): tip 10/34 (29.4%); recovered shopping 9/185 (4.9%).
Ledger for tip: confirmed 1 / refuted 0 / unexplored 1 / unsupported 0. No valid booking Gemini
model exists yet, so its demo-app conformance remains synthetic-reference only; see
`reports/benchmark-audit.json` and [EL-03-R03-BUDGET-QUALITY.md](EL-03-R03-BUDGET-QUALITY.md).** Phase A live extraction did not produce a valid model within the
six-request budget (see [EL-03-EXTRACTION.md](EL-03-EXTRACTION.md)), so the conformance numbers
below come from hand-authored **offline synthetic reference models**
(`fixtures/reference/*.model.json`, `geminiModel: "offline-synthetic-reference"`) and are not
reported as Gemini extraction accuracy.

## 1. What exists

| Path | Responsibility |
|---|---|
| `src/verify/harness.ts` | Compiles a behavioral model, aligns scenario steps to model actions, simulates each scenario, compares predictions with frozen ground truth, classifies transitions and scores predicted branches |
| `src/verify/lab-fixtures.ts` | Loads the frozen EL-02 scenarios/expected outcomes and the alignment profile (read-only; never modifies ground truth) |
| `fixtures/verify/alignment.json` | Deterministic action aliases and screen titles authored from the visible UI labels of the two demo apps, independent of any extracted model |
| `src/cli/verify.ts` | `npm run verify -- --model <path> --app <shopping\|booking> [--out report.json]` offline CLI |
| `tests/verify.harness.test.ts` | 8 tests covering tier separation, ledger honesty, missing/ambiguous alignment, unsupported guards, predicted branches and digest reproducibility |

## 2. Method (fixed before extraction)

- **Tiers reported separately:** `recording`, `heldout`, `unseen`, `boundary`; never merged into a
  single "accuracy".
- **Deterministic alignment:** scenario steps are mapped to model actions only when the model's
  visible label equals or contains one of the documented aliases. Multiple matches are reported as
  ambiguous; none are reported as missing. Screen titles are mapped to the app's screen/step states
  by documented title aliases. No mapping is guessed.
- **Comparison:** for each compared step, the simulator's predicted screen state, displayed message
  and (where a derived value matches the naming rule) the total value are compared with the frozen
  independent expectation. Non-answer outcomes (`guard-failed`, `unmodelled`, `unknown-action`,
  `unsupported-guard`, `non-finite`, `unsupported-value`, `step-limit`) are counted separately and
  never treated as matches.
- **Ledger:** every compiled transition ends in `confirmed`, `refuted`, `unexplored` or
  `unsupported`. A transition that ever produced a mismatched step is `refuted` even if another
  step matched, so a refuted transition is never also counted as confirmed. Predicted branches are
  scored `confirmed` / `refuted` / `unexplored` from the linked inferred transition.
- **Reproducible report:** canonical-JSON SHA-256 `reportDigest`, no timestamps, no randomness, no
  network, no API key read. Running twice with `GEMINI_API_KEY` unset produces identical reports.

## 3. Verification performed

- `npm run typecheck`, `npm run build` — clean.
- `npm test` — 226 tests pass, including the 8 harness tests:
  - recorded and held-out tiers are scored separately with explicit denominators;
  - a refuted transition is never counted as confirmed;
  - missing and ambiguous action mappings are reported instead of guessed;
  - unsupported guards are listed as `unsupported`, not confirmed;
  - an inferred branch is confirmed only when its transition matches ground truth;
  - report digest is identical across runs with the key unset and changes when the model changes.
- `node dist/cli/main.js verify --help` — CLI usage available.

## 4. What is not done

- No full conformance report over the EL-02 lab ground truth has been produced because no Gemini
  extracted model exists yet. Once EL-03 live extraction succeeds:

```bash
npm run verify -- --model fixtures/extract/shopping.model.json --app shopping --out reports/shopping.verify.json
npm run verify -- --model fixtures/extract/booking.model.json --app booking --out reports/booking.verify.json
```

- Mutation testing (EL-06) and third-party validation (EL-07) are out of scope.
- The frozen ground truth (`fixtures/lab/expected`, `fixtures/lab/frozen.json`) was not modified.


## 5. Reference-model conformance run (synthetic, not Gemini extraction)

```bash
node dist/cli/main.js verify --model fixtures/reference/shopping.model.json --app shopping --out reports/reference-shopping.verify.json
node dist/cli/main.js verify --model fixtures/reference/booking.model.json --app booking --out reports/reference-booking.verify.json
```

| App | Tier | Scenarios | Steps | Compared | Screen matched | Message matched | Value matched | Step-perfect | Flows perfect |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| shopping | recording | 6 | 39 | 39 | 39 | 39/39 | 39/39 | 39 | 6 |
| shopping | heldout | 6 | 61 | 61 | 61 | 60/61 | 49/61 | 49 | 4 |
| shopping | unseen | 4 | 42 | 42 | 42 | 42/42 | 42/42 | 42 | 4 |
| shopping | boundary | 7 | 43 | 43 | 43 | 43/43 | 43/43 | 43 | 7 |
| booking | recording | 5 | 52 | 47 | 47 | 47/47 | 47/47 | 47 | 4 |
| booking | heldout | 5 | 72 | 72 | 72 | 71/72 | 65/72 | 65 | 4 |
| booking | unseen | 4 | 41 | 41 | 39 | 37/39 | 24/39 | 24 | 1 |
| booking | boundary | 5 | 58 | 58 | 58 | 57/58 | 58/58 | 57 | 4 |

Ledgers: shopping confirmed 26 / refuted 7 / unexplored 20 / unsupported 0; booking confirmed 19 /
refuted 11 / unexplored 6 / unsupported 0. Refutations are reference-model gaps (auto coupon
withdrawal, add-on removal on service change, reset flows), not harness problems. The harness now
disambiguates repeated labels such as "Continue" by expected screen state; remaining ambiguity is
reported, never guessed. Report digests are in the two JSON files.

**Interpretation:** these results validate the verification harness, alignment, ledger honesty and
report reproducibility. They are **not** extraction-quality metrics.
