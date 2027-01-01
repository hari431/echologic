# EL-00 — Reuse Assessment of Prior Experiments

**Companion to:** [EL-00-READINESS.md](EL-00-READINESS.md) · [ARCHITECTURE.md](ARCHITECTURE.md)
**Method:** read-only inspection, 2027-01-01. No file from either directory was copied, moved or
committed into `echologic`.

Two prior experiments were assessed:

- `C:\Muni\TimeMachine-E02` — screen recordings → Gemini → executable branching model → verification
- `C:\Muni\RuleCompiler-E01` — natural-language policies → Gemini → typed IR → Z3 feasibility checks

Neither directory is a Git repository and neither contains a `LICENSE` file. Both were created on
2027-01-01, inside the hackathon window, and neither was ever pushed to a remote. They are our own
prior work; the question is what technique — and, subject to the rules, what code — is reusable.

---

## 1. TimeMachine-E02 (video → executable behavioral model)

### 1.1 What it is

An isolated Python 3.12 project (~2,355 lines across `src/e02/` and `scripts/`) with two synthetic
HTML demo apps (booking wizard, shopping checkout), a hand-written independent oracle, seeded
one-line mutants, 11 recorded webm flows and a compiled finite-state executor.

Reported results (its own report, `E02-REPORT.md`): action precision/recall 100%, 21/21 typed
values, recorded replay 92/92 states and 91/92 messages (10/11 flows step-perfect), held-out
transition accuracy 111/112 (99.1%), 14/14 seeded mutations detected, deterministic replay with
Gemini removed. Verdict in that report: **PARTIAL** by its own strict recorded-replay criterion.

### 1.2 Reusable techniques (strong)

| Technique | Evidence in E02 | Why it matters for EchoLogic |
|---|---|---|
| Evidence boundary — only video + neutral label crosses into Gemini | `results/upload-mapping.json` holds the flow→file map and stays local; uploaded copies are named `application-N_recording_NN.webm` | The core product claim |
| Separate ground truth authored before any Gemini call | oracle + `fixtures/flows.json` authored first; live apps cross-checked against the oracle (27 flows, 204 steps, 0 mismatches) | Makes verification meaningful |
| Explicit `unsupported` list + `branch_hypotheses` in the schema | 5 declared unsupported, 1 refuted, 5 unexplored, 1 uncovered | Abstention as a feature |
| Small expression DSL over a closed grammar, compiled once, then evaluated deterministically | `fsm.py`: hand-written tokenizer/recursive-descent parser with `round2/round/min/max/abs/len/matches`; no `eval` | The exact shape EL-01 should re-implement in TypeScript |
| Determinism check by digest with the key removed and no Gemini import asserted | `05_offline_replay.py`: same SHA-256 digest twice, `gemini_module_imported: false` | Proves "no inference at runtime" |
| Mutation testing that first requires agreement with the original | 14/14 mutants, false positives excluded by construction | Prevents a wrong model from scoring detections |
| Held-out recombinations and guard generalisations, decided before extraction | 16 held-out flows (8 + 8) never recorded or sent | Generalization evidence |
| One repair pass and a usage/latency log that never records the key | `gemini_client.py`, `results/gemini-usage.jsonl` | Operational hygiene |

### 1.3 Defects and lessons (must not be repeated)

1. **Stale-message state was not modelled** (§7.1 of the report): the prompt asserted that a
   successful transition clears the message, which broke one recorded flow on the quantity stepper.
   *EchoLogic:* message state is an explicit per-transition field, not a convention.
2. **An unobservable guard was never recorded** (§7.2): submitting an empty name was correctly
   declared unsupported but counted as the one held-out failure. *EchoLogic:* keep the abstention
   channel but make "unseen guard" a named held-out scenario so the gap is a measurement, not a
   surprise.
3. **DSL expressiveness capped accuracy** (§7.3): adding `len()` and `matches()` moved recorded
   replay from 92.7% to 100%. *EchoLogic:* specify the DSL up front and version it with the model.
4. **An unobservable boundary (`>` vs `>=`)** (§7.4): no reachable input could distinguish them.
   *EchoLogic:* mark such boundaries `unverified`; never report them as confirmed.
5. **Model-invented screen metadata** (§7.5): the model copied a heading from the review screen
   onto the confirmation screen. *EchoLogic:* make screen identity text part of the requested
   schema and validate it against evidence.
6. **Infrastructure limits** (§7.6): 3 × HTTP 503 and a 20 request/model/day free-tier cap meant a
   pass-2 checkout extraction never completed. *EchoLogic:* cache by recording digest, bound
   retries, and never overwrite a good model with a failed run.
7. **Pre-existing Python-only stack.** Playwright and a separate Python venv would mean two
   toolchains in the product; the proposed EchoLogic stack is one TypeScript application.

### 1.4 Provenance and eligibility

- Author/owner: this repository's owner. No third-party code embedded beyond PyPI dependencies
  (`google-genai` Apache-2.0, `playwright` Apache-2.0, Chromium) recorded in its report.
- No `LICENSE`, no Git history, no remote: the provenance is the local directory only.
- Created inside the hackathon window on 2027-01-01. The confirmed rules require the core project
  to be built newly between 31 Dec 2026 and 10 Jan 2027, forbid presenting prior work as the
  submission, and require judges to be able to identify what was built during the event
  (EL-00-READINESS §2.3). These experiments are in-window exploration and will be disclosed as
  such; they are not the submission.

---

## 2. RuleCompiler-E01 (text → typed IR → formal checks)

### 2.1 What it is

An isolated Python 3.12 project: Pydantic `PolicyIR` schema, a Gemini structured-output extractor
with verbatim-evidence validation, an independent pure-Python reference evaluator, a Z3 compiler
and a defect analyser. 12 synthetic policies, 80 held-out cases, deterministic offline replay.

Reported results: 12/12 schema-valid on first attempt, 69/69 supported held-out correct, 11/11
ambiguous/unsupported flagged, 2/2 seeded contradictions detected, 80/80 offline replay identical.
Verdict in that report: **PASS**.

### 2.2 Reusable techniques

| Technique | Why it matters |
|---|---|
| Typed IR validated with a runtime schema, with **verbatim evidence substrings** | Directly informs the evidence field on every EchoLogic transition |
| **Abstention semantics** — ambiguous/unsupported items produce explicit non-answers instead of invented values | Same principle as EchoLogic's `unsupported-guard` |
| Deterministic compilation + independent evaluation path | The "compile, don't generate" shape |
| Conservative flagged behaviour: refuse a concrete answer when the input depends on an unsupported rule | The simulator's closed set of non-answers |
| One-repair-pass policy and token/latency logging | Shared extraction operations |
| Formal check vocabulary (contradiction, gap, unreachable, redundancy) | Candidate later milestone: static audit of an extracted behavioral model (e.g. unreachable screens, contradictory guards) — not MVP |

### 2.3 Defects and lessons

1. A scoring bug in the independent reference evaluator (list-index vs rule-number comparison) was
   caught late; the report recommends unit tests for the reference evaluator.
   *EchoLogic:* tests for the oracle/verifier first, before it scores anything.
2. Model availability trap: `models.list` advertised `gemini-2.5-flash` but calling it returned
   HTTP 404; `gemini-4-neon` returned 429 on free-tier quota. *EchoLogic:* verify a pinned model
   with a real structured-output call; pin `gemini-3.8-flash` after verification.
3. Conservative flagged-policy behaviour trades coverage for safety — correct, but must be
   documented as product semantics rather than hidden.
4. Formal (Z3) methods are not part of the EchoLogic MVP: they add a second verification universe
   and are better deferred until the video pipeline is verified.

### 2.4 Provenance and eligibility

Same as E02: owner-authored, PyPI-only dependencies (`google-genai` Apache-2.0, `pydantic` MIT,
`z3-solver` MIT), no `LICENSE`, no Git history, created inside the window.

---

## 3. Recommendation

| Asset | Adopt into EchoLogic | How |
|---|---|---|
| E02 evidence-boundary protocol | **Yes** | Design rule and tests in EL-03 |
| E02 independent oracle + held-out + mutation method | **Yes** | Re-specified for the TypeScript lab in EL-02/EL-05/EL-06 |
| E02 expression DSL (with `len`, `matches`, `round2`) | **Yes** | Re-implemented from the grammar in EL-01 |
| E02 prompt structure (schema-first, evidence, unsupported) | **Yes, adapted** | Re-written in EL-03 with message-persistence and prompt-injection framing fixed |
| E02 Python code, recordings, fixtures, report numbers | **No** | Re-implement; re-author fixtures and recordings |
| E01 typed-IR validation and evidence-substring idea | **Yes** | In the schema and semantic checks (EL-01/EL-04) |
| E01 Z3 formal analysis | **Not in MVP** | Deferred; not on the critical path |
| E01/E02 per-app hardcoded structure | **No** | EchoLogic must be line-of-business neutral |

**Rule:** nothing from either directory is copied into `echologic`. EL-01 onward re-implements the
techniques in TypeScript with new fixtures, because (a) the two codebases are Python and the
product is one TypeScript application, (b) E02's own defects require schema changes anyway, and
(c) the submitted core must be new work built inside the window, clearly identifiable as such — a
clean re-implementation makes that unambiguous and only requires disclosing the in-window
experiments as exploration.

**Confirmed by the rules:** E01/E02 remain in-window exploration, not the submission; the utility
here is technique, not code.
