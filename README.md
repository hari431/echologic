# EchoLogic

**Turn authorized screen recordings of software into executable, verifiable behavioral models.**

EchoLogic takes recordings of a web application being used, asks Gemini to reconstruct what the
application *does* from the pixels and on-screen text alone, compiles that reconstruction into a
deterministic, typed behavioral model, and then checks the model against independent evidence
(ground truth, unseen scenarios, seeded mutations). The compiled model runs offline with no AI
inference at simulation time, so every prediction is reproducible and every disagreement is
falsifiable.

> **Status: EL-02 complete — demo applications and ground truth.** The EL-01 deterministic core
> is preserved, and two fresh deterministic demo applications (shopping checkout and booking
> wizard) now ship with an independent oracle, 42 frozen scenarios, isolated answer fixtures and
> Playwright verification of the live UI. No Gemini call and no API key are used. Extraction and
> the Testing Laboratory are next (see [docs/ROADMAP.md](docs/ROADMAP.md),
> [docs/EL-01-DETERMINISTIC-CORE.md](docs/EL-01-DETERMINISTIC-CORE.md) and
> [docs/EL-02-DEMO-APPS.md](docs/EL-02-DEMO-APPS.md)).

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
npm test          # 172 tests: core (111 baseline) + EL-02 oracle, app and isolation tests
npm run build     # strict TypeScript build to dist/
npm run demo      # compile + simulate the booking fixture twice; digests must be identical
npm run lab:serve # demo apps at http://127.0.0.1:4317/shopping/ and /booking/
npm run lab:verify # Playwright: 42 scenarios / 408 steps against the live apps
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
| [docs/COMPILER-HARDENING-FINDINGS.md](docs/COMPILER-HARDENING-FINDINGS.md) | Tracked EL-01 findings (CH-01 numeric precision, CH-02 non-finite arithmetic, CH-03 regex limits) for later compiler hardening |

## Project status

| Milestone | Status | Notes |
|---|---|---|
| EL-00 Readiness & architecture | **Complete** | Docs only, no product code |
| EL-01 Deterministic model core | **Complete** | Contract, expression DSL, compiler, pure simulator, two synthetic fixtures, CLI; 111 baseline tests; no Gemini call — see [docs/EL-01-DETERMINISTIC-CORE.md](docs/EL-01-DETERMINISTIC-CORE.md) |
| EL-02 Demo applications & ground truth | **Complete** | Shopping checkout + booking wizard under `public/lab/`, independent oracle, 42 frozen scenarios, isolated answers, Playwright browser verification (408/408 steps), screenshots; 172 tests total — see [docs/EL-02-DEMO-APPS.md](docs/EL-02-DEMO-APPS.md) |
| EL-03 … EL-09 | Not started | Extraction, verification, live-app mutation, third-party validation, UI, submission |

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
