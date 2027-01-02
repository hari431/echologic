# EL-QA-06R — Minor Closure Corrections

**Verdict: Local PASS** (independent acceptance pending)

- Baseline commit: `975d59a877952398eaee16bdd4e7df30405a784d` (EL-QA-06), 490 passing tests across 38 files.
- Intervening commit `0ecbb5e8986a8797bbcf17c647d35f611aa66668` (EL-QA-01 extended benchmark verification) independently verified and unchanged.
- Recovery branch `recovery/expected-null-as` untouched at `41e51c0c9ee5f23eb24225c84df117bdfca83372`; not read for edits, merged, cherry-picked, modified, deleted or pushed.
- Zero real Gemini requests. Actual generation budget remains `17/17` (17 ledger records). `.env.local` unchanged.
- No protected evidence, frozen oracle, historical report, extracted model or budget artifact changed (SHA-256 verified unchanged against the EL-QA-06 baseline).

---

## 1. Findings closed

| ID | Finding | Correction |
|---|---|---|
| A1 | `docs/EL-QA-06.md` described intervening commit `0ecbb5e` only partially | Corrected the repository-integrity note: the commit introduced the explicitly scoped `expectedNullAs` comparison option, the separate extended tip-calculator profile and report, a meaningful regression test, and a rewritten `docs/EL-QA-01.md`; it did **not** include the recovery branch's `tp06-minus-probe.live.json`; it received independent PASS and preserved the canonical R09 benchmark and protected evidence. Historical EL-QA-06 results were not rewritten. |
| A2 | `acquireStoreLock` classified non-`EEXIST` filesystem failures as ordinary lock contention | Non-`EEXIST` `openSync` failures now return `{ unavailable: true }` with a `model store is unavailable: …` message, so `ModelRegistry.register` reports the structured `store-corrupt` storage-unavailable failure instead of `conflict`. Legitimate `EEXIST` contention behaviour (stale reclaim, timeout → `conflict`) is unchanged. |
| A3 | Laboratory budget-unavailable wording diverged from Sidebar and did not distinguish all five states | Added shared state helpers in `app/lib/budget.ts` (`budgetState`, `budgetStateBadge`, `budgetStateLabel`, `budgetStateNote`) distinguishing `loading`, `available`, `exhausted`, `over-limit` and `unavailable`. Sidebar and Laboratory now render the same state vocabulary; Laboratory receives `statusError` from the page. The display-only over-limit wording (`17 used · configured limit 14`, never `17/14 used`) is preserved; enforcement and stored values are untouched. |
| A4 | Single-instance file-lock and local filesystem requirements were not stated together | Documented the deployment constraint in the README operating-modes section and in §3 below: one instance per data directory, local filesystem with reliable `O_EXCL` create and atomic rename, in-process rate/concurrency guards, and no supported horizontal scaling. No distributed locking, database or multi-instance architecture was introduced. |

## 2. Changed files

- `docs/EL-QA-06.md` — corrected `0ecbb5e` description (A1).
- `src/registry/model-registry.ts` — structured unavailable classification for non-`EEXIST` lock-open failures (A2).
- `app/lib/budget.ts`, `app/components/Sidebar.tsx`, `app/components/views/LaboratoryView.tsx`, `app/page.tsx` — shared five-state budget display (A3).
- `README.md` — deployment constraint documentation (A4).
- `tests/qa06r.test.tsx` (new), `tsconfig.json`, `tsconfig.ui.json` — 5 focused regression tests and UI typecheck inclusion.

## 3. Deployment constraints (A4)

- EchoLogic is a **single-instance** deployment. Model registry writes, evidence writes and the durable generation budget are serialized with cross-process lock files (`registry.lock` and the budget lock) plus atomic temp-file renames in the data directory (`data/` locally, `/app/data` in the container).
- The data directory must be a **local filesystem** (or a volume with reliable `O_EXCL` exclusive-create and atomic-rename semantics). Network filesystems without those guarantees are unsupported.
- Rate limiting and session concurrency caps are **in-process**; multiple instances sharing one data volume are not supported.
- Horizontal scaling would require a shared session store, a shared rate limiter and shared storage locking. Those are architecture changes explicitly out of scope for this milestone and are not implemented.

## 4. Regression tests

`tests/qa06r.test.tsx` — 5 new tests:

- Non-`EEXIST` lock-open failure (mocked `EACCES` on `registry.lock`) returns `store-corrupt` with an "unavailable" message, not `conflict`.
- An active lock still returns `conflict` with the contention message.
- Budget state classification for loading, available, exhausted, over-limit and unavailable, including badge labels and notes.
- Sidebar and Laboratory render the same unavailable/loading states.
- Laboratory renders over-limit, exhausted and available states with the "configured limit 14" wording preserved and no `17/14` display.

## 5. Validation

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm test` | 495 passed / 39 files (490 baseline + 5 EL-QA-06R tests) |
| `npm run build` | Pass |
| `npm run web:build` | Pass |
| Focused regression (`npx vitest run tests/qa06r.test.tsx tests/persistence.qa06.test.tsx tests/ui.regression.test.tsx`) | 48/48 pass |

Protected artifact SHA-256 values match the EL-QA-06 baseline (model, verify, mutation, evaluation, scenario, expected, frozen oracle, budget state, usage ledger). `data/generation-budget.json` = `{ baselineUsed: 13, reserved: 4 }` → 17/17; `data/extraction-usage.jsonl` = 17 records.

## 6. Verdict

**Local PASS** — all four independent review findings (A1–A4) are closed with bounded changes and focused regression coverage; typecheck, tests and both builds pass; protected evidence, budget state and the recovery branch are unchanged. Independent acceptance remains pending.
