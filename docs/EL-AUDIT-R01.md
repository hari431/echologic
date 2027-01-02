# EL-AUDIT-R01 — Multi-Recording Evidence Integrity

> Residual caveats and follow-up corrections are recorded in [EL-AUDIT-R01-CLOSE.md](EL-AUDIT-R01-CLOSE.md) and [EL-AUDIT-02.md](EL-AUDIT-02.md).

## Scope

Follow-up remediation on latest `main` after EL-UI-02 (`844a3e3`). This fixed the confirmed multi-recording transport defect, removed demo-specific tax assumptions from the default extraction prompt, added offline SDK-payload regression coverage, and annotated affected historical evidence. No Gemini generation requests were made. No paid services were used. No environment files, usage ledgers, or frozen benchmark result values were modified.

## A. Root cause (confirmed)

`src/extract/pipeline.ts` uploaded every recording and polled every uploaded file to `ACTIVE`, but generation sent only the first uploaded file:

- Before: `file: uploaded[0] as UploadedGeminiFile` in the `generate()` request.
- The user prompt still said "The attached videos are the recordings..." and listed every recording id/duration, so the request contract claimed multi-recording evidence while transport attached one file.

`src/extract/transport.ts` also modeled generation as a single `file` and emitted one `fileData` part.

## Corrected transport payload structure

Generation now accepts `files: readonly UploadedGeminiFile[]` and builds the real Gemini SDK request as:

```ts
contents: [{
  role: "user",
  parts: [
    ...files.map((file) => ({
      fileData: { fileUri: file.uri, mimeType: file.mimeType },
      videoMetadata: { fps: EXTRACTION_LIMITS.videoFps },
    })),
    { text: userPrompt },
  ],
}]
```

Integrity guarantees:

- Uploads are stored in request order and uploaded in that same order.
- Every upload is polled until `ACTIVE` before generation.
- Generation fails closed if any recording is missing (`MISSING_UPLOADED_RECORDING`).
- The same ordered `files` array is used for extract and repair generation.
- Video sampling config remains `videoMetadata.fps = EXTRACTION_LIMITS.videoFps` on every video part.
- Cleanup still deletes every uploaded Gemini file/temp recording on success and failure paths.
- Budget reservation remains before each Gemini generation call; no extra Gemini calls were added.

## B. Prompt/evidence boundary changes

`src/extract/prompt.ts` default prompt (v4) now:

- removes the demo-specific `8.25%` tax example and fixed `825/10000` coefficient;
- uses domain-neutral calculation guidance ("subtotals, discounts, shipping, taxes, totals, tips, per-person amounts, fees, or other visible computed outputs");
- instructs the model to derive rates/coefficients from visible evidence and to never assume unseen tax/discount/fee/currency rules;
- keeps v3 completeness/evidence-grounding rules (enumerate controls, self-transitions, input handling, evidence spans, unsupported/hypothesis discipline).

Benchmark extraction identifiers remain opaque (`application-a_recording_01` style) in the manifest/CLI flow; labels remain neutral data. No demo source, DOM, selectors, oracle, expected outputs, or mutation definitions are included in prompt construction.

Recording-count limits were reconciled: `EXTRACTION_LIMITS.maxRecordings = 8` is now the shared limit used by schema (`MODEL_LIMITS.maxRecordings`), pipeline validation, API (`MAX_FILES`), and Reconstruct UI copy/selection through `src/extract/shared-limits.ts`.

## C. Historical evidence correction

Affected requests (pre-fix transport could attach only the first uploaded file even when multiple recordings were listed):

| Artifact | Request/evidence | Recordings listed | Impact |
|---|---|---:|---|
| `reports/live/shopping.extract.json` | requestIds `9955e9be...`, `e1de9c6f...`, `efc34b13...` (failed/retried; final repair hit 503) | 6 | Request metadata listed 6 recordings; pre-fix generation transport could attach only the first uploaded file. No successful multi-recording model was accepted. |
| `fixtures/extract/shopping.live.json` | request `efc34b13-cf77-4f55-a0d5-3563d6024ca0`, preserved raw response `fixtures/extract/shopping.raw-request-12.json` | 6 | Recovered from a preserved raw response whose request listed 6 recordings, but the pre-fix transport attached only the first file. Treat as single-recording-evidence extraction with incomplete multi-recording coverage; do not claim all 6 recordings were analyzed. |
| `fixtures/thirdparty/tip-calculator/extracted.model.json` | provenance in model meta/reports (`el03-extract-v2`) | 3 | Pre-fix multi-recording request; only first uploaded recording was actually attached by transport. Coverage/evidence claims must be read as partial. |
| `reports/benchmark-audit.json` rows for shopping-recovered-gemini/tip-calculator-gemini | audit/provenance rows | 6 / 3 | Metrics preserved; the caveat is attached through `fixtures/provenance/historical-evidence-caveats.json` and surfaced in models, reports, UI and benchmark exports by EL-AUDIT-R01-CLOSE. |

Not affected by this specific transport defect:

- `fixtures/reference/shopping.model.json`, `fixtures/reference/booking.model.json` — synthetic reference models (`el06-reference-v1`), not Gemini multi-recording uploads.
- Frozen scenarios, oracle expected outputs, mutation suites, and usage ledger totals were preserved unchanged.

## D. Validation (offline)

- `npm run typecheck` — pass.
- `npm test` — pass (24 files, 299 tests).
- `npm run build` — pass.
- `npm run web:build` — pass.

New/updated offline regressions:

- `tests/extract.pipeline.test.ts`: asserts actual Gemini generation request contains one/two/max-recording file parts in order; rejects >max recordings before upload; cleans up on middle-upload failure and processing failure.
- `tests/extract.reliability.test.ts`: asserts real SDK request payload (`contents[0].parts`) contains one `fileData` video part per recording in order with configured `videoMetadata.fps`.
- Prompt test asserts no demo-specific tax coefficients/app names in default extraction prompt.

## Constraints / honesty

- Zero Gemini generation requests were made during this fix.
- No paid services used.
- No deployment performed.
- Browser verification/lifecycle checks were not run in this pass (no running app lifecycle change requested beyond code fix/tests/build); existing UI behavior was preserved by unchanged routes/components except the recording-limit copy bound to shared limit.
- Dynamic model registry and verification redesign were intentionally not implemented (EL-AUDIT-R02 scope).
