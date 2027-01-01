# EL-03-R04 — Controlled Extraction Quality Experiment

**Status: complete (2027-01-01).** Phase A offline preparation is complete. Phase B used the
single authorized Gemini generation request; the free-tier provider answered **HTTP 503
`GEMINI_UNAVAILABLE`** after 1 880 ms, so no revised model exists and live generation stopped
there. The cumulative budget is **14 used of 14**, the ledger keeps all 13 historical records plus
this one attempt, and the durable state is `baselineUsed: 13, reserved: 1`. No retry, repair,
paid service, deployment or EL-09 work was performed.

Repository: `C:\Muni\echologic` · branch `main` · baseline `296ddb7`.

---

## A1. Synthetic reference accuracy investigation

Tool: `node tools/benchmark/reference-gap.mjs` → `reports/el-03-r04/reference-gap.json`.
Fresh verification reports were written under `reports/el-03-r04/`; the historical reports under
`reports/` were left untouched.

| Reference model | Before | After alignment fix | Failure classification |
|---|---:|---:|---|
| shopping | 173/185 = 93.5% | 173/185 = 93.5% | 12 model limitations, 0 alignment, 0 simulator |
| booking | 193/223 = 86.5% | **198/223 = 88.8%** | 25 model limitations, 0 alignment, 0 simulator |

**Verification alignment issue (fixed).** The harness already disambiguated matching action
labels by the previous expected screen state, but used no screen context at step 0. `book-rec-04`
starts with `continue`, and the booking reference model has three actions labelled "Continue"
(service, options, details), so five steps were reported ambiguous and not compared. The harness
now uses the model's initial screen for step 0 (`src/verify/harness.ts`, regression test in
`tests/verify.harness.test.ts`). After the fix all 223 booking steps and all 185 shopping steps
align; the booking recording tier is 52/52.

**Model limitations (every remaining reference failure).**

- shopping, 6 steps (`shop-held-02`): decrementing the mug drops the cart below the WELCOME10
  minimum, but the reference model never re-evaluates the coupon or clears `appliedCoupon`.
  The oracle removes it with an info message; the model keeps the discount and its totals drift.
- shopping, 6 steps (`shop-held-03`): the reference model's shipping formula applies free
  shipping for FREESHIP on standard delivery as well as express. The oracle only waives express
  shipping; totals therefore differ from the step where FREESHIP becomes applied.
- booking, 14 steps (`book-held-03`, `book-unseen-02`): the model never re-evaluates an applied
  promo after an add-on toggle or day change, so the oracle's "Promo … was removed because it no
  longer applies." message and discount removal are missing.
- booking, 8 steps (`book-unseen-01`): changing the service does not clear add-ons that are not
  available for the new service, so the oracle's removal message and total are missed.
- booking, 2 steps (`book-unseen-04`): the reference model declares the reset transition only on
  the service screen; resetting from the options screen is `unmodelled`.
- booking, 1 step (`book-bound-04`): the guard tests `len(fullName) < 2` on the raw value; the
  oracle trims whitespace first (a name of three spaces is rejected by the oracle, not by the
  model).

**Simulator defects: none found.** The analysis re-simulates every reference scenario and checks
that each `ok` trace step matches the declared transition (action, from/to screen, message) and
each non-answer carries no transition id. All checks passed; the remaining gaps are in the
reference models themselves, not in the simulator or evaluator.

---

## A2/A3. Revised tip-calculator recordings

Plan: `fixtures/thirdparty/tip-calculator/recording-plan.revised.json` (recording-only flows; it
does not read the held-out/unseen/boundary scenarios or expected answers).
Recorder: `tools/thirdparty/record-revised.mjs`.
Versioned manifest: `fixtures/thirdparty/recordings.revised.manifest.json`
(`schemaVersion: 2`, `recordingSet: tip-calculator-revised-v1`).
Original recordings and `fixtures/thirdparty/recordings.manifest.json` were not modified.

| Recording | Flow | Actions | Duration | Min dwell | Readable |
|---|---|---:|---:|---:|---|
| `application-c-rev_recording_01` | all presets 10/15/18/20/25 at bill 90 | 6 | 25.1 s | 2 208 ms | 6/6 frames |
| `application-c-rev_recording_02` | custom bill and custom tip inputs | 5 | 24.7 s | 2 204 ms | 5/5 |
| `application-c-rev_recording_03` | split on, people plus/direct/minus, split off | 8 | 29.8 s | 2 203 ms | 8/8 |
| `application-c-rev_recording_04` | people input 3→2, 5→6, then 50 | 8 | 31.6 s | 2 202 ms | 8/8 |
| `application-c-rev_recording_05` | custom tip replaced by presets, changing bill | 6 | 26.7 s | 2 213 ms | 6/6 |
| `application-c-rev_recording_06` | combined split flow with changing bill/tip/people | 8 | 30.8 s | 2 211 ms | 8/8 |

Totals: **6 recordings, 41 actions, 168.8 s, 8.73 MiB**, viewport **760×960** (up from 1280×900,
so the card fills more of the frame). Every action dwells **≥ 2.2 s** after completion. A visible
cursor overlay travels to each control and produces a click pulse before the action. Inputs are
typed character by character; selecting and typing over a field replaces its value directly
(pressing Backspace first would reset the app's people counter to 2 before the digits were typed).

The manifest records the intended action values, the observed app state after every action
(inputs and calculated outputs) and frame readability. **41/41 observed-state checks passed**;
the clamp at 50 people, the split toggle, every preset and both custom inputs were verified.
Coverage: presets `10,15,18,20,25`, custom bill, custom tip, 5 split toggles, people plus/minus and
direct people input. A still frame is in
`docs/screenshots/el-03-r04-revised-recording-frame.png`.

---

## A4. Prompt v3 review

Reviewed `EXTRACTION_SYSTEM_INSTRUCTION` (version remains `el03-extract-v3`) for the five areas
and tightened the wording without relaxing schema, compiler or evidence rules:

- **Action coverage** — icon controls (`+`, `−`) need their own actions; controls hidden until a
  toggle becomes visible still need actions once observed; every visible split, people, preset or
  reset control must be modelled instead of listed as unsupported.
- **Self-transitions** — a single-screen application is expected to use `from == to`
  self-transitions for every action, with a separate transition per action preferred over one
  shared transition.
- **Input handling** — input/select values are written to the declared variable before guards and
  effects evaluate; guards can reference the new value; do not write identity effects; use click
  actions + effects for presets and toggles.
- **Calculations** — derive every displayed number (including conditional values such as
  per-person output), use the money/cents rules and `roundHalfUp`.
- **Evidence grounding** — observed transitions must cite a supplied `recordingId` and a span
  inside its `durationMs`; never invent recordings or timestamps; cite the clearest recording when
  repeated.

Tests: `tests/extract.pipeline.test.ts` checks the new sections and that the instruction still
never mentions fixtures, oracles or expected files. `GEMINI_MAX_REPAIRS` (default 1) now lets a
controlled run set repair passes to 0; `tests/extract.pipeline.test.ts` verifies a disabled repair
never issues a second generate call.

---

## A5. Durable budget verification (CLI and Next.js)

Existing cross-process tests remain green (8 independent processes, stale-lock recovery,
fail-closed corrupt state, cap enforcement). Added:

- `tests/budget.durable.test.ts`: a reservation survives a new budget instance (simulated
  restart); a raised cap can use only the newly added slots; two independent `ExtractionService`
  instances (the CLI and Next.js entry points) share one state file, and the second refuses with
  `GENERATION_BUDGET_EXHAUSTED` without touching the ledger.

Runtime checks with the cap set to **14**:

- Before the live attempt `/api/status` and `status.bat` both reported
  `1 of 14 generation requests remaining (13 used)`; ledger had 13 lines and no state file.
- A CLI extraction with an invalid recording and a Next.js `/api/extract` upload with non-video
  bytes both returned `invalid-input` with `budget: 13/14 used, 1 remaining` — no reservation.
- The single live request reserved a slot before sending: state `baselineUsed: 13, reserved: 1`,
  ledger now 14 lines (13 historical + 1 attempt).
- After the failed request, both the CLI and Next.js returned `budget-exhausted` /
  `GENERATION_BUDGET_EXHAUSTED` with `attempts: 0`, and a server restart still reported
  `0 of 14 remaining (14 used)`.

---

## B. Controlled live experiment

Configuration: tip-calculator only · prompt v3 · **2 fps** (`GEMINI_VIDEO_FPS=2`) · revised
recordings (6 fields) · `GEMINI_MAX_RETRIES=0` · `GEMINI_MAX_REPAIRS=0` · free tier model
`gemini-3.8-flash` · cap 14.

| Field | Value |
|---|---|
| Request id | `63992a08-cc42-4e8b-9b83-f6d6e2da6083` |
| Started (UTC) | `2027-01-01T14:49:10.281Z` |
| Result | **failed**, provider HTTP 503 `GEMINI_UNAVAILABLE` |
| Attempts / repaired | 1 / false |
| Generation latency | 1 880 ms |
| Tokens | none reported |
| Model written | no |
| Diagnostics preserved | `reports/el-03-r04/tip-calculator.revised.extract.log`, `reports/el-03-r04/usage-ledger-after.jsonl`, `reports/el-03-r04/generation-budget-after.json`, and `data/extraction-diagnostics/63992a08-.../outcome.json` |

The upload of all six recordings completed (the failure is recorded as an `extract` attempt, not
an upload failure). The provider answered 503 before returning any model; per the run rules no
retry or repair was issued and live generation stopped. Ledger and durable state are intact.

---

## C. Comparative analysis

Because the single request failed, there is no revised model to score. The machine-readable
comparison is `reports/el-03-r04/tip-extraction-comparison.json`; every revised-model axis is
`null` rather than estimated.

| Axis | EL-03-R02 previous model | EL-03-R04 revised model |
|---|---|---|
| Full scenario step accuracy | 10/34 = 29.4% | — no model (HTTP 503) |
| Recorded accuracy | 3/11 steps; 3/8 compared; 0/3 flows | — |
| Held-out accuracy | 4/16 steps; 4/11 compared; 0/4 flows | — |
| Action precision / recall | 100% precision (validated labels); 77.8% recall (7/9 keys) | — |
| Transition coverage | 8 actions, 2 transitions, 1 screen, 1 unsupported item | — |
| Unsupported behavior | split-bill feature marked unsupported with no evidence | — |
| Typed-value recovery | 40/40 compared values exact | — |
| Mutation detection | 3/6 detected, 3 inconclusive (50.0%) | — |
| Latency / tokens | 255 375 ms; 2 247 in / 1 682 out / 5 731 total | 1 880 ms before failure; no tokens |

Remaining failures of the previous model, and why they are coverage rather than arithmetic:

- Only `tr_input_bill` confirmed; the 20% preset transition is inferred and unexplored; 15
  unmodelled steps (44.1%) and 5 unresolved action mappings (people plus and direct people input)
  account for the shortfall.
- `unsupported` contains split-bill instead of the split toggle, people plus/minus and people
  input; those controls appear in the original recordings, but only in short 2–5-action clips with
  ~900 ms dwell and 1 fps sampling, so frames can fall between actions. The prompt v2 also did
  not require self-transitions or warn against marking visible state changes unsupported.
- The previous model's bill/tip arithmetic is exact wherever it is exposed (40/40 values); there is
  no evidence of an arithmetic or simulator defect for the live model.

**Single-pass vs staged extraction recommendation.** For a single-screen calculator with 10
visible controls, one pass with prompt v3, 2 fps and the revised 41-action, 2.2 s-dwell recordings
is likely sufficient once provider capacity is available; no staged pass was executed because the
only authorized request was consumed by the 503. If a subsequent single request still reports
missing actions or derived values, a staged two-pass design is justified: pass 1 inventories
controls/screens/variables only, pass 2 writes transitions, derived expressions and evidence from
that inventory. Staged extraction is more clearly warranted for multi-screen applications such as
shopping and booking, where the previous single-pass response was incomplete. No additional
generation request is authorized or planned in this milestone.

---

## D. Validation

- `npm test`: **266 tests passed** (261 baseline + 5 new: harness alignment, prompt v3 review,
  no-repair mode, restart budget persistence, shared CLI/web service budget).
- `npm run typecheck`, `npm run build`, `npm run web:build`: pass.
- `npm run lab:verify`: 42 scenarios / 408 steps passed.
- `node tools/ops/selftest.mjs`: 53 checks passed.
- Browser verification: `node tools/web/screenshot.mjs` captured all 9 UI surfaces with **no
  browser or console errors**; lifecycle `status`, `restart` and persisted budget verified.
- Zero additional generation requests after the single authorized attempt; no paid service,
  deployment or EL-09 work.

---

## E. Artifacts and files changed

- `src/verify/harness.ts` — initial-screen alignment for step 0.
- `src/extract/prompt.ts` — prompt v3 completeness review.
- `src/extract/limits.ts`, `src/extract/pipeline.ts`, `src/server/extract-service.ts` —
  `GEMINI_MAX_REPAIRS` control; no other retry path was added.
- `tests/verify.harness.test.ts`, `tests/extract.pipeline.test.ts`,
  `tests/budget.durable.test.ts` — regression coverage.
- `tools/benchmark/reference-gap.mjs` — reproducible reference gap classification.
- `tools/thirdparty/record-revised.mjs`, `fixtures/thirdparty/tip-calculator/recording-plan.revised.json`,
  `fixtures/thirdparty/recordings.revised.manifest.json` — revised recordings and versioned
  manifest.
- `reports/el-03-r04/` — reference verification reports, gap analysis, extract log, before/after
  ledger and budget snapshots, comparative analysis.
- `docs/screenshots/el-03-r04-revised-recording-frame.png` — still frame evidence.

No historical model, original recording, frozen oracle answer or usage record was modified.
