# EchoLogic — Roadmap

**Fixed at EL-00 (2027-01-01).** Hackathon window ends 10 January 2027, 11:59 PM PST.
Each milestone is a small, sequential, independently verifiable step with a demo contribution.
No milestone starts automatically; each is approved and then implemented.

---

## 1. MVP scope

**What the MVP does**

1. A user uploads one or more authorized screen recordings of one of the demo applications (or a
   permitted subject), with neutral labels.
2. Gemini extracts a schema-validated `BehavioralModel` from video alone.
3. The model is compiled deterministically and executed offline.
4. The Testing Laboratory shows the model, runs the verification suite (recorded replay, held-out
   generalization, predicted branches, mutation testing) against the independent oracle, and
   displays the conformance ledger and benchmark numbers.
5. The user can rerun the compiled model with no API key and get identical results.

**What the MVP does not do**

- No claim of complete software equivalence, no reconstruction of arbitrary large applications.
- No authentication, multi-user state, async timing, or visual-only state as the sole evidence.
- No second AI provider; no model fine-tuning; no training.
- No persistence of recordings beyond the extraction request; no accounts or billing.
- No code generation from model output.

---

## 2. Executable model contract (summary)

Full contract in [ARCHITECTURE.md §4](ARCHITECTURE.md#4-the-executable-model-contract). A model is
a JSON document with `schemaVersion`, `source`, `screens`, `actions`, `variables`, `derived`,
`transitions` (each with evidence and status), `unsupported`, `branchHypotheses` and `meta`.
Expressions are a closed DSL parsed into an AST; messages are exact; every element is either
evidenced by a recording or explicitly inferred; anything else is listed as unsupported.

Simulator outputs are a closed set: `ok`, `guard-failed`, `unmodelled`, `unknown-action`,
`unsupported-guard`, `step-limit`.

---

## 3. Supported and unsupported behaviour

| Area | Supported | Reported unsupported |
|---|---|---|
| Navigation | Forms, review, confirmation, back | Auth, sessions, deep links with server state |
| Inputs | Numeric, enumerated, text with length/pattern guards | Free text semantics, rich editors, drag-and-drop |
| Arithmetic | Addition, percentages, conditional fees, `round2` | Interest, amortization, date arithmetic beyond simple comparisons |
| Eligibility | Threshold guards, promo codes, minimums | External lookups, rules with no observable path |
| Messages | Exact validation and confirmation text; message persistence | Visual-only styling as evidence |
| Scale | Bounded screen/action counts from config | Large or asynchronous applications |

Anything outside the supported column is listed in `unsupported` with a reason and never guessed.

---

## 4. Measurement methodology

All numbers come from an artifact a judge can reproduce: `npm run verify` writes a JSON report with
digests, counts and environment facts. Metric definitions are fixed **before** extraction so the
protocol cannot be tuned to the result.

| Metric | Definition | Target | Reported as |
|---|---|---|---|
| Extraction validity | Model valid against Zod + semantic checks, first attempt vs after one repair | ≥ 95% first attempt | count and per-run |
| Action recovery | Model actions matched to oracle actions by visible label, per app | ≥ 90% precision and recall | both, separately |
| Typed values | Recorded non-sensitive typed values recovered character-exact | 100% | count |
| Recorded replay | Steps whose (state, message, value checks) equal the oracle on the recorded scripts | 100% flows step-perfect | per app, per flow |
| Held-out generalization | Steps correct on flows never recorded and never shown to Gemini | ≥ 80% | per app, per flow |
| Predicted unseen branch | A branch named in `branchHypotheses`, predicted by the model, then confirmed live | ≥ 1 per app | confirmed / refuted / unexplored |
| Mutation detection | Mutants where model agrees with original and disagrees with the mutant | ≥ 80% | detected / total, with inconclusives counted |
| Offline determinism | Identical trace digest across two runs with `GEMINI_API_KEY` unset and no Gemini module imported | required | boolean + digest |
| Abstention honesty | Unsupported items and non-answers are listed and equal the count the evaluator observed | required | counts |
| Cost and latency | Tokens and wall time per extraction from the usage log | informational | per call |

**Rules of reporting.** Recorded replay is never presented as generalization. Held-out accuracy is
the headline. A boundary that cannot be observed through the UI is `unverified`, not `confirmed`.
Numbers from prior synthetic experiments (E01/E02) are excluded from the product's claims and are
cited only as design evidence.

---

## 5. Failure handling

As specified in [ARCHITECTURE.md §7](ARCHITECTURE.md#7-failure-handling): bounded retries on
service errors, one schema repair pass, structured `extraction-failed`, located compiler errors,
`unsupported` for any expression outside the DSL, and explicit simulator non-answers that the
report counts. A failed run never yields a confident model.

---

## 6. Milestones

Each milestone ends with: tests green, build green, relevant docs updated, and one line in the
demo narrative.

### EL-01 — Deterministic model core and executable contract
**Goal:** the model contract and the offline executor exist and are proven on synthetic fixtures,
with no Gemini call.

- Implement the Zod `BehavioralModel` / `CompiledModel` contract and semantic validation.
- Implement the type-checked expression parser and AST evaluator (comparisons, booleans,
  arithmetic, `round2`, `len`, `matches`, ternary) with depth and size limits.
- Implement the pure simulator: given a model and an action script, emit a trace and a SHA-256
  digest; return the closed set of non-answers.
- Add fixed synthetic fixtures (one small booking-like model, one small checkout-like model) with
  expected traces and digest-stability tests.
- **Acceptance:** `npm test` and `npm run build` green; simulator runs with no network/clock/random
  imports; same model + script yields the same digest twice; unknown action → `unknown-action`;
  unsupported guard → `unsupported-guard`; a malformed guard is rejected by the compiler, never
  evaluated.
- **Demo contribution:** a CLI shows a typed behavioral model executing to the same trace twice.

### EL-02 — Demo applications, ground-truth oracle, scenarios, recording harness
**Goal:** the laboratory's subjects and their truth exist and agree before any AI is involved.

- Build the shopping checkout and booking wizard as static apps with a DOM-free core module.
- Author an independent oracle for both, from the specification, not from the app code.
- Author recorded scenarios and held-out scenarios (recombinations, guard generalisations, at
  least one unseen guard) before any extraction.
- Add a dev-only Playwright script that verifies the live apps against the oracle and records
  the webm set to neutral filenames.
- **Acceptance:** 100% of scenarios agree between the live apps and the oracle (state, message,
  value checks); the recording set exists; held-out scenarios are not present in any recording
  metadata used later.
- **Demo contribution:** the lab shows two apps and their ground truth with zero mismatches.

### EL-03 — Gemini extraction pipeline
**Goal:** video alone produces a valid, evidence-referenced model.

- Server-side Gemini client (`@google/genai`), Files API upload with a neutral label, structured
  output bound to the model JSON schema, one repair pass, usage/latency log without the key.
- Closed prompt with explicit prompt-injection framing and a recording-content delimiter.
- `branchHypotheses` and `unsupported` required in the schema; evidence spans on transitions.
- **Acceptance:** extraction for both apps returns a Zod-valid model on the first attempt or after
  one repair; the prompt is reconstructible from `promptVersion`; the client bundle contains no
  key; a cached extraction keyed by recording digest lets the suite re-run without the API.
- **Demo contribution:** upload a recording, get a typed model back and inspect its ledger.

### EL-04 — Compiler: validation, type-checking, linking, digest
**Goal:** any extracted model is compiled or rejected with a located reason.

- Link transitions to actions/screens/variables; reject dangling references; compile guards and
  derived values to ASTs; classify out-of-DSL expressions as `unsupported-guard`.
- Compute the `CompiledModel` digest; expose compile diagnostics in the UI.
- **Acceptance:** unit tests cover every diagnostic code; an extracted model compiles with zero
  problems; a deliberately broken model yields a located error; determinism test on compile.
- **Demo contribution:** compile diagnostics panel showing why something is unsupported.

### EL-05 — Independent verification harness and conformance ledger
**Goal:** the model is scored against the oracle on recorded, held-out and predicted scenarios.

- Run the simulator and the oracle on the same scripts; compare state, message and value checks;
  classify every transition as confirmed / refuted / unexplored / unsupported.
- Score predicted branches by executing them against the live oracle.
- Emit the metric report described in §4 with digests.
- **Acceptance:** a reporting test proves a refuted transition is never counted as confirmed; the
  report includes held-out and unseen-branch results separately from recorded replay; offline run
  with the key unset reproduces the same report digest.
- **Demo contribution:** one screen that shows generalization, not just replay.

### EL-06 — Mutation testing and benchmarks
**Goal:** the model is tested for sensitivity to one-line application changes.

- Define one-line mutants per app (rate, fee, threshold, guard, redirect, tax, shipping, guard
  removal); require model agreement on the original before counting a detection.
- Add benchmark timings and the cost/latency summary from the usage log.
- **Acceptance:** detection table with detected/total and inconclusive counts; a model that is
  already wrong on the original scores zero for that mutant.
- **Demo contribution:** mutation table showing the model catching changed behaviour.

### EL-07 — Unified Testing Laboratory UI
**Goal:** the whole pipeline is one application a judge can drive.

- Upload screen with consent, limits and neutral label; model viewer; verification runner;
  ledger; mutation table; benchmark panel.
- Server-only key path; no key in the client; clear states for each failure mode.
- **Acceptance:** a cold user can complete upload → model → verification in the deployed app;
  every failure surfaces a specific message; the client bundle scan passes; keyboard-accessible.
- **Demo contribution:** the 60-second story — record in, verified model out.

### EL-08 — Hardening, deployment, submission pack
**Goal:** submit.

- Deploy the demo with the key in host environment variables; rate limit the upload route; verify
  upload caps, deletion after extraction, and the sandboxed demo iframe.
- Verify the runtime Gemini API path end to end from the deployed URL (a real upload triggers a
  real structured-output call) — judging disqualifies projects that fail Gemini API verification.
- Record the 60–120 s demo video; write the description and the 150–300 word Gemini-usage
  explanation; disclose every library and its licence; confirm the public repository renders
  the README.
- Confirm the Event Waiver is accepted and the submission form's eligibility checkbox is ticked.
- **Acceptance:** deployed URL serves the lab and a live upload returns a compiled model; the
  offline reproduction command from the README succeeds on a clean machine; the submission
  checklist in §7 is fully ticked.
- **Demo contribution:** the public submission.

---

## 7. Submission checklist (confirmed requirements)

- [ ] Public GitHub repository `echologic` with a complete README (or remixable AI Studio link)
- [ ] Live, hosted demo, public and without paywall, left online through 11–15 Jan judging
- [ ] Gemini API called at runtime by the live app, with the key server-side
- [ ] Project title and one-line pitch (≤ 160 characters)
- [ ] Project description (problem, who it helps, how it works)
- [ ] 60–120 s demo video in English (or with English subtitles), YouTube/Vimeo/Loom, no slide-only deck
- [ ] 150–300 word write-up on runtime Gemini use plus all third-party/starter disclosures
- [ ] Team members listed (solo or up to four) and eligibility / official rules confirmed
- [ ] Event Waiver accepted
- [ ] Submission submitted before 10 Jan 2027, 11:59 PM PT (11 Jan 2027, 07:59 UTC)

### Judging alignment

| Criterion (weight) | Strongest evidence we can show |
|---|---|
| Technical Execution (40%) | Deterministic compiled model, offline reproduction with digests, independent oracle, held-out and mutation results |
| Potential Impact (25%) | Authorized recordings → behavioural model: regression testing, documentation, and modernization of apps where source or access is limited |
| Innovation and Wow Factor (20%) | Video-only reconstruction of arithmetic/guards/messages; an unseen branch predicted and then confirmed live; abstention instead of guesses |
| Presentation and Demo (15%) | One 60–120 s story in the lab: upload recording → model → conformance ledger → mutation result |

---

## 8. Sequence rationale

EL-01 is first because the contract and the deterministic executor are the only parts that must be
right before any AI output is trusted; without them, an extraction result cannot be scored. EL-02
is next because the ground truth must exist before the first Gemini call. Extraction (EL-03) can
only be judged against a compiler (EL-04) and a verifier (EL-05). Mutation testing and the UI
turn a working core into a demo. Nothing in the sequence depends on a hosting decision until
EL-08.
