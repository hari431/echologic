# EchoLogic

**Software Behavior Intelligence — turn authorized screen recordings of software into executable,
verifiable behavioral models.**

EchoLogic takes recordings of a web application being used, asks Gemini to reconstruct what the
application *does* from the pixels and on-screen text alone, compiles that reconstruction into a
deterministic, typed behavioral model, and then checks the model against independent evidence
(ground truth, unseen scenarios, seeded mutations). The compiled model runs offline with no AI
inference at simulation time, so every prediction is reproducible and every disagreement is
falsifiable.

> **Status: EL-01, EL-02, EL-04, EL-06, EL-08, EL-UI-01, EL-UI-02, EL-AUDIT-R02 and EL-AUDIT-R03
> complete; EL-03, EL-05 and EL-07 partial with live extracted models.** 377 tests pass (all prior
> tests preserved plus EL-AUDIT-R02 registry and EL-AUDIT-R03 generic verification regressions).
> EL-AUDIT-R03 removed application-specific assumptions from verification: validated scenario and
> expected-state contracts, declarative alignment profiles, a profile-driven generic engine
> (action identifiers, visible labels, typed parameter maps, multiple variable/derived/screen/
> message comparisons) that reproduces the frozen shopping, booking and tip-calculator results, and
> independently imported scenario evidence for any registered model exposed through the
> Verification UI — see [docs/EL-AUDIT-R03.md](docs/EL-AUDIT-R03.md). EL-AUDIT-R02 replaced the hardcoded model list
> with a manifest-backed registry: the four committed reference models are declared in
> `fixtures/models/catalog.json`, successful Gemini extractions register automatically, and valid
> behavioral-model JSON can be imported offline into the gitignored runtime store
> (`data/model-registry`) where it is labelled as an offline import, deduplicated, validated,
> persisted and immediately explorable and simulatable — see [docs/EL-AUDIT-R02.md](docs/EL-AUDIT-R02.md). EL-AUDIT-R01-CLOSE added explicit single-recording evidence
> caveats for historical Gemini artifacts across models, UI, reports and benchmark exports, fixed
> recovered-Gemini benchmark provenance, shared server/UI recording limits, added the
> all-authored-step metric and a multi-recording repair payload regression — see
> [docs/EL-AUDIT-R01-CLOSE.md](docs/EL-AUDIT-R01-CLOSE.md) and
> [docs/EL-AUDIT-02.md](docs/EL-AUDIT-02.md). EL-UI-02 refined the product UI: provenance is split into synthetic reference,
> live Gemini extraction and deterministically recovered Gemini; full-scenario accuracy,
> all-authored-step accuracy, compared-step accuracy and comparison coverage are shown separately
> from actual report data; and
> committed mutation reports are labelled historical evidence versus runnable in-session
> verification — see [docs/EL-UI-02.md](docs/EL-UI-02.md). EL-UI-01 rebranded the product as *Software Behavior Intelligence* with a responsive
> sidebar (Home, Reconstruct, Behavior Explorer, Simulator, Verification, Change Detection,
> Testing Laboratory, Explore Demos), centralized design tokens, reusable components and an
> upgraded interactive graph; it restored the recovered shopping live model to the library (four
> models: two synthetic references and two live Gemini extractions) and reconciled the mutation
> labels (16/16 synthetic reference, 3/6 live tip model, 0/8 live recovered shopping model) with
> zero Gemini generation requests — see [docs/EL-UI-01.md](docs/EL-UI-01.md). The append-only usage ledger holds 17 generation
> records (13 historical + the single authorized EL-03-R04 attempt, which the free-tier provider
> rejected with HTTP 503, the EL-03-R05 multi-recording attempt that hit a provider 504
> DEADLINE_EXCEEDED, the EL-03-R06 1 fps attempt refused with HTTP 503 UNAVAILABLE, and the
> authorized EL-03-R08 `gemini-3.6-flash` compact-video extraction that succeeded). EL-03-R07 added per-request Gemini model selection with a server-side allowlist and SDK discovery (3.8 Flash experimentally validated; 3.6 Flash, 3.5 Flash Lite and 4 Hydrogen compatible but not yet live-validated; Helium and Live API models not approved) and prepared three compact ~20 s tip-calculator recordings at 1 fps without any generation request — see [docs/EL-03-R07.md](docs/EL-03-R07.md). EL-03-R08 ran one owner-approved `gemini-3.6-flash` request on those compact recordings (budget 16 → 17, zero retries/repairs) and produced a valid compiled, registered model with 5/10 full-scenario accuracy, 20/34 all-authored-step accuracy, 1.0 action recall and 5/6 mutation detection — see [docs/EL-03-R08.md](docs/EL-03-R08.md). EL-03-R09 fixed generic value-name resolution, action alignment and numeric-unit semantics; re-scoring the unchanged R08 model raised it to 10/10 full scenarios, 34/34 all-authored steps and 136/136 value checks — see [docs/EL-03-R09.md](docs/EL-03-R09.md). EL-03-R04 added the revised 6-recording/41-action tip-calculator set
> (2.2 s dwell, visible cursor, every preset/input/split/people control), reviewed prompt v3,
> fixed first-step alignment in the verification harness and re-verified durable budget
> enforcement across the CLI and Next.js (cap 14, restart and concurrent-reservation tests). No
> revised model exists because the one authorized request failed, so live-generation comparison
> axes are reported as null. EL-03-R03 implemented durable cross-process budget
> reservation (lock + atomic state; 8-process concurrency test), recovered and compiled the
> preserved shopping response offline via the general escape-normalization adapter rule, and
> audited extraction quality against the E02 experiment. Corrected step accuracy is 10/34 (29.4%)
> for the tip model and 9/185 (4.9%) for the recovered shopping model; mutation detection is 3/6
> (50%) for tip and 0/8 (all inconclusive) for shopping; E02-level accuracy was not reached. The
> verification harness, mutation laboratory and Laboratory UI are validated with the actual
> extracted models where available and clearly labelled synthetic reference models elsewhere; see
> [docs/EL-03-R04-CONTROLLED-EXPERIMENT.md](docs/EL-03-R04-CONTROLLED-EXPERIMENT.md),
> [docs/EL-03-R03-BUDGET-QUALITY.md](docs/EL-03-R03-BUDGET-QUALITY.md),
> [docs/EL-03-R02-LIVE-EXTRACTION.md](docs/EL-03-R02-LIVE-EXTRACTION.md),
> [docs/EL-03-EXTRACTION.md](docs/EL-03-EXTRACTION.md), [docs/EL-05-VERIFICATION.md](docs/EL-05-VERIFICATION.md),
> [docs/EL-06-MUTATIONS.md](docs/EL-06-MUTATIONS.md), [docs/EL-07-THIRD-PARTY.md](docs/EL-07-THIRD-PARTY.md)
> and [docs/EL-08-LABORATORY-UI.md](docs/EL-08-LABORATORY-UI.md).

## The pipeline

```
Video → Gemini extraction → Typed behavioral model → Deterministic compiler
      → Offline simulator → Independent verification
```

1. **Video is the only evidence.** Recordings of an authorized application are uploaded with
   neutral labels. Source code, DOM, selectors, test scripts, prices and answer keys are never
   sent to Gemini.
2. **Gemini extracts a typed model.** Not prose, not code: a schema-validated description of
   screens, actions, variables, guards, effects, user-facing messages and an explicit list of
   what could not be determined.
3. **A deterministic compiler validates and prepares it.** Guards and derived values are parsed
   into a small expression AST, type-checked, and prepared for execution without `eval` and
   without generating code from model output.
4. **The simulator runs offline.** Same inputs, same outputs, every time — no network, no model
   call, verifiable by digest.
5. **Independent verification decides whether to believe it.** Recorded paths, held-out flows,
   predicted-but-unseen branches and one-line application mutants are executed against a
   ground-truth oracle written independently of both the demo application source and Gemini.

The product UI is a responsive eight-section workspace — Home, Reconstruct, Behavior Explorer,
Simulator, Verification, Change Detection, Testing Laboratory and Explore Demos — built from
centralized design tokens and reusable components. The **Testing Laboratory** section ships two
isolated demo applications (shopping checkout and booking wizard), unseen test scenarios, mutation
testing, benchmarks and extraction diagnostics in the same application.

## Quick start (EL-01 core)

```bash
npm ci            # pinned dependencies from package-lock.json
npm test          # 377 tests: core, EL-02 oracle/apps, EL-03 extraction reliability, model selection, compact recordings, verification fidelity, env loader, durable budget, escape normalization and pipeline, EL-04 hardening, EL-05 harness, EL-06 mutations, EL-UI UI regression, EL-AUDIT-R01-CLOSE, EL-09-B security and container-readiness checks
npm run build     # strict TypeScript build to dist/
npm run demo      # compile + simulate the booking fixture twice; digests must be identical
npm run lab:serve # demo apps at http://127.0.0.1:4317/shopping/ and /booking/
npm run lab:verify # Playwright: 42 scenarios / 408 steps against the live apps
npm run lab:record # record the 11 recording-tier scenarios to neutral webm files + manifest
npm run web:build  # Next.js product UI (eight sections + /api/extract, /api/status, /api/library, /api/simulate, /api/scenario, /api/mutations/run + /lab/*)
npm run web:start  # serve the UI on http://127.0.0.1:3117
npm run web:screenshot # desktop screenshots of every section to the locally generated, ignored docs/screenshots/
node tools/web/verify-ui.mjs http://127.0.0.1:3117 # browser verification of all sections, workflows and responsive layouts
```

Screenshots under `docs/screenshots/` are **locally generated, git-ignored outputs**; none are
committed or shipped. See [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) and regenerate them locally
with `npm run web:screenshot` or the browser verification command above.

Other commands:

```bash
node dist/cli/main.js simulate --model fixtures/synthetic/checkout/model.json \
                               --script fixtures/synthetic/checkout/script.json
node dist/cli/main.js compile  --model fixtures/synthetic/booking/model.json --json
```

The core is TypeScript + Zod + Vitest only. Model execution uses no network, no clock, no
randomness and no `eval`: expressions are parsed into an AST, type-checked, and evaluated by a
total interpreter ([docs/EXPRESSION-DSL.md](docs/EXPRESSION-DSL.md)).

## Operating modes and container readiness

EchoLogic runs in two explicit modes selected by `ECHOLOGIC_MODE`:

- **Local** (default): full local development, shared registry/evidence, mutation subprocess lab, full
  diagnostics and status. The Windows lifecycle scripts (`start.bat`, `stop.bat`, `restart.bat`,
  `status.bat`) remain unchanged.
- **Public**: hardened deployment for judges. Server-issued HMAC-signed anonymous sessions isolate
  imported/extracted models and scenario evidence, reference models and historical reports remain
  globally readable but immutable, mutation execution and raw diagnostics are disabled, public
  status is minimized, and route-specific limits, quotas, media-metadata validation, same-origin
  protection and security headers are enforced. Public mode fails closed unless
  `ECHOLOGIC_SESSION_SECRET` (≥ 32 random characters) is set.

```bash
# Local production-style run
npm run web:build && npm run web:start

# Public mode run (local example)
ECHOLOGIC_MODE=public ECHOLOGIC_SESSION_SECRET="$(openssl rand -hex 32)" npm run web:start
```

A production `Dockerfile` and `.dockerignore` build a non-root Node 24 runtime image with a
persistent `/app/data` volume, health check and no development tooling. Docker is not installed on
this machine, so the image has **not** been executed locally; see
[docs/EL-09-B.md](docs/EL-09-B.md) for build/run instructions, proxy/upload guidance, single-instance
constraints and verdicts.

**Deployment constraints (EL-QA-06R):** EchoLogic is a **single-instance** deployment that requires
a **local, POSIX-style filesystem** for its data directory (`data/` in local mode, or the mounted
`/app/data` volume in the container). Model registry writes, evidence writes and the durable
generation budget are serialized with cross-process lock files (`registry.lock`, budget lock) and
atomic temp-file renames on that filesystem; rate limiting and session concurrency guards are
in-process. Running multiple instances against one data volume, or placing the data directory on a
network filesystem without reliable `O_EXCL` create/rename semantics, is unsupported. Horizontal
scaling would require a shared session store, shared rate limiter and shared locking, which are not
implemented.

## What EchoLogic is not

- It is **not** a claim of complete software equivalence from video. Behaviour with no evidence
  is reported as `unsupported`, never invented.
- It is **not** an inference engine at simulation time. Gemini is called once per extraction when
  a recording is uploaded — the product's runtime Gemini call — and the compiled model then
  executes deterministically offline.
- It is **not** a rating engine, a code generator, or a replacement for human review.

## Documentation

| Document | Contents |
|---|---|
| [docs/EL-00-READINESS.md](docs/EL-00-READINESS.md) | Repository baseline, confirmed hackathon rules (with sources), competitor research, risks, owner decisions, research-artefact inventory |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, evidence boundary, model contract, compiler, simulator, verifier, stack, security controls |
| [docs/ROADMAP.md](docs/ROADMAP.md) | MVP scope, supported/unsupported behaviour, measurement methodology, milestones EL-01 onward |
| [docs/REUSE-ASSESSMENT.md](docs/REUSE-ASSESSMENT.md) | Read-only assessment of the prior E01/E02 experiments: techniques, defects, provenance, eligibility |
| [docs/EXPRESSION-DSL.md](docs/EXPRESSION-DSL.md) | Normative expression-language semantics: grammar, types, `round2`, safe regex subset, bounds, malformed vs unsupported |
| [docs/EL-01-DETERMINISTIC-CORE.md](docs/EL-01-DETERMINISTIC-CORE.md) | EL-01 milestone record: contracts, validation rules, simulator semantics, CLI, fixtures, tests, limitations |
| [docs/EL-02-DEMO-APPS.md](docs/EL-02-DEMO-APPS.md) | EL-02 milestone record: application behaviour, scenario inventory, evidence isolation, launch and verification instructions, screenshots, limitations |
| [docs/COMPILER-HARDENING-FINDINGS.md](docs/COMPILER-HARDENING-FINDINGS.md) | EL-01 findings CH-01/CH-02/CH-03, resolved in EL-04 |
| [docs/EL-03-EXTRACTION.md](docs/EL-03-EXTRACTION.md) | EL-03 record: recording harness and inventory, Next.js app, Gemini pipeline, controls, limits, live blocker |
| [docs/EL-03-R01-EXTRACTION-RELIABILITY.md](docs/EL-03-R01-EXTRACTION-RELIABILITY.md) | EL-03-R01: request #6 recoverability investigation, Gemini schema limits, simplified schema + adapter, capacity retries, raw-response diagnostics, live validation plan and hosting assessment |
| [docs/EL-04-COMPILER.md](docs/EL-04-COMPILER.md) | EL-04 record: validation, reachability, diagnostics, money precision, non-finite and regex hardening |
| [docs/EL-05-VERIFICATION.md](docs/EL-05-VERIFICATION.md) | EL-05 record: verification harness, tier separation, ledger, offline reference reports |
| [docs/EL-06-MUTATIONS.md](docs/EL-06-MUTATIONS.md) | EL-06 record: live-application mutation laboratory and synthetic-reference detection results |
| [docs/EL-07-THIRD-PARTY.md](docs/EL-07-THIRD-PARTY.md) | EL-07 record: vendored MIT tip calculator, recordings, frozen oracle, live extraction ledger |
| [docs/EL-03-R02-LIVE-EXTRACTION.md](docs/EL-03-R02-LIVE-EXTRACTION.md) | EL-03-R02 live extraction run: 13-record ledger, one valid tip-calculator model, conformance, mutation and UI results |
| [docs/EL-03-R03-BUDGET-QUALITY.md](docs/EL-03-R03-BUDGET-QUALITY.md) | EL-03-R03: durable cross-process budget, offline shopping recovery, extraction quality vs E02, corrected benchmark audit |
| [docs/EL-03-R04-CONTROLLED-EXPERIMENT.md](docs/EL-03-R04-CONTROLLED-EXPERIMENT.md) | EL-03-R04: reference gap analysis, revised recordings/manifest, prompt v3 review, durable budget verification, one authorized request (503), comparative analysis |
| [docs/EL-03-R05.md](docs/EL-03-R05.md) | EL-03-R05: corrected multi-recording offline payload proof, one authorized 2 fps request (provider 504 DEADLINE_EXCEEDED), preserved evidence |
| [docs/EL-03-R06.md](docs/EL-03-R06.md) | EL-03-R06: reduced-workload 1 fps extraction — 504 vs client-timeout analysis, recording hash verification, offline SDK payload proof, registry/verification readiness, one authorized request (503 UNAVAILABLE, budget 16/16), Phase D strategy assessment |
| [docs/EL-03-R07.md](docs/EL-03-R07.md) | EL-03-R07: per-request Gemini model selection with server-side allowlist, SDK discovery, compatibility assessments, provenance/budget enforcement, and the compact three-flow 1 fps tip-calculator recording set (zero generation requests) |
| [docs/EL-03-R08.md](docs/EL-03-R08.md) | EL-03-R08: one owner-approved compact-video extraction with `gemini-3.6-flash` (budget 16 → 17, zero retries/repairs) — valid compiled/registered model, generic verification 20/34 steps, 5/10 full scenarios, mutation 5/6, persistence and UI checks |
| [docs/EL-03-R09.md](docs/EL-03-R09.md) | EL-03-R09: verification fidelity — normalized identifier/label value binding, cents/base unit validation, ambiguity rejection, empty-label action alignment fix; unchanged R08 model re-scored to 10/10 scenarios, 34/34 steps, 136/136 values, mutation 5/6, zero Gemini requests |
| [docs/EL-08-LABORATORY-UI.md](docs/EL-08-LABORATORY-UI.md) | EL-08 record: unified Testing Laboratory UI, API routes, evidence labels, screenshots and verification |
| [docs/EL-UI-01.md](docs/EL-UI-01.md) | EL-UI-01 record: Software Behavior Intelligence branding, responsive sidebar and eight sections, design tokens, reusable components, interactive graph, library/mutation label reconciliation, UI regression tests and responsive screenshots |
| [docs/EL-UI-02.md](docs/EL-UI-02.md) | EL-UI-02 record: three-way provenance (synthetic / live Gemini / deterministically recovered Gemini), separate full-scenario accuracy, all-authored-step accuracy, compared-step accuracy and comparison coverage, historical mutation evidence vs executable verification, table typography polish and updated screenshots |
| [docs/EL-AUDIT-02.md](docs/EL-AUDIT-02.md) | EL-AUDIT-02 audit record: original EL-AUDIT-01 findings reconciliation, verification summary and residual findings |
| [docs/EL-AUDIT-R01-CLOSE.md](docs/EL-AUDIT-R01-CLOSE.md) | EL-AUDIT-R01-CLOSE: evidence caveats, benchmark provenance fix, shared limits, four metrics, repair payload regression, validation and open/deferred milestones |
| [docs/EL-09-B.md](docs/EL-09-B.md) | EL-09-B: local/public operating modes, anonymous session isolation, mutation lockdown, abuse controls, privacy headers/health, production Dockerfile, regression coverage, validation evidence and deployment verdicts |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) | Documentation screenshots are locally generated, git-ignored outputs |

## Project status

| Milestone | Status | Notes |
|---|---|---|
| EL-00 Readiness & architecture | **Complete** | Docs only, no product code |
| EL-01 Deterministic model core | **Complete** | Contract, expression DSL, compiler, pure simulator, two synthetic fixtures, CLI; 111 baseline tests; no Gemini call — see [docs/EL-01-DETERMINISTIC-CORE.md](docs/EL-01-DETERMINISTIC-CORE.md) |
| EL-02 Demo applications & ground truth | **Complete** | Shopping checkout + booking wizard under `public/lab/`, independent oracle, 42 frozen scenarios, isolated answers, Playwright browser verification (408/408 steps), screenshots; 172 tests total — see [docs/EL-02-DEMO-APPS.md](docs/EL-02-DEMO-APPS.md) |
| EL-03 Recording & live Gemini extraction | **Partial** | Recording harness, Next.js app, server-side `@google/genai` pipeline, simplified schema, adapter, diagnostics store, env loading, durable cross-process budget and prompt v3/2 fps sampling implemented. EL-03-R03 made zero generation requests, recovered the shopping response offline and added corrected benchmark audit. EL-03-R04 produced the revised 6-recording tip-calculator set and versioned manifest, reviewed prompt v3, fixed first-step alignment and used the single authorized request (HTTP 503; no revised model). EL-03-R05 and EL-03-R06 each used one owner-authorized request with the multi-recording set (2 fps then 1 fps); the provider answered 504 DEADLINE_EXCEEDED then 503 UNAVAILABLE, so no revised model exists. Ledger is 17 records. EL-03-R07 added per-request model selection (allowlist, SDK discovery, provenance and budget enforcement) and prepared three compact ~20 s 1 fps recordings with zero generation requests. EL-03-R08 used one owner-approved `gemini-3.6-flash` request on the compact recordings (cap 16 → 17, retries/repairs 0) and produced a valid compiled, registered model; generic verification measured 5/10 full-scenario accuracy, 20/34 all-authored-step accuracy, 100% compared-step accuracy, comparison coverage 20/34, action recall 1.0 and mutation detection 5/6. EL-03-R09 fixed generic value-name matching, numeric unit semantics and action alignment; re-scoring the unchanged R08 model gives 10/10 full scenarios, 34/34 all-authored steps, 34/34 comparison coverage, 136/136 value checks and 5/6 mutation detection. See [docs/EL-03-R09.md](docs/EL-03-R09.md), [docs/EL-03-R08.md](docs/EL-03-R08.md), [docs/EL-03-R07.md](docs/EL-03-R07.md), [docs/EL-03-R06.md](docs/EL-03-R06.md), [docs/EL-03-R05.md](docs/EL-03-R05.md), [docs/EL-03-R04-CONTROLLED-EXPERIMENT.md](docs/EL-03-R04-CONTROLLED-EXPERIMENT.md), [docs/EL-03-R03-BUDGET-QUALITY.md](docs/EL-03-R03-BUDGET-QUALITY.md) and [docs/EL-03-R02-LIVE-EXTRACTION.md](docs/EL-03-R02-LIVE-EXTRACTION.md) |
| EL-04 Compiler integration & hardening | **Complete** | Reused EL-01 compiler + reachability, located diagnostics, CH-01 exact money helpers, CH-02 explicit non-finite non-answer, CH-03 regex value errors; live extracted tip and recovered shopping models compile with stable digests — see [docs/EL-04-COMPILER.md](docs/EL-04-COMPILER.md) |
| EL-05 Verification harness | **Partial** | Offline comparison against frozen ground truth, tier separation, deterministic alignment, ledger with confirmed/refuted/unexplored/unsupported, reproducible report digests; corrected step accuracy 10/34 for tip and 9/185 for recovered shopping; no booking Gemini model |
| EL-06 Mutation laboratory | **Complete (offline); actual-model target missed** | 16 demo mutants detected 16/16 by synthetic reference models. Third-party tip suite with actual Gemini model: 3/6 (50%). Recovered shopping model: 0/8 detected, 8 inconclusive. Inconclusives included |
| EL-07 Third-party validation | **Partial** | MIT Hasalawa/tip-calculator vendored and recorded (3 recordings), 10 scenarios / 34 oracle steps verified; live Gemini extraction succeeded and compiled; corrected step accuracy 10/34 (29.4%); 1 predicted branch confirmed live; mutation 3/6 |
| EL-08 Unified Laboratory UI | **Complete (live-verified with extracted model)** | Eight-tab Testing Laboratory: upload, model graph/inspector, simulator, comparison, conformance, mutation lab, benchmarks, demo apps; actual Gemini-extracted tip model visible and executable; screenshots captured with no browser errors |
| EL-UI-01 Product UI transformation | **Complete** | "Software Behavior Intelligence" branding, responsive sidebar with the eight product sections, centralized design tokens and reusable components, capability-focused homepage, upgraded interactive graph, library reconciled to 4 models (2 synthetic + 2 live Gemini) and mutation labels corrected (16/16 synthetic · 3/6 live tip · 0/8 live recovered shopping); 291 tests pass, browser verification 108/108, desktop/tablet/mobile screenshots, zero Gemini requests — see [docs/EL-UI-01.md](docs/EL-UI-01.md) |
| EL-UI-02 Minor UI corrections | **Complete** | Three provenance kinds (synthetic reference · live Gemini · deterministically recovered Gemini), separated full-scenario accuracy · all-authored-step accuracy · compared-step accuracy · comparison coverage from report data, historical mutation evidence vs executable in-session verification, diagnostics kept in Testing Laboratory, table typography and responsive polish; 292 tests pass (291 baseline preserved), browser verification 134/134, zero Gemini requests — see [docs/EL-UI-02.md](docs/EL-UI-02.md) |
| EL-AUDIT-R01-CLOSE Residual audit corrections | **Complete** | Single-recording evidence caveats across models/UI/reports/exports, recovered-Gemini benchmark provenance, shared recording limits, four accuracy/coverage metrics, multi-recording repair payload regression; 302 tests pass, browser verification 141/141, zero Gemini requests — see [docs/EL-AUDIT-R01-CLOSE.md](docs/EL-AUDIT-R01-CLOSE.md) |
| EL-09 Hardening, deployment, submission | **Partial** | EL-09-B complete: local/public modes, session isolation, mutation lockdown, request/resource limits, privacy headers, health endpoint, Dockerfile/.dockerignore and security regression tests; local browser verification 141/141 and lifecycle 53/53; container execution unverified locally (Docker unavailable) and no public deployment performed. Demo video and submission pack remain. See [docs/EL-09-B.md](docs/EL-09-B.md) |

The proposed stack is TypeScript end to end (Next.js application, Gemini `@google/genai` SDK,
Zod-validated model contract, a hand-written expression parser, and a deterministic simulator).
Full rationale and alternatives are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Repository rules

- Evidence over assumptions: no hardcoded premiums, policy numbers, table ids or client paths.
- No silent substitution and no invented completeness: an unresolvable value is `unsupported`,
  and the scenario total is reported as partial rather than guessed.
- Secrets and private recordings stay out of Git. `.env`, `data/` and `uploads/` are ignored.
- Documentation ships with code. Every milestone updates the relevant `docs/*.md`.

## Hackathon context

Built for the *Build the future with the Gemini API: New Year Virtual Hackathon* hosted by Google
DeepMind and Cerebral Valley (31 Dec 2026 – 10 Jan 2027, judged 11–15 Jan 2027 on Technical
Execution 40%, Potential Impact 25%, Innovation and Wow Factor 20%, Presentation and Demo 15%).
**Proposed focus area: Future of Work.** The submitted project must call the Gemini API at
runtime: the live app calls it on every upload → extraction request, and only the compiled model
execution is AI-independent; a cached example never substitutes for the live call. Gemini is the
sole AI inference API in the product. Rules, eligibility and the submission checklist are recorded
in [docs/EL-00-READINESS.md](docs/EL-00-READINESS.md).

## EL-AUDIT-R01
- Fixed Gemini extraction transport to attach every uploaded recording (ordered video parts + per-part fps) for extract/repair calls; added offline SDK payload regressions.
- Removed demo-specific tax coefficients from the default extraction prompt (v4) and reconciled recording-count limits across schema/API/UI/transport.
- Preserved historical artifacts and annotated affected multi-recording provenance in docs/EL-AUDIT-R01.md (no Gemini calls, no paid services).


## EL-03-R05
- Offline proof passed: corrected SDK payload attaches all 6 revised tip recordings in order with prompt v4 + 2 fps (no Gemini call).
- Authorized single live Gemini generation (gemini-3.8-flash, free tier, retries=0, repairs=0, budget 15/15) failed with provider 504 DEADLINE_EXCEEDED; diagnostics/usage/budget evidence preserved. No model accepted; no further requests.
- See docs/EL-03-R05.md.

## EL-03-R07
- Added per-request Gemini model selection: server-side allowlist with compatibility assessments, official SDK model discovery, request routing, model-aware provenance/diagnostics/usage ledger, persisted UI preference and global budget enforcement across all models.
- Assessed Helium (unsupported), 3.8 Flash (experimentally validated), 3.6 Flash, 3.5 Flash Lite and 4 Hydrogen (compatible, not yet live-validated); Live API models are rejected.
- Recorded three compact tip-calculator flows (~21 s, ~23 s, ~20 s) at 1 fps with verified hashes, ≥1.8 s dwell, full control coverage and preserved prior recordings. Zero generation requests; budget unchanged at 16/16.
- See docs/EL-03-R07.md.

## EL-03-R09
- Fixed generic verification fidelity: normalized identifier/visible-label value binding (`tip_cents` ↔ `tipCents`, `tip_pct` ↔ `tipPercent`), cents/base unit validation, ambiguity rejection, and empty-label/symbol action alignment (`clickSplit` no longer matches `+`/`-`).
- Re-scored the unchanged R08 model with verification version `el-verify-v2-r09`: 10/10 full scenarios, 34/34 all-authored steps, coverage 34/34, values 136/136, action precision/recall 1.0/1.0, mutation 5/6 (1 inconclusive). R08 report/model digests preserved; zero Gemini requests, budget 17/17. See docs/EL-03-R09.md.

## EL-03-R08
- Phase A verified the three compact recordings against the committed SHA-256 manifest, confirmed 1 fps sampling, manifest order, opaque labels, prompt v4 and `gemini-3.6-flash` SDK routing through a fake-SDK payload proof; no live generation.
- One owner-approved live request (budget 17, `gemini-3.6-flash`, zero retries/repairs) succeeded in 41.1 s (16 433 tokens). The model validated, compiled and registered; Behavior Explorer/Simulator and restart persistence were verified.
- Generic verification: 5/10 full-scenario accuracy, 20/34 all-authored-step accuracy, 20/20 compared-step accuracy, 20/34 comparison coverage, action recall 1.0, mutation detection 5/6 (1 inconclusive). Derived/variable naming prevented value comparisons (valuesChecked 0); frozen oracle and historical benchmark evidence were not altered. Budget 17/17, ledger 17 records. See docs/EL-03-R08.md.

## EL-03-R06
- R05 504 classified as a provider-side deadline (DEADLINE_EXCEEDED surfaced 1 365 ms before our 300 000 ms local timeout), not a local/SDK client timeout; regression test added.
- All six revised recordings hash-verified; offline fake-SDK capture proves 6 video parts in order with 1 fps metadata, opaque labels and prompt v4; registry + generic verification readiness proven offline.
- Single owner-approved live request at 1 fps (cap 16, retries=0, repairs=0) refused by the provider with HTTP 503 UNAVAILABLE after 5 421 ms; no model, no further requests, zero retries/repairs; budget 16/16. Phase D alternative strategy assessment recorded; nothing implemented.
- See docs/EL-03-R06.md.

## EL-AUDIT-R01-CLOSE
- Added explicit historical single-recording evidence caveats in `fixtures/provenance/historical-evidence-caveats.json`, surfaced across models, UI, conformance/mutation reports and benchmark exports without changing original raw artifacts, metric values or strict model schema.
- Fixed recovered shopping provenance in the benchmark audit to `recovered-gemini`; shared recording limits via `src/extract/shared-limits.ts`; four accuracy/coverage metrics; recovered provenance in the benchmark export legend; locally generated screenshots documented as ignored; dedicated multi-recording repair payload regression.
- Preserved EL-AUDIT-02 reconciliation in docs/EL-AUDIT-02.md and closure record in docs/EL-AUDIT-R01-CLOSE.md; zero Gemini requests, no paid services or deployment.

