# EL-QA-01 — Benchmark Integrity Closure

**Status: PASS (provisional on independent review; 2027-01-02).** Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `7b0f3f39e02d8ae151da941ae7b4238d2391bd7f` (`fix(EL-03-R09): independent verification fidelity`).
Reporting-defect correction committed earlier as `aab46bc fix(EL-QA-01): close benchmark reporting integrity defect` (representative-run binding fix + regression tests). This follow-up closure completes the remaining QA-01 scope on top of the preserved working tree.

Zero Gemini generation requests were made. The durable budget remains `17/17` used (17 ledger records; `data/generation-budget.json` unchanged). No model, oracle, frozen scenario/expected evidence, R08/R09 historical report, or deployed artifact was modified.

---

## 1. Original reporting defect (already corrected, preserved)

`tools/thirdparty/evaluate-r09.mjs` generated `representativeDerivedRuns` from handwritten action scripts that were only loosely related to frozen scenarios, then compared them against hard-coded expected step indices. Two cases were internally inconsistent:

| Case | Defect | Corrected result |
|---|---|---|
| `tp-rec-02` step 3 | simulated `setBill 90, clickSplit` but compared to `tp-rec-02` step 1 (bill 80 / tip 20) | derived from actual frozen sequence `setBill 80 -> setTip 20 -> toggleSplit -> clickPlus`; all comparable fields matched |
| `tp-held-04` step 2 | simulated `setBill 64.5, setTip 12.5` (no split/5 people) but compared to `tp-held-04` step 1 (bill 40 / preset 15) | derived from actual frozen sequence `setBill 40 -> clickPreset 15 -> setTip 12.5`; all comparable fields matched |

Fix (committed in `aab46bc`): `src/verify/representative.ts` derives representative runs from actual frozen scenario IDs/step indices through declarative profile aliases, simulates the real action prefix, compares all expected summary fields with explicit units, and reports null/not-applicable fields as `not-applicable` (not silently matched). `tools/thirdparty/evaluate-r09.mjs` uses this builder. Regression coverage lives in `tests/benchmark.integrity.test.ts`. `reports/el-03-r09/evaluation.json` was regenerated for `representativeDerivedRuns` only; aggregate metrics/provenance digests were unchanged.

## 2. Extended verification coverage (this follow-up)

The canonical R09 profile (`fixtures/verify/profiles/tip-calculator.json`, 4 comparisons: `tipCents`, `totalCents`, `bill`, `tipPercent`) is **retained unchanged** as the canonical R09 comparison surface.

A separate declarative profile was added: `fixtures/verify/profiles/tip-calculator-full.json` (`profileId: tip-calculator-full`). It keeps the same action aliases / screen titles / value binding and adds:

| Comparison | Expected path | Model source | Unit handling |
|---|---|---|---|
| `tipCents` | `summary.tipCents` | derived `tipCents` | cents |
| `totalCents` | `summary.totalCents` | derived `totalCents` | cents |
| `perPersonCents` | `summary.perPersonCents` | derived `perPersonCents` | cents; `expectedNullAs: 0` (explicit, configured) |
| `bill` | `summary.bill` | value `billAmount` | exact (base number) |
| `tipPercent` | `summary.tipPercent` | value `tipPercent` | exact (base number) |
| `people` | `summary.people` | value `numPeople` | exact |
| `splitting` | `summary.splitting` | value `isSplit` | exact |

Generic engine support (no app-specific hardcoding): `src/verify/contracts.ts` adds optional `expectedNullAs` to comparison schema; `src/verify/generic.ts` applies it only when the expected value is `null` and the field is explicitly configured. Null is **not** globally treated as zero/missing-equal; unmapped nulls remain skipped as before. Regression: `tests/verify.generic.test.ts` ("applies explicit expectedNullAs mappings without globally treating null as zero") proves mapped-null checks/matches, unmapped-null skips (0 checked), and wrong-sentinel mismatch.

## 3. Reproducible extended verification evidence

Generated from current source (not the earlier non-reproducible scratch report):

`node tools/thirdparty/verify-model.mjs --model reports/el-03-r08/tip-calculator.compact.model.json --out reports/el-qa-01/application-c-compact.verify.full.json --profile tip-calculator-full --verification-version el-verify-v2-qa01-full`

Result (`reports/el-qa-01/application-c-compact.verify.full.json`):

- overall: **10/10 scenarios, 34/34 steps, 238/238 values matched** (screen 34/34, message 34/34, stepPerfect 34/34)
- tiers: recording 3/11/77/77, heldout 4/16/112/112, boundary 3/7/49/49, unseen 0/0/0/0
- alignment: resolved 34, missing 0, ambiguous 0, valueMappingMissing 0, valueMappingAmbiguous 0
- ledger: confirmed 9, refuted 0, unexplored 3, unsupported 0
- digests: compiled `b5c7967823b098b78ad513f00b79f8db9f933b7b7c24dd486aae48d9b00a7f35`, sourceModel `45f14e602df572c8551bdbaff4aced1845a3f1d998e5fa8257b8ce42578299d4`, report `67e72c90297a62bb02c99e1f72eac82060097ce18c78ff36d49f719288648027`

This is **provisional** evidence (reproducible from source + passing regression) pending independent review. It does not change the canonical R09 136/136 declared-comparison result.

## 4. TP-06 / min-people probe (inconclusive)

Attempted supplemental live probe (Playwright, local `file://` `thirdparty/tip-calculator/index.html`, no Gemini calls, no deployment): `reports/el-qa-01/probe-minus.mjs`. The probe command **timed out at the 30s tool limit** and produced no JSON evidence artifact; it was **not retried** per owner decision.

Known discrepancy (from source inspection / prior observed behavior, not a new live measurement): the live tip calculator clamps people to a minimum of 2 and disables minus at 2; normal UI cannot reach `people == 1`. The R08 compact model contains `hyp_min_people` / `trans_people_minus_guarded` with guard `num_people <= 1` (predicted no-op at <=1). This means the exact `people==1` guarded state is not directly exercisable via the normal UI path, and the model/UI minimum boundary is not identical.

Disposition (owner decision): **predicted branch remains unconfirmed; TP-06 remains inconclusive.** The extracted R08 model was **not** modified to force agreement. No claim of confirmation is made.

## 5. Preserved artifact digests

Unchanged protected artifacts (R08 model/oracle/reports, frozen oracle, budget): see baseline/commit `aab46bc` record; this follow-up did not modify `reports/el-03-r08/*`, `reports/el-03-r09/*` historical report contents, `fixtures/thirdparty/tip-calculator/*`, or `data/generation-budget.json`.

## 6. Files changed (QA-01 closure set)

- `src/verify/contracts.ts` — generic optional `expectedNullAs` comparison field.
- `src/verify/generic.ts` — explicit null-to-configured-sentinel handling (no global null==0).
- `tests/verify.generic.test.ts` — regression for explicit null mapping.
- `fixtures/verify/profiles/tip-calculator-full.json` — separate full declarative profile (canonical R09 profile unchanged).
- `reports/el-qa-01/application-c-compact.verify.full.json` — reproducible extended verification evidence.
- `reports/el-qa-01/probe-minus.mjs` — probe script (timeout; no JSON result artifact).
- `docs/EL-QA-01.md` — this record.

Historical QA-01 files already on `main` (preserved): `src/verify/representative.ts`, `tools/thirdparty/evaluate-r09.mjs`, `tests/benchmark.integrity.test.ts`, `reports/el-03-r09/evaluation.json`.

## 7. Validation

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npx vitest run tests/verify.generic.test.ts tests/benchmark.integrity.test.ts` | PASS (23 tests) |
| `npm run build` | PASS |
| `node tools/thirdparty/verify-model.mjs --model reports/el-03-r08/tip-calculator.compact.model.json --out reports/el-qa-01/application-c-compact.verify.full.json --profile tip-calculator-full --verification-version el-verify-v2-qa01-full` | PASS (238/238, 34/34, 10/10, resolved 34 / missing 0) |
| Full `npm test` | **PASS (471 tests, 37 files)** |
| `npm run web:build` | **PASS** |

## 8. Remaining limitations / verdict

- **PASS (provisional)** for QA-01 code/evidence scope: representative binding defect corrected and regression-covered; canonical R09 surface preserved; full-profile coverage added separately with generic explicit null handling; extended 238/238 report is reproducible from current source.
- **TP-06 remains inconclusive / `hyp_min_people` unconfirmed**. Live probe timed out (30s) and was not retried; no live JSON probe artifact. Minimum-people discrepancy documented (UI min 2 / minus disabled at 2 vs model guard <=1); model not modified.
- Independent acceptance by a different agent is still required.
