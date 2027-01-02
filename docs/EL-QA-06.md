# EL-QA-06 — Recovery & Persistence

**Verdict: Local PASS** (independent acceptance pending)

- Baseline commit at milestone start: `e716d9cf84d30d6b4a4e51c9bc73011f19165385` (EL-QA-05), 470 passing tests across 37 files.
- Repository-integrity note: at start the working tree contained three unexpected leftover changes from the recovery work (`src/verify/contracts.ts`, `src/verify/generic.ts`, untracked `fixtures/verify/profiles/tip-calculator-full.json`). These were reported and left untouched per the owner's instruction. During the milestone, the independently verified intervening commit `0ecbb5e8986a8797bbcf17c647d35f611aa66668` (`fix(EL-QA-01): complete extended benchmark verification`) landed on `main`/`origin/main` and committed those leftovers plus an EL-QA-01 test; nothing was discarded. All EL-QA-06 implementation and validation was performed on top of `0ecbb5e`. Pre-existing test count at that commit: 471 across 37 files (470 EL-QA-05 baseline + 1 new EL-QA-01 test).
  - What `0ecbb5e` contained (corrected record; see `docs/EL-QA-01.md`): the explicitly scoped `expectedNullAs` comparison option (`src/verify/contracts.ts`, `src/verify/generic.ts`); the separate extended tip-calculator verification profile (`fixtures/verify/profiles/tip-calculator-full.json`) and its report (`reports/el-qa-01/application-c-compact.verify.full.json`); a meaningful regression test (`tests/verify.generic.test.ts`); and a rewritten `docs/EL-QA-01.md`. It did **not** include the recovery branch's `reports/el-qa-01/tp06-minus-probe.live.json`, which remained only on `recovery/expected-null-as`. The commit received an independent PASS, and it preserved the canonical R09 benchmark and protected evidence unchanged (no frozen oracle, historical report or extraction artifact was modified).
- Recovery branch `recovery/expected-null-as` was not read for edits, merged, modified, cherry-picked, deleted or pushed; it remains at `41e51c0c9ee5f23eb24225c84df117bdfca83372`.
- Zero real Gemini requests. Actual generation budget remains `17/17` (baselineUsed 13 + reserved 4; `data/extraction-usage.jsonl` still 17 records). `.env.local` was not modified.
- No protected evidence, oracle, frozen scenario, historical report or budget artifact changed (SHA-256 verified below).

---

## 1. Persistence inventory

| Mechanism | Location / owner | Lifecycle | Validation | Recovery behavior |
|---|---|---|---|---|
| Built-in model registry | `fixtures/models/catalog.json` + committed model files (repository, read-only reference data) | Committed alongside reports; never written at runtime | Manifest shape + per-entry `validateCatalogEntry`; catalog paths confined to repository root; each model compiled on read | Malformed catalog or one bad entry is reported in `invalid` while other built-ins still load; missing artifact surfaces as an invalid `MODEL_ARTIFACT_UNREADABLE` entry |
| Imported models (`offline-import`) | `data/model-registry/` (`index.json` + `models/<id>.json`), overridable via `ECHOLOGIC_MODEL_STORE`; public mode roots this at the session directory | Created on successful validated import; IDs derived from sanitized label + compiled digest; atomic write (temp + rename) under exclusive `registry.lock` | Shape/schema, compilation and digest; path-traversal and safe-ID checks; duplicate detection against built-ins and user store | Corrupt index is never overwritten (`store-corrupt`); unreadable/invalid artifact is excluded and reported in `invalid` without blocking other models; stale dead-process lock is reclaimed; interrupted/orphan artifacts are ignored |
| Gemini-extracted models | Same store, `sourceKind: "live-gemini"`, extraction metadata (`requestId`, `neutralLabel`, recordings) | Registered only after a successful validated and compiled extraction (`registerExtractedModel`); failed extractions return `null` and write nothing | Same compile/duplicate checks as imports | Registration storage failure now returns a structured failure instead of throwing away the extraction result; no partial index entry |
| Compiled artifacts | Not persisted separately — models are compiled on read from the stored model JSON; `compiledDigest` / `sourceModelDigest` / `modelId` are recorded in the registry index | Computed deterministically at registration and verification time | Recompilation on every listing; index metadata cross-checked against the freshly compiled artifact (EL-QA-06 fix) | An artifact whose compiled digest/modelId no longer matches the registered metadata is rejected as `invalid` instead of silently becoming a valid model |
| Verification evidence bundles | `data/verification-evidence/<modelId>.json`, overridable via `ECHOLOGIC_EVIDENCE_STORE`; public mode rooted per session | One bundle per model; local mode overwrites atomically; public mode refuses overwrite (409) after first save | `parseScenarioEvidenceBundle` schema validation; stored `modelId` must match the requested model; stored `bundleDigest` must equal the canonical digest of the stored bundle (EL-QA-06 fix) | Missing file → `missing`; malformed JSON, schema failure, modelId or digest mismatch → `corrupt`; incomplete temp file cleaned up on failed write; listing skips corrupt files |
| Runtime model metadata | Registry index records (`storedAt`, provenance, `importedFrom`, extraction request/recording metadata) | Written with registration; display-only sanitized filename | Same record validation as registry entries | Invalid records are reported in `invalid` and ignored |
| Generation budget and usage ledger | `data/extraction-usage.jsonl` (append-only ledger) + `data/generation-budget.json` (`baselineUsed`, `reserved`) + lock file | A reservation is written atomically before every generation call; reservations are never released | JSON shape, integer bounds, `schemaVersion`; ledger records with `purpose: extract|repair` counted; malformed ledger lines ignored | Fails closed on unparseable/unreadable state or unavailable lock storage; used = max(baseline + reserved, ledger); crashes waste but never release consumed slots; exhausted budget blocks before upload |
| Extraction diagnostics and request artifacts | `data/extraction-diagnostics/<requestId>/` (`raw-<purpose>-<attempt>.txt`, `outcome.json`) | Created per request; sanitized secrets/control characters; 14-day retention; 64 MB total cap; disabled in public mode | Filename sanitization, body byte cap, secret redaction | Best effort only; any storage error is swallowed so diagnostics never change the extraction outcome; a crash between raw response and outcome leaves only the raw file (interpreted as incomplete, never as success) |
| Public-mode session storage | `data/sessions/<sessionId>/{session.json, model-registry/, evidence/}` | Anonymous HMAC-signed HttpOnly cookie; directory created on first use; activity timestamp refreshed on access (EL-QA-06 fix); pruned after 24 h idle; capped at 200 sessions; quotas 4 models / 3 evidence bundles / 4 MB per session | Session-ID pattern + HMAC constant-time verification; path containment; per-session quotas | Expired or over-capacity sessions are removed; unavailable session storage now returns a consistent 503 (`session-storage-unavailable`) without a cookie or partial state; health check reports `persistentStorage` failure |
| Existing browser preferences | `window.localStorage` key `echologic.extractionModel` in `ReconstructView` (Gemini model selection only) | Client-side only; read/write wrapped in try/catch | Selected value must exist in the fetched approved model catalog | Missing/invalid/throwing storage falls back to the catalog default; nothing security-relevant is stored |

## 2. Recovery guarantees and limitations

Guarantees:

- Registry writes are atomic per file and serialized by a cross-process exclusive lock; a process crash mid-registration leaves either an old valid index or no new entry, never a partially written index.
- A corrupt or unavailable user store never blocks the four committed reference models, and one bad user entry does not hide unrelated valid entries.
- Stored models whose artifact no longer matches registered metadata are flagged invalid rather than served.
- Evidence is accepted only when its schema, model association and canonical digest all verify; failures are reported as `corrupt`.
- Budget reservation fails closed on any unreadable/unverifiable state and never reduces consumed usage; reservations survive restarts.
- Public sessions preserve active data across refresh/pruning and report unavailable storage without issuing a new session.

Limitations:

- No backup/version history: evidence overwrite in local mode is destructive-by-replacement (atomic, but previous bundle is not retained).
- A crash between writing the model artifact and the index leaves an orphan artifact (harmless, ignored; cleaned only manually).
- Orphaned `.tmp-*` files from an OS-level interruption during write may remain (ignored by listings).
- Diagnostics are intentionally best-effort and can be lost when storage is unavailable.
- Session identity cookies are stateless signed tokens; retention pruning is a sliding directory-age policy, and the session store is single-instance only.
- The registry does not recover deleted artifacts automatically; re-importing the same model now repairs the entry in place.
- `loadEvidence` reports `corrupt` without distinguishing schema failure from digest mismatch (message is generic).

## 3. Failure-path coverage matrix

| Failure path | Covered by | Result |
|---|---|---|
| Registration → restart availability | `model-registry.test.ts`, `persistence.qa06.test.tsx` | Valid model survives fresh registry instance |
| Imported model availability after restart | `model-registry.test.ts` | Pass |
| Duplicate registration (user + built-in) | `model-registry.test.ts` | Returns `duplicate` with existing id |
| Missing/malformed registry metadata | `model-registry.test.ts`, `persistence.qa06.test.tsx` | Invalid entry reported, others usable |
| Missing model artifact | `persistence.qa06.test.tsx` | Excluded as invalid; re-registration repairs manifest |
| Invalid persisted model JSON | `model-registry.test.ts`, `persistence.qa06.test.tsx` | Excluded/invalid, built-ins unaffected |
| Compiled artifact inconsistency | `persistence.qa06.test.tsx` | Rejected as invalid (new check) |
| Unavailable storage directories | `persistence.qa06.test.tsx` | Structured `store-corrupt`, no throw, built-ins still listed |
| Failed writes / partial writes | `persistence.qa06.test.tsx` | No index, no lock, no temp file left behind |
| Interrupted registration | `persistence.qa06.test.tsx` | Orphan artifacts/temp files/locks ignored; stale lock reclaimed |
| Repeated initialization/listings | `model-registry.test.ts` | Deterministic, read-only |
| Evidence import + reload after restart | `verify.generic.test.ts`, `persistence.qa06.test.tsx` | Pass |
| Malformed evidence | `verify.generic.test.ts`, `persistence.qa06.test.tsx` | Rejected, no file written |
| Missing/corrupt evidence file | `persistence.qa06.test.tsx` | `missing` / `corrupt`, no exception |
| Model↔evidence association / stale attribution | `persistence.qa06.test.tsx` | ModelId mismatch and digest tamper rejected as corrupt |
| Failed/interrupted evidence write | `persistence.qa06.test.tsx` | Throws (route returns error); no temp file remains; previous file untouched |
| Extraction interrupted before registration | `persistence.qa06.test.tsx` | Never registered, nothing written |
| Registration failure after successful extraction | `persistence.qa06.test.tsx` | Structured `store-corrupt` summary returned; no throw |
| Simulator / verification request interruption | In-memory synchronous execution; no persisted partial state exists | Documented; no persisted success marker can be left behind |
| Application restart during incomplete extraction | Durable budget reservation + diagnostics raw-only state | Slot remains consumed; incomplete run has no outcome file |
| Refresh during active operation | Client operations are stateless; store atomic writes | No partially visible record |
| Retry after failure | No automatic Gemini retry added; existing bounded retry/repair unchanged | Budget fully accounts for every attempt |
| Budget storage unavailable | `persistence.qa06.test.tsx` | `BudgetStateError`, fail closed, usage unchanged |
| Malformed ledger/state data | `budget.durable.test.ts`, `persistence.qa06.test.tsx` | Malformed ledger lines ignored; malformed state fails closed |
| Runtime configuration below persisted usage | `persistence.qa06.test.tsx` | Used/limit/remaining honest; new reservations refused |
| Restart after reservation | `budget.durable.test.ts` | Reservation persists |
| Interrupted request with incomplete diagnostics | `persistence.qa06.test.tsx` | Tolerated; raw file without outcome is never treated as success |
| Session refresh / retention | `security.public.test.ts`, `persistence.qa06.test.tsx` | Active session refreshed and preserved; idle session pruned |
| Session restart persistence | `security.public.test.ts` | Models/identity persist on disk |
| Session storage unavailable | `persistence.qa06.test.tsx` | 503 `session-storage-unavailable`, no cookie/state |

## 4. Confirmed defects and root causes

1. **Registry storage failures threw raw filesystem errors.** `ModelRegistry.register` let `mkdirSync`/`atomicWrite` errors escape (EEXIST/ENOTDIR/EISDIR), so an unavailable or blocked model store produced an unhandled exception; on the extraction route this turned a successful extraction plus failed registration into a generic 500 and discarded the extraction response. Root cause: no error boundary around the store lock/write critical section. Fixed by wrapping lock creation and the write critical section into structured `store-corrupt` results and converting dry-run lock mkdir failures into the same status.
2. **Failed atomic writes leaked temporary files.** Registry and evidence `atomicWrite` wrote the temp file and renamed without cleaning up on failure. Root cause: missing try/catch around write+rename. Fixed by removing the temp file on any write/rename error in both stores.
3. **A stored model whose artifact was replaced still listed as valid.** `userSummaries` trusted the manifest metadata without rechecking the compiled digest. Root cause: read path validated record shape only, not artifact consistency. Fixed by comparing the fresh compile digest, modelId and source model digest against the registered record and reporting mismatches as invalid entries.
4. **Re-registration after a lost artifact appended duplicate manifest entries.** The duplicate scan skipped existing records whose artifact was unreadable (`find` returned null), then pushed a second record with the same id. Root cause: duplicate detection used the resolved summary instead of the stored record. Fixed by repairing the matching record in place when its artifact cannot be loaded.
5. **Evidence loading accepted a modelId or bundle digest that did not match the stored file.** `parseStored` returned whatever `modelId` was in the file and never verified `bundleDigest`; copying a bundle file to another model's name attributed another model's evidence, and tampered bundles loaded successfully. Root cause: read path trusted persisted fields. Fixed by requiring `record.modelId === requested modelId` and recomputing `digestOf(record.bundle)` against the stored digest; mismatches load as `corrupt`.
6. **Active public sessions could be pruned despite recent activity.** `ensureSession` refreshed only `session.json` mtime while `pruneSessions` evaluated the session directory mtime, which never changed after creation, so a session in use could be deleted with all its models/evidence within the TTL. Root cause: inconsistent activity timestamp field. Fixed by touching the session directory mtime on every verified access.
7. **Unavailable session storage surfaced as an unhandled exception.** `beginApiRequest` let `resolveSession`'s filesystem errors escape. Root cause: no error boundary in the shared request gate. Fixed by catching session/scope resolution failures and returning a consistent 503 `session-storage-unavailable` without issuing a cookie or writing state.
8. **Budget lock directory errors were raw filesystem errors.** `DurableGenerationBudget.acquireLock` called `mkdirSync` outside its error handling. Root cause: no boundary around lock-directory creation. Fixed to throw `BudgetStateError` (the pipeline already fails closed on any reservation error).
9. **Local display of budget usage misrepresented consumed requests as exceeding the configured limit ("17/14 used").** Root cause: the runtime limit (`GEMINI_MAX_GENERATION_REQUESTS=14` in `.env.local`) is lower than the persisted consumed count (13 baseline + 4 reserved = 17 from the immutable ledger/state), and the sidebar/laboratory formatted `used/limit` unconditionally. Fixed display-only (new `app/lib/budget.ts` helpers + Sidebar/LaboratoryView): when used exceeds the configured limit, the UI now reads e.g. "17 used · configured limit 14" instead of "17/14 used"; enforcement and stored values are untouched.

## 5. Implemented fixes

- `src/registry/model-registry.ts` — storage-error boundaries, temp cleanup, compiled-artifact metadata consistency check, in-place repair of lost-artifact entries.
- `src/verify/evidence-store.ts` — path containment with separator, temp cleanup on failed write, modelId and canonical bundle-digest verification on load.
- `src/server/sessions.ts` — refresh session directory mtime on verified access.
- `src/server/api-context.ts` — consistent 503 on session storage failure.
- `src/extract/durable-budget.ts` — `BudgetStateError` on lock-directory creation failure.
- `app/lib/budget.ts` (new), `app/components/Sidebar.tsx`, `app/components/views/LaboratoryView.tsx` — display-only distinction between consumed requests and configured limit.
- `tsconfig.json`, `tsconfig.ui.json` — include the new `.tsx` persistence test in the UI typecheck program (same pattern as existing UI tests).

No new dependencies, databases, background jobs, provider changes or product workflows were introduced. No changes were made to frozen scenarios, expected values, oracle, historical reports or `.env.local`.

## 6. Regression tests

`tests/persistence.qa06.test.tsx` — 19 new tests:

- Registry: unrelated valid models remain accessible with one corrupt artifact; swapped-artifact metadata mismatch detection; missing-artifact re-registration repair without duplicates; unavailable store structured failure keeping built-ins; failed-write cleanup (no lock/index/temp); orphan artifacts/temp files/interrupted locks ignored; corrupt index refuses overwrite while built-ins remain usable.
- Evidence: persistence across reload; malformed bundle rejected without writing; modelId/digest tamper and cross-model copy rejected; missing/truncated files without exception; failed write leaves no temp file.
- Interrupted operations: failed extraction never registers; registration storage failure reported honestly; diagnostics stay best-effort on unavailable storage and tolerate raw-only interrupted runs.
- Budget: consumed usage preserved when configured limit is lower; unavailable/malformed state fails closed; interrupted reservation counted; malformed ledger line handling; over-limit display labels and Sidebar markup.
- Public sessions: activity refresh prevents pruning of active session; unavailable storage returns 503 without session/cookie.

## 7. Budget integrity findings

- Persisted usage: `data/generation-budget.json` = `{ baselineUsed: 13, reserved: 4 }` → 17 consumed; `data/extraction-usage.jsonl` = 17 records. Neither file was modified.
- `.env.local` configures `GEMINI_MAX_GENERATION_REQUESTS=14`. Enforcement reports used 17, remaining 0 and refuses every new reservation; the display discrepancy was purely presentational and was corrected without changing enforcement or stored values.
- Existing fail-closed protections verified against temporary synthetic ledgers: unavailable storage, malformed state, malformed ledger lines, interrupted reservations, restart after reservation. Zero real Gemini generation requests were made.

## 8. Validation

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm test` | 490 passed / 38 files (471 pre-existing at `0ecbb5e` + 19 new EL-QA-06 tests) |
| `npm run build` | Pass |
| `npm run web:build` | Pass |
| Focused regression (`npx vitest run tests/persistence.qa06.test.tsx`) | 19/19 pass |
| UI markup verification | SSR assertions in `persistence.qa06.test.tsx` (Sidebar over-limit label) plus existing `ui.regression`/`ui.qa05` suites pass; no full browser suite was rerun because the change is a static text label and browser scripts write tracked artifacts |

Protected artifact digests (SHA-256) verified unchanged against the EL-QA-05 baseline:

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

## 9. Remaining limitations

- The evidence store keeps a single bundle per model with no automatic version history; local overwrites replace the previous bundle atomically.
- Corrupt registry entries are reported but not automatically quarantined or deleted; an operator must re-import or remove them.
- Multiple writers are serialized by lock files; the design remains single-instance/network-filesystem-sensitive as documented for EL-09-B.
- Diagnostics remain best-effort and are intentionally unavailable in public mode.
- Full browser suites were not rerun for the static budget-label change; the label is covered by server-rendered component tests.
- No cross-process test for session pruning/refresh was added; the in-process unit test covers the corrected timestamp behavior.

## 10. Verdict

**Local PASS** — all persistence/recovery failure paths in scope were exercised with isolated temporary fixtures, nine confirmed defects or inconsistencies were fixed with regression tests, protected artifacts and budget state are unchanged, and typecheck/tests/builds pass. Independent acceptance remains pending.
