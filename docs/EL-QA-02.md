# EL-QA-02 — Extraction Reliability & Gemini Integration Stabilization

**Status: local PASS (2027-01-02; independent acceptance pending).**
Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `aab46bcd91bf2260b7d3f49f64795f82ffc4b37f` (`fix(EL-QA-01): close benchmark reporting integrity defect`).
Baseline validation: 383 passing tests across 31 test files.

Zero real Gemini API requests were made and no additional generation budget was consumed. The durable
budget remains `17/17` used (17 ledger records). No model, provider, prompt, schema, oracle, scenario,
verifier, mutation, historical report, UI or dependency was changed. The successful Gemini 3.6 Flash
reconstruction evidence is untouched.

---

## 1. Coverage matrix

| Area | Behaviour | Existing coverage | New EL-QA-02 coverage |
|---|---|---|---|
| Input validation | Missing/empty label, no recordings, too many recordings, malformed/unsupported media, media type mismatch, empty recording, oversized recording, invalid duration | `tests/extract.pipeline.test.ts` ("rejects bad uploads before any Gemini call", "rejects requests above the configured recording limit before upload"), `tests/extract.model-selection.test.ts` | "rejects empty, malformed and out-of-range metadata before upload" |
| Input validation | Invalid recording/model identifiers, duplicate recording ids, invalid durations | Partial (`INVALID_RECORDING_ID` exercised indirectly; duplicate ids untested) | Duplicate recording ids now rejected before upload (`DUPLICATE_RECORDING_ID`) |
| Gemini response handling | Valid structured response, truncated response, MAX_TOKENS, missing required fields, invalid references/expressions, ambiguous identifiers | `tests/extract.reliability.test.ts` (adapter + truncated/malformed), `tests/extract.pipeline.test.ts` | — |
| Gemini response handling | Empty response, unsupported enum values, out-of-range evidence metadata | Untested / partial | "rejects empty responses without accepting them as a model", "rejects unsupported enum values and out-of-range evidence metadata" |
| Gemini response handling | Provider safety-blocked responses (`finishReason` SAFETY/RECITATION/PROHIBITED_CONTENT/BLOCKLIST and SDK `promptFeedback.blockReason`) | None | "reports a safety-blocked response explicitly and issues no repair request", "reports a prompt-blocked response and maps the SDK prompt feedback field" |
| Provider failure handling | 429 retry/quota, 503 capacity retry, 400 non-retry, 500 provider error, timeout, cleanup | `tests/extract.pipeline.test.ts`, `tests/extract.reliability.test.ts` | "does not retry provider 5xx errors other than 503", "reports a network failure and a cancelled request without retrying or leaking model state" |
| Provider failure handling | Authentication errors (401/403), network failures (no HTTP status), aborted/cancelled requests | Untested | 401/403 classified as `GEMINI_AUTH_ERROR` (non-retryable); network and abort paths asserted |
| Budget integrity | Exhausted budget blocks generation, retry/repair accounted, durable cross-process budget, disabled repair | `tests/budget.durable.test.ts`, `tests/extract.pipeline.test.ts`, `tests/extract.reliability.test.ts` | "uses an isolated durable ledger and blocks an exhausted budget before upload", "accounts for a simulated failed request in the isolated ledger without extra attempts", "never issues a repair request when repair passes are disabled and reports failure honestly" |
| Budget integrity | No repair request after a safety block; isolated temp ledgers | None | Covered in the safety-block and temp-ledger tests (all new ledgers live in `mkdtemp` directories) |
| Extraction integrity | Failed extraction not registered, invalid output not returned as a model, no API key in error messages, generic prompt | Partial (`extract-service` key test, prompt boundary tests) | "never registers a failed extraction", "keeps error results free of a compiled model on validation failure", credential redaction tests, limits alignment test |

`tests/extract.qa02.test.ts` adds 16 regression tests; all existing tests remain unchanged.

---

## 2. Confirmed defects and root causes

1. **Duplicate recording identifiers were accepted.** `validateRequest` validated each recording id
   format but never checked uniqueness. Two recordings with the same `recordingId` produced a model
   whose server-bound `source.recordings` contained duplicate ids, making transition evidence
   ambiguous (the compiler resolves durations by id map, last-wins).
2. **Provider safety-blocked responses were not recognized.** Candidate `finishReason` values such as
   `SAFETY`, `RECITATION`, `PROHIBITED_CONTENT` and `BLOCKLIST`, and the SDK's
   `promptFeedback.blockReason`, were treated like ordinary invalid JSON/model output. A blocked
   response therefore produced a misleading `INVALID_JSON` / `MODEL_VALIDATION_FAILED` diagnostic and
   could trigger an extra repair generation request.
3. **Empty responses were reported as truncated.** `parseJsonLeniently` matched the JSON.parse error
   text `Unexpected end of JSON input` for an empty string, classifying an empty response as
   `EXTRACTION_TRUNCATED_RESPONSE`.
4. **Authentication failures were misclassified as invalid requests.** HTTP 401/403 shared the
   generic 4xx path and returned `GEMINI_INVALID_REQUEST`, which is an inaccurate diagnosis for a
   credential problem.
5. **Provider error messages were returned unfiltered.** Transport errors were copied into the
   returned `message` verbatim, so a provider message that echoed a credential would reach the API
   response and diagnostics.

No defects were found in the existing budget reservation path, retry bounds, SDK automatic-retry
disablement, adapter normalization, truncation detection for non-empty responses, or model
validation/compilation rejection behavior.

---

## 3. Implemented fixes

- `src/extract/pipeline.ts`
  - Rejects duplicate recording ids with `DUPLICATE_RECORDING_ID` before upload.
  - Treats an empty response body as invalid JSON with an explicit `the response was empty` message
    (non-truncated).
  - Detects blocked `finishReason` values and SDK `promptFeedback.blockReason`, returns
    `extraction-failed` with code `GEMINI_RESPONSE_BLOCKED` and located diagnostic, skips repair
    requests, keeps budget accounting and cleanup intact.
  - Sanitizes returned error messages through `sanitizeDiagnosticText` with optional caller-supplied
    secrets (`redactSecrets`), redacting the raw key and credential-shaped tokens.
- `src/extract/transport.ts`
  - Classifies 401/403 as `GEMINI_AUTH_ERROR` (non-retryable).
  - Surfaces `promptFeedback.blockReason` as `promptBlockReason` on the generate response.
- `src/server/extract-service.ts`
  - Passes the configured API key as a redaction secret into the pipeline.
- `tests/extract.qa02.test.ts` — 16 new regression tests covering the five defects and the new
  coverage matrix entries.

No dependency, prompt, schema, model, provider, UI or evidence change was made.

---

## 4. Validation results

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm test` | PASS — 399 tests across 32 files (383 baseline + 16 new) |
| `npm run build` | PASS (exit 0) |
| `npm run web:build` | PASS (exit 0) |
| `git status` review | Only EL-QA-02 files staged/committed; pre-existing unrelated verify-profile working-tree changes preserved and excluded |

---

## 5. Protected evidence verification

SHA-256 digests verified unchanged against baseline `aab46bc` (identical before and after the changes):

| Artifact | SHA-256 |
|---|---|
| `reports/el-03-r08/tip-calculator.compact.model.json` | `7c5c1de6a7123c1261d133ca73b591631cd0db1f8c025da631fd996a1a2a63d4` |
| `reports/el-03-r08/application-c-compact.verify.json` | `daf35c6d92d5654243ca0a09833ec9cf6f8e26c1af54104493ac77c0cf8f47d9` |
| `reports/el-03-r09/application-c-compact.verify.json` | `8b396adf83817377a67edd6bd858caeba459cf56c243948b7614781e949784f5` |
| `reports/el-03-r09/tip-calculator.compact.mutations.json` | `ed666e7cccdf06c20ab2f7bcd1584abda9cbfc2324eff3f7e13d57917a4071ea` |
| `reports/el-03-r09/evaluation.json` | `34ac5fb39a9df4aa6e9672594ee6bd6f682ebf4d6a7da76d108ecdcedd0724a7` |
| `fixtures/thirdparty/tip-calculator/scenarios.json` | `15a760337406a3e871f1ff5dd2c76deae4f3355ce9a2f644b3ddf07e3b7f6362` |
| `fixtures/thirdparty/tip-calculator/expected.json` | `17af8eedd80de035713e644b9e572f3329812b4f688a60b5a0ccda48f86876e9` |

The successful R08 Gemini 3.6 Flash model, its compiled digest, verification reports, mutation
report and frozen benchmark oracles are intact.

## 6. Budget verification

- `data/generation-budget.json` SHA-256 unchanged: `a1486af2e393c54b0b4fa19513cb1bb0e7cae698a1b605a5ec6ce45c25f3edac`
  (baselineUsed 13, reserved 4, used 17/17).
- `data/extraction-usage.jsonl` unchanged: 17 records, SHA-256
  `64a51c9209365386154e13cc64e7bc1aad96b7f0853d405c93996767a995d423`.
- All new budget tests use isolated temporary ledgers under `os.tmpdir()` and cleaned them up; no
  real ledger file was written.

## 7. Remaining limitations

- Verification is offline only (mock transports + SDK-shaped fakes); no live Gemini request was made.
  Live provider behaviour for the new safety-block and auth classifications is inferred from the SDK
  types and documented error shapes, not observed live.
- Cancellation is supported only as an `AbortError` classification mapped to `EXTRACTION_TIMEOUT`;
  callers cannot inject their own abort signal into the pipeline.
- The provider does not distinguish transient rate limits from quota exhaustion in the payload; both
  remain bounded, budgeted retries after which the result is `quota-exhausted`.
- Unknown future provider `finishReason`/`blockReason` values fall back to standard JSON/model
  validation handling until explicitly enumerated.
- The prompt v4 wording is unchanged (it contains generic illustrative control examples but no
  application names, coefficients, or benchmark data) to preserve the successful R08 reconstruction
  and prompt version.
- Pre-existing working-tree modifications in `src/verify/contracts.ts`, `src/verify/generic.ts` and
  `fixtures/verify/profiles/tip-calculator.json` were not authored in this milestone; they were
  preserved and excluded from the EL-QA-02 commit.
- Independent acceptance has not yet been performed.

## 8. Verdict

**LOCAL PASS** — five bounded reliability defects confirmed by failing tests and fixed, 16 new
regression tests added, all 399 tests, typecheck and both builds pass, protected evidence and the
17/17 budget are unchanged, and zero real Gemini requests were made.
