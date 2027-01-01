# EL-03 — Recording and live Gemini Extraction

**Status: PARTIAL — implementation complete and live-tested. EL-03-R02 (2027-01-01) produced one
valid compiled Gemini-extracted model for the third-party tip calculator; shopping and booking
did not validate. The append-only ledger now holds 13 generation records; see
[EL-03-R02-LIVE-EXTRACTION.md](EL-03-R02-LIVE-EXTRACTION.md).**
Historical Phase A note: with the earlier six-request budget, no valid extracted model was obtained. Five of the six generation attempts were HTTP 503
capacity failures (three automatic retries on the first request, then two later single attempts,
including the fallback model); the sixth returned a structured response (31.9 s, 7,343 tokens) that
failed strict Zod validation only because the model added unrecognized `id` keys on variables and
derived values when the response schema was disabled for that diagnostic attempt. The repair pass
could not run because the six-request cap was exhausted. See §6 for the full ledger.
**Repository:** `C:\Muni\echologic` · branch `main` · baseline `288f5f1`

---

## 1. What exists now

| Path | Responsibility |
|---|---|
| `tools/lab/driver.mjs` | Shared Playwright step driver for both demo applications |
| `tools/lab/record.mjs` | Records the 11 frozen recording-tier scenarios to neutral webm names, verifies container integrity, duration, SHA-256 and frame readability, writes `fixtures/lab/recordings.manifest.json` |
| `fixtures/lab/recordings.manifest.json` | Recording inventory with neutral ids, digests, durations, dimensions and readability evidence (video files stay in git-ignored `recordings-local/`) |
| `app/` | Next.js App Router application (React/TypeScript): laboratory page, API routes, static lab route |
| `app/page.tsx` | Minimal upload + extraction inspection UI (consent gate, neutral label, diagnostics, usage, compiled digest, model viewer) |
| `app/api/extract/route.ts` | Server-side upload route; performs the live Gemini call per upload (no cached substitute) |
| `app/api/status/route.ts` | Budget, key-configured flag and recent usage (never the key) |
| `app/lab/[...path]/route.ts` | Serves the isolated EL-02 demo apps from `public/lab` for the UI |
| `src/extract/limits.ts` | Model pin (`gemini-3.8-flash`), prompt version, upload caps, timeouts, retry and budget constants, container sniffing |
| `src/extract/prompt.ts` | Closed system instruction, prompt-injection framing, neutral-metadata delimiter, label sanitisation, allowlisted regex shapes |
| `src/extract/json-schema.ts` | JSON Schema for structured output (model body; provenance bound server-side) |
| `src/extract/transport.ts` | `@google/genai` transport (Files API upload/get/delete, structured `generateContent`), error classification, SDK retry disabled |
| `src/extract/pipeline.ts` | Validate → temp file → upload → processing poll → generate → Zod + semantic validation → one repair → guaranteed cleanup |
| `src/extract/limiter.ts` | Generation request budget, concurrency semaphore, per-client limiter, jittered backoff |
| `src/extract/temp-store.ts` | Per-request temporary recording store (FS and in-memory test double) |
| `src/extract/usage.ts` | Usage records (request, purpose, model, latency, tokens, error code) with no credential field |
| `src/server/extract-service.ts` | Server-only service: consent, rate limit, key presence, persisted request count, response shaping |
| `src/cli/extract.ts` | `npm run extract` CLI for the same live path |
| `tests/extract.pipeline.test.ts` | 28 offline tests with a fake transport |

## 2. Recording harness

`npm run lab:record` starts the local lab server, opens a fresh Chromium context per scenario with a 1280×800 webm video recording, drives only the scenario's actions with pauses so each
action is readable, saves to `recordings-local/<recordingId>.webm`, then verifies each file:

- EBML/WebM magic bytes (`1a 45 df a3`),
- non-zero byte size and SHA-256 digest,
- duration and video dimensions read back through Chromium's video decoder,
- visible-action readability: ten sampled frames (5 %–95 %) must be non-blank and at least one
  (short clips) or two (longer clips) frame pairs must visibly differ.

`--verify-only` re-verifies existing recordings and rewrites the manifest.

### Recording inventory (recorded with a 900 ms dwell between actions)

| Recording id | Scenario | Duration | Bytes | SHA-256 (prefix) | Actions | Readable |
|---|---|---:|---:|---|---:|---|
| `application-a_recording_01` | shop-rec-01 | 11840 | 1530370 | `16bf2786dd04ff1f…` | 9 | yes |
| `application-a_recording_02` | shop-rec-02 | 10720 | 1216496 | `e40b46ba5c882e7e…` | 8 | yes |
| `application-a_recording_03` | shop-rec-03 | 11800 | 1324763 | `3ff78f3b24ad1244…` | 9 | yes |
| `application-a_recording_04` | shop-rec-04 | 11840 | 1568303 | `4ec68a32964257b3…` | 9 | yes |
| `application-a_recording_05` | shop-rec-05 | 5720 | 919565 | `d5e803449ab12b03…` | 3 | yes |
| `application-a_recording_06` | shop-rec-06 | 3400 | 478664 | `50c9e715e8aeb3b7…` | 1 | yes |
| `application-b_recording_01` | book-rec-01 | 14680 | 1591745 | `b43e3e6f1bc7eefe…` | 12 | yes |
| `application-b_recording_02` | book-rec-02 | 13680 | 1403540 | `8d93b29b4d04ec80…` | 11 | yes |
| `application-b_recording_03` | book-rec-03 | 14680 | 1513840 | `203a1fc1329b3a92…` | 12 | yes |
| `application-b_recording_04` | book-rec-04 | 8120 | 972524 | `d0ed99a9034cd97d…` | 5 | yes |
| `application-b_recording_05` | book-rec-05 | 14640 | 1515248 | `29abd20107f26210…` | 12 | yes |

Full 64-character digests are in `fixtures/lab/recordings.manifest.json`. Video files are evidence
under `recordings-local/` (git-ignored), never committed. The manifest includes the local
`scenarioId`/`app` provenance; neither is ever placed in a Gemini request.

## 3. Evidence boundary and prompt-injection resistance

- Only the video file, the neutral label and neutral recording ids/durations cross into Gemini.
- `src/extract/prompt.ts` contains no reference to `fixtures/lab`, the oracle, expected outcomes,
  scenarios or application source; a test pins this.
- The system instruction states that recording content is untrusted data and that any
  instruction-like text inside the video must be modelled, not followed; user metadata is wrapped in
  `<<<RECORDING_EVIDENCE_METADATA>>>` delimiters.
- Output is constrained by the JSON Schema and validated with Zod plus the deterministic compiler;
  free-form prose is rejected. Nothing from the model is ever evaluated as code.
- The UI states the free-tier data caveat and requires an explicit authorization consent checkbox.

## 4. Live path, quota protection and cleanup

- Model pinned to `gemini-3.8-flash`; SDK automatic retries are disabled so our policy is the only
  retry loop.
- Generation budget: 6 requests per assignment (env `GEMINI_MAX_GENERATION_REQUESTS` overrides;
  reused persisted usage counts on restart); every attempt, retry and the single repair pass is
  counted before the call. With no budget left the request is rejected before upload.
- Bounded retries: at most two on 429/503 with exponential backoff plus jitter; non-429 4xx are not
  retried. Timeouts (upload, processing poll, generation) produce structured failures.
- Since EL-03-R01, HTTP 503 capacity failures are capped at one retry with a longer backoff
  (`maxCapacityRetries = 1`, 5 s base) so repeated capacity errors preserve the generation budget;
  the live pipeline also sends the simplified `GEMINI_EXTRACTION_SCHEMA` and persists sanitized
  raw responses for offline troubleshooting. See
  [docs/EL-03-R01-EXTRACTION-RELIABILITY.md](EL-03-R01-EXTRACTION-RELIABILITY.md).
- Concurrency semaphore (1 by default) and per-client sliding-window limits (3/min, 10/day).
- The uploaded Gemini file and the local temp recording are deleted in `finally` on success and on
  every failure path (tests assert deletion for success, bad model, 500, failed processing, timeout).
- Usage records contain request id, purpose, model, startedAt, latency, attempt, ok, token counts
  and error code — never the API key. A test asserts the key never appears in a response or log.

## 5. UI

`app/page.tsx` provides: neutral label, file picker (webm/mp4, up to 3, 100 MB each), consent gate,
upload → extraction → status badge, diagnostics list, usage table (tokens/latency), budget and
key-configured indicator, compiled digest and the returned behavioural model JSON. It also links to
the isolated lab applications. Screenshot: `docs/screenshots/el-03-extraction-ui.png`.

## 6. Verification performed

- `npm run typecheck`, `npm run build` — clean.
- `npm test` — 226 tests passed at EL-03 (28 EL-03 tests); 250 pass after EL-03-R01 (48 extraction
  tests).
- `npm run web:build` — succeeds.
- `node tools/lab/record.mjs` — 11/11 recordings: EBML magic, duration, dimensions, readable
  frames at every action timestamp (non-blank, text-like edge density), visible frame change
  between consecutive actions, and dwell ≥ 800 ms (observed minimum 923 ms).
- Runtime probe of the built server: `/api/status` reports the live budget and key state; a real
  multipart upload through the UI triggered a live Gemini call (see below).

### Live Gemini ledger (Phase A, 6 / 6 requests used)

| # | Time (UTC) | Model | Outcome | Latency | Tokens |
|---:|---|---|---|---:|---:|
| 1 | 12:10:56 | gemini-3.8-flash | 503 UNAVAILABLE (retry 0) | 6965 ms | — |
| 2 | 12:11:06 | gemini-3.8-flash | 503 UNAVAILABLE (retry 1) | 2536 ms | — |
| 3 | 12:11:13 | gemini-3.8-flash | 503 UNAVAILABLE (retry 2) | 11511 ms | — |
| 4 | 12:20:52 | gemini-3.8-flash | 503 UNAVAILABLE (single attempt) | 2235 ms | — |
| 5 | 12:26:14 | gemini-3.7-flash (availability fallback) | 503 UNAVAILABLE | 3701 ms | — |
| 6 | 12:30:25 | gemini-3.8-flash | 200 response, **invalid-model** | 31882 ms | 7343 (2575 in / 3957 out) |

The sixth call was triggered by a real upload of all six shopping recordings through the running
Next.js UI (`tools/web/live-extract.mjs`). The request succeeded technically and returned a JSON
model body; strict validation reported 19 diagnostics, all of the form `variables[i]: Unrecognized
key: "id"` / `derived[i]: Unrecognized key: "id"` because the response-schema toggle was disabled
for that diagnostic attempt. The context is in `reports/live/shopping.extract.json`.

**Evidence diagnostics performed without generation quota:** `ai.files.upload` + `files.get`
reached `ACTIVE`, and `models.countTokens` returned 201 tokens for a sample recording, proving the
Files API and transport path are correct; `models.list` confirmed `gemini-3.8-flash` and
`gemini-3.7-flash` are offered. The failures were server-side capacity (503) responses.

**No extraction artifact exists** for either application; EL-04 live-artifact compilation and the
EL-05 full conformance benchmark therefore could not run. No cached or synthetic artifact is
presented as a Gemini extraction.

Two further generation requests (7 and 8) were later allocated to EL-07 using the remaining
budget: request 7 returned 503 (12:42 UTC) and request 8 returned 400 `INVALID_ARGUMENT` on
response-schema complexity (12:52 UTC). The assignment budget is now 8/8 used; see
[docs/EL-07-THIRD-PARTY.md](EL-07-THIRD-PARTY.md).

## 7. Dependencies and licences

| Package | Version (pinned) | Licence | Used for |
|---|---|---|---|
| `@google/genai` | 3.12.0 | Apache-2.0 | Files API + structured generation (server-only) |
| `next` | 16.5.3 | MIT | UI and API routes |
| `react` / `react-dom` | 19.3.1 | MIT | UI |
| `zod` | 4.6.7 | MIT | contract validation |
| `@types/react` / `@types/react-dom` | 19.3.4 / 19.3.0 | MIT | React typings (dev) |

All versions are exact and locked in `package-lock.json`.

## 8. Known limitations

- Live extraction for both applications remains unverified: a key was configured and the real SDK
  path executed, but the 8/8 generation budget produced no valid model (see the ledger above and
  EL-03-R01 §8 for the minimal-request validation plan).
- The real SDK path has live transport traces (upload/get/ACTIVE, countTokens, and request #6's
  successful 200) but no valid extraction artifact; EL-04/EL-05 scoring of a live model is still
  outstanding.
- The recording harness is a dev-time tool; `.webm` files are not committed (regenerable with
  `npm run lab:record`; digests in the manifest are from the recorded run).
- The Next.js app is a device-local server (bind default); no public deployment (EL-09).
