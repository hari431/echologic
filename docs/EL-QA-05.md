# EL-QA-05 — UI Stabilization & User Experience

**Status: local PASS (2027-01-02; independent acceptance pending).**
Repository `C:\Muni\echologic`, branch `main`.
Baseline commit: `8198bd1abbb344307a08371472a6b9ceef0e8b3e` (`fix(EL-QA-04): strengthen verification and mutation integrity`).
Baseline validation: **458 passing tests across 36 test files**, typecheck, build and web build pass.
Final clean-candidate validation: **470 passing tests across 37 test files** (all 458 baseline tests preserved plus 12 new UI regression tests), typecheck, build and web build pass.

Zero real Gemini requests were made. Durable capacity remains `17/17` (baselineUsed 13 + reserved 4; `data/extraction-usage.jsonl` still 17 records) and all protected model, oracle, benchmark and historical-report digests are byte-identical to the EL-QA-04 baseline.

The primary working tree contained uncommitted expected-null-as work at thread start (`src/verify/contracts.ts` modified and `fixtures/verify/profiles/tip-calculator-full.json` untracked, identical to the preserved `recovery/expected-null-as` branch). These were backed up outside the repository and restored to the baseline commit before implementation. They were **not** modified, merged, cherry-picked, deleted or pushed, and the recovery branch still points at `41e51c0c9ee5f23eb24225c84df117bdfca83372`. The same unrelated modifications repeatedly re-appeared in the primary working tree during this thread (including later `src/verify/generic.ts` and `tests/verify.generic.test.ts` edits); implementation was therefore validated in an isolated clean candidate copy as well. Only this milestone's authorized files are committed and pushed.

---

## 1. Existing UI inventory

All eight sections are client-rendered from `app/page.tsx` using hash navigation (`#home`, `#reconstruct`, `#explorer`, `#simulator`, `#verification`, `#changes`, `#laboratory`, `#demos`).

| Section | Intended purpose | User actions | States | Backend dependencies | Existing coverage | Known limitations |
|---|---|---|---|---|---|---|
| **Home** | Capability overview, library snapshot and evidence legend | Navigate to Reconstruct, Demos, Change Detection and the four capability cards | Loading (`library === null`), snapshot counts, evidence legend | `GET /api/library`, `GET /api/status` | `ui.library`, `ui.regression`, `verify-ui.mjs` | Counts include user-registered models; no accepted-benchmark summary on this page |
| **Reconstruct** | Authorized recording upload and live Gemini extraction | Neutral label, file selection, model selection, consent, submit, export model JSON, open Explorer/laboratory diagnostics | Empty, loading, result (ok/failure), blockers (missing key, exhausted budget), upload error | `GET /api/extract/models`, `POST /api/extract`, `GET /api/status` | `ui.regression`, `ui.qa05`, browser mocked workflows | Real extraction not run (budget exhausted); recorded audio/video probing is client-side metadata only |
| **Behavior Explorer** | Inspect screens, actions, variables, derived calculations, transitions and evidence; import/export models | Model selector, graph focus/zoom, tabs, transition filter, export model, import model JSON | Loading, empty library, model did not compile, invalid import, duplicate import, registry warnings | `GET /api/library`, `POST /api/models/import` | `ui.library`, `ui.regression`, `ui.qa05`, browser | Graph is a generated SVG layout (not draggable); transitions are not individually linked back to timestamps in the video player |
| **Simulator** | Deterministic model execution and oracle comparison | Append actions (optional value), remove step, run, clear script, compare with frozen oracle, model selector | Loading, no model, compile error, running, trace, error, unsupported oracle comparison | `POST /api/simulate`, `POST /api/scenario`, `GET /api/library` | `ui.regression`, `ui.qa05`, browser | Oracle comparison exists only for the two EL-02 lab apps; no saved script history |
| **Verification** | Present accepted/historical conformance evidence and run generic fresh verification | Report selector, export report, model selector, import evidence bundle and verify, run stored-evidence verification, export fresh result | Loading, empty, historical report, accepted benchmark, fresh result, rejection/parse errors, unsupported model | `GET /api/library`, `POST /api/verify/scenarios` | `ui.library`, `ui.regression`, `ui.qa05`, browser | Accepted benchmark conditions are not re-executed live here; generic verification requires callers to bring a declarative evidence bundle |
| **Change Detection** | Present historical and fresh mutation evidence and execute the synthetic mutant suite locally | Report selector, select all/clear/select mutants, run selected, export run report, inspect row detail | Loading, empty, read-only historical report, runnable synthetic suite, fresh evidence, running, error | `GET /api/library`, `POST /api/mutations/run` | `ui.regression`, `ui.qa05`, browser | Mutation execution is local-mode only and depends on local Playwright/Chromium; historical reports cannot be re-run |
| **Testing Laboratory** | Benchmarks, conformance/mutation summaries, diagnostics, usage, budget and export | Refresh status, export combined benchmark JSON, disclose mutant rows | Loading, empty diagnostics/usage, current evidence summary, historical reports | `GET /api/library`, `GET /api/status` | `ui.regression`, `ui.qa05`, browser | Diagnostics and usage reflect only the current browser session result; public mode hides usage details |
| **Explore Demos** | Embed the frozen demo applications and list model provenance | Demo tab selection, open in new tab, iframe interaction | Loading, empty, loaded iframe | `GET /api/library`, `/lab/*` static demo files | `ui.regression`, `ui.qa05`, browser | Iframe interaction is not asserted by automated UI tests beyond load; the demo apps are not part of the reconstruction workflow |

### Shared controls and navigation

- Sidebar provides the eight sections in two groups, responsive drawer navigation under 980 px and live runtime status (Gemini key presence, generation budget).
- Reusable state components: `LoadingState`, `EmptyState`, `ErrorState`, `UnsupportedState`, `WarningNote`, `EvidenceCaveatNote`.
- Provenance labels: live Gemini extraction, deterministically recovered Gemini, synthetic reference, offline import, blocked/partial.
- Hash refresh restores the selected section; browser back/forward now restores previous sections.

---

## 2. First-time user journey assessment

| User question | Assessment | Action taken / evidence |
|---|---|---|
| What does EchoLogic do? | Home hero, pipeline and capability cards explain Record → Gemini → Logic → Verify | Kept; browser-verified navigation from each card |
| What input does it require? | Reconstruct states webm/mp4, file count/size and the neutral-label rule; consent wording is explicit | Added client-side file type/size/count validation notice instead of silent truncation |
| How does Gemini contribute? | Provenance legend, badges and model labels separate live, recovered, synthetic and offline models | Kept; current accepted benchmark explicitly names the unchanged R08 Gemini model |
| How do I access demonstration evidence? | Previously the accepted benchmark and fresh mutation evidence were not visible; only historical reports were shown | Added accepted benchmark card (Verification), fresh mutation card (Change Detection) and laboratory summaries, all sourced from committed files |
| How do I interact with a reconstructed application? | Explorer graph/tabs and Simulator action palette are directly reachable from navigation and Reconstruct | Kept; browser-verified actions, reset/replay and comparisons |
| How should verification results be interpreted? | The four accuracy/coverage metrics already separate denominators; accepted benchmark now states that declared comparisons are **not proof of complete application equivalence** | Added explicit scope caveat and unexplored-transition list |
| What does mutation testing demonstrate? | Fresh evidence now shows detected/missed/inconclusive/invalid separately; TP-06 is explicitly shown as missed, not detected | Added fresh evidence card and clarified detection-rate denominator |
| Which behaviours remain unexplored or unsupported? | Verification ledger listed them but the availability table wrongly implied the tip model had no evidence | Added "Committed conformance report available" state; unexplored transitions are labelled "not confirmed" |

---

## 3. Functional coverage matrix

| Required workflow | Validation method | Result |
|---|---|---|
| Page loading and navigation (all eight sections, four viewports) | Browser suite at 1920×1080, 1366×768, 768×1024, 390×844 | Pass — headings, no horizontal overflow, no unexpected console/page errors |
| Recording selection and upload validation | Browser: empty submit, non-video file, oversized/invalid extension notice, consent required | Pass |
| Extraction request submission using offline mocks | Browser: intercepted `POST /api/extract` success payload | Pass — progress, result, digest, export, diagnostics link |
| Extraction progress and failure handling | Browser: 503 key-missing, guard-style 429 error, malformed `{}`, non-JSON body | Pass — failures show explicit errors, never "complete", never substitute models |
| Model and compiled artifact presentation | Explorer graph/tabs/JSON/export; Simulator model badges | Pass |
| Simulator initialization and action execution | Browser: append actions, run, trace render | Pass |
| Simulator reset and replay | Browser: clear script, rerun, identical trace digest | Pass |
| Verification result presentation | Browser: accepted benchmark, historical report selection, ledger, caveats; unit tests on rendered markup | Pass |
| Mutation result presentation | Browser: fresh card (5/6, TP-06 missed, 0 inconclusive, 0 invalid), lab 16/16, historical reports, failed run | Pass |
| Existing demo selection | Browser: tab switch updates iframe src | Pass |
| Refresh and navigation state consistency | Browser: hash refresh restores section; back/forward restores previous sections | Pass |
| Invalid, missing and malformed backend responses | Browser: `/api/library` 500, `/api/extract` malformed, `/api/simulate` non-JSON, `/api/scenario` 422, `/api/mutations/run` 500, invalid JSON imports | Pass |
| Empty and unavailable evidence | Unit + browser: no conformance/no mutation/no evidence states; generic verification empty state | Pass |
| Repeated clicks and duplicate submissions | Browser: second form submission while busy sends one request; buttons disabled while busy | Pass |
| Public-mode restrictions and disabled controls | Public-mode server: 403 mutation run, read-only copies, no run controls/checkboxes, explicit copy | Pass |

---

## 4. Confirmed defects, root causes and fixes

1. **Accepted benchmark and fresh mutation evidence were absent from the UI.**
   *Root cause:* `loadReports()` only read the four historical R08/EL-02 reports and three historical mutation reports; `reports/el-03-r09/application-c-compact.verify.json`, `reports/el-03-r09/evaluation.json` and `reports/el-qa-04/*` had no UI path.
   *Fix:* `loadCurrentEvidence()` in `src/server/lab-library.ts` now reads the accepted R09 report/evaluation and the two EL-QA-04 fresh mutation reports; `/api/library` exposes `currentEvidence`. Verification renders the accepted benchmark card (10/10 scenarios, 34/34 authored steps, 136/136 declared comparisons, 4/4 representative matches, 9 confirmed, 3 unexplored — not confirmed) and Change Detection/Laboratory render fresh evidence separately from the historical selector.
2. **Mutation summaries omitted `invalid` and did not distinguish missed/fresh from detected.**
   *Root cause:* `MutationReport.totals` lacked `invalid`; UI printed only `missed` and `inconclusive` and used `.3%` formatting for detection rate.
   *Fix:* added shared `mutationReportSummary()` with all-mutation denominator, two-decimal score (83.33% for 5/6), missed/inconclusive/invalid IDs, and explicit "TP-06 missed — not detected" rendering.
3. **Guard-style API errors could break or mislabel the Reconstruct result.**
   *Root cause:* route guards return `{ ok: false, error, status, message }` without `requestId`, `diagnostics`, `attempts`, `usage` or `budget`; the view cast the JSON directly and called `result.requestId.slice(0, 8)` → runtime error, and `STATUS_LABELS[undefined]` rendered no label.
   *Fix:* `normalizeExtractResponse()` validates and normalizes arbitrary payloads; missing request ids render "not issued"; malformed or unreadable payloads become explicit upload failures.
4. **Reconstruct silently truncated recording selections and allowed editing during upload.**
   *Root cause:* the file input `onChange` sliced to the maximum count without notice and did not validate type/size client-side; inputs stayed enabled while busy.
   *Fix:* selection handler reports rejected/truncated files with a visible warning; inputs and consent are disabled during extraction.
5. **Stale state after model/scenario changes.**
   *Root cause:* Simulator kept the previous oracle comparison after selecting another model, app, tier or scenario; Explorer kept its transition filter; model ids were not corrected after the library changed.
   *Fix:* reset comparison/steps/errors on model change, clear comparison on scenario change, clear Explorer filter/screen on model change, and re-select the first model when the current id disappears from the library.
6. **Horizontal overflow at 768 px on Change Detection.**
   *Root cause:* the historical report selector's long option text expanded a `.control-row.tight` flex item to 787 px (62 px page overflow) in the 720–980 px range where the mobile select rule does not apply.
   *Fix:* constrained `.control-row.tight` and its selects/inputs to the viewport width between 720 and 980 px; re-verified all eight sections at 768×1024 with zero overflow.
7. **Tip-calculator verification availability was misleading.**
   *Root cause:* availability was decided only by `model.app === "shopping" || "booking"`, ignoring committed conformance reports for `tip-calculator`.
   *Fix:* availability now distinguishes frozen lab oracle scenarios, committed conformance report available (with pointer to the evidence), and truly unsupported models.
8. **Public mode told users to run the synthetic mutant suite.**
   *Root cause:* read-only copy was static regardless of whether any report was runnable in the current mode.
   *Fix:* Change Detection and Laboratory detect when no report is runnable and state that mutation execution is disabled in public mode; verified against a public-mode server.
9. **Navigation history and runtime-status failure handling.**
   *Root cause:* section navigation used `replaceState` (browser back/forward did not move between sections) and `/api/status` failures were swallowed while the sidebar showed "Reading runtime status…" indefinitely.
   *Fix:* navigation uses `pushState` with `popstate` handling; status failures render a clear "unavailable" state in the sidebar and homepage chips.

No speculative refactoring, new dependencies, provider/model changes, frozen-oracle changes or historical evidence changes were made.

---

## 5. Files changed

- `src/server/lab-library.ts` — current evidence loader (`loadCurrentEvidence`) and validation helpers.
- `app/api/library/route.ts` — expose `currentEvidence`.
- `app/lib/types.ts`, `app/lib/evidence.ts` (new), `app/lib/client.ts` — evidence types/summaries and extraction response normalization.
- `app/components/views/VerificationView.tsx` — accepted benchmark card, availability correction, separation note.
- `app/components/views/ChangeDetectionView.tsx` — fresh mutation evidence card, invalid totals, public-mode copy.
- `app/components/views/LaboratoryView.tsx` — current benchmark/fresh mutation summaries, public-mode copy, benchmark export includes current evidence.
- `app/components/views/ReconstructView.tsx` — file validation, disabled states, response normalization rendering.
- `app/components/views/SimulatorView.tsx`, `app/components/views/ExplorerView.tsx` — state reset and library consistency.
- `app/components/Sidebar.tsx`, `app/components/views/HomeView.tsx`, `app/page.tsx` — status-unavailable state and history navigation.
- `app/globals.css` — 768 px control-row overflow fix.
- `tests/ui.qa05.test.tsx` (new, 12 tests), `tsconfig.json`, `tsconfig.ui.json` (include the new test, mirroring the existing UI test configuration).
- `tools/web/verify-ui.mjs` — updated browser verification for the new evidence presentation (149 checks).
- `docs/EL-QA-05.md` (this record), `docs/ROADMAP.md`.

---

## 6. Responsive and accessibility findings

Tested at 1920×1080, 1366×768, 768×1024 and 390×844 in Chromium (headless).

- **Layout:** all eight sections have no horizontal page overflow at every required viewport after the 768 px fix; wide tables scroll horizontally inside their cards; mobile drawer opens/closes and closes after navigation.
- **Text readability:** table cells wrap on word boundaries; metric cards stack below 980 px; controls stack below 720 px.
- **Keyboard:** skip link is the first Tab stop with a visible outline; navigation buttons keep a visible `:focus-visible` ring; graph nodes are focusable with Enter/Space activation; all buttons expose accessible names.
- **Labels:** every visible `input`/`select`/`textarea` across all eight sections has an associated label or `aria-label` (automated check: zero unlabeled controls).
- **Color contrast:** status badge text meets at least 4.5:1 against its tinted background (automated sample across all badges, zero failures).
- **States:** loading uses `role="status"` and error uses `role="alert"`; disabled/busy states are visible and prevent repeated actions.
- **Remaining accessibility limitations:** tab lists do not implement roving tabindex/arrow-key navigation; the SVG graph is a visual summary (accessible node buttons, but no textual adjacency list beyond the focus detail panel); no automated screen-reader audit tool was added (no new dependency).

---

## 7. Browser validation results

Run against a production build (`npm run web:build`), local/isolated model store and an offline public-mode instance:

| Suite | Result |
|---|---|
| `node tools/web/verify-ui.mjs` (existing UI suite, updated for current evidence) | **149/149 checks passed** |
| QA05 browser workflow suite (all eight sections at four required viewports, functional workflows with mocked routes, a11y checks) | **221/221 checks passed** |
| Public-mode suite (`ECHOLOGIC_MODE=public`) | **11/11 checks passed** |
| Expected mocked HTTP failures observed in console | 503, 429, 422, 500 from deliberately mocked failure-path requests only; no unexpected page errors, hydration errors or broken interactions |
| Public-mode API probe | `POST /api/mutations/run` → 403 `mutation-run-disabled` |

Representative before/after screenshots were captured outside the repository at
`~/.capy/work/qa05/screenshots/` (`before-*` from a clean baseline copy at `8198bd1`, `after-*` from the validated candidate), covering all eight sections at the four required viewports. Temporary browser files remain outside the repository.

---

## 8. Evidence presentation assessment

All values are derived from the committed evidence files, not hardcoded in view sources:

| Claim | Source | Presented |
|---|---|---|
| 10/10 scenarios | `reports/el-03-r09/application-c-compact.verify.json` / `evaluation.json` | Yes — accepted benchmark card |
| 34/34 authored steps | same | Yes |
| 136/136 declared value comparisons | same | Yes — with "not proof of complete application equivalence" caveat |
| 4/4 representative matches | `evaluation.json` `representativeDerivedRuns` (comparable checks only) | Yes |
| 9 confirmed transitions | `evaluation.json` / report ledger | Yes |
| 3 unexplored transitions | same (`trans_preset_20`, `trans_people_minus`, `trans_people_minus_guarded`) | Yes — labelled "not confirmed" |
| Fresh tip mutation: 5 detected, 1 missed (TP-06), 0 inconclusive, 0 invalid, 83.33% | `reports/el-qa-04/tip-calculator.compact.mutations.json` | Yes — fresh evidence card, TP-06 shown as missed and explicitly "not detected" |
| Fresh lab mutation: 16/16 detected | `reports/el-qa-04/mutations.verify.json` | Yes |
| Historical reports unchanged | `reports/mutations.verify.json`, `reports/tip-calculator.mutations.json`, `reports/mutations.shopping-live.json`, historical conformance reports | Yes — still shown as committed historical evidence, never mixed with the fresh/current cards |
| Fresh verification digest matches accepted report | `reports/el-qa-04/application-c-compact.verify.json` digest equals `fbfa3123…` | Yes — accepted benchmark card states the fresh re-run reproduces the accepted digest |

Historical and fresh/current evidence are visually and structurally separated in Verification, Change Detection and Testing Laboratory; the historical report selector still lists exactly the four conformance and three mutation reports.

---

## 9. Test and build results

Clean candidate copy (baseline `8198bd1` + EL-QA-05 changes only; isolated model store):

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm test` | PASS — **470 tests across 37 files** (458 baseline + 12 new); three consecutive full reruns passed 470/470 (one initial run reported a single non-reproducing failure, not seen again) |
| `npm run build` | PASS (exit 0) |
| `npm run web:build` | PASS (exit 0) |
| Browser suites | 149/149 existing, 221/221 QA05, 11/11 public mode |

Protected artifact digests (SHA-256) verified unchanged against the EL-QA-04 baseline:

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

- Recovery branch `recovery/expected-null-as` remains at `41e51c0c9ee5f23eb24225c84df117bdfca83372`.
- No dependencies were added or changed; `package.json`/`package-lock.json` untouched.
- No Gemini requests were made (never submitted to the real extraction route; all extraction paths were mocked in-browser).

---

## 10. Remaining limitations

- The primary working tree was unsettled by the unrelated expected-null-as modifications re-appearing during the thread; clean-candidate validation was used for deterministic results, and only authorized files were committed.
- The local gitignored runtime model store may contain extra models registered by earlier manual runs (visible only in local mode); tests and browser validation used an isolated store.
- `.env.local` sets a local generation-request cap of 14 while the durable budget ledger stands at 17/17, so the local sidebar can display "17/14 used". This runtime configuration was not changed (budget integrity requirement).
- Live extraction was not exercised against Gemini (budget exhausted; zero-request restriction).
- Fresh mutation execution was not re-run through the browser UI (would invoke local Playwright mutation subprocesses); fresh evidence is presented from the EL-QA-04 files and failure paths were tested with mocked responses.
- Oracle comparison remains limited to the two EL-02 lab applications.
- Tab controls lack arrow-key roving tabindex and the graph has no alternative textual adjacency view beyond the focus detail panel.
- No deployment or public hosting change was made.

---

## 11. Verdict

**Local PASS** — all required UI surfaces, workflows, evidence-presentation checks, responsive viewports, accessibility checks, browser checks, tests and builds pass; protected evidence and the generation budget are unchanged; independent acceptance remains pending.
