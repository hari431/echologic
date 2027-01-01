# EL-03 — Recording and live Gemini Extraction

**Status: PARTIAL — implementation complete and offline-verified; live Gemini extraction blocked.**
**Blocker:** no `GEMINI_API_KEY` was present in the execution environment and the key request was
not answered during this window. No live generation request was issued (0 / 6 budget used).
The exact failure mode is covered by the `GEMINI_API_KEY_MISSING` structured response from both the
CLI (`npm run extract`) and the API (`POST /api/extract`). Everything below except the live call
is implemented, tested and committed.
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

`npm run lab:record` starts the local lab server, opens a fresh Chromium context per scenario with
1920×... viewport recording (1280×800 webm), drives only the scenario's actions with pauses so each
action is readable, saves to `recordings-local/<recordingId>.webm`, then verifies each file:

- EBML/WebM magic bytes (`1a 45 df a3`),
- non-zero byte size and SHA-256 digest,
- duration and video dimensions read back through Chromium's video decoder,
- visible-action readability: ten sampled frames (5 %–95 %) must be non-blank and at least one
  (short clips) or two (longer clips) frame pairs must visibly differ.

`--verify-only` re-verifies existing recordings and rewrites the manifest.

### Recording inventory (durations in ms)

| Recording id | Scenario | Duration | Bytes | SHA-256 (prefix) | Readable |
|---|---|---:|---:|---|---|
| `application-a_recording_01` | shop-rec-01 | 8640 | 1280599 | `5d4c568c794e5f1d…` | yes |
| `application-a_recording_02` | shop-rec-02 | 7800 | 966188 | `d70bc8bf6a522b31…` | yes |
| `application-a_recording_03` | shop-rec-03 | 8440 | 1048300 | `11d7e8d6a8bff054…` | yes |
| `application-a_recording_04` | shop-rec-04 | 8600 | 1272977 | `29098b1665fe15dc…` | yes |
| `application-a_recording_05` | shop-rec-05 | 4360 | 677111 | `b2bd0a7fc9055e8f…` | yes |
| `application-a_recording_06` | shop-rec-06 | 2520 | 313518 | `070df35854326be6…` | yes |
| `application-b_recording_01` | book-rec-01 | 10800 | 1243671 | `d8d7f7f452533e63…` | yes |
| `application-b_recording_02` | book-rec-02 | 10000 | 1098323 | `a99126cccc347d8f…` | yes |
| `application-b_recording_03` | book-rec-03 | 10760 | 1180412 | `925709282f719b3c…` | yes |
| `application-b_recording_04` | book-rec-04 | 5960 | 846831 | `604937f932f87a95…` | yes |
| `application-b_recording_05` | book-rec-05 | 10680 | 1250155 | `c18fa9034aa342c4…` | yes |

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

- `npm run typecheck` — clean.
- `npm run build` — clean (core).
- `npm test` — 226 tests across 17 files pass, including 28 EL-03 tests (prompt boundary, pipeline
  success/repair/retry/budget/cleanup/validation, limiter, server service guards, no key leakage).
- `npm run web:build` — Next.js production build succeeds; routes `/`, `/api/extract`,
  `/api/status`, `/lab/[...path]`.
- Runtime probe of the built server: `GET /api/status` returns
  `{"geminiKeyConfigured":false,"budget":{"limit":6,"used":0,"remaining":6}}`; a real multipart POST
  to `/api/extract` returns HTTP 503 with `status: "key-missing"` and **makes no Gemini call**;
  `/lab/shopping/` and `/lab/shopping/core.js` serve the demo apps.
- `node tools/lab/record.mjs` — 11/11 recordings recorded and readable.

### Live Gemini extraction — not performed

Blocked by the missing `GEMINI_API_KEY`. Request count: **0**. Tokens: **0**. Latency: **n/a**.
To complete: set `GEMINI_API_KEY` in the host environment and run either the UI upload or

```bash
npm run extract -- --video recordings-local/application-a_recording_01.webm \
  --label shopping-1 --recording-id application-a_recording_01 --duration-ms 8640 \
  --out fixtures/extract/shopping.model.json
```

then repeat for `application-b_recording_01`. Cached artifacts under `fixtures/extract/` (when
present) are explicitly for offline EL-04/EL-05 tests only and are never served by the API.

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

- Live extraction for both applications remains unverified until a key is provided.
- Transport tests use an in-process fake; the real SDK path is type-checked and wired but has no
  recorded live trace. That is the single outstanding acceptance criterion for EL-03.
- The recording harness is a dev-time tool; `.webm` files are not committed (regenerable with
  `npm run lab:record`; digests in the manifest are from the recorded run).
- The Next.js app is a device-local server (bind default); no public deployment (EL-09).
