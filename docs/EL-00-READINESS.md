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

### 2.1 Sources and how far each one can be trusted

| Source | Status | What it establishes |
|---|---|---|
| https://cerebralvalley.ai/e/gemini-new-year-hackathon (public event page) | **Verified** (fetched 2027-01-01) | Hosts, format, window, prize pool, entry model |
| https://cerebralvalley.ai/e/gemini-new-year-hackathon/details | **Not accessible** — redirects to `/auth/login` | The authoritative rules, eligibility, judging criteria and submission requirements are behind owner login |
| https://cerebralvalley.beehiiv.com/p/announcing-the-gemini-api-hackathon-with-google-deepmind | **Verified** (secondary, official CV newsletter) | Hosts, dates, prize split, open to all experience levels |
| https://www.agenthustles.com/h/…gemini-new-year-hackathon-50-000-cash-closes-10-jan/ | **Unverified secondary** (claims to quote the official submission guide) | Submission checklist, demo video length, explanation word count, team size, exclusions |
| https://aicontest.info/contest/gemini-api-new-year-virtual-hackathon-2027/ | **Unverified secondary** (independent aggregator, re-checked 2027-01-01) | Confirms the details page is login-gated and that judging criteria and submission deliverables are not public |

### 2.2 Confirmed (public event page and CV newsletter)

- **Hosts:** Google DeepMind & Cerebral Valley. **Format:** remote/virtual.
- **Window:** 31 December 2026, 9:00 AM PST → 10 January 2027, 11:59 PM PST.
- **Prize pool:** $50,000 USD — $25,000 / $10,000 / $5,000 for 1st / 2nd / 3rd and $2,000 each for
  five honourable mentions.
- **Entry:** open to developers of all experience levels; registration is by application and
  **approved in batches once eligibility is confirmed**; event details are only visible on the
  `/details` page after approval.
- **Theme:** build with the Gemini API something that benefits humanity.

### 2.3 UNVERIFIED — requires the approved account to open `/details`

These items must be read from the official page and copied into this file before the first
submission artefact is produced. Everything here is currently taken from a secondary write-up or
from inference, and is flagged as such.

| Rule | Current best reading | Confidence |
|---|---|---|
| Exact submission deadline | 10 Jan 2027, 11:59 PM Pacific = 11 Jan 2027, 07:59 UTC = 11 Jan 2027, 08:59 IST | Deadline window confirmed by the event page; exact timezone conversion consistent across two secondaries |
| Deliverables | Public GitHub repo with README (or a remixable AI Studio link); 60–120 s demo video in English or with English subtitles; project description; 150–300 word Gemini-usage explanation; disclosure of libraries and third-party APIs | Secondary only |
| Judging criteria and weights | Not published publicly; the aggregator explicitly notes criteria are behind `/details` | Unknown |
| Eligibility | Age of majority (20 in Taiwan); territorial exclusions reportedly include Italy and Quebec | Secondary only |
| Team size | Up to four, per the secondary write-up | Secondary only |
| Reuse of prior experimental code | Presumed allowed if pre-existing or built inside the window and it is part of a larger project, with the new work being the core of it | **Assumed, not confirmed** — directly relevant to the E01/E02 assets |
| Permitted third-party libraries and APIs | Standard: open-source libraries allowed and must be disclosed; "Gemini API must be the sole AI inference API" is an **owner product constraint**, not a rule we have read | Assumed |
| Demo availability | Demo must stay online through judging; hosting cost is the participant's | Secondary only |
| Licensing of the project | Entrant retains ownership and grants hosts a non-exclusive licence to evaluate and promote | Secondary only |

**Owner action needed:** once the account is approved, open the `/details` page and paste the
rules, eligibility, judging criteria and submission format into a new section here.

### 2.4 What the rules imply for the build today

Even with the unverified items, four constraints are safe to design around:

1. **One public, readable repository.** Everything that matters must be in `echologic`, with a
   README that lets a judge understand the idea without running it.
2. **A demo that anyone can open.** Hosted, no payment, API key kept server-side.
3. **A short video that shows one complete story** — recording in, verified model out.
4. **Disclose every library.** Our stack choices are listed in
   [ARCHITECTURE.md §8](ARCHITECTURE.md#8-proposed-stack) with their licenses.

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
  against two synthetic HTML apps. Reported verdict: **PARTIAL** by its own strict criterion
  (10/11 recorded flows step-perfect; 99.1% held-out transition accuracy; 14/14 mutants detected;
  deterministic replay with Gemini removed). No git repository, no `LICENSE` file.
- `C:\Muni\RuleCompiler-E01` — natural-language policies → typed IR → Z3 checks. Reported verdict:
  **PASS** (69/69 held-out cases, determinism, explicit abstention). No git repository, no
  `LICENSE` file.

Both were created on 2027-01-01, inside the hackathon window, and neither was ever pushed to
GitHub. They are prior art we own; whether reusing them is permitted by the rules is **UNVERIFIED**
(§2.3). Recommendation in the reuse assessment: re-implement techniques in TypeScript rather than
porting files, and re-author fixtures and demo apps fresh.

---

## 5. Decisions requiring owner approval

| # | Decision | Recommendation | Why it needs a call |
|---|---|---|---|
| D1 | **Licence** for `echologic` | Add `LICENSE` (MIT or Apache-2.0) and a "third-party not built during the event" disclosure | Public submissions usually benefit from an explicit licence; open question on how prior experiments are attributed |
| D2 | **Where the demo is hosted** | Vercel free tier (Next.js) or a single container; key only in host environment variables | Costs money or account access; hosting must stay online through judging |
| D3 | **Model choice and cost ceiling** | `gemini-3.8-flash` (verified available in E01/E02), structured output pinned; keep free-tier quota (≈20 requests/model/day observed) as the hard limit | Free-tier quota blocked a re-extraction in E02; a paid key changes the budget |
| D4 | **Reuse of E01/E02 code** | Techniques only; re-write cleanly in TypeScript; re-author fixtures | Depends on the login-gated rules on prior code (§2.3) |
| D5 | **Demo applications** | Ship both a shopping checkout and a booking wizard as deterministic HTML/JS with a DOM-free core | Defines the lab and the recording set; "shopping and booking" was specified, the exact flows are an owner choice |
| D6 | **Whether to commit `/details` rules text into the repo** | Yes, once available, minus personal/account data | Copyright and privacy of the rules text |
| D7 | **Public vs private repo during development** | Develop private or locally, publish at submission time | The rules appear to require a public repo at submission; visibility timing is the owner's choice |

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

Secondary risks: scope creep into a full test-automation platform before the vertical slice
works; the extraction schema's expressiveness capping accuracy (adding `len()`/`matches()` in E02
was the difference between 92.7% and 100% recorded replay); and the login-gated rules remaining
unread.

---

## 7. Readiness verdict

- Repository is a clean slate on `main`; nothing to preserve.
- Hackathon window is confirmed; only the submission mechanics and judging weights still need the
  owner's logged-in account.
- Prior evidence is strong enough to justify the design but not strong enough to claim
  generalization.
- Architecture, roadmap and safety controls are specified and internally consistent.

**Next milestone: EL-01 — "Deterministic model core and executable contract".** It is a vertical
slice through the typed model, the compiler's expression parser, the offline simulator and tests
on synthetic fixtures, with no Gemini call and no recording pipeline yet. Full acceptance criteria
are in [ROADMAP.md](ROADMAP.md).
