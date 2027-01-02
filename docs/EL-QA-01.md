# EL-QA-01 — Benchmark Integrity Closure

**Status: PASS (2027-01-02).** Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `7b0f3f39e02d8ae151da941ae7b4238d2391bd7f` (`fix(EL-03-R09): independent verification fidelity`).
Final commit: the bounded `fix(EL-QA-01): close benchmark reporting integrity defect` commit directly on top of
the baseline (its SHA is reported in the handover message; a file cannot contain the hash of the commit that adds it).

Zero Gemini generation requests were made. The durable budget remains `17/17` used (17 ledger records;
`data/generation-budget.json` unchanged). No model, oracle, scenario, verifier, mutation, historical report or
schema was modified.

---

## 1. Root cause

`tools/thirdparty/evaluate-r09.mjs` generated `representativeDerivedRuns` from four **handwritten** action
scripts that were only loosely related to the frozen scenarios in
`fixtures/thirdparty/tip-calculator/scenarios.json`. Each run was then compared against
`expected.json` at a hard-coded step index:

| Case | Handwritten script | Frozen scenario step used as oracle | Result |
|---|---|---|---|
| `tp-rec-02` | `setBill 90`, `clickSplit` at index 1 | `setBill 80`, `setTip 20` (index 1) | simulated bill 90/tip 15 compared against bill 80/tip 20 → false mismatch |
| `tp-held-04` | `setBill 64.5`, `setTip 12.5` at index 1 | `setBill 40`, `clickPreset 15` (index 1) | simulated bill 64.5 compared against bill 40/15 → false mismatch |

The aggregate benchmark metrics were produced by the verification engine and were not affected; only the
supplementary representative report was internally inconsistent. The two failures were reporting defects,
not model or oracle failures.

## 2. Exact fix

- Added `src/verify/representative.ts` (`buildRepresentativeRuns`):
  - Resolves each representative case from the frozen scenario tier, validates scenario/expected step counts
    and the requested step index, and rejects scenario-step mismatches instead of comparing unrelated states.
  - Maps every frozen action step to a compiled model action deterministically through the declarative
    profile aliases and normalized visible labels; unresolved or ambiguous actions throw.
  - Coerces frozen numeric string values to the action's declared input type, simulates the actual frozen
    action prefix up to the requested step, and compares the resulting trace step with the frozen expected
    state at the same step index.
  - Compares **all** expected summary fields (`tipCents`, `totalCents`, `perPersonCents`, `bill`,
    `tipPercent`, `people`, `splitting`) with explicit units (`cents`, `base`, `count`, `boolean`).
    `perPersonCents: null` when not splitting is reported as `not-applicable` (`comparable: false`,
    `matched: null`) rather than being silently claimed as matched. Missing expected fields, missing actual
    fields, non-integer cents values, unmapped expected fields and value mismatches are reported explicitly
    with a non-matched status.
  - Includes provenance for each run: frozen action sequence with resolved action IDs, trace digest, outcome,
    predicted message/values/derived and expected message/summary.
- `tools/thirdparty/evaluate-r09.mjs` now calls `buildRepresentativeRuns` with four frozen cases
  (`tp-rec-01` step 0, `tp-rec-02` step 3, `tp-rec-03` step 4, `tp-held-04` step 2), removing the duplicate
  handwritten scripts and the old tip/total-only comparison.
- Regenerated only `reports/el-03-r09/evaluation.json`; all aggregate metrics, provenance digests and
  non-representative fields are byte-for-byte unchanged. Only `representativeDerivedRuns` changed.

## 3. Evidence before / after

### Defective cases

| Case | Before | After |
|---|---|---|
| `tp-rec-02` | simulated bill 90/tip 15 → tip 1350, total 10350, vs expected 1600/9600 → `matched: false` | frozen sequence `setBill 80 → setTip 20 → split → +` at step 3 → tip 1600, total 9600, per-person 3200, bill 80, tip 20, people 3, splitting true → **all fields matched** |
| `tp-held-04` | simulated bill 64.5/tip 12.5 → tip 806, total 7256, vs expected 600/4600 → `matched: false` | frozen sequence `setBill 40 → preset 15 → setTip 12.5` at step 2 → tip 500, total 4500, bill 40, tip 12.5, people 2, splitting false → **all comparable fields matched** |

The other two representative cases (`tp-rec-01`, `tp-rec-03`) remain matched and now also derive their
action sequences and full-field checks from the frozen scenarios. All four cases report
`status: "matched"`, `allComparableMatched: true`, `outcome: "ok"`.

### Aggregate metrics (unchanged)

- Full-scenario accuracy `10/10` (1.0)
- All-authored-step accuracy `34/34` (1.0)
- Compared-step accuracy `34/34` (1.0)
- Comparison coverage `34/34` (1.0)
- Values `136/136` (`correct: 136`, `incorrect/unsupported/unavailable: 0`)
- Held-out `4/4` scenarios, `16/16` steps, `64/64` values
- Action recovery `9/9` keys, `11/11` valid actions, precision/recall 1.0
- Mutation detection `5/6`, `0` missed, `1` inconclusive (0.8333)

## 4. Preserved artifact digests

Verified unchanged against baseline `7b0f3f3` (SHA-256):

| Artifact | SHA-256 |
|---|---|
| `reports/el-03-r08/tip-calculator.compact.model.json` | `7c5c1de6a7123c1261d133ca73b591631cd0db1f8c025da631fd996a1a2a63d4` |
| `reports/el-03-r08/application-c-compact.verify.json` | `daf35c6d92d5654243ca0a09833ec9cf6f8e26c1af54104493ac77c0cf8f47d9` |
| `reports/el-03-r09/application-c-compact.verify.json` | `8b396adf83817377a67edd6bd858caeba459cf56c243948b7614781e949784f5` |
| `reports/el-03-r09/tip-calculator.compact.mutations.json` | `ed666e7cccdf06c20ab2f7bcd1584abda9cbfc2324eff3f7e13d57917a4071ea` |
| `fixtures/thirdparty/tip-calculator/scenarios.json` | `15a760337406a3e871f1ff5dd2c76deae4f3355ce9a2f644b3ddf07e3b7f6362` |
| `fixtures/thirdparty/tip-calculator/expected.json` | `17af8eedd80de035713e644b9e572f3329812b4f688a60b5a0ccda48f86876e9` |
| `data/generation-budget.json` | `a1486af2e393c54b0b4fa19513cb1bb0e7cae698a1b605a5ec6ce45c25f3edac` |

Evaluation report provenance fields (model compiled digest `b5c79678…`, R08 report digest `d6d11faa…`,
R09 report digest `fbfa3123…`, mutation digest `0eab3229…`) are unchanged.

Deterministic regeneration: `reports/el-03-r09/evaluation.json` produced the identical SHA-256
`be1c46158ce15a520b01a210226cb404afbc3819e3932da2b5a87d409a7dbd24` across three consecutive offline
executions.

## 5. Validation

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm test` | PASS — 383 tests (31 files), including 6 new EL-QA-01 regressions |
| `npm run build` | PASS (exit 0) |
| `npm run web:build` | PASS (exit 0) |
| `npx vitest run tests/benchmark.integrity.test.ts` | PASS — 6 tests |
| `node tools/thirdparty/evaluate-r09.mjs` ×3 | PASS — identical output SHA-256 |
| Protected artifact hashes | PASS — unchanged vs baseline |
| `git status` review | Only intended files changed; no evidence/budget/dependency/security edits |

Focused regressions in `tests/benchmark.integrity.test.ts` cover:
- the corrected `tp-rec-02` and `tp-held-04` frozen cases with exact action sequences, values, units and full
  field checks;
- the unaffected correct representative examples;
- tampered expected values (explicit mismatch) and missing expected fields (`missing-expected`);
- scenario-step mismatches (step-count mismatch, out-of-range index, missing scenario);
- deterministic repeated construction and equality with the committed `reports/el-03-r09/evaluation.json`.

## 6. Files changed

- `src/verify/representative.ts` (new) — frozen-scenario representative run builder and field checker.
- `tools/thirdparty/evaluate-r09.mjs` — uses the derived representative runs; removes handwritten scripts.
- `reports/el-03-r09/evaluation.json` — regenerated `representativeDerivedRuns` only.
- `tests/benchmark.integrity.test.ts` (new) — focused EL-QA-01 regression tests.
- `docs/EL-QA-01.md` (new) — this closure record.
- `docs/ROADMAP.md` — EL-QA-01 status only.

## 7. Remaining issues and limitations

- Aggregate benchmark metrics and independent oracle evidence were already correct; this closure addresses the
  supplementary representative report only.
- Representative runs are supplied with comparison metadata (`perPersonCents: null` reported as
  `not-applicable` rather than matched); the primary verifier's comparison scope remains the four profile
  comparisons.
- Independent acceptance by a different agent is still required; this record does not claim independent
  sign-off.
- EL-QA-02 and all other milestones were not started.

## 8. Verdict

**PASS** — reporting mismatch corrected, all representative comparisons traceable to frozen evidence,
protected oracle/model evidence preserved, aggregates unchanged and reproducible, focused and full tests pass,
zero Gemini requests, budget unchanged. Independent review pending.
