# EL-00 — Hackathon Readiness & Architecture

**Date:** 2027-01-01
**Scope:** research, design and documentation only. No product functionality was implemented.
**Repository:** `C:\Muni\echologic` → https://github.com/hari431/echologic (branch `main`)

This document records what was observed (not assumed) about the repository baseline, the
hackathon rules, the competitive landscape and the prior experiments, and identifies the
decisions that need the owner's approval before EL-01 starts. Design detail lives in
[ARCHITECTURE.md](ARCHITECTURE.md); sequencing lives in [ROADMAP.md](ROADMAP.md); prior-code
assessment lives in [REUSE-ASSESSMENT.md](REUSE-ASSESSMENT.md).

---

## 1. Repository and environment baseline

Everything below was read directly from the machine on 2027-01-01.

| Item | Observed state |
|---|---|
| Repository contents | Empty except `.git/` — no commits, no files, no README |
| Branch | `main`, tracking `origin/main` which is reported as `[gone]` |
| Remote | `origin → https://github.com/hari431/echologic.git`; `git ls-remote origin` returned no refs (remote is empty) |
| Commit identity | `user.name = hari431`, `user.email = muniharikumar@gmail.com`, no `commit.gpgsign` |
| Credential helper | `manager` (configured in system gitconfig) |
| Other repos on disk | Left untouched: `RatePrism`, `RuleCompiler-E01`, `TimeMachine-E02`, `BC`, `PC`, `Guidewire-Payload-Generator`, `underwriting-guideline-synthesizer` |
| Node / npm | Node `v26.15.1`, npm `11.21.3` on this device (cloud images: Node 24.24.0, pnpm 12.11.2, yarn 4.18.1, bun 1.4.4) |
| Git | `git version 2.56.1.windows.2` |
| Python | Not on `PATH` on this device (Windows Store alias resolves it to a stub). The prior experiments used `uv`-managed CPython 3.12 virtualenvs |
| GitHub CLI | `gh` not available, so no repository API checks were possible |
| `GEMINI_API_KEY` | Not read, not required and not stored in this step. Prior experiments read it from the environment only |

**Consequence:** EL-00 is the repository's initial commit. There is no baseline code, test suite or
build to run yet, so the usual "run the tests first" baseline is vacuous at this point.

---

## 2. Hackathon rules

### 2.1 Sources (all official, read 2027-01-01)

| Source | What it establishes |
|---|---|
| **Participant Guide** (pasted by the owner, 2027-01-01) | Rules, eligibility, deliverables, judging weights, deadlines |
| **Submission Guide & Criteria** — https://cdn.cerebralvalley.ai/build-the-future-with-the-gemini-api-submission-guide-e857793d34b0b7bd.pdf | IP, original-work terms, required submission fields, eligibility |
| **Builder Guide** — https://cdn.cerebralvalley.ai/build-the-future-with-the-gemini-api-builder-guide-cca7e3317d3ed8be.pdf | Free tier, rate limits, starter stack |
| **Public event page** — https://cerebralvalley.ai/e/gemini-new-year-hackathon | Hosts, window, prize split |
| **Waiver** — https://cerebralvalley.ai/e/gemini-new-year-hackathon/waiver | Must be accepted by every participant (not read in EL-00) |

### 2.2 Format, timing and eligibility (confirmed)

- **Format:** 100% virtual and asynchronous. **Team:** solo or up to four; one authorised
  representative.
- **Build window:** 31 December 2026, 9:00 AM PT → 10 January 2027, 11:59 PM PT
  (11 January 2027, 07:59 UTC). **Judging:** 11–15 January 2027. **Winners:** 16 January 2027
  (subject to volume). Demo must stay publicly available through judging.
- **Entry:** free; no build-window credits provided; free tier allowed, paid tier optional.
- **Eligibility:** age of majority in the jurisdiction of residence (20+ in Taiwan); void in Italy,
  Quebec, Crimea, Cuba, Iran, Syria, North Korea, Sudan, Belarus, Russia and other US-sanctioned
  territories; employees/contractors/interns of Google, Google DeepMind and Cerebral Valley,
  judges, immediate family, household members and government employees are excluded; employer
  consent is warranted when building within work scope; the Event Waiver must be accepted.
- **Prizes:** $50,000 total — $25,000 / $10,000 / $5,000 for 1st / 2nd / 3rd, $2,000 each for five
  honourable mentions. One prize per project.
- **IP:** the entrant keeps 100% ownership and grants Google and Cerebral Valley a perpetual,
  worldwide, royalty-free, non-exclusive licence to evaluate and promote the project.
- **Focus areas (optional):** science and discovery; the future of work; communities and daily
  life. No required tracks.

### 2.3 Mandatory product and originality rules (confirmed)

- **Runtime Gemini API:** *every submitted project must call the Gemini API at runtime.*
  Submissions that fail Gemini API verification are disqualified regardless of score. (The
  submission guide also notes Google's API key security guidance: keys stay server-side; the
  Gemini API rejects unrestricted standard keys.)
- **Public and open:** the GitHub repository (with README) or a remixable Google AI Studio link,
  and the live app, must be publicly accessible without a paywall for judges to review.
- **New work only:** the core project must be built newly between 31 Dec 2026 and 10 Jan 2027 as
  original work. An existing project may not be presented as your own. The demo must highlight
  only what the team built during the hackathon, and judges must be able to clearly identify it —
  failure to clearly identify original contributions results in disqualification.
- **Permitted alongside Gemini:** standard open-source libraries, authorized third-party APIs,
  Google AI Studio starter templates and local Gemma 4 offline/hybrid features. All starter
  templates, open-source packages and third-party APIs must be disclosed in the write-up.
- **Banned categories** (project would be disallowed or penalised): AI mental-health advisor,
  basic RAG, Streamlit apps, image analysers, "AI for education" chatbot, AI job screener,
  AI nutrition coach, personality analysers, any medical advice, **any project where a dashboard
  is the main feature**, sports analysers or coaches.
- **Disqualifiers:** violating legal/ethical/platform policies, using code/data/assets without
  rights, reusing prior work, failing Gemini API verification.

### 2.4 Judging criteria and weights (confirmed)

| Criterion | Weight |
|---|---|
| Technical Execution | 40% |
| Potential Impact | 25% |
| Innovation and Wow Factor | 20% |
| Presentation and Demo | 15% |

Judges review submitted projects asynchronously via the judging platform; top projects undergo
final technical and eligibility verification before prizes are awarded.

### 2.5 Required submission fields (confirmed)

| Item | Requirement |
|---|---|
| Project title and pitch | Clear name plus one-line pitch (≤ 160 characters per the submission guide; the Participant Guide says 150) |
| Project description | Problem solved, who it helps, how it works |
| Live working app URL | Public, no paywall, live through judging |
| Code link | Public GitHub repo with README, or remixable AI Studio link |
| Demo video | 60–120 s, English or English subtitles, on YouTube/Vimeo/Loom; no slide-only decks; only the first 2 minutes are watched |
| Gemini write-up | 150–300 words on runtime Gemini use and all third-party/starter disclosures |
| Team and focus area | Solo or up to four members; focus area optional |
| Eligibility confirmation | Age of majority, territory, original work, Official Rules |

### 2.6 What the rules mean for EchoLogic (compliance decisions)

1. **The Gemini call is on the live request path.** Uploading a recording triggers extraction inside
   the deployed app — that is the runtime Gemini call the rules require. The compiled model's
   simulation and verification remain inference-free, and Gemini stays the only AI inference API.
   The 150–300 word write-up will state exactly this.
2. **The demo is not a dashboard.** The core feature is video-to-model reconstruction and
   verification; the Testing Laboratory is a runner, not a metrics dashboard.
3. **Originality of the in-window experiments.** E01/E02 were created on 2027-01-01, inside the
   build window, and never presented as a product. EchoLogic re-implements techniques in
   TypeScript; the write-up will disclose them as in-window exploration, and E02's numbers will not
   be presented as EchoLogic results.
4. **Public by submission.** The repo and app must be public and live through 11–15 January
   judging; hosting, API key security and the demo video are EL-08 deliverables.
5. **One small open item:** the older cached copy of the submission guide (same CDN, different
   hash) quotes 29 Dec–4 Jan dates; the Participant Guide and the current submission guide agree
   on 31 Dec–10 Jan, which is what this repository uses. The Event Waiver page has not been read.

### 2.7 Status of previously unverified items

All items previously marked UNVERIFIED in this section — deliverables, judging weights,
eligibility, team size, prior-code reuse and the runtime Gemini requirement — are now confirmed
from the Participant Guide and the Submission Guide. The only remaining open items are the Event
Waiver text (owner must accept it) and the corrected date window noted above.

---

## 3. Competitor research

### 3.1 Academic work (verified abstracts)

| Work | What it does | Gap relative to EchoLogic |
|---|---|---|
| **V2S** — *Translating video recordings of mobile app usages into replayable scenarios*, ICSE 2020 ([ACM](https://dl.acm.org/doi/10.1145/3377811.3380328)) | Turns mobile screen recordings into replayable UI scripts; reported ≈89% action accuracy across 175 videos / 3,534 GUI actions | Produces **replay scripts**, not an executable behavioral model. No arithmetic, guards, messages or generalization claim |
| **Avgust** — *Automating usage-based test generation from videos of app executions*, FSE 2022 ([ACM](https://dl.acm.org/doi/10.1145/3540250.3549134)) | Generates tests from videos of app executions for mobile apps | Generates tests; not a falsifiable model with an independent oracle |
| **See, Record, Do** — *Automated Generation of UI Workflows from Tutorial Videos*, WACV 2026 ([CVF](https://openaccess.thecvf.com/content/WACV2026/papers/Beauchaine_See_Record_Do_Automated_Generation_of_UI_Workflows_from_Tutorial_WACV_2026_paper.pdf)) | Uses an LLM to turn tutorial videos into task lists and replays them on an instrumented desktop OS to harvest workflows | Target is a synthetic **workflow dataset** for downstream agents; not correctness-verified behavior of a specific app |
| **ViBR** — *Automated Bug Replay from Video-Based Reports using Vision-Language Models*, 2026 ([ACM](https://dl.acm.org/doi/10.1145/3808152)) | Replays a user-recorded bug report | Reproduces a path; does not infer branching behavior |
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
2. **The output is an executable behavioral model**, not a replay script: typed variables, derived
   expressions (fees, discounts, tax), ordered guarded transitions, exact user-facing messages,
   and explicit `unsupported` entries. A replay script cannot answer a counterfactual; the model
   can.
3. **The model is deterministic and offline at runtime.** Gemini is an extraction front-end only.
   The compiled model executes with no network and produces a stable digest; the verifier can
   rerun it forever.
4. **Claims are proven against independent evidence.** Recorded paths caught 1 of 11 flows
   drifting; held-out recombinations and an **unseen branch predicted entirely from the model and
   then confirmed live** were the real generalization test; 14/14 one-line application mutants
   were detected. This "confirmed / refuted / unexplored / unsupported" ledger is not something
   record-and-replay tools produce.
5. **Abstention is a first-class output.** Behaviour with no evidence is declared unsupported
   instead of guessed, and the simulator emits explicit non-answers (`unmodelled`,
   `unknown-action`, `unsupported-guard`).

The closest research (V2S, Avgust) stops at replay; the closest products (Meticulous, Testim) need
instrumentation and target tests. The combination — *video-only, typed model, deterministic
compile, independent verification with mutation testing* — is the defensible position.

---

## 4. Prior experiments (read-only, summary)

Full detail is in [REUSE-ASSESSMENT.md](REUSE-ASSESSMENT.md).

- `C:\Muni\TimeMachine-E02` — Gemini on screen recordings → executable branching model → verified
  against two synthetic HTML apps. Reported verdict: **PARTIAL** (10/11 recorded flows
  step-perfect; 99.1% held-out transition accuracy; 14/14 mutants detected; deterministic replay
  with Gemini removed). No git repository, no `LICENSE` file.
- `C:\Muni\RuleCompiler-E01` — natural-language policies → typed IR → Z3 checks. Reported verdict:
  **PASS** (69/69 held-out cases, determinism, explicit abstention). No git repository, no
  `LICENSE` file.

Both were created on 2027-01-01, inside the hackathon window, and neither was ever pushed to
GitHub. The rules now confirm that the core project must be built newly during 31 Dec 2026 –
10 Jan 2027 and that prior work may not be presented as the submission (§2.3); E01/E02 are
in-window exploration and will be disclosed as such. Recommendation in the reuse assessment:
re-implement techniques in TypeScript rather than porting files, and re-author fixtures and demo
apps fresh.

---

## 5. Decisions requiring owner approval

| # | Decision | Recommendation | Status / why it needs a call |
|---|---|---|---|
| D1 | **Licence** for `echologic` | Add `LICENSE` (MIT or Apache-2.0); the entrant keeps 100% IP | Open — public repo benefits from an explicit licence |
| D2 | **Where the demo is hosted** | Vercel free tier (Next.js) or a single container; key only in host environment variables | Open — the submission guide also notes up to 10 free Cloud Run publishes from AI Studio; hosting must stay live through 15 Jan |
| D3 | **Model choice and cost ceiling** | `gemini-3.8-flash` (verified available in E01/E02), structured output pinned; free-tier quota (≈20 requests/model/day observed) as the default limit | Open — a paid key changes the budget |
| D4 | **Reuse of E01/E02 code** | Techniques only; re-write in TypeScript; re-author fixtures; disclose the in-window experiments | **Resolved by rules** — new work only, but in-window experiments are allowed if clearly identified; the disclosure is mandatory |
| D5 | **Demo applications** | Ship both a shopping checkout and a booking wizard as deterministic HTML/JS with a DOM-free core | Open — exact flows are an owner choice |
| D6 | **Whether to commit rules text into the repo** | Keep only the summary in §2, not the pasted guide verbatim | Open — copyright of the official text |
| D7 | **Public vs private repo during development** | Develop locally, publish before submission | **Resolved by rules** — the repo and live app must be public for judging |
| D8 | **Event Waiver** | Owner accepts at https://cerebralvalley.ai/e/gemini-new-year-hackathon/waiver | Open — required of every participant |

---

## 6. Top technical risks

1. **The model inherits Gemini's reading of the video, including its errors.** E02 showed screen
   metadata invented by the model and stale-message state missed; the prompt's conventions can
   silently become model semantics. Mitigation: evidence references on every transition, a
   conformance ledger that separates observed from inferred, and a strict "unsupported" channel
   instead of guesses.
2. **Free-tier Gemini quota and reliability.** E02 saw three HTTP 503s and hit a 20 request/model
   day cap, so one re-extraction never completed; latency ranged from ~5 s to ~244 s. Mitigation:
   cache extraction outputs keyed by recording digest, allow a single repair pass, surface
   service failures as structured status, and never let a failed extraction produce a confident
   model.
3. **Over-claiming generalization.** Passing 14/14 seeded mutations and 99.1% held-out accuracy on
   two small, deterministic synthetic apps does not demonstrate behaviour on large, asynchronous,
   authenticated real applications; only one recorded flow out of eleven replayed perfectly, and
   two boundaries (`>` vs `>=`) were unobservable through the UI. Mitigation: publish the
   measurement protocol with a "not established" section, keep metric definitions fixed before
   extraction, and use unseen-scenario verification rather than recorded replay as the headline
   number.
4. **Runtime Gemini API compliance.** Judges disqualify projects that fail Gemini API
   verification. The Gemini call must therefore be on the live request path (upload → extract),
   server-side, and the deployed demo must genuinely use it. Mitigation: build extraction into the
   live app from EL-03, add a startup/deploy smoke check that performs a real structured-output
   call, and state the runtime call explicitly in the 150–300 word write-up.

Secondary risks: scope creep into a full test-automation platform before the vertical slice
works; the extraction schema's expressiveness capping accuracy (adding `len()`/`matches()` in E02
was the difference between 92.7% and 100% recorded replay); and hosting that lapses before
judging ends on 15 January.

---

## 7. Readiness verdict

- Repository is a clean slate on `main`; nothing to preserve.
- Hackathon window, eligibility, deliverables, submission fields and judging weights (40/25/20/15)
  are confirmed from the Participant Guide and the Submission Guide.
- The mandatory runtime Gemini API requirement is satisfied by design: the live app calls Gemini
  on the upload → extraction path, and that call is the only inference in the product.
- Prior evidence is strong enough to justify the design but not strong enough to claim
  generalization.
- Architecture, roadmap and safety controls are specified and internally consistent.

**Next milestone: EL-01 — "Deterministic model core and executable contract".** It is a vertical
slice through the typed model, the compiler's expression parser, the offline simulator and tests
on synthetic fixtures, with no Gemini call and no recording pipeline yet. Full acceptance criteria
are in [ROADMAP.md](ROADMAP.md).
