# EL-05 — Offline Verification Harness and Conformance Ledger

**Status: harness implemented and offline-validated; full conformance metrics await an extracted
model.** EL-03 live extraction is blocked by the missing `GEMINI_API_KEY`, so no model extracted
from video exists yet. The harness is complete, tested against deliberately valid and broken models,
and ready to score an extracted artifact with no additional Gemini call.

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
