# EL-07 — Independent validation on an existing open-source application

**Status: PARTIAL — live extraction succeeded on 2027-01-01 and the model compiles.** Corrected
step accuracy over all authored steps is **10/34 (29.4%)** (recording 3/8, held-out 4/11,
boundary 3/6 compared steps, with 9 not-compared and 15 unmodelled steps reported separately);
one predicted branch was confirmed live; the actual-model mutation run detected 3/6 (50%). The
model covers only the bill input and the 20% preset, so the acceptance targets are missed. See
[EL-03-R02-LIVE-EXTRACTION.md](EL-03-R02-LIVE-EXTRACTION.md),
[EL-03-R03-BUDGET-QUALITY.md](EL-03-R03-BUDGET-QUALITY.md) and
`reports/tip-calculator.verify.json`.

## 1. Application selection and provenance

| Item | Value |
|---|---|
| Repository | [Hasalawa/tip-calculator](https://github.com/Hasalawa/tip-calculator) |
| Commit | `9a7a9f3618e31eb8c490ab225c5c616e571fab5d` |
| Licence | MIT (vendored `LICENSE` preserved) |
| Vendored at | `thirdparty/tip-calculator/` |
| Provenance record | `thirdparty/tip-calculator/PROVENANCE.md` |

The application is a small, deterministic tip calculator (bill, tip percentage, preset buttons,
split toggle, people stepper, theme toggle) that exercises typed input, arithmetic, conditional
derived values and toggles over the UI. It was not written by the team. Only its rendered pixels
were intended to be sent to Gemini; its source code, DOM selectors, scenario inputs and expected
answers are never included in prompts.

## 2. Recordings (video evidence)

- Three neutral recordings of the vendored application were produced with
  `node tools/thirdparty/record.mjs` and verified readable:
  `recordings-local/application-c_recording_01.webm` (6.12 s),
  `application-c_recording_02.webm` (7.20 s), `application-c_recording_03.webm` (8.92 s).
- Manifest: `fixtures/thirdparty/recordings.manifest.json` (recording ids, files, durations,
  digests; all three resolved and readable).
- The `.webm` files are gitignored; they are regenerable from the vendored app and manifest.

## 3. Independent scenarios and frozen oracle

- `fixtures/thirdparty/tip-calculator/scenarios.json`: 10 authored scenarios — 3 `recording`,
  4 `heldout`, 3 `boundary` — fixed before any extraction. Only the recording tier was recorded
  into video; held-out and boundary scenarios are never shown to Gemini.
- `fixtures/thirdparty/tip-calculator/expected.json`: frozen ground truth captured from the live
  vendored app, 10 scenarios / 34 steps.
- Oracle self-check (offline, no Gemini): `node tools/thirdparty/verify-live.mjs --check` →
  **34 steps, 34 matched, 0 failed** (re-run 2027-01-01).
- Tooling: `tools/thirdparty/verify-live.mjs` (`--write` / `--check`) and
  `tools/thirdparty/record.mjs`.

## 4. Live extraction attempts and budget ledger

The assignment allows at most 8 Gemini generation requests in total (Phase A max 6, EL-07 max 2).
All 8 have been used. The final two requests were the EL-07 budget:

| # | Time (UTC) | Purpose | Model | Result | Latency |
|---|---|---|---|---|---|
| 7 | 12:42:33 | EL-07 extraction, 3 recordings, schema on | gemini-3.8-flash | **503 UNAVAILABLE** (`GEMINI_UNAVAILABLE`) | 3164 ms |
| 8 | 12:52:33 | EL-07 extraction, 3 recordings, schema on | gemini-3.8-flash | **400 INVALID_ARGUMENT** (`GEMINI_INVALID_REQUEST`) — "The specified schema produces a constraint that has too many states for serving" | 74510 ms |

Requests 1–6 were the EL-03 Phase A attempts (documented in
[docs/EL-03-EXTRACTION.md](EL-03-EXTRACTION.md)). Request 8 failed in the provider's schema
validation before producing any model output, likely because the response schema was too large
for a three-recording prompt; the budget does not allow another attempt (for example with the
response-schema toggle disabled, which succeeded technically on request 6). The full log is in
`reports/live/thirdparty.extract.log`; no API key appears in it.

Pipeline changes made while preparing this milestone:

- Extraction normalization drops non-contract `id` keys returned inside `variables`/`derived`
  and records an `EXTRACTION_NORMALIZED` warning diagnostic (observed on request 6 when the
  response schema was off). This is a narrow, recorded normalization, not a contract relaxation.
- The CLI manifest loader resolves recording paths from the repository root, fixing a path bug
  that previously failed before any request was sent.

## 5. What is not done

- No `extracted.model.json` exists for the third-party app; compile/verification scoring of a
  Gemini-extracted third-party model did not run.
- EL-07 acceptance ("recorded, extracted, compiled and scored") is therefore **not met**; the
  milestone is reported as PARTIAL with the blocker above, not as complete.
- If quota is granted later, `node dist/cli/main.js extract --manifest
  fixtures/thirdparty/recordings.manifest.json --app tip-calculator --label application-c --out
  fixtures/thirdparty/tip-calculator/extracted.model.json` regenerates the extraction (consider
  `GEMINI_RESPONSE_SCHEMA=off` for large multi-recording prompts), then score against the frozen
  oracle with the harness. The lab UI already lists a `tip-calculator-extracted` model
  automatically when that file exists.

## 6. Reproduce offline

```bash
node tools/thirdparty/verify-live.mjs --check   # 10 scenarios / 34 steps against the vendored app
```

No network, no Gemini key.
