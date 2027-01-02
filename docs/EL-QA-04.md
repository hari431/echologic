# EL-QA-04 — Verification & Mutation Integrity

**Status: local PASS (2027-01-02; independent acceptance pending).**
Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `d3d6cdbbde4b50eb6513cd48f8153576f359478b` (`docs(EL-QA-03): normalize roadmap line endings`).
Baseline validation: 435 passing tests across 34 test files.
Final validation (isolated clean candidate checkout): **458 passing tests across 36 test files**
(all 435 baseline tests plus 23 new regression tests), typecheck, build and web build pass.

Zero real Gemini requests were made; the durable budget remains `17/17` used (17 ledger records).
No model, provider, dependency, prompt, schema, oracle, frozen scenario, historical report, UI or
deployment change was made.

The primary working tree retained pre-existing unrelated modifications to
`src/verify/contracts.ts` and `src/verify/generic.ts` (and untracked
`fixtures/verify/profiles/tip-calculator-full.json` / `reports/el-qa-01/`). They were preserved
untouched and excluded from the milestone commit. All implementation and validation were performed
in an isolated clean checkout of the baseline commit so they do not depend on those modifications.

---

## 1. Verification coverage matrix

| Behaviour to verify | Existing coverage | EL-QA-04 coverage (`tests/verify.qa04.test.ts`) |
|---|---|---|
| Correct reconstructed behaviour matches | `verify.generic.test.ts`, `verify.harness.test.ts` | Synthetic fine-notice model matches all screens, messages, variables, derived values and declared comparisons with zero refutations |
| Incorrect reconstructed behaviour produces explicit mismatches | Partial | Wrong arithmetic, wrong transition target, wrong guard, missing state update and wrong initial value each produce explicit refutations / non-answers and zero perfect scenarios |
| Missing expected values are not successful comparisons | None | Missing expected scenario/step/field never produces a perfect scenario; missing comparison value is counted as `valueMappingMissing` |
| Missing actual values handled accurately | Partial | Missing model binding or missing variable/derived value is reported as a mapping miss, never as a match (also retained in existing tests) |
| Incorrect scenario/step mappings cannot produce false PASS | None | Ambiguous and unknown action mappings stop comparison and cannot produce a perfect scenario; step-count mismatches are explicit refutations |
| Numeric units and precision consistent | Partial (normalized binding tests) | Base-to-base `compareAs: cents` no longer converts one base value as cents; base↔cents conversions still match |
| Null and not-applicable values distinguished from missing values | Representative-only | Explicit `null` expected value is skipped as not-applicable (not counted as missing); missing expected value increments `valueMappingMissing` and fails step perfection |
| Unsupported actions reported explicitly | Partial | Unknown action → alignment `missing`, `comparedSteps = 0`, no perfect scenario; unsupported guard → ledger `unsupported` + non-answer count |
| Failed simulations cannot be successful verification | Partial | Guard failure produces `guard-failed` non-answer and zero perfect step/scenario; ledger not confirmed |
| Empty verification evidence cannot produce misleading perfect scores | None | All-empty evidence produces zero counts and no confirmations; unverified transitions remain `unexplored` |
| Duplicate scenarios/steps cannot inflate coverage | Bundle parser only | Duplicate scenario ids (same or cross tier) and duplicate expected ids are rejected by the engine |
| Repeated verification deterministic | `verify.harness.test.ts` | Identical report JSON and digest across repeated synthetic verifications |
| Aggregate metrics reflect individual outcomes | Partial | Per-tier metrics are asserted to sum exactly to overall metrics |
| Held-out evidence not treated as recording evidence | None | Held-out expected state for a recording scenario is not used; recording scenario scores zero |

Additional synthetic negative-case coverage in `tests/mutation.qa04.test.ts` (6 tests):

- Correct model versus deliberately incorrect models (arithmetic, transition target, guard, state
  update, initial value) using independent hand-authored expected outcomes.
- Mutation status classifier covers `detected`, `missed`, `inconclusive` and `invalid`.
- Invalid/non-applicable one-line mutations (not found, ambiguous, unchanged) are rejected without
  modifying the source text.
- Detection-score denominator includes every mutation (including inconclusive/invalid).
- Tip mutation specification is validated as six single-occurrence genuine changes.
- Historical mutation results re-classify consistently with the shared rules.

All synthetic models/tests are separate from the frozen third-party benchmark and lab fixtures.

---

## 2. Evidence independence assessment

- **Expected outcomes are independent evidence.** `verifyWithProfile` only compares simulator
  predictions against supplied expected-state records; it never generates expected answers from the
  model. No expected data was changed in this milestone.
- **Tiers remain separate.** Recording, held-out, boundary and unseen scenario/expected sets are
  indexed per tier; a held-out expected state is never used to score a recording scenario (regression
  test added). Unexplored transitions remain in `unexplored`; predicted branches are only `confirmed`
  when the linked transition matches independent expected state.
- **Missing evidence cannot raise confidence.** Missing expected scenarios/steps, missing expected
  comparison values, missing actual bindings and ambiguous mappings never increment matched/perfect
  counters.
- **No application-specific logic in the generic engine.** The only changes to `src/verify/generic.ts`
  are unit/evidence integrity rules; no demo identifiers, formulas or expected values were added.
  The existing source-scan test (`verify.generic.test.ts`) continues to pass.
- **Mutation evidence remains separated.** Historical reports under `reports/el-03-*` and
  `reports/mutations.verify.json` were not modified. Fresh findings are stored under
  `reports/el-qa-04/`. Mutants are applied to temporary copies under `reports/.tip-mutant-work` and
  `reports/.mutant-work`, which are removed after each run; original application files and models are
  never written.

---

## 3. Confirmed defects and root causes

1. **Same-unit base comparisons could false-match through cents conversion.**
   `compareValues` fell through to `decimalToCents(actual) === expected` when both declared units
   were `base`. A reconstructed value of `5` (base) matched an expected `500` (base) under
   `compareAs: "cents"` (and `4` matched `400`). Root cause: the fallback always treated the expected
   side as cents instead of comparing equal units consistently.
2. **Expected evidence longer than the scenario could still score a perfect scenario.**
   Extra expected steps beyond the simulated prefix were silently ignored, so a scenario with three
   steps and four expected states reported `stepPerfectScenarios = 1` with no refutation. Root cause:
   the engine only iterated simulated trace steps and never compared scenario/expected step counts.
3. **Duplicate scenario or expected identifiers inflated coverage.**
   Passing the same scenario twice (within a tier or across tiers) double-counted scenarios, steps,
   comparisons and perfect scenarios; duplicate expected entries silently collapsed last-wins. Root
   cause: uniqueness was enforced only by the bundle parser, not by the exported generic engine.
4. **Missing expected values were indistinguishable from not-applicable nulls.**
   Both `undefined` and `null` expected comparison values were skipped without recording a missing
   mapping, hiding incomplete evidence. Root cause: a single early `continue` handled both cases.
5. **Lab mutation detection score excluded inconclusive/invalid cases from the denominator.**
   `tools/lab/mutate.mjs` computed `detected / (detected + missed)`, contradicting its own
   methodology and the documented all-mutations denominator. Root cause: a denominator that filtered
   out inconclusive results.
6. **Tip mutation harness failed to resolve people-count actions.**
   `tools/thirdparty/mutate-tip.mjs` resolved `setBill`, `setTip`, `clickPreset` and `clickSplit`
   only, so probes containing `clickPeoplePlus` / `clickPeopleMinus` / `setPeople` were reported as
   "model has no action for every probe step". This is why TP-06 was historically marked
   `inconclusive`. Root cause: the scenario-action resolver was incomplete and out of sync with the
   declarative profile.
7. **Invalid/non-executable mutations aborted or were not classified.**
   Mutation scripts threw on a missing or non-unique `find` string instead of reporting an invalid
   mutation, and the shared classification/score logic did not exist. Root cause: mutation
   applicability checks were inline and unshared.
8. **Lab mutation reports were not byte-reproducible.**
   `tools/lab/mutate.mjs` stored full multi-line Playwright timeout call logs in
   `liveFailureSamples`, so identical runs produced different report digests when a browser action
   timed out. Root cause: unbounded browser error text was copied into the deterministic report.
   The sample is now normalised to the first line; two consecutive runs produce the same digest.

**Documentation drift (documentation-only):** `docs/EXPRESSION-DSL.md` stated that a `matches()`
subject longer than 256 code points returns `false`. The implemented and tested behaviour is an
explicit `ExpressionValueError` (`REGEX_SUBJECT_LIMIT`) that the simulator surfaces as
`unsupported-guard` / `unsupported-value`. The intended behaviour is unambiguous and pinned by
`tests/expr.evaluate.test.ts`, so the documentation was corrected without runtime changes.

---

## 4. Implemented fixes

- `src/verify/generic.ts`
  - Consistent same-unit numeric comparison (base↔base rounded at two decimals; cents conversions
    only when a unit is actually cents); no implicit cents assumption for unknown units.
  - Explicit `scenario-steps` refutation and non-perfect scenario when expected and scenario step
    counts differ.
  - Engine-level rejection of duplicate scenario and expected ids across/within tiers.
  - Missing expected comparison values increment `valueMappingMissing` and fail step perfection;
    explicit `null` remains not-applicable and is skipped.
- `src/verify/mutation.ts` (new, generic): shared `classifyMutation`, `mutationDetectionRate` and
  `applyTextMutation` helpers.
- `tools/thirdparty/mutate-tip.mjs`: complete scenario-action resolution for people controls; shared
  status/score helpers; invalid mutations classified and reported instead of aborting the run.
- `tools/lab/mutate.mjs`: shared status/score helpers; invalid mutations classified; detection score
  denominator includes all mutations (including inconclusive/invalid); browser failure samples are
  normalised to their first line so report digests are reproducible.
- `docs/EXPRESSION-DSL.md`: corrected runtime subject-limit documentation.
- `tests/verify.qa04.test.ts` (17 tests) and `tests/mutation.qa04.test.ts` (6 tests).

No model language extension, verification feature redesign, dependency or UI change was introduced.
All existing committed verification report digests remain unchanged.

---

## 5. Fresh mutation results versus historical results

Fresh evidence is stored separately at
`reports/el-qa-04/tip-calculator.compact.mutations.json` (report digest
`bd33a250862ea4fb8a7cd024818665f36f7363640174f4e87b240b423150e34f`). The historical report
`reports/el-03-r09/tip-calculator.compact.mutations.json` remains byte-identical
(`ed666e7cccdf06c20ab2f7bcd1584abda9cbfc2324eff3f7e13d57917a4071ea`).

| Measure | Historical | Fresh (current candidate) |
|---|---:|---:|
| Mutations | 6 | 6 |
| Detected | 5 | 5 |
| Missed | 0 | 1 (TP-06) |
| Inconclusive | 1 (TP-06) | 0 |
| Invalid | n/a | 0 |
| Detection score (all mutations in denominator) | 83.33% | 83.33% |

`TP-01` through `TP-05` remain detected. The only classification change is `TP-06`: the historical
`inconclusive` status was caused by the mutation harness failing to resolve the `clickPeoplePlus`
probe step, not by model disagreement. Once the action resolver maps the existing `+` action
(`act_click_people_plus`), the frozen model matches the original application on all four probe
steps. The mutation (`maxPeople` 50 → 25) is simply not observable on frozen probe `tp-rec-02:4`,
which only increments people from 2 to 3; the probe never reaches the 25/50 bound. The shared
classifier therefore reports `missed` (model agrees; mutant not observable on probe). The frozen
mutation specification, probe list, oracle answers and model were not altered to force a detection,
so the score remains 5/6 = 83.33%.

The historical lab mutation benchmark was also rerun with the updated framework to separate
evidence: `reports/el-qa-04/mutations.verify.json` — 16/16 detected, 0 missed, 0 inconclusive,
0 invalid, detection rate 1.0 (report digest
`971ed660bfa9beb89957ed57daaed18a3c0b2d4cc927e15b345f6586a660cb25`, identical across two consecutive
runs). The historical `reports/mutations.verify.json` is untouched.

---

## 6. TP-06 inconclusive mutation assessment

- **Frozen model:** the R08 extracted model has `act_click_people_plus` with label `"+\n"`, and
  simulation of `tp-rec-02` produces the independent expected state exactly at step 4:
  `tip_cents = 1600`, `total_cents = 9600`, `per_person_cents = 3200`, `num_people = 3`,
  `is_split = true`.
- **Historical reason:** the old parser reported "model has no action for every probe step" because
  `clickPeoplePlus` was not handled in `resolveAction`. This was a harness defect, not model
  disagreement.
- **Fresh status:** with complete action resolution, model agreement is `true`; the frozen probe
  does not exercise the mutated maximum-people bound, so the mutation is unobservable on that probe
  and is classified `missed` (not detected, not inconclusive).
- **Model honesty:** the model does not encode a maximum-people guard; the frozen boundary scenario
  `tp-bound-03` (people = 50) is not the specified TP-06 probe. No probe was changed and no evidence
  was introduced to obtain 6/6.

---

## 7. Offline benchmark results

Reproduced in the clean candidate checkout against the unchanged frozen R08 model and scenarios:

| Check | Result |
|---|---|
| `node tools/thirdparty/verify-model.mjs --model reports/el-03-r08/tip-calculator.compact.model.json --verification-version el-verify-v2-r09 --out reports/el-qa-04/application-c-compact.verify.json` | Report identical to committed R09 report; digest `fbfa3123…`; **10/10 scenarios, 34/34 authored steps, 136/136 declared value comparisons**; ledger 9 confirmed / 0 refuted / 3 unexplored / 0 unsupported |
| `node tools/thirdparty/evaluate-r09.mjs` (clean candidate) | Regenerated evaluation identical; digest `be1c4615…`; **4/4 representative examples matched**; aggregate 10/10 scenarios, 34/34 steps |
| Compiled model digest | `b5c7967823b098b78ad513f00b79f8db9f933b7b7c24dd486aae48d9b00a7f35` (unchanged) |
| Frozen tip mutation report | Unchanged; fresh rerun as documented in §5 |

---

## 8. Protected evidence and budget verification

SHA-256 digests verified unchanged against baseline:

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
| `reports/mutations.verify.json` | unchanged (historical lab report) |

- `data/generation-budget.json` SHA-256 unchanged: `a1486af2e393c54b0b4fa19513cb1bb0e7cae698a1b605a5ec6ce45c25f3edac`
  (baselineUsed 13, reserved 4 → 17/17 used).
- `data/extraction-usage.jsonl` unchanged: 17 records, SHA-256
  `64a51c9209365386154e13cc64e7bc1aad96b7f0853d405c93996767a995d423`.
- No dependencies added or changed; package manifests and lockfile untouched.
- No Gemini API calls were made (fresh mutation uses local Playwright only).

---

## 9. Test and build results

Isolated clean candidate checkout (baseline + EL-QA-04 changes only):

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm test` | PASS — **458 tests across 36 files** (435 baseline + 23 new) |
| `npm run build` | PASS (exit 0) |
| `npm run web:build` | PASS (exit 0) |
| Focused `vitest run tests/verify.qa04.test.ts tests/mutation.qa04.test.ts tests/verify.generic.test.ts tests/verify.harness.test.ts tests/benchmark.integrity.test.ts tests/mutations.test.ts` | PASS — 58 tests |
| `node tools/thirdparty/verify-model.mjs …` | PASS — report identical to committed R09 digest |
| `node tools/thirdparty/mutate-tip.mjs … --out reports/el-qa-04/tip-calculator.compact.mutations.json` | PASS — reproducible digest, 5/6 detected, 1 missed, 0 inconclusive |
| `node tools/lab/mutate.mjs --out reports/el-qa-04/mutations.verify.json` | PASS — 16/16 detected, 0 missed, 0 inconclusive |

---

## 10. Remaining limitations

- Expected-state schema allows a `null` summary value; the generic engine treats it as
  not-applicable and skips it without a dedicated metric field (missing expected paths are now
  reported via `valueMappingMissing`). There is no report field distinguishing not-applicable from
  unexamined beyond this behavior.
- Action and screen alignment still depend on declarative profile aliases; a wrong action mapping
  that coincidentally produces the same observable state cannot be detected by outcome comparison.
- Unit inference is token-based (`cents` versus base); percent and currency values share the `base`
  unit and are compared at two-decimal precision.
- Mutation probes are frozen prefixes chosen in the historical spec. A mutant not exercised by its
  probe is reported `missed` even if a boundary scenario would expose it (TP-06). Changing probes or
  the oracle was intentionally avoided.
- Live mutation runs require local Playwright/Chromium; they do not use the network or Gemini but
  are environment-dependent.
- Historical mutation reports keep their original classification; only the separate EL-QA-04 report
  reflects the corrected action mapping.

---

## 11. Verdict

**Local PASS** — verification and mutation integrity are covered by regression tests, fresh
mutation and benchmark evidence is stored separately, historical/protected artifacts and the
generation budget are unchanged, and no overstatement of reconstruction fidelity remains.
Independent acceptance pending.
