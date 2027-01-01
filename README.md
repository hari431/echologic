# EchoLogic

**Turn authorized screen recordings of software into executable, verifiable behavioral models.**

EchoLogic takes recordings of a web application being used, asks Gemini to reconstruct what the
application *does* from the pixels and on-screen text alone, compiles that reconstruction into a
deterministic, typed behavioral model, and then checks the model against independent evidence
(ground truth, unseen scenarios, seeded mutations). The compiled model runs offline with no AI
inference at simulation time, so every prediction is reproducible and every disagreement is
falsifiable.

> **Status: EL-01, EL-02, EL-04, EL-06 and EL-08 complete; EL-03 and EL-05 partial (live extraction
> blocked); EL-07 partial (offline assets complete, live extraction blocked).** 250 tests pass.
> Across the assignment the Gemini free tier allowed 8 generation requests; all 8 are used (five
> 503s, one technically successful 200 whose JSON failed strict validation on extra `id` keys, one
> 503, one 400 schema-complexity rejection). EL-03-R01 added a simplified Gemini-facing schema, a
> deterministic adapter, capacity-aware retries and sanitized raw-response diagnostics, all
> verified offline; it made zero generation requests. **No valid Gemini-extracted model exists**,
> so no live-extraction accuracy is claimed anywhere. The verification harness, mutation laboratory and
> Laboratory UI are validated with clearly labelled synthetic reference models; see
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

The integrated **Testing Laboratory** ships two isolated demo applications (shopping checkout and
booking wizard), unseen test scenarios, mutation testing and benchmarks in the same application.

## Quick start (EL-01 core)

```bash
npm ci            # pinned dependencies from package-lock.json
npm test          # 250 tests: core, EL-02 oracle/apps, EL-03 extraction reliability and pipeline, EL-04 hardening, EL-05 harness, EL-06 mutations
npm run build     # strict TypeScript build to dist/
npm run demo      # compile + simulate the booking fixture twice; digests must be identical
npm run lab:serve # demo apps at http://127.0.0.1:4317/shopping/ and /booking/
npm run lab:verify # Playwright: 42 scenarios / 408 steps against the live apps
npm run lab:record # record the 11 recording-tier scenarios to neutral webm files + manifest
npm run web:build  # Next.js Testing Laboratory (UI + /api/extract, /api/status, /api/library, /api/simulate, /api/scenario, /api/mutations/run + /lab/*)
npm run web:start  # serve the lab UI on http://127.0.0.1:3117
```

Other commands:

```bash
node dist/cli/main.js simulate --model fixtures/synthetic/checkout/model.json \
                               --script fixtures/synthetic/checkout/script.json
node dist/cli/main.js compile  --model fixtures/synthetic/booking/model.json --json
```

The core is TypeScript + Zod + Vitest only. Model execution uses no network, no clock, no
randomness and no `eval`: expressions are parsed into an AST, type-checked, and evaluated by a
total interpreter ([docs/EXPRESSION-DSL.md](docs/EXPRESSION-DSL.md)).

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
| [docs/EL-07-THIRD-PARTY.md](docs/EL-07-THIRD-PARTY.md) | EL-07 record: vendored MIT tip calculator, recordings, frozen oracle, blocked live extraction ledger |
| [docs/EL-08-LABORATORY-UI.md](docs/EL-08-LABORATORY-UI.md) | EL-08 record: unified Testing Laboratory UI, API routes, evidence labels, screenshots and verification |

## Project status

| Milestone | Status | Notes |
|---|---|---|
| EL-00 Readiness & architecture | **Complete** | Docs only, no product code |
| EL-01 Deterministic model core | **Complete** | Contract, expression DSL, compiler, pure simulator, two synthetic fixtures, CLI; 111 baseline tests; no Gemini call — see [docs/EL-01-DETERMINISTIC-CORE.md](docs/EL-01-DETERMINISTIC-CORE.md) |
| EL-02 Demo applications & ground truth | **Complete** | Shopping checkout + booking wizard under `public/lab/`, independent oracle, 42 frozen scenarios, isolated answers, Playwright browser verification (408/408 steps), screenshots; 172 tests total — see [docs/EL-02-DEMO-APPS.md](docs/EL-02-DEMO-APPS.md) |
| EL-03 Recording & live Gemini extraction | **Partial** | Recording harness (11/11 verified), Next.js app, server-side `@google/genai` pipeline, prompt-injection boundary, one repair pass, bounded retries, budget/rate limits, guaranteed cleanup; live path executed with a configured key across 8/8 allocated generation requests (five 503s, one 200 that failed strict validation on redundant `id` keys, one 503, one 400 schema-complexity rejection) and **no valid extracted model yet**. EL-03-R01 adds a simplified Gemini schema, deterministic adapter, capacity-aware retries and sanitized raw-response diagnostics (48 offline extraction tests) — see [docs/EL-03-EXTRACTION.md](docs/EL-03-EXTRACTION.md) and [docs/EL-03-R01-EXTRACTION-RELIABILITY.md](docs/EL-03-R01-EXTRACTION-RELIABILITY.md) |
| EL-04 Compiler integration & hardening | **Complete** | Reused EL-01 compiler + reachability, located diagnostics, CH-01 exact money helpers, CH-02 explicit non-finite non-answer, CH-03 regex value errors; 10 mock/hardening tests — see [docs/EL-04-COMPILER.md](docs/EL-04-COMPILER.md) |
| EL-05 Verification harness | **Partial** | Offline comparison against frozen ground truth, tier separation, deterministic alignment, ledger with confirmed/refuted/unexplored/unsupported, reproducible report digests; 8 tests; labelled synthetic reference reports produced; full Gemini-model metrics await a valid extracted model |
| EL-06 Mutation laboratory | **Complete** | 16 seeded one-line mutants of live demo app copies driven through Playwright; 16/16 detected by the synthetic reference models (not a Gemini accuracy claim); report digests and selective runs supported |
| EL-07 Third-party validation | **Partial** | MIT Hasalawa/tip-calculator vendored and recorded (3 recordings), 10 scenarios / 34 oracle steps verified; live Gemini extraction blocked by upstream 503/400 after the 8-request budget was exhausted; no extracted model |
| EL-08 Unified Laboratory UI | **Complete (offline-verified)** | Eight-tab Testing Laboratory: upload, model graph/inspector, simulator, predicted-vs-observed comparison, conformance, mutation lab, benchmarks, demo apps; live/cached/synthetic labels; screenshots captured with no browser errors |
| EL-09 Hardening, deployment, submission | Not started | Deployment, demo video, submission pack |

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
