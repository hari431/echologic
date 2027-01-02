# EL-QA-07 — Security and Resource Protection

**Verdict: Local PASS** (independent acceptance pending)

- Baseline commit: `975d59a877952398eaee16bdd4e7df30405a784d` (EL-QA-06), 490 tests / 38 files.
- Stage A (EL-QA-06R) commit: `6fc3c51d2dbd9ca898035e633fd693f6c6f3a207`, 495 tests / 39 files.
- Intervening commit `0ecbb5e8986a8797bbcf17c647d35f611aa66668` unchanged and independently verified.
- Recovery branch `recovery/expected-null-as` unchanged at `41e51c0c9ee5f23eb24225c84df117bdfca83372`.
- Zero Gemini generation requests. Actual generation budget remains `17/17` (`data/generation-budget.json`, `data/extraction-usage.jsonl` = 17 records). `.env.local` unchanged.
- No protected evidence, frozen oracle, historical report, extracted model or budget artifact changed (SHA-256 verified below).

---

## 1. Security inventory

| Area | Implementation | Existing control |
|---|---|---|
| Local vs public modes | `src/server/operating-mode.ts` | `ECHOLOGIC_MODE` selects `local` (default) or `public`; public fails closed without a ≥ 32-char non-placeholder `ECHOLOGIC_SESSION_SECRET`; API routes return 503 `public-configuration-incomplete` and `/api/health` reports not-ready. |
| API request validation | `src/server/api-context.ts`, `src/server/http-security.ts` | Shared `beginApiRequest` gate: fail-closed config, same-origin check on mutating routes, session resolution. Body bytes are counted while streaming, so chunked bodies cannot exceed route caps. |
| Session lifecycle and access boundaries | `src/server/sessions.ts`, `src/server/access-scope.ts` | 16-byte random session id, HMAC-SHA256 signed HttpOnly/SameSite=Lax (Secure over HTTPS) cookie with timing-safe comparison; per-session registry/evidence directories; 24 h idle pruning; 200-session cap; per-session quotas (4 models / 3 evidence bundles / 4 MB). |
| Model registry and evidence isolation | `src/registry/model-registry.ts`, `src/verify/evidence-store.ts`, `src/server/lab-library.ts` | Session-rooted stores in public mode; built-in catalog immutable and globally readable; safe-id/path-containment checks; evidence requires matching `modelId` and canonical digest; registry writes atomic under exclusive lock. |
| Upload restrictions | `app/api/extract/route.ts`, `src/server/media-metadata.ts`, `src/extract/pipeline.ts` | Public caps: 4 recordings, 20 MB each, 50 MB aggregate, 60 s per recording, 180 s aggregate; WebM/MP4 container and duration parsed server-side; neutral label, consent, duration and recording-id validation; recordings deleted after each request. |
| Request and resource limits | `src/server/operating-mode.ts`, `src/server/route-guards.ts`, `src/extract/limiter.ts` | Mode-specific JSON body caps (import/evidence/simulate/scenario/mutation), simulation step cap, verification scenario/step cap, per-route per-minute/per-day rate limits and concurrency caps, extraction semaphore and client limiter. |
| Generation budget enforcement | `src/extract/durable-budget.ts`, `src/server/extract-service.ts` | Append-only ledger + durable reservation state under an exclusive lock; reservation written before every generation (including retries/repairs); fails closed on unreadable state, unavailable lock storage or ledger over its size cap; exhausted budget blocks before provider work. |
| Provider credential handling | `src/server/extract-service.ts`, `src/extract/transport.ts`, `src/extract/model-discovery.ts` | `GEMINI_API_KEY` read only server-side; never returned by any route (status returns only a boolean); provider errors and diagnostics sanitized against the configured key and credential-shaped tokens. |
| Error-response sanitization | `src/server/api-context.ts`, `src/server/http-security.ts`, route handlers | Public errors are generic; compile/verification diagnostics hidden in public mode; mutation subprocess stderr suppressed; public library registry errors minimized. |
| Temporary-file management | `src/extract/temp-store.ts` | Per-request `echologic-extract-*` directories, deleted on every path; stale-directory cleanup only touches that prefix and preserves active/unrelated entries. |
| Dependency and container configuration | `package.json`, `package-lock.json`, `Dockerfile`, `.dockerignore`, `next.config.mjs` | Pinned dependencies; production image runs non-root Node 24 with production dependencies only; no `.env*`, `data/`, tests or docs in the image; security headers and CSP; `poweredByHeader: false`; `/api/health` readiness probe. |
| Public-mode feature restrictions | `app/api/mutations/run/route.ts`, `app/api/status/route.ts`, `src/server/extract-service.ts` | Mutation execution returns 403 in public mode; raw diagnostics disabled; public status returns only mode, key-present boolean and budget totals; public library returns only historical immutable reports and session models. |

Previous EL-09-B security and deployment-readiness documentation was reviewed before making changes; no existing protection was duplicated or weakened.

## 2. Confirmed findings and severity

| ID | Severity | Finding | Root cause |
|---|---|---|---|
| F1 | Low (information disclosure) | `GET /api/library` in public mode returned each model's absolute server filesystem path (`models[].path`). | The library route passed registry summaries through unchanged; the public-mode projection only minimized the `registry` object and invalid-entry messages. |
| F2 | Low (information disclosure) | `POST /api/models/import` in public mode returned the raw storage-failure message on `store-corrupt`, which can include filesystem error text (and paths). | The route forwarded the registry summary message to all modes. |
| F3 | Low–Medium (resource protection) | The in-process rate-limit event maps in `RouteGuard` and `ClientRateLimiter` were keyed by session/client and never evicted, so cookie-less anonymous requests (each obtaining a fresh session key) could grow memory without bound. | Event arrays were pruned per key by age, but the key map itself had no bound or stale-key sweep. |

No high-severity defect was found. Existing protections for session isolation, access boundaries, public-mode restrictions, uploads, budget fail-closed behavior, credential redaction, error sanitization and temp-file cleanup were exercised and held.

## 3. Implemented fixes

- `app/api/library/route.ts` — public mode projects model summaries with non-filesystem-safe relative display paths (`catalog/<id>`, `session/models/<id>.json`); local behavior unchanged.
- `app/api/models/import/route.ts` — public-mode `store-corrupt` failures return the generic message "The model store is unavailable; nothing was saved."; local diagnostics unchanged.
- `src/extract/limiter.ts` — added bounded `pruneEventLog` (expired-key removal plus least-recently-active eviction above a 5,000-key cap) and applied it in `ClientRateLimiter`.
- `src/server/route-guards.ts` — applies the same bounded sweep to `RouteGuard` event keys.

No new dependencies, database, distributed locking, provider changes or architecture changes were introduced.

## 4. Regression tests

`tests/security.qa07.test.tsx` — 13 new tests:

- Public API responses (`/api/library`, `/api/status`, `/api/verify/scenarios`) contain no absolute server paths; model paths are relative.
- Built-in reference models remain accessible in public mode.
- Malformed/traversal model identifiers and malformed request bodies are rejected safely (404/400).
- Removed/expired session storage yields an empty session; previous session models remain inaccessible.
- Five uploaded recordings are rejected before provider work (`TOO_MANY_RECORDINGS`).
- Streamed import bodies over the public cap are rejected (`REQUEST_TOO_LARGE`).
- Oversized in-process rate-limit key maps are bounded without losing normal limiting.
- Malformed evidence bundles are rejected without persistence.
- Exhausted durable budget blocks provider work and leaves the ledger unchanged; corrupt budget state fails closed.
- Public status keeps the API key server-side and omits model/prompt/usage fields.
- Malformed imported model JSON is rejected without writing to the session store.
- User-controlled labels render escaped in the UI model selector.

Existing suites retained and re-run: `tests/security.public.test.ts` (22), `tests/container.readiness.test.ts`, `tests/extract.qa02.test.ts`, `tests/budget.durable.test.ts`, `tests/persistence.qa06.test.tsx`, `tests/qa06r.test.tsx`, UI suites.

## 5. Defensive validation coverage

- **Access control (existing + new):** signed session cookie issuance and tamper rejection, cross-session model/evidence isolation (404 / non-enumeration), built-in model readability, immutable reference models/evidence, public mutation disablement, local workflow preservation, missing/expired session behavior, malformed identifiers, private diagnostics not exposed publicly.
- **Resource protection:** recording count/size/duration/container checks, streamed body caps, import and evidence caps, simulation and verification workload caps, per-route rate and concurrency controls, extraction semaphore and client limiter, bounded rate-limit key storage, stale session pruning/retention caps, temp upload cleanup on success/failure paths, malformed upload rejection.
- **Budget and credentials:** exhausted budget blocks before generation; corrupt/unavailable durable state fails closed; runtime limit changes never reset durable usage; malformed ledger lines ignored; failed requests still consume reservations; provider error messages redact the configured key and credential-shaped tokens; public status exposes only intended fields.
- **Input/output safety:** malformed model JSON, evidence bundles, simulator scripts and upload metadata are rejected; stored model artifacts are re-compiled and digest-checked; user-controlled labels are escaped by React rendering; public error responses are generic.
- **Dependency and deployment review:** pinned dependency manifests/lockfile, no tracked secrets, `.env.local` git-ignored, `.dockerignore` excludes secrets/runtime data/tests/docs, Dockerfile uses non-root production build with healthcheck. No dependency upgrades were made (none were required by confirmed findings); no container build was run because Docker is unavailable locally (documented limitation from EL-09-B).

## 6. Resource-protection assessment

Public-mode resource caps cover upload size/count/duration, JSON body size, per-session storage/models/evidence, rate and concurrency, simulation/verification work, diagnostics retention/size, session count/TTL, temp upload cleanup and ledger size. The confirmed unbounded in-memory map (F3) is fixed and covered by a test. Remaining architectural limits are listed in §8.

## 7. Public-mode readiness and deployment constraints

- Public-mode readiness remains **conditional**: public configuration fails closed and controls are regression-tested, but there is no public deployment and the Docker image was not executed locally (Docker not installed).
- EchoLogic is single-instance. Model registry, evidence and generation-budget writes rely on cross-process lock files and atomic renames on a local filesystem; rate limits and concurrency guards are in-process. Multiple instances sharing one data volume, or network filesystems without reliable `O_EXCL`/rename semantics, are unsupported (documented in `README.md` and `docs/EL-QA-06R.md`).
- Per-session rate limits are keyed by the signed session identity; `x-forwarded-for` is intentionally not trusted. A proxy-level rate limit is recommended for public hosting.

## 8. Remaining risks and owner decisions

- **Proxy-level rate limiting (owner decision):** an attacker who discards cookies receives a fresh session identity, so per-session limits do not cap one client's total request rate. Global route concurrency caps and the generation budget bound generation work, but a reverse-proxy rate limit is recommended before public deployment.
- **Session quota atomicity:** session quotas are checked before writing but are not transactional; concurrent uploads from the same session could slightly exceed a quota. Acceptable for anonymous judge sessions; resolving would require locking session writes.
- **Provider-side retention:** uploaded recordings are deleted locally after each request, but Google's Files API retains uploaded media under its own policy (documented in EL-09-B §3.5).
- **Model discovery traffic:** `/api/extract/models` performs a cached SDK model-discovery metadata call when a server-side key is configured (no generation, no budget consumption). Existing UI browser verification opens Reconstruct and may trigger this metadata call; security tests in this milestone used no real provider calls.
- **Local-mode verification limits:** public-mode verification scenario/step caps are enforced on evidence upload; local mode remains trusted-developer mode bounded by the 4 MB body cap.
- **Dependency CVE scanning:** no offline vulnerability database is available; no dependency upgrades were made without owner approval. Conduct an approved dependency audit before public deployment.
- **Container execution:** Docker build/run remains unverified on this machine.
- **Browser verification and local runtime data:** `tools/web/verify-ui.mjs` expects the four committed models; the pre-existing local runtime store (`data/model-registry`, containing the R08 extraction) makes the local-mode check see five models. Validation was therefore run against a clean temporary data directory (149/149).

## 9. Validation

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm test` | 508 passed / 40 files (495 Stage A baseline + 13 EL-QA-07 tests) |
| `npm run build` | Pass |
| `npm run web:build` | Pass |
| `npx vitest run tests/security.qa07.test.tsx tests/security.public.test.ts` | 35/35 pass |
| Existing UI browser verification (`tools/web/verify-ui.mjs`, clean data dir) | 149/149 checks pass |
| Laboratory browser verification (`tools/lab/verify-browser.mjs`) | 408/408 steps pass (42 scenarios) |

Protected artifact SHA-256 values unchanged against the accepted baseline:

| Artifact | SHA-256 |
|---|---|
| `reports/el-03-r08/tip-calculator.compact.model.json` | `7c5c1de6a7123c1261d133ca73b591631cd0db1f8c025da631fd996a1a2a63d4` |
| `reports/el-03-r08/application-c-compact.verify.json` | `daf35c6d92d5654243ca0a09833ec9cf6f8e26c1af54104493ac77c0cf8f47d9` |
| `reports/el-03-r09/application-c-compact.verify.json` | `8b396adf83817377a67edd6bd858caeba459cf56c243948b7614781e949784f5` |
| `reports/el-03-r09/tip-calculator.compact.mutations.json` | `ed666e7cccdf06c20ab2f7bcd1584abda9cbfc2324eff3f7e13d57917a4071ea` |
| `reports/el-03-r09/evaluation.json` | `34ac5fb39a9df4aa6e9672594ee6bd6f682ebf4d6a7da76d108ecdcedd0724a7` |
| `fixtures/thirdparty/tip-calculator/scenarios.json` | `15a760337406a3e871f1ff5dd2c76deae4f3355ce9a2f644b3ddf07e3b7f6362` |
| `fixtures/thirdparty/tip-calculator/expected.json` | `17af8eedd80de035713e644b9e572f3329812b4f688a60b5a0ccda48f86876e9` |
| `fixtures/lab/frozen.json` | `d99dfa76b6660203422b3a1fd9892953784a82fd316dc3db8093ae4c582a046a` |
| `data/generation-budget.json` | `a1486af2e393c54b0b4fa19513cb1bb0e7cae698a1b605a5ec6ce45c25f3edac` |
| `data/extraction-usage.jsonl` | `64a51c9209365386154e13cc64e7bc1aad96b7f0853d405c93996767a995d423` |

## 10. Verdict

**Local PASS** — the defensive review confirmed three bounded weaknesses (public filesystem-path disclosure, public storage-error detail, unbounded in-process rate-limit keys); all were corrected with focused regression tests, existing protections were validated, and typecheck, 508 tests, build, web build, 149/149 UI checks and 408/408 laboratory browser steps pass with protected evidence and the 17/17 budget unchanged. Public deployment remains conditional on owner decisions in §8; independent acceptance is pending.
