# EL-03-R03 — Budget Safety and Extraction Quality

**Status: complete (2027-01-01, zero Gemini generation requests).** Implemented durable
cross-process budget reservation, recovered and compiled the preserved shopping response offline,
audited the extraction methodology against the E02 feasibility experiment, and reported corrected
benchmark metrics including unresolved/unmodelled steps. The append-only ledger keeps all 13
historical records.

Repository: `C:\Muni\echologic` · branch `main` · baseline `ff92c42`.

---

## A. Cross-process budget enforcement

**Implementation:** `src/extract/durable-budget.ts` (`DurableGenerationBudget`) replaces the
in-memory-only budget for the real extraction path (CLI and Next.js). The in-memory
`GenerationBudget` remains for injected test transports.

How it works:

- A reservation is written atomically **before every** generation attempt, retry or repair:
  lock → read state/ledger → increment → temp-file write → rename → release.
- The durable state file is `data/generation-budget.json` (git-ignored, beside the ledger). It
  records `schemaVersion`, `baselineUsed` (the ledger count at initialisation) and an append-only
  `reserved` counter. `used = max(baselineUsed + reserved, ledgerCount)`, so historical ledger
  records are preserved and legacy writes are never hidden.
- Cross-process exclusion uses an exclusive-create lock file (`data/generation-budget.json.lock`)
  with PID/hostname/timestamp. A lock left by a dead process or older than the stale window is
  cleared; a live holder is waited for up to a timeout, after which reservation fails closed.
- Failed writes, unreadable state, invalid JSON or a missing lock token throw `BudgetStateError`;
  extraction returns `BUDGET_STATE_UNVERIFIABLE` and makes **no** request. `verifyState()` is also
  checked before a server request, and the lifecycle status treats corrupt state as 0 remaining.
- `status.bat` and `/api/status` read the same state file through the same formula; both now show
  the same cumulative used/remaining count. The state file is ignored by Git (`data/`).
- The pipeline was changed to `await budget.tryReserve()` and handles a reservation failure as a
  closed failure rather than silently continuing.

Tests (`tests/budget.durable.test.ts`):

- initialises from the 13 historical ledger entries and reserves exactly up to the cap;
- spawns **8 independent Node processes** competing with 3 attempts each against a 13 + 3 cap:
  exactly 3 reservations succeed, the others are refused, state `reserved=3`;
- clears a stale lock from a dead process and still reserves safely;
- fails closed on corrupt state and does not modify the corrupt file;
- leaves the append-only ledger untouched.

Status display: `status.bat` now reports `0 of 12 generation requests remaining (13 used)` for the
current repository state, consistent with the UI budget snapshot.

---

## B. Offline shopping model recovery

The preserved response from request #12
(`data/extraction-diagnostics/efc34b13-cf77-4f55-a0d5-3563d6024ca0/raw-extract-0.txt`, also
committed as `fixtures/extract/shopping.raw-request-12.json` with metadata) failed validation at
`transitions[9].guards[2]` with `EXPR_BAD_ESCAPE`:

```
matches(email, "^[^@]+@[^@]+\.[A-Za-z]{2,}$")
```

The model intended the regex literal dot. The expression DSL lexer accepts only
`\\`, `\"`, `\'`, `\n`, `\t`, `\r`, so `\.` was interpreted as an unknown string escape.

**General, deterministic normalization added** (not a hand edit of the model):

- `normalizeExpressionStringEscapes(expression)` in `src/extract/adapter.ts` scans every string
  literal inside expressions and doubles an unknown backslash escape, preserving the literal
  backslash for the inner regex engine. Known DSL escapes are unchanged.
- The adapter applies this to `derived[].expr`, `transitions[].guards[]`,
  `transitions[].effects[].expr` and `branchHypotheses[].expr`, and records an
  `EXPR_ESCAPE_NORMALIZED` provenance note at the exact path.
- The compiler and strict Zod contract were not relaxed. Recovery is therefore an adapter-level
  normalization with explicit provenance; no behavior was manually changed.

Recovery result: `tools/extract/recover-model.mjs` validates and compiles the preserved response.

- Compiled digest: `93fabcf0c7f12322fa386c4ee387d6edc106d89c508eec52472affcc96768ef7`.
- Recovered model: `fixtures/extract/shopping.live.json`; report:
  `reports/live/shopping.recovery.json`.
- Offline conformance (`reports/live/shopping.verify.json`): overall **9/185** authored steps
  correct (corrected step accuracy 4.9%); compared 23/185; unresolved action mappings 20;
  unmodelled 0; non-answers 2 `guard-failed`; alignment resolved 50, ambiguous 1, missing 19;
  ledger confirmed 1, refuted 3, unexplored 7, unsupported 0.
- Offline mutation (`reports/mutations.shopping-live.json`): **0/8 detected, 8 inconclusive**
  (the extracted model disagrees with the original app on the probe scenarios, so mutations are
  not counted as detections).
- Regression tests: `tests/extract.escape-normalization.test.ts` (normalization unit cases plus
  the preserved request fixture compiling with the exact digest).

---

## C. Extraction quality investigation (vs E02)

Sources: `C:\Muni\TimeMachine-E02` read-only; no E02 implementation code was copied.

| Aspect | E02 feasibility experiment | EchoLogic EL-03-R02 |
|---|---|---|
| Applications | 2 small authored HTML apps | 2 lab apps + third-party tip calculator |
| Recording set | 11 files; action counts 4–10; 410–802 KB each | shopping 6 files (1–9 actions, 3.4–11.8 s); booking 5 (5–12, 8.1–14.7 s); tip 3 (2–5, 6.1–8.9 s) |
| Dwell / sampling | default Files API sampling (1 fps default); action dwell visible in flows | recorded dwell 900 ms; Files API default 1 fps during R02 |
| Output contract | prompt-only JSON, no response schema | constrained `GEMINI_EXTRACTION_SCHEMA` + strict adapter/contract |
| Model size from Gemini | booking 5 screens / 16 actions / 13–16 transitions; checkout 4 / 12 / 14–15 | tip 1 screen / 8 actions / 2 transitions; recovered shopping 2 screens / 12 actions / 11 transitions |
| Output tokens | 12,558 candidates + 49,934 thoughts across 3 calls; no truncation | 5,010 out (shopping), 1,682 out (tip); no MAX_TOKENS |
| Prompt strengths | explicit DSL, action_vocabulary with observed values, unsupported discipline | strict schema, evidence spans, money cents rules, injection boundary |

Findings:

1. **Recording quality/coverage.** EchoLogic recordings are shorter and cover fewer action
   combinations; tip's split/people controls appear in only a few short clips (2–5 actions).
   EchoLogic's 900 ms dwell is below one 1 fps sample, whereas E02 used similar default sampling
   but longer multi-step flows. The missing tip split/people behavior is consistent with missed
   in-place frames and a prompt that did not require self-transitions.
2. **Prompt differences.** E02 asked for an explicit action vocabulary and required every
   plausible observed rule; our v2 prompt left in-place transitions implicit and said to list
   unsupported behavior when uncertain. That contributed to the tip model marking split-bill as
   unsupported despite its control appearing in recordings.
3. **Schema complexity and output limit.** The simplified EchoLogic schema is accepted by Gemini
   without the earlier 400 state-complexity error; neither run hit `maxOutputTokens` (16,384).
   Output tokens are therefore not the limiting factor for the missing actions.
4. **Missing transitions despite recovered action vocabulary.** Tip had actions for bill, tip,
   presets and split but only 2 transitions. The model omitted in-place state-change transitions
   and marked split as unsupported. This is a prompt/quality issue, not a compiler defect.
5. **Single-pass versus staged extraction.** E02 needed two passes (DSL extension between passes)
   at a cost of extra requests; EchoLogic ran one pass plus at most one repair. A staged plan is
   recommended for the next live run (inventory pass → transition/derived pass), but not executed
   here because this milestone allows zero generation requests.

**Implemented improvements (evidence-backed, no Gemini calls):**

- **Prompt v3 (`el03-extract-v3`)** adds explicit completeness rules: enumerate every visible
  control (including repeated product rows), emit transitions for every action that changes a
  value/display even when the screen stays the same (`from == to` self-transitions), do not mark
  visible behavior unsupported, derive every displayed number, include all screens, and keep
  evidence spans approximate but present.
- **Video sampling** is now explicitly requested at **2 fps** by default (`GEMINI_VIDEO_FPS`
  override) via the Gemini `videoMetadata.fps` part field. At the recorded 900 ms dwell, 1 fps
  can fall between actions; 2 fps guarantees a frame per action. This is a configuration change
  ready for the next live run, not yet validated live.
- **Escape normalization** (above) removes a recurring schema/prompt mismatch class from future
  responses without weakening the compiler.
- Original recordings, manifests and E02 artifacts were not modified. This milestone produced no
  revised recording set; the next live run should produce a separately named recording set if
  longer dwells are recorded.

---

## D. Benchmark correctness audit

Reproducible audit: `node tools/benchmark/audit.mjs` → `reports/benchmark-audit.json`. Corrected
step accuracy uses **all authored scenario steps** as the denominator (not only compared steps).
Unresolved, unmodelled and not-compared steps remain failures, and frozen expected answers were
not modified.

| Model | Source | Corrected step accuracy (all steps) | Compared / total | Not compared | Unresolved mappings | Unmodelled | Action recall | Action precision |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| shopping recovered model | live Gemini | **9/185 = 4.9%** | 23 / 185 | 162 | 20 | 0 | 68.4% | 91.7% |
| tip calculator model | live Gemini | **10/34 = 29.4%** | 25 / 34 | 9 | 5 | 15 | 77.8% | 100% |
| reference shopping | synthetic | 173/185 = 93.5% | 185 / 185 | 0 | 0 | 0 | 100% | 100% |
| reference booking | synthetic | 193/223 = 86.5% | 218 / 223 | 5 | 1 | 2 | 100% | 100% |

Mutation audit (inconclusives kept in the denominator):

| Report | Model | Detected | Inconclusive | Rate |
|---|---|---:|---:|---:|
| `reports/tip-calculator.mutations.json` | live Gemini tip model | 3 / 6 | 3 | 50.0% |
| `reports/mutations.shopping-live.json` | live Gemini recovered shopping model | 0 / 8 | 8 | 0.0% |
| `reports/mutations.verify.json` | synthetic reference models only | 16 / 16 | 0 | 100% (not Gemini) |

The earlier EL-03-R02 headline "10/25 step-perfect" was compared-only; the corrected figure is
**10/34 (29.4%)** for the tip model. The shopping report's "9/23 compared" corrects to
**9/185 (4.9%)**. These corrections are superseded by this audit.

---

## E. Validation

- `npm test`: **261 tests** (253 baseline + 5 durable-budget + 3 escape-normalization tests).
- `npm run typecheck`, `npm run build`, `npm run demo`.
- `npm run lab:verify`: 42 scenarios / 408 steps pass.
- `node tools/ops/selftest.mjs`: 53 checks pass.
- `npm run web:build` and UI screenshot/browser checks pass.
- Zero Gemini generation requests were made in this milestone; ledger remains 13 records.

## F. Proposed minimal-request live validation plan (not executed)

With a fresh authorized budget of **4 generation requests** (0 used here):

1. **Tip re-extraction (1 request)** with prompt v3, 2 fps sampling, and a revised recording set
   that repeats split/people interactions with ≥1.2 s dwell, kept under a new manifest/prefix.
   Score corrected conformance + mutation.
2. **Shopping re-extraction (1 request)** with prompt v3, 2 fps, and action-complete coverage of
   all six product rows plus both directions. Score corrected conformance + mutation.
3. **Booking extraction (1 request)** with prompt v3 and 2 fps. Score corrected conformance +
   mutation.
4. **Shared contingency (1 request)** only for a single 503 repair/re-run; no automatic retry.
   Stop on persistent capacity/quota failure. Use durable budget state `limit = 17` (13 historical
   + 4 new) and verify `status.bat` shows the same remaining count before every call.
