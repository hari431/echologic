# EL-03-R02 — Live Extraction and Validation

**Status: executed 2027-01-01. One valid Gemini-extracted model exists (third-party tip
calculator); shopping and booking did not produce a valid model. Actual ledger usage is 13
generation records (8 prior + 5 during this run), one over the authorized four-request allocation
because the Next.js server and CLI held separate in-process budgets. No further Gemini requests
were made after the allocation was exhausted.** EL-03-R03 subsequently fixed the cross-process
budget defect and recovered the preserved shopping response offline; see
[EL-03-R03-BUDGET-QUALITY.md](EL-03-R03-BUDGET-QUALITY.md).

Repository: `C:\Muni\echologic` · branch `main` · baseline `08fb8e7` (EL-OPS-01).

---

## 1. Preflight

| Check | Result |
|---|---|
| Latest main / clean worktree | `08fb8e7` on `main`, worktree clean before changes |
| Gemini key configuration | Configured in the repository-root `.env.local`; value never printed or logged |
| CLI + Next.js key loading | `src/extract/env.ts` dotenv loader; CLI entry loads it before imports, Next.js loads `.env.local` natively |
| Secret exclusion | `.env.local`, `.env.*` ignored by Git; only placeholder `.env.example` is tracked |
| Simplified schema + adapter | `GEMINI_EXTRACTION_SCHEMA`, `adaptGeminiModelResponse`, `el03-extract-v2` present and tested |
| Recordings | 6 shopping + 5 booking + 3 tip-calculator files present; all 14 SHA-256 digests match their manifests |
| Evidence isolation | Existing isolation tests pass; no oracle answers or expected files were sent to Gemini |
| Usage ledger | Existing 8 records left untouched; append-only |
| Baseline tests | 253 tests pass (250 baseline + 3 env-loader tests); typecheck and build pass |

The local run configuration used `.env.local`:

```
GEMINI_API_KEY=<set locally, never committed>
GEMINI_MAX_GENERATION_REQUESTS=12
GEMINI_MAX_RETRIES=0
```

Automatic retries were disabled (`GEMINI_MAX_RETRIES=0`). The extractor still performs its
single schema-repair pass when the model response fails validation and budget remains.

---

## 2. Actual generation requests

The authoritative record is `data/extraction-usage.jsonl`. New entries during this run:

| # | Application / purpose | Started (UTC) | Result | Latency | Tokens in / out / total | Error |
|---:|---|---|---|---:|---|---|
| 9 | shopping / extract (6 recordings, via UI) | 13:15:57 | failed | 6 441 ms | — | HTTP 503 `GEMINI_UNAVAILABLE` |
| 10 | booking / extract (5 recordings, via UI) | 13:16:53 | failed | 17 201 ms | — | HTTP 503 `GEMINI_UNAVAILABLE` |
| 11 | tip calculator / extract (3 recordings, CLI) | 13:25:07 | **ok** | 255 375 ms | 2 247 / 1 682 / **5 731** | — |
| 12 | shopping / extract (contingency, via UI) | 13:41:21 | ok response, model invalid | 213 079 ms | 2 674 / 5 010 / **10 363** | model validation failed |
| 13 | shopping / repair | 13:44:54 | failed | 2 077 ms | — | HTTP 503 `GEMINI_UNAVAILABLE` |

Totals for the run: **5 additional requests**, 494 173 ms (≈ 8 min 14 s) generation latency,
**16 094 tokens**, **$0** (Gemini free tier, model `gemini-3.8-flash`). Including the eight prior
records, the ledger holds 13 generation records.

**Budget variance — reported honestly:** the user-facing budget was 12 cumulative requests
(8 prior + 4 new), and the server displayed `12/12 used`. The twelfth ledger entry (request #12)
was made through the running Next.js service while the tip-calculator request had been made by a
separate CLI process. Each process counted the ledger only at start-up, so the server's in-process
budget did not see the CLI's request and allowed a repair call it believed was request 12. The
ledger, which is append-only and never edited, records the actual overrun at 13. The run stopped
immediately when the repair call failed. Fixing cross-process budget enforcement (durable
reservation or re-reading the ledger before each reservation) is an open follow-up.

---

## 3. Extraction and compilation results

### Tip calculator (valid)

- Request `fb73c39d-ac9c-4bf9-a8c1-2090714148a7`, label `application-c`, all 3 recordings.
- Single attempt, no repair, `finishReason=STOP`.
- Sanitized raw response: `data/extraction-diagnostics/fb73c39d-.../raw-extract-0.txt` (git-ignored).
- Deterministic normalization warnings: `initial`/`vars`/`hypotheses` aliases mapped to canonical
  names (`EXTRACTION_ALIAS_MAPPED`); no unexpected fields; no invented behavior.
- Strict Zod validation and semantic compile succeeded.
- Compiled digest: `8af99a5156b904dbbd7f765ed5def63badd1db26766f9b1be67cc5d802105cca`.
- Model: `fixtures/thirdparty/tip-calculator/extracted.model.json`.
  - 1 screen, 8 actions, 2 variables, 6 derived values, 2 transitions, 1 unsupported item,
    1 branch hypothesis.

### Shopping (invalid)

- Contingency request `efc34b13-cf77-4f55-a0d5-3563d6024ca0`, label `shopping-lab-v1`, 6
  recordings through the Testing Laboratory upload UI.
- Gemini returned a 15 KB JSON model that failed strict validation:
  `transitions[9].guards[2]` — malformed guard, unknown string escape `\.` (`EXPR_BAD_ESCAPE`).
- The single repair call returned HTTP 503; the raw response and provenance are preserved in
  `data/extraction-diagnostics/efc34b13-.../raw-extract-0.txt`. No model file was written and no
  offline editing of the malformed guard was attempted.
- Earlier shopping attempt was a 503 at 13:15:57.

### Booking (no model)

- Single attempt returned HTTP 503 at 13:16:53. No raw response exists.

---

## 4. Conformance of the extracted tip-calculator model

Independent verifier: `tools/thirdparty/verify-model.mjs` maps scenario actions to model actions
by visible label and scores against the frozen oracle `fixtures/thirdparty/tip-calculator/expected.json`
without modifying it. Report: `reports/tip-calculator.verify.json`.

| Tier | Scenarios | Steps | Compared | Screen matched | Message matched | Values matched | Step-perfect | Flows perfect | Non-answers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| recording | 3 | 11 | 8 | 3 | 3/3 | 12/12 | 3/8 (37.5%) | 0/3 | 5 unmodelled |
| held-out | 4 | 16 | 11 | 4 | 4/4 | 16/16 | 4/11 (36.4%) | 0/4 | 7 unmodelled |
| unseen | 0 | 0 | 0 | 0 | — | — | — | — | — |
| boundary | 3 | 7 | 6 | 3 | 3/3 | 12/12 | 3/6 (50.0%) | 0/3 | 3 unmodelled |
| **Overall** | **10** | **34** | **25** | **10** | **10/10** | **40/40** | **10/25 (40.0%)** | **0/10** | **15 unmodelled** |

The values that the model does expose are character-exact (bill, tip percent, tip cents, total
cents); the shortfall is coverage, not arithmetic on the typed steps. The model extracts only two
transitions (`tr_input_bill`, `tr_select_tip_20`) and one `unsupported` item (split-bill feature).
People count, split behavior, and preset buttons other than 20% are not modelled.

**Ledger:** confirmed 1 (`tr_input_bill`), refuted 0, unexplored 1 (`tr_select_tip_20`),
unsupported 0.

**Unseen-branch check (separate from the frozen ledger):** the predicted hypothesis
`hyp_select_tip_20` ("clicking the 20% preset sets tipPercent to 20") was checked live in the
vendored app: entering bill 100 and clicking 20% produced tip `20`, tip amount `$20.00`, total
`$120.00`, matching the model prediction. This branch was not part of the frozen tier scenarios,
so it remains `unexplored` in the automated ledger while the live check is reported separately.

**Action recovery:** the model has 8 actions, all matching real controls (precision consistent
with 100%); scenario-step action resolution is 25/30 (83.3%) with 5 unresolved steps (people
plus, direct people input). Precision/recall targets ≥ 90% are **not met** for this model.

**Offline determinism:** with `GEMINI_API_KEY` unset,

```
node dist/cli/main.js compile --model fixtures/thirdparty/tip-calculator/extracted.model.json
# compiled digest 8af99a5156b904dbbd7f765ed5def63badd1db26766f9b1be67cc5d802105cca

node dist/cli/main.js demo --model fixtures/thirdparty/tip-calculator/extracted.model.json \
  --script fixtures/thirdparty/tip-calculator/gemini-script.json
# identical: true

node dist/cli/main.js simulate --model fixtures/thirdparty/tip-calculator/extracted.model.json \
  --script fixtures/thirdparty/tip-calculator/gemini-script.json --json
# traceDigest b6aae9061838abf52696ebfb4a666fd88a63db206de3fd110cefb4bd24a89e56
```

---

## 5. Mutation detection with the actual extracted model

The existing EL-06 suite covers shopping and booking, for which no valid Gemini model exists, so
those mutants remain a synthetic-reference result only. A new third-party mutation suite
(`fixtures/thirdparty/tip-calculator/mutations.json`, runner `tools/thirdparty/mutate-tip.mjs`)
runs one-line mutants of the live vendored app and checks the extracted model against frozen
probe prefixes. Report: `reports/tip-calculator.mutations.json`.

| Id | Mutation | Model agrees | Live mutant observable | Status |
|---|---|---|---|---|
| TP-01 | Tip rate divisor 100 → 50 | yes | yes | detected |
| TP-02 | Total omits the tip | yes | yes | detected |
| TP-03 | Default tip percent 15 → 20 | yes | yes | detected |
| TP-04 | 15% preset applies 16% | no (preset unmodelled) | yes | inconclusive |
| TP-05 | Per-person amount ignores divisor | no (split unmodelled) | yes | inconclusive |
| TP-06 | Maximum people limit 50 → 25 | no (people unmodelled) | no | inconclusive |

**Detection rate: 3/6 = 50.0%** (inconclusives included in the denominator), below the 80% target.

---

## 6. Integrated UI validation

- The Testing Laboratory was served through `start.bat` on `http://127.0.0.1:3117`; `status.bat`,
  `restart.bat` and `stop.bat` were exercised with `ECHOLOGIC_NO_BROWSER=1`.
- The shopping contingency extraction was submitted through the actual upload UI
  (`tools/web/live-extract.mjs` clicks the Record & Upload tab, sets label, files, consent and
  submits). The response was a model that failed strict validation; the UI stored the report.
- The valid tip-calculator model is listed as **Live Gemini extraction** in the library, clearly
  separated from the two **Synthetic reference** models.
- Screenshots (all captured from the running UI, no browser errors):
  - `docs/screenshots/el-03-r02-library.png`
  - `docs/screenshots/el-03-r02-model-viewer.png`
  - `docs/screenshots/el-03-r02-simulator.png` (actual extracted model trace, digest
    `b6aae9…`)
  - `docs/screenshots/el-03-r02-conformance.png`
  - `docs/screenshots/el-03-r02-mutations.png`
- Verified surfaces: model viewer, simulator, conformance report selector, mutation report tab
  and the `/api/library` payload. Mutation API run selector was exercised with `TP-01`.

---

## 7. Validation suite

| Check | Result |
|---|---|
| `npm test` | 20 files, **253 passed** (250 baseline + 3 env-loader tests) |
| `npm run typecheck` | pass |
| `npm run build` | pass |
| `npm run demo` | pass (identical trace digests) |
| `npm run lab:verify` | **42 scenarios / 408 steps, 408 passed, 0 failed** |
| `npm run web:build` | pass |
| `node tools/thirdparty/verify-live.mjs --check` | 34 steps, 34 matched, 0 failed |
| Offline reproduction with key unset | identical digests (see §4) |

---

## 8. Acceptance targets vs actual

| Target | Actual | Met? |
|---|---|---|
| Valid extracted and compiled models | 1 of 3 applications (tip calculator) | Partial |
| Action precision and recall ≥ 90% | 25/30 scenario-step resolution (83.3%); all 8 model actions valid, people/split controls missing | No |
| Typed-value recovery 100% | 40/40 compared values exact on modelled fields | Yes for modelled fields |
| Recorded flows 100% step-perfect | 3/8 recording steps (37.5%), 0 flows | No |
| Held-out step accuracy ≥ 80% | 4/11 (36.4%) | No |
| ≥ 1 confirmed unseen branch per demo app | tip: 20% preset branch confirmed live; shopping/booking not extracted | Partial |
| Mutation detection ≥ 80% incl. inconclusive | 3/6 (50.0%) tip model; demo mutation suite synthetic only | No |
| Deterministic offline reproduction | identical digests with key unset | Yes |

No expected results were modified, and no extracted model was tuned against the oracle.

---

## 9. Remaining blockers and limitations

- Cross-process budget enforcement is inconsistent: server and CLI each counted persisted usage at
  start-up, allowing request #13 beyond the 12-request cap. The ledger is intact and append-only.
- The shopping model response was close but failed on a malformed guard string escape and the
  repair call hit a persistent 503 capacity error.
- The booking extraction never got past the provider's 503 capacity error.
- The tip model is incomplete: only bill input and the 20% preset are modelled; split and people
  controls are explicitly unsupported. Consequently conformance and mutation targets are missed.
- The Gemini free tier returned intermittent 503 capacity errors throughout; automatic retries
  were disabled as requested, so each failure consumed budget.
- No public deployment and no EL-09 work was started.
