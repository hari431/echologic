# EL-03-R01 — Extraction Reliability

**Status: implementation complete, verified offline. Zero additional Gemini generation requests were
made.** The assignment budget remains 8/8 used. No extracted model exists yet; the final section
proposes a minimal-request live validation plan for when a fresh budget is authorized.

**Repository:** `C:\Muni\echologic` · branch `main` · baseline `5a3948e` (EL-08)

---

## 1. Was the raw JSON from request #6 recoverable? — No

**Finding: the raw response text from generation request #6 is not available anywhere locally, so
no sanitized copy, offline normalization, strict validation, compilation or conformance scoring of
it was possible.**

What was checked:

| Location | Result |
|---|---|
| `reports/live/shopping.extract.json` | Contains status, 19 diagnostic entries (`variables[i]`/`derived[i]` `Unrecognized key: "id"`), usage and budget only — **no model body** |
| `data/extraction-usage.jsonl` | Six usage lines for request `a6ba5938-6857-4c0c-9996-e8a0fcd054cf` (200, 2575 in / 3957 out) — metadata only |
| Repository tree (`fixtures/`, `reports/`, `data/`, `uploads/`, `.next/`) | No file containing a model body (`initialScreen` only appears in the EL-02/EL-06 reference and synthetic fixtures) |
| `recordings-local/` | Video evidence only |
| Local Capy work/operation directories (`~/.capy/work`, `~/.capy/operations`) | No raw response text or request transcript |

Why it cannot exist: at the time of request #6 the pipeline kept the raw text in memory for the
validation attempt and returned only structured diagnostics in the HTTP response. There was no
raw-response sink, and `tools/web/live-extract.mjs` persists only the `/api/extract` payload — for
`invalid-model` that payload has no raw text. The temporary recording and the uploaded Gemini file
were deleted in `finally` as designed.

**Not substituted:** no synthetic or reference model is presented as request #6's output. A
synthetic reproduction of the observed shape (variables/derived entries carrying a redundant `id`)
is used only in unit tests and is labelled as such.

**Prevented going forward:** §7 adds a sanitized raw-response and diagnostics store so a future
request's exact model body survives for offline troubleshooting.

An offline replay is available for any raw body that is recovered later: pass the parsed JSON to
`wrapAndValidate` (exported from `src/extract/pipeline.ts`), or run the CLI extraction only against
a local file in tests. The adapter accepts both the legacy canonical body (the request #6 shape) and
the new simplified shape.

---

## 2. Official Gemini structured-output limits and the schema's complexity contributors

Sources (retrieved 2027-01-01):

- Gemini API — Structured outputs: <https://aistudio.google.com/docs/structured-output>
- Gemini platform — Structured output (supported fields, complexity guidance):
  <https://docs.cloud.google.com/gemini/platform/models/capabilities/control-generated-output>
- Google issue tracker / GenAI issue #660 — the "too many states for serving" error:
  <https://github.com/googleapis/python-genai/issues/660>

Key documented constraints:

- Gemini compiles the response schema into a constrained-decoding state machine. The request is
  rejected with `400 INVALID_ARGUMENT` when the state, branching or nesting limits are exceeded.
- Documented contributors: **long property names**, **enum values**, **array length limits
  (especially nested)**, **numeric bounds (`minimum`/`maximum`)**, **complex string formats**,
  **optional properties** and **`anyOf` union branches** (each multiplies branching paths).
- `minLength`, `maxLength`, `minProperties`, `maxProperties`, `uniqueItems`, `contains`,
  `minContains`, `maxContains` are **not enforced** by the grammar engine; the API strips and
  ignores them during normalization. `minItems` and `maxItems` **are** enforced, which is why each
  bound duplicates the item grammar and inflates the state count.
- Recommendation: move non-structural rules into descriptions/prompts and validate in application
  code; flatten nested objects/arrays; reduce optional properties, enums and unions; shorten names.

The legacy schema (`EXTRACTION_RESPONSE_JSON_SCHEMA` in `src/extract/json-schema.ts`) that produced
request #8's 400 had, by count:

| Contributor | Legacy schema | Simplified `GEMINI_EXTRACTION_SCHEMA` |
|---|---|---|
| `minItems`/`maxItems` bounds (nested) | 17 bounds: screens 64, elements 64, actions 256, variables 64, derived 128, transitions 1024, guards 16, effects 32, allowed 64, unsupported 64, branchHypotheses 32, plus top-level arrays | 0 |
| `pattern` | 2 (`id`, binding name) | 0 |
| `minLength`/`maxLength` | 22 | 0 |
| `minimum`/`maximum` numeric bounds | 2 (`evidence.tStartMs`/`tEndMs`) | 0 |
| `anyOf` unions | 6 (actions 2 branches, message 2, evidence 2, scalar 3 used twice) | 1 (scalar union only) |
| `additionalProperties` | 15 | 0 |
| Optional properties | 11 (includes optional `domain` sub-fields) | 6 |
| Top-level property names | `initialScreen`, `variables`, `branchHypotheses` | `initial`, `vars`, `hypotheses` |

`measureSchemaComplexity` computes a deterministic weighted estimate of these contributors. Measured
on the two schemas, the simplified schema scores **below 50 %** of the legacy score with zero
bounded arrays, string constraints and numeric bounds (pinned by a test).

The contract still enforces every bound after parsing — the limits were only removed from the
provider-facing constraint grammar, never from internal validation.

---

## 3. Simplified Gemini-facing schema and deterministic adapter

- **Schema:** `GEMINI_EXTRACTION_SCHEMA` in `src/extract/json-schema.ts` is what the transport now
  sends (`responseJsonSchema`). It keeps the same semantics with compact keys, unwrapped action
  objects (`variable`/`inputType` optional in the schema, still required by the contract for
  `input`/`select`), `nullable` message/evidence instead of null-or-object unions, and no bounds.
- **Adapter:** `adaptGeminiModelResponse` in `src/extract/adapter.ts` maps the simplified shape
  into the strict BehavioralModel body before the existing Zod schema and compiler run.

Adapter behavior (all deterministic, no network, no oracle/expected data):

| Input situation | Result |
|---|---|
| Compact keys `initial` / `vars` / `hypotheses` | Mapped to `initialScreen` / `variables` / `branchHypotheses`; recorded as `EXTRACTION_ALIAS_MAPPED` provenance |
| Redundant `id` on a variables or derived entry | Dropped with an `EXTRACTION_NORMALIZED` provenance note (the narrow request #6 normalization, preserved) |
| Missing required collection or field (e.g. no `unsupported`, input action without `variable`) | Left missing; strict Zod validation fails with a located `MODEL_SCHEMA` diagnostic — nothing invented |
| Unexpected field anywhere (e.g. `notes`) | Rejected as `EXTRACTION_UNEXPECTED_FIELD` — meaningful data is never silently discarded |
| Both an alias and its canonical key | Rejected as `EXTRACTION_AMBIGUOUS_FIELD` |
| Duplicate identifiers or derived/variable name collision | Rejected as `EXTRACTION_AMBIGUOUS_IDENTIFIER`; identifiers are never renamed or merged |
| Invalid references (screen, action, variable, recording) and malformed expressions | Rejected by the unchanged strict compiler with its existing diagnostic codes |
| Non-JSON or truncated response | Rejected with `EXTRACTION_TRUNCATED_RESPONSE` (or `INVALID_JSON`); no partial acceptance |
| `finishReason: MAX_TOKENS` | Rejected with `EXTRACTION_TRUNCATED_RESPONSE` even if it happens to parse |

The legacy `EXTRACTION_RESPONSE_JSON_SCHEMA` export remains for reference and offline replay; the
pipeline no longer sends it. `promptVersion` was bumped to `el03-extract-v2`, and the system
instruction was corrected: it previously described variables as "id-named bindings", which is the
likely cause of the redundant `id` fields. It now explicitly states that variables and derived
entries have no `id` field and documents the compact output keys.

---

## 4. Validation and normalization provenance

- Internal validation is unchanged: `behavioralModelSchema` (strict objects, identifier patterns,
  length limits, enum values) followed by `compileModel` (references, expression parsing/typing,
  reachability, evidence spans, hypothesis/transition links). No contract rule was relaxed.
- Normalization never invents or rewrites behavior: it only maps field aliases and drops the
  redundant `id`; every transformation is returned as a `NormalizationNote` (`path`, `message`,
  `code`).
- Provenance is surfaced in three places: the success response's `diagnostics` (severity
  `warning`), the new `normalization` array on `ExtractionOk`/`ServerExtractionResponse`, and the
  persisted outcome record (§7).

---

## 5. Retry and capacity-failure handling

Problem observed in EL-03 Phase A: request #1 consumed three generation requests (three 503
capacity failures) in one burst, and the remaining attempts were spent before any valid model was
obtained.

Change (`src/extract/pipeline.ts`, `src/extract/limits.ts`):

- HTTP 503 capacity failures are capped at **`maxCapacityRetries = 1`** per generation call
  (separate from the general `maxRetries = 2`).
- Capacity retries use a longer backoff (`capacityRetryBaseDelayMs = 5 000 ms` + jitter) than
  429 rate-limit retries (`2 000 ms` + jitter).
- 429 rate limiting keeps the existing two bounded retries.
- Every attempt is still reserved in the `GenerationBudget` before the call, so the cap is a
  budget-preservation policy, not an accounting change.
- With a 6-request budget, repeated 503s now consume at most 2 requests per extraction and the
  remainder stays available; tests assert budget `used = 2, remaining = 4` and that a subsequent
  extraction still succeeds.

---

## 6. Raw-response preservation and privacy/retention controls

New `src/extract/diagnostics-store.ts`:

- On each successful generation response the pipeline records a **sanitized** raw text plus
  metadata (request id, purpose, attempt, model, receivedAt, latency, finishReason, truncated) to
  `data/extraction-diagnostics/<requestId>/raw-<purpose>-<attempt>.txt` (git-ignored via `data/`).
- On completion it writes `outcome.json` with status, diagnostics, normalization notes, usage and
  attempt counts — never the prompt, video bytes or API key.
- **Sanitization:** configured secrets (the server passes `GEMINI_API_KEY`) and credential-shaped
  values (`AIza…`, `Bearer …`, `api_key=…`) are replaced with `[REDACTED_*]`; NUL/control bytes are
  stripped.
- **Retention:** `diagnosticsRetentionDays = 14` — request directories older than that are pruned
  on write.
- **Size cap:** `maxRawResponseBytes = 262 144` bytes per raw response, with an explicit
  `[truncated for diagnostics]` marker.
- Best-effort: a store failure never changes the extraction result. Disable with
  `EXTRACTION_DIAGNOSTICS=off`. The store is only created for the real transport; injected
  transports in tests use the in-memory implementation.
- The CLI and Lab API benefit automatically; the service passes the API key for redaction.

---

## 7. Tests (20 new, 250 total)

`tests/extract.reliability.test.ts` covers every requested case:

| Requirement | Tests |
|---|---|
| Unexpected redundant `id` fields | Drops `variables[i].id` / `derived[i].id` with provenance; raw input not mutated |
| Missing required behavior | Missing `unsupported` and input action without `variable` fail validation, no defaults invented |
| Invalid references and expressions | Unknown screen reference, malformed guard, undeclared identifier in derived value |
| Ambiguous identifiers | Duplicate variable, derived/variable shadowing, alias/canonical key collision |
| Schema complexity reduction | Forbidden keywords absent, action union flattened, nullable branches, complexity score ≤ 50 % of legacy, simplified schema actually sent |
| Truncated responses | Truncated JSON, `MAX_TOKENS` with parseable JSON, repair path records both raw responses |
| Normalization provenance | Notes on success diagnostics, `normalization` array, persisted in outcome record |
| Capacity failures and retry budget | 503 capped at 1 retry preserving budget, 429 still retries twice, small budget never exceeded |
| Diagnostics privacy | Secret/credential redaction, NUL stripping, retention pruning, key never stored |

Plus the full existing suite: `npm test` (250 tests), `npm run typecheck`, `npm run build`,
`npm run web:build`, and the Playwright browser regression suite (`npm run lab:verify`) — all
verified for this change; the browser suite was not modified.

---

## 8. Minimal-request live validation plan (not executed)

Budget remains **8/8 used**; nothing below has been run. This plan needs a fresh authorization.

**Proposed total: 4 generation requests** (3 primary + 1 contingency), one extraction per
application, in this order. Configure `GEMINI_MAX_GENERATION_REQUESTS=4` and
`GEMINI_MAX_RETRIES=0` for the run so the pipeline cannot burn the contingency automatically; the
new capacity retry is disabled by `GEMINI_MAX_RETRIES=0` (the 429/503 retry cap is derived from
`maxRetries`). Keep `GEMINI_RESPONSE_SCHEMA` at its default (`json-schema`) — the simplified schema
is what this milestone exists to validate.

| Step | Request | Command / entry point | Success criterion | Fallback |
|---:|---|---|---|---|
| 1 | Shopping, 6 recordings, simplified schema | `npm run build && node dist/cli/main.js extract --manifest fixtures/lab/recordings.manifest.json --app shopping --label shopping-lab-v1 --out fixtures/extract/shopping.live.json` | `status: ok`, strict validation + compile succeeded, `normalization` inspected, `raw-extract-0.txt` retained | If 503, stop; do not spend the contingency immediately |
| 2 | Booking, 5 recordings | Same with `--app booking --label booking-lab-v1 --out fixtures/extract/booking.live.json` | Same, plus evidence spans inside durations | Same |
| 3 | Third-party tip calculator, 3 recordings | Same with `--manifest fixtures/thirdparty/recordings.manifest.json --app tip-calculator --label application-c --out fixtures/thirdparty/tip-calculator/extracted.model.json` | Same | Same |
| 4 | Contingency: one repair or one re-run after a transient 503 | Re-run only the step that failed, with a 1-request budget | Extraction succeeds | Record failure and stop |

Per-success offline validation (no Gemini calls):

```bash
npm run build
node dist/cli/main.js verify --model fixtures/extract/shopping.live.json \
  --scenarios fixtures/lab/scenarios --expected fixtures/lab/expected --out reports/live/shopping.verify.json
```

(The exact verify arguments follow the existing EL-05 harness CLI; scoring must use the frozen
oracle answers unchanged.)

Rules for the run:

- Do not send the same recording set more than twice; the contingency is shared across all three
  applications.
- Every response is scored offline against the frozen oracle, reported per tier (recording /
  held-out / boundary), and never edited after the fact.
- If a request returns `invalid-model`, the sanitized raw response is inspected offline before any
  new live request is considered; do not spend another request to "try again" blindly.

---

## 9. Hosting requirements and Vercel feasibility (assessment only, nothing deployed)

Observed/declared needs of the current app:

| Requirement | Current implementation | Measured / configured |
|---|---|---|
| Video upload | `POST /api/extract`, multipart form with 1–6 videos, 100 MB each | Up to **600 MB** per request (the route accepts `MAX_FILES=6` × `maxRecordingBytes=100 MB`); real recordings are 0.5–1.6 MB each in the lab |
| Extraction duration | One server-side request performs upload → Files API processing poll → Gemini generate → validate → optional repair | Request #6 took **31.9 s**; timeouts configured: upload 120 s, processing poll 120 s, generation 300 s; route `maxDuration = 300` |
| Persistent rate limiting and budget | In-process `ClientRateLimiter` (sliding window 3/min, 10/day per client) and `GenerationBudget` seeded from `data/extraction-usage.jsonl` | File-based persistence; rate-limiter state is per process and resets on restart |
| Playwright execution | Recording harness (`tools/lab/record.mjs`), browser verification (`tools/lab/verify-browser.mjs`), mutation lab and screenshots drive a full Chromium over the local lab servers | Dev/CI-time only; not part of the request path |
| Filesystem | Temp recordings under the OS temp dir; usage log + diagnostics under `data/` | Writable local disk required |

Vercel feasibility:

- **Request body:** Vercel Functions default to a **4.5 MB** request body (20 MiB public beta on
  Pro with 4 GB functions). A 600 MB multipart upload — or even the lab's ~7.5 MB six-recording
  upload — exceeds the default. Only smaller lab uploads would fit at 20 MiB.
- **Duration:** Hobby is capped at **300 s**; Pro allows up to 800 s (1 800 s beta). The observed
  31.9 s fits, but upload + Files API processing + a slow generation or one repair can approach
  300 s; 503 retries with backoff fit only with margin.
- **Persistent state:** serverless instances share no memory and the filesystem is ephemeral/read-only
  apart from `/tmp`. The file-backed budget ledger and in-process rate limiter would not be
  authoritative across invocations — they need an external store (e.g. a KV/Redis/Postgres), which
  is a paid service or free-tier integration not currently in the project.
- **Playwright:** the recording/verification harness needs a long-lived Chromium and local servers;
  it does not belong in a Vercel function. It should stay local/CI or run in a container.
- **Verdict:** **not deployable to Vercel as-is.** It could work only with direct-to-object-storage
  uploads (e.g. Vercel Blob client uploads or S3/GCS), a shared rate-limit/budget store and a
  background queue for extraction — all outside this milestone and some requiring paid services.

Alternatives (no deployment performed):

1. **Single long-running container** on a platform such as Fly.io, Render, Railway, Hetzner or a
   small VM: writeable disk for `data/` and temp files, persistent process for the in-memory
   limiter, request timeouts ≥ 300 s, and full Chromium possible for the harness. Cloud Run is
   viable with a 60-minute request timeout but has a 32 MiB HTTP/1 request limit (+ no limit over
   HTTP/2) and needs GCS for large uploads; its container instances also do not persist local disk
   across cold starts, so the budget ledger must move to a durable store.
2. **Vercel front end + storage + worker container:** keep the static Laboratory UI on Vercel,
   upload recordings directly to object storage, put extraction behind a queue consumed by one
   worker container with the same disk/process characteristics. This adds infrastructure and is
   outside the no-deployment/no-paid-services constraint of this milestone.
3. **Device-local server (current):** `npm run web:start` on the user's machine, with Playwright and
   recordings local — the only configuration that currently satisfies every requirement.

Minimum hosting checklist for any future deployment: durable shared budget/rate-limit store,
streaming or direct object-storage uploads > 4.5 MB, a request lifetime ≥ 600 s (or async job +
polling), a write target for sanitized diagnostics with retention, and a separate runner for
Playwright-based verification.
