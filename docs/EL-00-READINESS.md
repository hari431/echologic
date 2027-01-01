# EL-00 — Hackathon Readiness & Architecture

**Date:** 2027-01-01
**Scope:** research, design and documentation only. No product functionality was implemented.
**Repository:** https://github.com/hari431/echologic (branch `main`)
**Status:** EL-00 compliance closure applied; implementation starts at EL-01.

This document records what was observed (not assumed) about the repository baseline, the
hackathon rules, the competitive landscape and the prior experiments, and identifies the
decisions that need the owner's approval before EL-01 starts. Design detail lives in
[ARCHITECTURE.md](ARCHITECTURE.md); sequencing lives in [ROADMAP.md](ROADMAP.md); prior-code
assessment lives in [REUSE-ASSESSMENT.md](REUSE-ASSESSMENT.md).

---

## 1. Repository and environment baseline

| Item | Observed state |
|---|---|
| Repository contents | The repository opened EL-00 with no commits; it now contains documentation only |
| Branch | `main`, tracking `origin/main`; first push created it |
| Remote | `https://github.com/hari431/echologic.git` |
| Git identity | Owner's configured Git identity (not reproduced here) |
| Other repositories | None were modified. Unrelated local repositories are intentionally not listed |
| Tooling availability | Node and npm available; GitHub CLI not available; Python not on `PATH` (prior experiments used a managed Python 3.12 virtualenv) |
| `GEMINI_API_KEY` | Not read, not required and not stored in this step; prior experiments read it from the environment only |

**Consequence:** EL-00 is the repository's initial commit. There is no baseline code, test suite or
build to run yet, so the usual "run the tests first" baseline is vacuous at this point.

---

## 2. Hackathon rules (confirmed)

### 2.1 Sources (all official, read 2027-01-01)

| Source | Establishes |
|---|---|
| **Participant Guide** (supplied by the owner) — authoritative | Core rules, eligibility, deliverables, judging weights, deadlines |
| **Builder Guide & free-tier guide** — https://cdn.cerebralvalley.ai/build-the-future-with-the-gemini-api-builder-guide-cca7e3317d3ed8be.pdf | Free-tier limits, quota behaviour, retry habits, publishing, data-use caution |
| **Submission Guide & Criteria** — https://cdn.cerebralvalley.ai/build-the-future-with-the-gemini-api-submission-guide-e857793d34b0b7bd.pdf | IP, originality, required submission fields, eligibility |
| **Event page** — https://cerebralvalley.ai/e/gemini-new-year-hackathon | Hosts, window, prize split |
| **Waiver** — https://cerebralvalley.ai/e/gemini-new-year-hackathon/waiver | Must be accepted by every participant |

### 2.2 Format, timing and eligibility (confirmed)

- **Format:** 100% virtual and asynchronous. **Team:** solo or up to four; one authorised
  representative.
- **Build window:** 31 December 2026, 9:00 AM PT → **10 January 2027, 11:59 PM PST
  = 11 January 2027, 07:59 UTC = 11 January 2027, 1:29 PM IST**.
- **Judging:** 11–15 January 2027; **winners:** 16 January 2027 (subject to change). The Builder
  Guide describes judging 11–14 January ahead of a 15 January winners livestream; the Participant
  Guide is authoritative, so the demo stays online through 16 January to cover either reading.
- **Entry:** free; no build-window credits provided; free tier allowed, paid tier optional at the
  owner's discretion.
- **Eligibility:** age of majority in the jurisdiction of residence (20+ in Taiwan); void in
  Italy, Quebec, Crimea, Cuba, Iran, Syria, North Korea, Sudan, Belarus, Russia and other
  US-sanctioned territories; employees/contractors/interns of Google, Google DeepMind and
  Cerebral Valley, judges, immediate family, household members and government employees are
  excluded; employer consent is warranted; the Event Waiver must be accepted.
- **Prizes:** $50,000 total — $25,000 / $10,000 / $5,000 for 1st / 2nd / 3rd, $2,000 each for five
  honourable mentions. One prize per project.
- **IP:** the entrant keeps 100% ownership and grants Google and Cerebral Valley a perpetual,
  worldwide, royalty-free, non-exclusive licence to evaluate and promote the project.
- **Focus areas (optional):** science and discovery; **the future of work (adopted — see §2.5)**;
  communities and daily life. No required tracks.

### 2.3 Mandatory product and originality rules (confirmed)

- **Live runtime Gemini API:** every submitted project must call the Gemini API **at runtime**, and
  submissions that fail Gemini API verification are disqualified regardless of score. In
  EchoLogic this means the **deployed application performs a live Gemini extraction on each
  upload**; only the compiled-model execution (simulation and verification) is AI-independent.
  A cached extraction may accelerate development tests, but **a cached example cannot substitute
  for the live integration** in the deployed product.
- **Public and open:** the GitHub repository (with README) or a remixable Google AI Studio link,
  and the live app, must be publicly accessible without a paywall for judges to review.
- **New work only:** the core project must be built newly between 31 Dec 2026 and 10 Jan 2027 as
  original work. Existing projects may not be presented as your own. The demo must highlight
  only what the team built during the hackathon, and judges must be able to clearly identify it —
  failure to do so results in disqualification.
- **Permitted alongside Gemini:** standard open-source libraries, authorized third-party APIs,
  Google AI Studio starter templates and local Gemma 4 offline/hybrid features; all must be
  disclosed in the write-up.
- **Banned categories:** AI mental-health advisor, basic RAG, Streamlit apps, image analysers,
  "AI for education" chatbot, AI job screener, AI nutrition coach, personality analysers, any
  medical advice, **any project where a dashboard is the main feature**, sports analysers or
  coaches. EchoLogic's main feature is video-to-model reconstruction and verification; the Testing
  Laboratory is a runner, not a dashboard.
- **Disqualifiers:** violating legal/ethical/platform policies, using code/data/assets without
  rights, reusing prior work, failing Gemini API verification.

### 2.4 Judging criteria and weights (confirmed)

| Criterion | Weight |
|---|---|
| Technical Execution | 40% |
| Potential Impact | 25% |
| Innovation and Wow Factor | 20% |
| Presentation and Demo | 15% |

Judges review submitted projects asynchronously; top projects undergo final technical and
eligibility verification before prizes are awarded.

### 2.5 Focus area, Gemini free-tier constraints and submission fields

- **Proposed focus area: Future of Work.** Authorized screen recordings of business software
  become executable, verifiable behavioural models — usable for regression testing, documentation
  and modernization where source or access is limited.
- **Free tier only (owner-preferred D3).** The Builder Guide (limits checked 28 Dec 2026) lists
  Gemini 3.8 Flash among the free-tier reasoning models; Gemini 2.5 Flash/Pro and Gemini 4 Argon
  are deprecated or unavailable to new projects. Rate limits are enforced per Google Cloud project
  on three dimensions at once — **requests per minute, tokens per minute and requests per day
  (resets midnight Pacific)** — and any one being exceeded returns HTTP 429. **HTTP 4xx and 5xx
  errors still count against quota.** Google's guidance is exponential backoff with jitter on 429
  and 503, caching repeated prompts, and debouncing user actions. On the free tier, Google may use
  prompts and outputs to improve its products, so **no personal or confidential footage is sent**.
  Protection design is in [ARCHITECTURE.md §11](ARCHITECTURE.md#11-quota--resource-protection).
- **Submission fields:** project title and one-line pitch (≤ 160 characters per the submission
  guide; the Participant Guide says 150 — stay under 150); project description; live working app
  URL (public, no paywall); public GitHub repository or remixable AI Studio link; 60–120 s public
  demo video in English (YouTube/Vimeo/Loom; no slide-only deck; only the first 2 minutes are
  watched); 150–300 word Gemini write-up covering the runtime use and all third-party/starter
  disclosures; team members (solo or up to four) and optional focus area; eligibility and Official
  Rules confirmation (`ROADMAP.md §7` has the checklist).

### 2.6 Discord clarification (1 January 2027)

The Cerebral Valley Discord app confirmed on 1 January 2027 that **third-party AI development
tools are permitted**, provided the submitted project calls Gemini at runtime and its core is
original work built during the hackathon.

- **Tooling:** AI coding agents may be used to write and review code. Gemini remains the only AI
  inference API the submitted application calls at runtime — a product constraint on top of the
  runtime Gemini rule (§2.3).
- **Disclosure:** AI-assisted development is disclosed transparently in the submission write-up.
  Capy's Git co-author attribution on commits is retained, and Git history is not rewritten.
- **Originality:** the submitted core is authored inside the build window (31 Dec 2026 – 10 Jan
  2027). The in-window experiments E01/E02 are disclosed as prior exploration (§2.3, §4).

---

## 3. Competitor research

### 3.1 Academic work (verified abstracts)

| Work | What it does | Gap relative to EchoLogic |
|---|---|---|
| **V2S** — *Translating video recordings of mobile app usages into replayable scenarios*, ICSE 2020 ([ACM](https://dl.acm.org/doi/10.1145/3377811.3380328)) | Turns mobile screen recordings into replayable UI scripts; ≈89% action accuracy over 175 videos / 3,534 actions | Produces **replay scripts**, not an executable behavioural model. No arithmetic, guards, messages or generalization claim |
| **Avgust** — *Automating usage-based test generation from videos of app executions*, FSE 2022 ([ACM](https://dl.acm.org/doi/10.1145/3540250.3549134)) | Generates tests from videos of app executions | Generates tests; not a falsifiable model with an independent oracle |
| **See, Record, Do** — *Automated Generation of UI Workflows from Tutorial Videos*, WACV 2026 ([CVF](https://openaccess.thecvf.com/content/WACV2026/papers/Beauchaine_See_Record_Do_Automated_Generation_of_UI_Workflows_from_Tutorial_WACV_2026_paper.pdf)) | Uses an LLM to turn tutorial videos into task lists and replays them on an instrumented desktop OS | Builds a synthetic **workflow dataset**; not correctness-verified behaviour of a specific app |
| **ViBR** — *Automated Bug Replay from Video-Based Reports using Vision-Language Models*, 2026 ([ACM](https://dl.acm.org/doi/10.1145/3808152)) | Replays a user-recorded bug report | Reproduces a path; does not infer branching behaviour |
| **The Invisible Mentor** — CHI 2026 ([ACM](https://dl.acm.org/doi/10.1145/3772318.3790294)) | Infers user actions from screen recordings to recommend better workflows | Recommender, not a reconstruct-and-verify model |
| **Screen2Bench** (arXiv 2611.39246) | Builds verifiable computer-use benchmarks from screen recordings | Benchmark construction; no deterministic compiled model of the app under test |

### 3.2 Commercial record-and-replay / testing tools

- **Session recorders and self-healing suites** — Meticulous (records DOM interactions, network
  and visual snapshots, generates visual E2E tests per PR), Testim (Tricentis), mabl, QA Wolf,
  SmartestQA ([QA Wolf comparison](https://www.qawolf.com/blog/the-12-best-ai-testing-tools-in-2026), [Kanopy Labs](https://kanopylabs.com/blog/ai-testing-tools-meticulous-vs-momentic-vs-qa-wolf)).
  They record **DOM events, selectors and network calls** and repair tests when selectors move.
  Their evidence is instrumentation, not video, and their output is a test, not a model.
- **Playwright / Cypress codegen** — record a script by driving an instrumented browser.
- **Commercial AI QA platforms** — generate and repair tests against an instrumented app; they
  assume access to the app's DOM and source.

### 3.3 EchoLogic's defensible differentiation

Most competitors answer "can we replay what a user did, in an instrumented environment?".
EchoLogic answers a different, harder question: **"what does this application do, including
behaviour that was never recorded, and how do we know?"**

1. **Video is the only signal.** No DOM, no selectors, no network capture, no source access. That
   is an evidence boundary, not a convenience — it is what makes the reconstruction falsifiable
   against the app itself.
2. **The output is an executable behavioural model**, not a replay script: typed variables, derived
   expressions, ordered guarded transitions, exact user-facing messages, and explicit
   `unsupported` entries. A replay script cannot answer a counterfactual; the model can.
3. **Compiled-model execution is deterministic and offline.** The live application calls Gemini on
   the extraction request (the hackathon's runtime requirement); the compiled model then executes
   with no network and produces a stable digest that the verifier can rerun forever.
4. **Claims are proven against independent evidence.** Recorded paths, held-out recombinations, an
   unseen branch predicted and then confirmed live, and one-line application mutants — reported
   as a confirmed / refuted / unexplored / unsupported ledger that record-and-replay tools do not
   produce.
5. **Abstention is a first-class output.** Behaviour with no evidence is declared unsupported
   instead of guessed, and the simulator emits explicit non-answers (`unmodelled`,
   `unknown-action`, `unsupported-guard`).

---

## 4. Prior experiments (read-only, summary)

Full detail is in [REUSE-ASSESSMENT.md](REUSE-ASSESSMENT.md).

- **TimeMachine-E02** — Gemini on screen recordings → executable branching model → verified
  against two synthetic HTML apps. Reported verdict: **PARTIAL** (10/11 recorded flows
  step-perfect; 99.1% held-out transition accuracy; 14/14 mutants detected; deterministic replay
  with Gemini removed). No git repository, no `LICENSE` file.
- **RuleCompiler-E01** — natural-language policies → typed IR → Z3 checks. Reported verdict:
  **PASS** (69/69 held-out cases, determinism, explicit abstention). No git repository, no
  `LICENSE` file.

Both were created on 2027-01-01, inside the build window. Under the confirmed rules the submitted
core must be new work built inside the window and clearly identifiable as such; these experiments
are in-window exploration, not the submission. The policy is **technique-level reuse only**: nothing
from E01/E02 is copied into `echologic`; every component is re-implemented fresh in TypeScript with
new fixtures, and the experiments are disclosed as prior exploration in the write-up.

---

## 5. Decisions

Owner-recommended outcomes are recorded here; the first five remain to be confirmed where marked.

| # | Decision | Outcome |
|---|---|---|
| D1 | Licence for `echologic` | **Pending official requirements** — no licence file until the owner confirms; entrant keeps 100% IP either way |
| D2 | Demo hosting | **Vercel preferred**, subject to upload-size and execution-duration feasibility (the Builder Guide also notes up to 10 free Cloud Run apps from AI Studio Starter Tier, one instance each) |
| D3 | Gemini model and cost | **Verified Gemini model, free tier only** — `gemini-3.8-flash` after E01/E02 verification; no paid tier |
| D4 | Reuse of E01/E02 | **Techniques only, fresh implementation** — no source copying; preserve provenance and disclose |
| D5 | Demo applications | **Both shopping checkout and booking wizard**, deterministic HTML/JS with a DOM-free core |
| D6 | Rules text in repo | **Summarise official rules with source links** — do not commit the guide text verbatim |
| D7 | Repository visibility | **Retain public repository** |
| D8 | Event Waiver | Open — owner accepts at the waiver URL before submission |
| D9 | Focus area | **Future of Work** (adopted as the proposed optional focus area) |

---

## 6. Top technical risks

1. **The model inherits Gemini's reading of the video, including its errors.** E02 showed screen
   metadata invented by the model and stale-message state missed; prompt conventions can silently
   become model semantics. Mitigation: evidence references on every transition, a conformance
   ledger that separates observed from inferred, and a strict "unsupported" channel instead of
   guesses.
2. **Free-tier quota and reliability.** E02 saw three HTTP 503s and hit a 20 requests/model/day
   cap, so one re-extraction never completed; latency ranged from ~5 s to ~244 s. Mitigation:
   server-side global quota budget, bounded retries with jittered exponential backoff, digest-keyed
   caching that never substitutes for the live call, structured failure status, and never letting
   a failed extraction produce a confident model
   ([ARCHITECTURE.md §11](ARCHITECTURE.md#11-quota--resource-protection)).
3. **Over-claiming generalization.** E02's synthetic results — 10/11 recorded flows step-perfect,
   99.1% held-out accuracy, 14/14 seeded mutants — were obtained on two small deterministic apps
   and do not demonstrate behaviour on large, asynchronous, authenticated real applications; a
   boundary (`>` vs `>=`) was unobservable through the UI. Mitigation: publish the measurement
   protocol with a "not established" section; report held-out accuracy as the headline; and add
   **independent validation against an existing open-source application** as a roadmap deliverable
   ([ROADMAP.md](ROADMAP.md), EL-07).
4. **Runtime Gemini API compliance.** Judges disqualify projects that fail Gemini API
   verification. The live app must call Gemini on upload → extraction, server-side, with no cached
   result standing in for the call; a deploy-time smoke check performs a real structured-output
   request, and the write-up states the runtime use explicitly.
5. **Scope and time.** Nine milestones remain in nine days. Mitigation: EL-01/EL-04 separation,
   a vertical slice before UI, and a non-negotiable submission cut-off.

---

## 7. Temporary research artefacts (inventory only — nothing deleted)

| Path (local) | What it is | Size | Proposed disposition |
|---|---|---|---|
| `C:\Muni\TimeMachine-E02` | E02 experiment: apps, oracle, recordings, results, `.venv` | ~172 MB | Keep through submission as provenance; candidate for archive/removal after judging |
| `C:\Muni\RuleCompiler-E01` | E01 experiment: policies, IR results, `.venv` | ~48 MB | Same as above |
| `~/.capy/work/hackathon-assessment/report.md` | Pre-selection assessment of candidate ideas (research notes, includes other idea names) | small | Keep as personal research; not part of the submission |

No other temporary hackathon files were created by EL-00. Cleanup is **proposed only** — the owner
decides; nothing has been deleted.

---

## 8. Readiness verdict

- Repository is a clean slate on `main`; nothing to preserve.
- Hackathon window, eligibility, deliverables, submission fields, judging weights (40/25/20/15),
  runtime Gemini requirement, free-tier constraints and originality rules are confirmed from the
  official guides.
- The runtime Gemini requirement is satisfied by design: the deployed app performs a live
  extraction per upload; only compiled-model execution is AI-independent.
- Prior evidence justifies the design but is not evidence of generalization; a third-party
  open-source validation is a roadmap deliverable.
- Architecture, roadmap and safety controls are specified and internally consistent.

**Next milestone: EL-01 — "Deterministic model core and executable contract".** Acceptance criteria
are in [ROADMAP.md](ROADMAP.md). EL-01 has not been started.
