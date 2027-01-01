# EL-06 — Live Mutation Laboratory

**Status: infrastructure complete and validated with a clearly labelled offline reference model.**
The demo-app detection numbers below remain **synthetic-model validation only**. Actual-model
mutation results: third-party tip suite **3/6 detected (50%), 0 missed, 3 inconclusive**; recovered
shopping model **0/8 detected, 8 inconclusive** (model disagrees with the original on all probes).
Mutation denominators include inconclusives. See `reports/tip-calculator.mutations.json`,
`reports/mutations.shopping-live.json` and [EL-03-R03-BUDGET-QUALITY.md](EL-03-R03-BUDGET-QUALITY.md).

## 1. Method

- **Mutants are real one-line changes to a copy of the live application.** Each mutation in
  `fixtures/mutations/mutations.json` defines `find`/`replace` on a file in the application copy
  under `reports/.mutant-work/<id>/`; the original files in `public/lab/**` are never modified and
  the frozen answers in `fixtures/lab/expected/**` are never changed.
- **Both original and mutant are served and driven through Playwright** in Chromium with the same
  step driver used for EL-02 verification. The original live behaviour is first confirmed against
  the frozen ground truth on every probe used.
- **Model agreement is required first.** For a mutant's probe scenarios the reference model is
  compiled and simulated through the EL-05 harness. If the model does not agree with the original
  application on those probes, the mutant is `inconclusive` (excluded from detection).
- **Detection:** `detected` only when the model agrees with the original live application **and**
  the mutated live application's observable outcome differs from the frozen expected outcome;
  otherwise `missed`.
- Every mutant's mutated file digest, original digest, probe list, live failure samples and model
  agreement details are recorded in `reports/mutations.verify.json` with a canonical report digest.

## 2. Coverage (16 mutants across both applications)

| Id | App | Category | Mutation | Status |
|---|---|---|---|---|
| SH-01 | shopping | tax | Tax rate 8.25% → 8.00% | detected |
| SH-02 | shopping | shipping | Standard shipping $6.95 → $7.95 | detected |
| SH-03 | shopping | shipping-threshold | Free-shipping threshold $75.00 → $65.00 | detected |
| SH-04 | shopping | discount | WELCOME10 percentage 10% → 12% | detected |
| SH-05 | shopping | discount-cap | WELCOME10 cap $20.00 → $25.00 | detected |
| SH-06 | shopping | input-validation | Maximum quantity 9 → 8 | detected |
| SH-07 | shopping | input-validation | Returns policy validation removed | detected |
| SH-08 | shopping | threshold | SAVE5 minimum $60.00 → $50.00 | detected |
| BK-01 | booking | surcharge | Saturday surcharge 15% → 10% | detected |
| BK-02 | booking | tax | Tax rate 8.25% → 8.50% | detected |
| BK-03 | booking | discount-cap | WELCOME15 cap $12.00 → $15.00 | detected |
| BK-04 | booking | discount-cap | STUDENT20 cap $15.00 → $18.00 | detected |
| BK-05 | booking | input-validation | Phone pattern accepts 9 digits | detected |
| BK-06 | booking | price | Hot Stone Therapy $18.00 → $20.00 | detected |
| BK-07 | booking | navigation | Back from Details jumps to Service | detected |
| BK-08 | booking | message-persistence | Toggling an add-on clears the current message | detected |

Totals: **16 detected, 0 missed, 0 inconclusive** (detection rate 1.0). The models used were
`fixtures/reference/{shopping,booking}.model.json`, hand-authored from the EL-02 specification and
labelled `geminiModel: "offline-synthetic-reference"`. The report records `extracted: false` for
both. Model agreement on the probe scenarios was 100% for both apps and the original live baseline
matched frozen ground truth on all probes.

## 3. Commands

```bash
npm run build
npm run mutate
# optional: npm run mutate -- --model shopping=fixtures/extract/shopping.live.json --model booking=fixtures/extract/booking.live.json --out reports/mutations.verify.json
```

## 4. Tests and regression

- `tests/mutations.test.ts`: ≥12 unique mutants, both apps, required categories, exact single
  occurrence in the original, probes exist in frozen scenarios, report honesty (detected requires
  model agreement; synthetic models flagged not extracted).
- `npm run lab:verify`: 42 scenarios / 408 steps / 0 failed (originals unchanged).
- All baseline tests preserved.

## 5. Known limitations

- Detection numbers are synthetic-model validation only. When a valid Gemini-extracted model exists,
  rerun `npm run mutate -- --model ...` to obtain extraction-based detection numbers; the report
  labels the model's `geminiModel` and `extracted` flag.
- Probes are a subset of scenarios chosen to expose each mutation, not the full 42-scenario suite
  per mutant (the original baseline itself is verified on the full suite by `npm run lab:verify`).
- A mutation that changes only unobservable styling would be `missed` by construction; all current
  mutants change observable values, messages or navigation.
