# EchoLogic — Roadmap

**Fixed at EL-00 (2027-01-01).** Submission deadline: **10 January 2027, 11:59 PM PST =
11 January 2027, 07:59 UTC = 11 January 2027, 1:29 PM IST**. Judging 11–15 January; demo stays
online through 16 January. Each milestone is a small, sequential, independently verifiable step
with a demo contribution. No milestone starts automatically; each is approved and then implemented.

**Focus area (proposed): Future of Work.**

---

## 1. MVP scope

**What the MVP does**

1. A user uploads one or more authorized screen recordings of an application with neutral labels.
2. The **deployed application calls the Gemini API live** on the upload and returns a
   schema-validated `BehavioralModel`. Cached extractions may speed development tests but never
   substitute for the live call in the product.
3. The model is compiled deterministically and executed offline.
4. The Testing Laboratory shows the model, runs the verification suite (recorded replay, held-out
   generalization, predicted branches, live-application mutation testing) against the independent
   oracle, and displays the conformance ledger and benchmark numbers.
5. Anyone can rerun the compiled model with no API key and get identical results.

**What the MVP does not do**

- No claim of complete software equivalence, no reconstruction of arbitrary large applications.
- No authentication, multi-user state, async timing, or visual-only state as the sole evidence.
- No second AI provider; no fine-tuning or training; no code generation from model output.
- No persistence of recordings beyond the extraction request; no accounts or billing.

---

## 2. Executable model contract (summary)

Full contract and semantics in [ARCHITECTURE.md §4](ARCHITECTURE.md#4-the-executable-model-contract).
A model is a JSON document with `schemaVersion`, `source`, `screens`, `actions`, `variables`,
`derived`, `transitions` (each with evidence, explicit message persistence and status),
`unsupported`, `branchHypotheses` and `meta`.

Normative semantics fixed in EL-01 and reused throughout:

- **Expression DSL** — a closed grammar parsed to an AST (no `eval`, no codegen). Regular
  expressions are restricted to a safe subset (no backreferences or lookaround; bounded pattern
  length and subject length; no catastrophic backtracking), numeric arithmetic is IEEE double with
  **explicit half-up rounding to 2 decimals** in `round2`, and any expression outside the DSL is
  an `unsupported-guard`.
- **Message persistence** — every transition declares `message: {...} | null` and
  `messagePersists: true|false`; a transition never implicitly clears a message.
- **Deterministic transition priority** — transitions are evaluated in declared array order; the
  first transition whose guard passes fires. No unordered matching and no dependence on hash or
  object-key order.
- **Closed non-answer set** — `ok`, `guard-failed`, `unmodelled`, `unknown-action`,
  `unsupported-guard`, `step-limit`.

---

## 3. Supported and unsupported behaviour

| Area | Supported | Reported unsupported |
|---|---|---|
| Navigation | Forms, review, confirmation, back | Auth, sessions, deep links with server state |
| Inputs | Numeric, enumerated, text with length/pattern guards | Free text semantics, rich editors, drag-and-drop |
| Arithmetic | Addition, percentages, conditional fees, `round2` | Interest, amortization, date arithmetic beyond simple comparisons |
| Eligibility | Threshold guards, promo codes, minimums | External lookups, rules with no observable path |
| Messages | Exact validation and confirmation text; explicit persistence | Visual-only styling as evidence |
| Scale | Bounded screen/action counts from config | Large or asynchronous applications |

Anything outside the supported column is listed in `unsupported` with a reason and never guessed.

---

## 4. Measurement methodology

All numbers come from an artifact a judge can reproduce: `npm run verify` writes a JSON report with
digests, counts and environment facts. Metric definitions are fixed **before** extraction.

| Metric | Definition | Target | Reported as |
|---|---|---|---|
| Extraction validity | Model valid against Zod + semantic checks, first attempt vs after one repair | ≥ 95% first attempt | count and per-run |
| Action recovery | Model actions matched to oracle actions by visible label, per app | ≥ 90% precision and recall | both, separately |
| Typed values | Recorded non-sensitive typed values recovered character-exact | 100% | count |
| Recorded replay | Steps whose (state, message, value checks) equal the oracle on the recorded scripts | 100% flows step-perfect | per app, per flow |
| Held-out generalization | Steps correct on flows never recorded and never shown to Gemini | ≥ 80% | per app, per flow |
| Predicted unseen branch | A branch named in `branchHypotheses`, predicted by the model, then confirmed live | ≥ 1 per app | confirmed / refuted / unexplored |
| Mutation detection | Mutants of a **live copy of the application**, where the model agrees with the original app and disagrees with the mutated live app | ≥ 80% | detected / total, inconclusives counted |
| Offline determinism | Identical trace digest across two runs with `GEMINI_API_KEY` unset and no Gemini module imported | required | boolean + digest |
| Abstention honesty | Unsupported items and non-answers listed and equal what the evaluator observed | required | counts |
| Cost and latency | Tokens, requests and wall time per extraction from the usage log | informational | per call |
| Third-party validation | Same held-out metrics on an existing open-source application the team did not write | reported honestly, no target | per app |

**Rules of reporting.** Recorded replay is never presented as generalization. Held-out accuracy is
the headline. A boundary that cannot be observed through the UI is `unverified`, not `confirmed`.
Synthetic demo-app results are not claimed to generalize to real applications; EL-07 provides
independent evidence on a third-party application. Numbers from prior synthetic experiments
(E01/E02) are excluded from the product's claims and cited only as design evidence.

---

## 5. Failure handling

As specified in [ARCHITECTURE.md §7](ARCHITECTURE.md#7-failure-handling) and
[§11](ARCHITECTURE.md#11-quota--resource-protection): bounded retries with jittered backoff on
429/503, one schema repair pass, a global quota budget and per-client request limits, structured
`extraction-failed`, located compiler errors, `unsupported` for any expression outside the DSL,
and explicit simulator non-answers that the report counts. A failed run never yields a confident
model.

---

## 6. Milestones

Each milestone ends with: tests green, build green, relevant docs updated, and one line in the
demo narrative.

### EL-01 — Deterministic model core and executable contract
**Status: complete (2027-01-01).** Delivered: `src/model`, `src/compiler`, `src/simulator`,
`src/cli`, `fixtures/synthetic/{booking,checkout}`, `docs/EXPRESSION-DSL.md`,
`docs/EL-01-DETERMINISTIC-CORE.md`. `npm test` (111 tests) and `npm run build` pass; two runs of
the CLI produce identical trace digests.

**Goal:** the model contract, the expression language and the offline executor exist and are
proven on synthetic fixtures, with no Gemini call.

- Implement the Zod `BehavioralModel` / `CompiledModel` contract and structural validation.
- Implement the **expression language**: tokenizer, recursive-descent parser and AST evaluator
  (comparisons, booleans, arithmetic, `round2` half-up to 2 decimals, `len`, safe-subset
  `matches`, ternary), with depth/size/pattern limits and a normative semantics document.
- Implement the **pure simulator**: given a model and an action script, execute in declared
  transition order, track message persistence explicitly, emit a trace and a SHA-256 digest, and
  return the closed set of non-answers.
- Add fixed synthetic fixtures (booking-like and checkout-like models) with expected traces and
  digest-stability tests.
- **Acceptance:** `npm test` and `npm run build` green; simulator has no network/clock/random
  imports; same model + script yields the same digest twice; unknown action → `unknown-action`;
  unsupported guard → `unsupported-guard`; malformed guard is rejected by the parser, never
  evaluated; catastrophic-regex patterns are refused; `round2` boundary cases fixed by test.
- **Demo contribution:** a CLI shows a typed behavioural model executing to the same trace twice.

### EL-02 — Demo applications, ground-truth oracle, scenarios, recording harness
**Status: complete (2027-01-01).** Delivered: `public/lab/{shopping,booking}` (DOM-free core +
static UI), `fixtures/lab/oracle` (independent TypeScript oracle), 42 frozen scenarios across
recording/heldout/unseen/boundary, `fixtures/lab/expected` + `frozen.json` + `recording-plan.json`,
`tools/lab` static server, Playwright verifier (42 scenarios / 408 steps, 0 failed) and screenshot
capture, `docs/EL-02-DEMO-APPS.md` and `docs/COMPILER-HARDENING-FINDINGS.md`. `npm test` (172
tests), typecheck, build and `npm run lab:verify` pass. EL-03 has not been started.

**Goal:** the laboratory's subjects and their truth exist and agree before any AI is involved.

- Build the shopping checkout and booking wizard as static apps with a DOM-free core module.
- Author an independent oracle for both from the specification, not from the app code.
- Author recorded and held-out scenarios (recombinations, guard generalisations, at least one
  unseen guard) before any extraction.
- Add a dev-only Playwright script that verifies the live apps against the oracle and records the
  webm set to neutral filenames.
- **Acceptance:** 100% of scenarios agree between the live apps and the oracle; the recording set
  exists; held-out scenarios are not present in any recording metadata used later.
- **Demo contribution:** the lab shows two apps and their ground truth with zero mismatches.

### EL-03 — Gemini extraction pipeline (live runtime call)
**Status: PARTIAL (2027-01-02).** EL-03-R02 produced one valid compiled Gemini-extracted model (third-party tip calculator) using the simplified schema; shopping and booking did not validate (503 capacity errors; shopping also had a malformed guard, and its repair hit 503). EL-03-R03 fixed cross-process budget enforcement, recovered the shopping response offline via a general escape-normalization rule, added prompt v3 + 2 fps sampling, and corrected benchmark audit; zero generation requests were made. EL-03-R04 added the revised 6-recording/41-action tip-calculator recording set and versioned manifest, reviewed prompt v3, fixed first-step alignment in the verification harness, re-verified durable budget enforcement across CLI and Next.js, and used the single authorized request; the provider returned HTTP 503, so no revised model exists and comparative live axes are null. EL-03-R05 and EL-03-R06 each used one owner-authorized multi-recording request; the provider answered 504 DEADLINE_EXCEEDED (2 fps) then 503 UNAVAILABLE (1 fps), so no revised model exists and R06's verification axes are unmeasurable. EL-03-R07 added per-request Gemini model selection (server-side allowlist, SDK discovery, compatibility assessments, provenance/diagnostics/ledger model records, persisted UI preference, global durable budget enforcement) and prepared three compact ~20 s tip-calculator recordings at 1 fps with full control coverage; zero generation requests were made. EL-03-R08 then used one owner-approved `gemini-3.6-flash` request on the compact set (budget 16 → 17, zero retries/repairs) and produced a valid compiled, registered model: generic verification 5/10 full-scenario accuracy, 20/34 all-authored-step accuracy, 20/20 compared-step accuracy, 20/34 comparison coverage, action recall 1.0; mutation detection 5/6 (1 inconclusive); persistence and Behavior Explorer/Simulator checks passed. EL-03-R09 fixed generic verification fidelity (normalized identifier/visible-label value binding, cents/base unit semantics, ambiguity rejection, empty-label/symbol action alignment) and re-scored the unchanged R08 model as 10/10 full scenarios, 34/34 all-authored steps, 34/34 coverage, 136/136 value checks, action precision/recall 1.0/1.0 and mutation 5/6; the earlier R08 low score was a verification-binding gap, not extraction failure. Actual ledger is 17 records (13 historical plus the failed R04, R05 and R06 attempts and the successful R08 compact extraction). Recording harness (11/11 original verified; 6/6 revised verified; 3/3 compact verified), Next.js app, server-side
`@google/genai` pipeline, upload caps, budgets, one repair pass, bounded retries and cleanup are
implemented. The live path ran with a configured `GEMINI_API_KEY` and consumed the full 8/8
assignment generation budget (five 503 capacity failures, one technically successful 200 whose
JSON failed strict validation on redundant `id` keys, one 503, one 400 schema-complexity
rejection); no valid extracted model exists. EL-03-R01 (zero generation requests) added a
simplified Gemini-facing schema, deterministic adapter, capacity-aware retries, sanitized
raw-response diagnostics and a minimal-request live validation plan; see
[EL-03-EXTRACTION.md](EL-03-EXTRACTION.md) and
[EL-03-R01-EXTRACTION-RELIABILITY.md](EL-03-R01-EXTRACTION-RELIABILITY.md).
**Goal:** the deployed request path calls Gemini live on video and returns a valid model.

- Server-side Gemini client (`@google/genai`), Files API upload with a neutral label, structured
  output bound to the model JSON schema, one repair pass, usage/latency log without the key.
- The **live application endpoint performs the extraction call on each upload** — cached
  extractions exist only for offline tests and are never served as the product's result.
- Closed prompt with prompt-injection framing and a recording-content delimiter.
- Quota protection: global concurrency limiter, per-client request limits, jittered exponential
  backoff on 429/503, request timeouts, structured failure responses
  ([ARCHITECTURE.md §11](ARCHITECTURE.md#11-quota--resource-protection)).
- **Acceptance:** an upload to the running app triggers a real Gemini call and returns a Zod-valid
  model on first attempt or after one repair; no key in the client bundle; a 429/503 is handled
  with bounded backoff and reported as a structured failure; the extractor refuses to run from a
  cached fixture in production mode.
- **Demo contribution:** upload a recording to the live app and inspect the returned typed model.

### EL-04 — Model validation, linking, diagnostics and compiled digest
**Status: complete (2027-01-01).** Reachability, located diagnostics, CH-01/02/03 hardening,
compiled digest reproducibility and CLI/UI diagnostic surfacing are implemented; live-artifact
compile awaits EL-03 key access. See [EL-04-COMPILER.md](EL-04-COMPILER.md).
**Goal:** any extracted model is compiled or rejected with a located reason (model-level checks;
expression parsing belongs to EL-01).

- Link transitions to actions, screens and variables; reject dangling references; check every
  transition is reachable and every referenced variable is declared.
- Classify out-of-DSL expressions produced by extraction as `unsupported-guard` using the EL-01
  parser; produce located diagnostics with codes.
- Compute the canonical `CompiledModel` and its digest; surface compile diagnostics in the CLI/UI.
- **Acceptance:** unit tests cover every diagnostic code; an extracted model compiles with zero
  problems; a deliberately broken model yields a located error; compile digest is stable.
- **Demo contribution:** compile diagnostics panel showing why something is unsupported.

### EL-05 — Independent verification harness and conformance ledger
**Status: PARTIAL — harness implemented, offline-validated and exercised with synthetic reference models and the actual extracted tip-calculator model (2027-01-01).** Corrected step accuracy (all authored steps): tip 10/34 (29.4%); recovered shopping 9/185 (4.9%). EL-03-R03 audit explicitly reports not-compared, unresolved and unmodelled steps; frozen oracle answers unchanged. Ledger confirmed 1 / refuted 0 / unexplored 1 / unsupported 0 for tip. No valid booking Gemini model exists. `src/verify`, deterministic
alignment profile (`fixtures/verify/alignment.json`), tier-separated metrics, ledger,
confirmed/refuted scoring and reproducible report digests; 8 tests. Full conformance numbers wait
for an extracted model because EL-03 live extraction is blocked.
**Goal:** the model is scored against the oracle on recorded, held-out and predicted scenarios.

- Run the simulator and the oracle on the same scripts; compare state, message and value checks;
  classify every transition as confirmed / refuted / unexplored / unsupported.
- Score predicted branches by executing them against the live oracle.
- Emit the metric report described in §4 with digests.
- **Acceptance:** a reporting test proves a refuted transition is never counted as confirmed; the
  report includes held-out and unseen-branch results separately from recorded replay; offline run
  with the key unset reproduces the same report digest.
- **Demo contribution:** one screen that shows generalization, not just replay.

### EL-06 — Live-application mutation testing and benchmarks
**Status: complete infrastructure (2027-01-01) — 16/16 demo mutants detected using synthetic reference models (not Gemini accuracy).** Actual-model mutation results: tip 3/6 detected (50%), recovered shopping 0/8 detected (8 inconclusive), both below the 80% target with inconclusives included. EL-03-R03 audit records mutation denominators explicitly.
**Goal:** the model is tested for sensitivity to one-line changes in the running application.

- Each mutant is a one-line change applied to a **copy of the live demo application** that is
  served and driven through the same browser driver as the original. Mutations are not merely
  edits to oracle expected answers; the mutated live app produces the observed behaviour.
- Require model agreement with the original live app before counting a detection.
- Add benchmark timings and the cost/latency summary from the usage log.
- **Acceptance:** a detection table with detected/total and inconclusive counts, produced by
  driving both the original and mutated live apps; a model already wrong on the original scores
  zero for that mutant.
- **Demo contribution:** mutation table showing the model catching changed behaviour in the app.

### EL-07 — Independent validation on an existing open-source application
**Status: PARTIAL (2027-01-01) — MIT tip calculator vendored, 3 recordings, 10 scenarios / 34 oracle steps verified; live Gemini extraction succeeded and compiled (digest 8af99a…). Conformance: recording 3/8, held-out 4/11, boundary 3/6; 1 predicted branch confirmed live; mutation 3/6 (50%). Held-out accuracy target missed and reported honestly.**
**Goal:** evidence beyond the applications the team wrote.

- Select an existing, permissively licensed open-source web application (small enough to be
  deterministic through its UI) and record it after checking its licence permits the use.
- Author held-out scenarios independently of its source; run extraction on **video only** (no
  source code in prompts); compile and verify against the live application.
- Report held-out accuracy, abstentions and failures honestly; do not tune the claim to the
  result.
- **Acceptance:** at least one third-party application is recorded, extracted, compiled and
  scored; its results are reported separately from the synthetic apps and any shortfall is
  documented as a limitation.
- **Demo contribution:** a real application outside the lab, reconstructed from video and checked.

### EL-08 — Unified Testing Laboratory UI
**Status: complete live-verified with extracted model (2027-01-01) — next build, 253 tests and UI screenshots pass; the actual Gemini-extracted tip model is selectable in the model viewer and simulator, visible in conformance and mutation screens, labelled separately from synthetic reference models. Shopping/booking uploads failed at Gemini capacity.**
**Goal:** the whole pipeline is one application a judge can drive.

- Upload with consent, limits and neutral label; model viewer; verification runner; ledger;
  mutation table; benchmark panel.
- Server-only key path; live Gemini extraction from the deployed app; clear states for each
  failure mode and quota exhaustion.
- **Acceptance:** a cold user completes upload → live extraction → verification in the deployed
  app; every failure surfaces a specific message; the client bundle scan passes;
  keyboard-accessible.
- **Demo contribution:** the 60-second story — record in, verified model out.

### EL-UI-01 — Product UI transformation
**Status: complete (2027-01-01) — “Software Behavior Intelligence” branding, responsive sidebar with eight sections (Home, Reconstruct, Behavior Explorer, Simulator, Verification, Change Detection, Testing Laboratory, Explore Demos), centralized design tokens and reusable components, capability-focused homepage, upgraded interactive graph; library reconciled to 4 models (2 synthetic references + 2 live Gemini extractions) and mutation labels corrected (16/16 synthetic · 3/6 live tip · 0/8 live recovered shopping); 291 tests (266 baseline preserved + 25 UI regression), typecheck/build/web build pass, browser verification 108/108, desktop/tablet/mobile screenshots, zero Gemini generation requests — see [EL-UI-01.md](EL-UI-01.md).**

**Goal:** a bright, professional product surface that shows software behavior intelligence at a
glance while preserving every existing capability and honest evidence label.

- Visual system per the provided static reference: violet/blue/teal/amber accents, rounded cards,
  responsive sidebar, subtle motion with reduced-motion support, keyboard-accessible controls.
- Move technical diagnostics and generation budget details into Testing Laboratory while retaining
  the necessary upload warnings in Reconstruct.
- Reconcile the recovered shopping model and the mutation evidence labels in the library API; never
  present synthetic reference results as Gemini accuracy or vice versa.
- **Acceptance:** all eight sections render and work at desktop, tablet and mobile widths; existing
  workflows (upload form, graph inspection, simulation, oracle comparison, verification reports,
  change detection, laboratory, demos) behave as before; no hardcoded metrics; no console errors.
- **Demo contribution:** the judge-facing product shell and navigation.

### EL-UI-02 — Minor UI corrections
**Status: complete (2027-01-01), baseline `1aacf67` — provenance split into synthetic reference, live Gemini extraction and deterministically recovered Gemini; full-scenario accuracy, compared-step accuracy and comparison coverage shown separately from actual report data; historical mutation evidence distinguished from executable verification; diagnostics kept in Testing Laboratory; table typography and responsive polish across all eight sections; 292 tests pass (291 baseline preserved), browser verification 134/134, zero Gemini generation requests — see [EL-UI-02.md](EL-UI-02.md).**

**Goal:** correct evidence semantics and metric presentation without redesigning the product.

- Show three separate accuracy/coverage metrics derived from report fields, each with its own
  numerator and denominator; never collapse them into a single percentage.
- Label every model and report with its true provenance and explain what “deterministically
  recovered” means.
- Mark committed mutation reports as historical evidence; only in-session runs and simulator
  comparisons count as executable verification.
- **Acceptance:** all navigation and homepage actions work; no hardcoded metrics; no console
  errors; all eight sections remain responsive.
- **Demo contribution:** evidence that reads honestly at a glance during the judged walkthrough.

### EL-09 — Hardening, deployment, submission pack
**Status (EL-09-B, 2027-01-02): application hardening complete; public-mode deployment remains
conditional and container execution is unverified.** Operating modes, anonymous session isolation,
mutation lockdown, request/resource/disk controls, privacy headers, `/api/health`, production
Dockerfile/.dockerignore and security regression tests are implemented. Zero Gemini requests; no
public deployment or tunnel; Docker is unavailable on the local machine so the image was not built
or run. Remaining blockers: verify image build/run and hosting proxy/TLS/upload/timeout settings,
run a live public extraction with a host-supplied key, then record the demo video and assemble the
submission pack. See [EL-09-B.md](EL-09-B.md).
**Goal:** submit.

- Deploy the demo with the key in host environment variables; rate limit the upload route; verify
  upload caps, deletion after extraction, and the sandboxed demo iframe.
- Verify the live runtime Gemini path end to end from the deployed URL (a real upload triggers a
  real structured-output call); a cached result never substitutes.
- Record the 60–120 s demo video; write the description and the 150–300 word Gemini write-up;
  disclose every library, starter and third-party API; confirm the public repository renders the
  README.
- Confirm the Event Waiver is accepted and the submission eligibility checkbox is ticked.
- **Acceptance:** deployed URL serves the lab and a live upload returns a compiled model; the
  offline reproduction command succeeds on a clean machine; the checklist in §7 is fully ticked.
- **Demo contribution:** the public submission.

---

## 7. Submission checklist (confirmed requirements)

- [ ] Public GitHub repository `echologic` with a complete README (or remixable AI Studio link)
- [ ] Live, hosted demo, public and without paywall, online through 11–16 Jan
- [ ] **Live runtime Gemini API call** on upload in the deployed app, key server-side; no cached substitute
- [ ] Project title and one-line pitch (≤ 150 characters, staying under both guides' limits)
- [ ] Project description (problem, who it helps, how it works)
- [ ] Focus area: Future of Work
- [ ] 60–120 s demo video in English (or with English subtitles), YouTube/Vimeo/Loom, no slide-only deck
- [ ] 150–300 word write-up on runtime Gemini use plus all third-party/starter disclosures, including AI-assisted development
- [ ] Team members listed (solo or up to four) and eligibility / official rules confirmed
- [ ] Event Waiver accepted
- [ ] Submission submitted before **10 Jan 2027, 11:59 PM PST (11 Jan 2027, 07:59 UTC / 1:29 PM IST)**

### Judging alignment

| Criterion (weight) | Strongest evidence we can show |
|---|---|
| Technical Execution (40%) | Deterministic compiled model, offline reproduction with digests, independent oracle, held-out and live-app mutation results, third-party validation |
| Potential Impact (25%) | Authorized recordings → behavioural model for regression testing, documentation and modernization of Future-of-Work software where source access is limited |
| Innovation and Wow Factor (20%) | Video-only reconstruction of arithmetic/guards/messages; an unseen branch predicted and confirmed live; abstention instead of guesses |
| Presentation and Demo (15%) | One 60–120 s story: upload recording → live model → conformance ledger → mutation result |

---

## 8. Sequence rationale

EL-01 is first because the expression language and the deterministic executor must be right before
any AI output is trusted or scored. EL-02 exists before the first Gemini call because ground truth
must precede extraction. EL-04 is deliberately narrower than EL-01: EL-01 owns the expression
language and simulator; EL-04 owns model-level validation, linking, diagnostics and the compiled
digest, so the two milestones no longer overlap. EL-06 drives mutated live app copies, so
mutation evidence reflects observable application behaviour. EL-07 adds an application the team
did not author, closing the synthetic-only gap. EL-08 turns the core into the demo; EL-09 submits.

## EL-AUDIT-R01 � Multi-Recording Evidence Integrity
- Fixed multi-recording Gemini transport (all uploaded recordings attached in order, same for repair); fail-closed on missing uploads; cleanup preserved.
- Default prompt v4 is domain-neutral (no fixed tax coefficients/demo assumptions); recording limit reconciled (8).
- Added offline SDK payload/order/cleanup regressions; annotated affected historical extraction provenance. No Gemini requests, no paid services, no deployment.


## EL-03-R05 � Corrected multi-recording live extraction
- Offline SDK payload proof passed (6 revised tip recordings in order, prompt v4, 2 fps). Owner-approved single Gemini request (gemini-3.8-flash, free tier, retries=0, repairs=0, cap 15) failed with 504 DEADLINE_EXCEEDED after ~299s; no model produced, no retries/repairs. Evidence preserved under reports/el-03-r05/.


## EL-03-R06 — Reduced-workload Gemini extraction
- R05 504 confirmed as a provider-side deadline (surfaced 1 365 ms before the 300 000 ms local timeout and classified GEMINI_ERROR, not EXTRACTION_TIMEOUT); regression test added.
- Verified all six revised recordings by hash, proved the 1 fps offline SDK payload (6 ordered video parts, opaque labels, prompt v4, neutral experiment label), and proved registry + generic-verification readiness offline.
- One owner-approved live request at 1 fps (cap 16, retries=0, repairs=0) was refused with HTTP 503 UNAVAILABLE; no model, budget 16/16, no retries/repairs/model switch. Phase D alternative strategy assessment recorded without implementing a redesign. Evidence under reports/el-03-r06/; record in docs/EL-03-R06.md.


## EL-03-R07 — Gemini model selection and compact recordings
- Server-side allowlist and compatibility assessment: 3.8 Flash experimentally validated; 3.6 Flash, 3.5 Flash Lite and 4 Hydrogen compatible (not yet live-validated); Helium unsupported; Live API models rejected. Official SDK model discovery exposed via `/api/extract/models` (metadata only, cached).
- Per-request model selection wired through the Reconstruct dropdown, API form field, pipeline, provenance, diagnostics and usage ledger; selection persists without credentials; quota limits display only from verified configuration; one global durable budget applies across all models; no silent fallback.
- Three compact tip-calculator recordings (20.96 s, 22.96 s, 20.44 s) recorded at 1 fps with hashes, ≥1.8 s dwell, action visibility and full control coverage verified; prior recordings and benchmark evidence preserved.
- Zero live generation requests, budget 16/16 unchanged; typecheck, 374 tests, build, web build and browser validation passed. Ready for a separately authorized live experiment once budget headroom is approved. Record in docs/EL-03-R07.md.

## EL-03-R09 — Independent verification fidelity
- Fixed value binding gaps with generic normalized identifiers and visible labels (`tip_cents` ↔ `tipCents`, `tip_pct` ↔ `tipPercent`), explicit cents/base unit validation, ambiguity rejection, and unchecked-value step-perfect discipline.
- Fixed action alignment: empty-normalized `+`/`-` labels no longer match arbitrary aliases, so `clickSplit` resolves uniquely; added explicit declarative aliases for people controls.
- Re-scored unchanged R08 model under `el-verify-v2-r09`: 10/10 full scenarios, 34/34 all-authored steps, 34/34 compared steps/coverage, 136/136 values, 9 confirmed / 0 refuted / 3 unexplored transitions, mutation 5/6 (1 inconclusive). Held-out 4/4 scenarios and 16/16 steps. Zero Gemini requests; budget 17/17. R08 model/report digests unchanged; record in docs/EL-03-R09.md.

## EL-03-R08 — Compact video extraction with Gemini 3.6 Flash
- Phase A offline preflight passed with zero live generations: compact recordings verified by SHA-256 and size, 1 fps sampling/order/opaque labels/prompt v4 confirmed, fake-SDK payload shows three ordered video parts plus JSON schema and expected model id with no oracle/source leakage, `gemini-3.6-flash` route/allowlist checked, key present without exposure, quota documented as unverified, budget 16/16 with 16 ledger records.
- One owner-approved live request (cap 17, `gemini-3.6-flash`, 1 fps, retries=0, repairs=0) succeeded: 41 108 ms, 16 433 tokens, `finishReason: STOP`. Model validated/compiled (`b5c79678…`), registered, opened in Behavior Explorer and Simulator (fixed a null-evidence crash on inferred transitions), and persisted across a fresh server process.
- Generic verification against frozen scenarios: full-scenario 5/10, all-authored-step 20/34, compared-step 20/20, coverage 20/34, held-out 2/4 full scenarios; action precision/recall 1.0/1.0 (strict legacy heuristic 0.7273/0.7778); mutation 5/6 detected (1 inconclusive). Value comparisons were 0 because the model's derived/variable names differ from the frozen profile names; oracle answers and historical benchmark evidence were not altered. Budget 17/17, ledger 17. Record in docs/EL-03-R08.md.

## EL-AUDIT-R01-CLOSE — Residual audit corrections
- Added historical single-recording evidence caveats in `fixtures/provenance/historical-evidence-caveats.json`, surfaced across models, UI, conformance and mutation reports and benchmark exports while preserving original raw artifacts, schema and metric values.
- Fixed recovered shopping benchmark provenance to `recovered-gemini`, shared UI/server recording limits, added all-authored-step accuracy alongside full-scenario, compared-step and comparison coverage metrics, recovered provenance in the benchmark export legend, documented screenshots as locally generated ignored outputs, and added the multi-recording repair payload regression.
- Preserved EL-AUDIT-02 findings and reconciliation in `docs/EL-AUDIT-02.md`; closure record in `docs/EL-AUDIT-R01-CLOSE.md`.
- Open/deferred milestones: dynamic model registry, generic verification beyond the two EL-02 lab apps, simplified-schema/model-contract schema limitations, and deployment security (EL-09).


## EL-AUDIT-R02 — Dynamic Model Registry
- Replaced the hardcoded model registry with a manifest-backed registry: committed reference models are declared in `fixtures/models/catalog.json`; user models (validated, compiled Gemini extractions and offline imports) are stored in the gitignored `data/model-registry` runtime store with stable IDs, compiled digests, provenance and extraction metadata.
- Added duplicate detection, path-traversal and unsafe-filename protection, corrupt-artifact reporting, exclusive-lock atomic writes for concurrent registrations, and offline/duplicate/invalid-model/unsupported-verification UI states in Behavior Explorer, Simulator and Verification.
- Preserved the four existing models, reports and provenance; documented in `docs/EL-AUDIT-R02.md`. Offline synthetic import demo (`fixtures/import-samples/parcel-postage.model.json`) registered, explored and simulated with no application-specific code changes and zero Gemini requests.
- Next: EL-AUDIT-R03 generic verification (declarative scenario/expected contracts, profiles and independent scenario evidence for newly registered models).


## EL-AUDIT-R03 — Generic Verification
- Introduced validated scenario, expected-state, profile and evidence-bundle contracts (`src/verify/contracts.ts`) and a profile-driven engine (`src/verify/generic.ts`) with no application-specific branches: action identifiers, visible labels, arbitrary typed parameter maps and multiple declared variable/derived/screen/message comparisons, preserving unresolved, ambiguous, unmodelled, unsupported and not-compared outcomes.
- Moved alignment rules into declarative profiles (`fixtures/verify/profiles`) and migrated the shopping, booking and tip-calculator verifications through the reusable interfaces; shopping and tip-calculator reproduce their committed report digests, booking reproduces the pre-R03 HEAD harness output (committed historical report preserved unchanged).
- Added a gitignored scenario-evidence store and `/api/verify/scenarios` so newly registered models can be verified freshly from independently imported evidence through the Verification UI, clearly separated from committed historical reports; offline synthetic parcel-postage acceptance passed end to end with zero Gemini requests. Documented in `docs/EL-AUDIT-R03.md`.


## EL-09-B — Public deployment security and container readiness
- Added explicit `local`/`public` operating modes with fail-closed public configuration, HMAC-signed anonymous session cookies, per-session model/evidence stores and ownership enforcement, session retention/quotas, immutable reference models and historical reports.
- Disabled mutation subprocess execution in public mode (direct API calls blocked); local mode uses an environment allowlist, unique output path, concurrency lock and sanitized errors.
- Enforced streamed request-body limits, WebM/MP4 metadata duration validation, aggregate video limits, per-route rate/concurrency guards, simulation/verification workload bounds, same-origin protection, stale-upload cleanup, disk-consumption caps, minimized public status, disabled public raw diagnostics, security headers/CSP and `/api/health`.
- Added production Dockerfile and `.dockerignore` (non-root, Node 24, production deps only, persistent `/app/data`, healthcheck) with documented single-instance and proxy constraints; Docker was unavailable locally so container execution is unverified.
- Added 22 security regression tests plus static container-readiness tests; all tests/typecheck/builds pass, browser verification 141/141, lifecycle self-test 53/53, zero Gemini requests. Full record and verdicts in `docs/EL-09-B.md`.

## EL-QA-01 — Benchmark Integrity Closure
- **Status: PASS (2027-01-02; independent acceptance received).** Fixed `tools/thirdparty/evaluate-r09.mjs` so `representativeDerivedRuns` are derived directly from frozen scenario action sequences and expected states via new `src/verify/representative.ts`, replacing handwritten scripts that compared unrelated bill/tip states for `tp-rec-02` and `tp-held-04`.
- All representative summary fields are compared at the correct frozen step with explicit cents/base/count/boolean units, missing/mismatch statuses and `not-applicable` handling for null per-person values; all four cases now match.
- Regenerated only `reports/el-03-r09/evaluation.json` representative section; aggregates (10/10 scenarios, 34/34 steps, 136/136 values, mutation 5/6), provenance digests, protected oracle/model evidence and budget 17/17 unchanged; deterministic output hash `be1c4615…`.
- Added 6 focused regression tests; typecheck, 383 tests, build and web build pass; zero Gemini requests. Handover in `docs/EL-QA-01.md`.

## EL-QA-02 — Extraction Reliability & Gemini Integration Stabilization
- **Status: PASS (2027-01-02; independent acceptance received).** Baseline `aab46bc` (383 tests / 31 files); offline fixtures and mocked transports only, zero real Gemini requests, budget 17/17 and ledger unchanged.
- Confirmed and fixed five bounded defects: duplicate recording ids accepted (now rejected before upload); provider safety-blocked responses (`finishReason` SAFETY/RECITATION/PROHIBITED_CONTENT/BLOCKLIST and SDK `promptFeedback.blockReason`) now return `GEMINI_RESPONSE_BLOCKED` without a repair request; empty responses no longer mislabeled as truncated; 401/403 classified as non-retryable `GEMINI_AUTH_ERROR`; provider error messages redacted against the configured API key and credential-shaped tokens.
- Added `tests/extract.qa02.test.ts` (16 regressions); typecheck, 399 tests across 32 files, build and web build pass; protected model/oracle/benchmark digests and budget state verified unchanged. Record in `docs/EL-QA-02.md`.

## EL-QA-03 — Compiler & Simulator Integrity
- **Status: PASS (2027-01-02; independent acceptance received).** Baseline `96ac5bd` (399 tests / 32 files); validated in an isolated clean candidate copy (unrelated working-tree modifications to `src/verify/contracts.ts`, `src/verify/generic.ts` and `fixtures/verify/profiles/tip-calculator.json` preserved untouched and restored to baseline for validation), zero Gemini requests, budget 17/17 unchanged.
- Confirmed and fixed four defects: prototype-chain identifier resolution (undeclared `toString`/`constructor`/`__proto__` identifiers could compile and fire a transition; now only own declared bindings resolve and `Object.create(null)` environments are used); stale `compiledModelSchema` call-name enum rejected compiled models using `roundHalfUp`/`cents`/`fromCents`/`finite` including the frozen R08 model; `validateScript` accepted non-finite numeric script values and could store `NaN` in state; duplicate `source.recordings[].recordingId` values were accepted.
- Added `tests/qa03-models.ts` (new synthetic fine-notice application), `tests/compiler.qa03.test.ts` (14 tests) and `tests/simulator.qa03.test.ts` (22 tests); clean-candidate typecheck, 435 tests across 34 files, build and web build pass; offline benchmark rerun reproduces the committed R09 report digest, evaluation report, 10/10 scenarios, 34/34 steps, 136/136 values, 4/4 representative matches and mutation 5/6 (1 inconclusive); protected digests and budget unchanged. Record in `docs/EL-QA-03.md`.

## EL-QA-04 — Verification & Mutation Integrity
- **Status: PASS (2027-01-02; independent acceptance received).** Baseline `d3d6cdb` (435 tests / 34 files); implemented and validated in an isolated clean candidate copy, zero Gemini requests, budget 17/17 unchanged, protected model/oracle/benchmark digests unchanged.
- Confirmed and fixed eight bounded defects: base-to-base comparison could match through implicit cents conversion; expected evidence longer than the scenario could still score a perfect scenario; duplicate scenario/expected ids inflated coverage; missing expected comparison values were not distinguished from not-applicable nulls; lab mutation score excluded inconclusive/invalid cases from its denominator; the tip mutation harness failed to resolve people-count actions (the true cause of the historical TP-06 inconclusive); invalid/non-executable mutations aborted instead of being classified; lab mutation report digests varied with raw browser timeout log text. Corrected the documentation-only `matches()` subject-limit drift in `docs/EXPRESSION-DSL.md`.
- Added generic mutation classification/scoring helpers (`src/verify/mutation.ts`), `tests/verify.qa04.test.ts` (17 tests), `tests/mutation.qa04.test.ts` (6 tests) and separate fresh evidence under `reports/el-qa-04/`; clean-candidate typecheck, 458 tests across 36 files, build and web build pass; offline benchmark reproduces R09 digest `fbfa3123…` (10/10 scenarios, 34/34 steps, 136/136 values, 4/4 representative matches); fresh tip mutation result is 5/6 detected, 1 missed (TP-06 probe does not exercise the bound), 0 inconclusive, score 83.33%. Record in `docs/EL-QA-04.md`.

## EL-QA-05 — UI Stabilization & User Experience
- **Status: PASS (2027-01-02; independent acceptance received).** Baseline `8198bd1` (458 tests / 36 files); validated in an isolated clean candidate copy, zero Gemini requests, budget 17/17 unchanged, protected model/oracle/benchmark digests unchanged, recovery branch untouched.
- Surfaced the independently accepted R09 tip-calculator benchmark (10/10 scenarios, 34/34 authored steps, 136/136 declared comparisons, 4/4 representative matches, 9 confirmed / 3 unexplored transitions, with a not-complete-equivalence caveat) and fresh EL-QA-04 mutation evidence (tip 5/6, TP-06 missed, 0 inconclusive, 0 invalid, 83.33%; lab 16/16) through the library API, Verification, Change Detection and Laboratory, clearly separated from historical reports.
- Fixed UI state and robustness defects: guard-style extraction errors no longer crash/mislabel the result; recording selection validates type/size/count instead of silently truncating; stale simulator comparison and explorer filter reset on model changes; 768 px Change Detection overflow fixed; tip model verification availability corrected; public-mode mutation copy states execution is disabled; browser back/forward navigation and runtime-status failure states work.
- Added `tests/ui.qa05.test.tsx` (12 tests), updated `tools/web/verify-ui.mjs`; clean-candidate typecheck, 470 tests across 37 files, build and web build pass; browser suites 149/149 existing, 221/221 QA05 at 1920×1080/1366×768/768×1024/390×844 and 11/11 public mode; record in `docs/EL-QA-05.md`.

## EL-QA-06 — Recovery & Persistence
- **Status: PASS (2027-01-02; independent acceptance received).** Baseline `e716d9c` (470 tests / 37 files; validated on `0ecbb5e` after the concurrent EL-QA-01 commit, 471 pre-existing tests); isolated temporary fixtures and offline mocks only, zero Gemini requests, budget 17/17 unchanged, protected model/oracle/benchmark digests unchanged, recovery branch untouched.
- Fixed nine persistence/recovery defects and inconsistencies: raw storage exceptions escaping model registration; leaked temp files on failed atomic writes; registered artifacts whose compiled metadata no longer matched; duplicate manifest entries after lost-artifact re-registration; evidence modelId/digest tampering accepted on load; active public sessions pruned because directory mtime was not refreshed on access; unhandled session storage errors; raw budget lock-directory errors; and the display-only "17/14 used" over-limit label, which now distinguishes consumed requests from the configured limit without changing enforcement.
- Added `tests/persistence.qa06.test.tsx` (19 tests); typecheck, 490 tests across 38 files, build and web build pass; record in `docs/EL-QA-06.md`.
- Intervening commit `0ecbb5e` (`fix(EL-QA-01): complete extended benchmark verification`) independently verified and accepted: it added the scoped `expectedNullAs` comparison option, the separate extended tip-calculator profile and report, a regression test and a rewritten `docs/EL-QA-01.md`; it did not include the recovery branch's `tp06-minus-probe.live.json` and preserved the canonical R09 benchmark and protected evidence.

## EL-QA-06R — Minor Closure Corrections
- **Status: LOCAL PASS (2027-01-02; independent acceptance pending).** Baseline `975d59a` (490 tests / 38 files); zero Gemini requests, budget 17/17 unchanged, protected model/oracle/benchmark digests unchanged, recovery branch untouched.
- Closed all four independent review findings: corrected the incomplete `0ecbb5e` description in `docs/EL-QA-06.md`; classified non-`EEXIST` registry lock failures as structured storage-unavailable rather than contention; unified the Laboratory and Sidebar budget states (loading, available, exhausted, over configured limit, unavailable) while preserving the display-only over-limit wording; documented the single-instance file-lock and local filesystem deployment constraints.
- Added `tests/qa06r.test.tsx` (5 tests); typecheck, 495 tests across 39 files, build and web build pass; record in `docs/EL-QA-06R.md`.

## EL-QA-07 — Security & Resource Protection
- **Status: LOCAL PASS (2027-01-02; independent acceptance pending).** Baseline `975d59a` plus Stage A `6fc3c51` (495 tests / 39 files); zero Gemini generation requests, budget 17/17 unchanged, protected model/oracle/benchmark digests unchanged, recovery branch untouched.
- Reviewed local/public modes, API validation, session isolation, model/evidence stores, uploads, request and resource limits, durable generation budget, credential handling, error sanitization, temp files and container/dependency configuration; existing EL-09-B controls were validated rather than duplicated.
- Confirmed and fixed three bounded defects: public `/api/library` exposed absolute server filesystem paths; public import failures echoed raw storage error text; in-process rate-limit event maps were unbounded under anonymous session churn. Public library now returns relative display paths, public import storage failures are generic, and both rate-limit maps prune/evict stale keys above a cap.
- Added `tests/security.qa07.test.tsx` (13 tests); typecheck, 508 tests across 40 files, build and web build pass; UI browser checks 149/149 (clean data dir), laboratory browser steps 408/408; remaining public-hosting risks and owner decisions documented in `docs/EL-QA-07.md`.
