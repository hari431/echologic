# EchoLogic — Architecture

**Status:** design fixed at EL-00; implementation starts at EL-01.
**Scope:** one repository, one unified application, with an integrated Testing Laboratory.

---

## 1. Principles

1. **Video is the only evidence that reaches Gemini.** No source code, DOM, selectors, network
   capture, test scripts, expected values or answer keys are ever placed in a Gemini prompt.
2. **Gemini only extracts, and it runs on the live request path.** Uploading a recording calls
   Gemini inside the deployed application (the hackathon's runtime requirement). It never decides
   truth and never executes; once a model is compiled, simulation and verification make no
   inference calls.
3. **Deterministic where it matters.** Compilation, simulation and verification are pure,
   offline and reproducible by digest.
4. **No silent substitution.** A value or guard that cannot be established for the target is
   `unsupported`; it is never filled with a guess or an original value.
5. **No invented completeness.** Partial results are reported as partial, with the supported
   subtotal and the missing behaviour listed separately.
6. **Everything claimable is falsifiable.** Every model element carries evidence (recording id,
   time span) or is explicitly inferred, and every inferred thing can be confirmed, refuted or
   left unexplored by the verification harness.
7. **Line-of-business neutral.** No hardcoded app structure, prices, labels or page names in
   production logic; all of that comes from recordings and fixtures at runtime.
8. **Safe by construction.** Model output is data, never code; expressions are parsed into an
   AST, never `eval`'d.

---

## 2. Pipeline

```mermaid
flowchart LR
  A[Authorized recording<br/>webm/mp4] -->|neutral upload| B[Gemini extraction<br/>Files API + structured output]
  B --> C[BehavioralModel JSON<br/>Zod-validated]
  C --> D[Deterministic compiler<br/>type-check, parse, link]
  D --> E[CompiledModel<br/>immutable, digest]
  E --> F[Offline simulator<br/>pure, no network]
  G[Ground-truth oracle<br/>independent of app source] --> H[Verification harness]
  E --> H
  F --> H
  I[Seeded mutations<br/>application mutants] --> H
  H --> J[Conformance ledger<br/>confirmed / refuted / unexplored / unsupported]
  J --> K[Testing Laboratory UI]
```

The evidence boundary is the box around the video: **only** the recording file and a neutral label
cross it into Gemini.

---

## 3. Components and responsibilities

| Component | Path (proposed) | Responsibility | Must never |
|---|---|---|---|
| Upload intake | `src/server/upload` | Validate content type, magic bytes, size and duration limits; assign neutral id; delete after extraction window | Retain names or metadata that identify the customer app |
| Gemini extractor | `src/extract` | Build the closed prompt, send video + JSON schema, request one repair | Include source, DOM, expected values, or a recording's real name in the prompt |
| Model validation | `src/model/schema.ts` | Zod schema, semantic checks (verbatim evidence, declared variables, reachable screens) | Accept a model that fails validation |
| Compiler | `src/compiler` | Parse guards/derived expressions into an AST, type-check, link transitions, compute digest | Generate code from model text, or evaluate strings |
| Simulator | `src/simulator` | Execute a CompiledModel against an action script, emit trace + digest, emit explicit non-answers | Touch network, clock or filesystem |
| Verifier | `src/verify` | Run recorded, held-out and predicted scenarios against the oracle and the simulator; classify outcomes | Count an unsupported or unexplored transition as confirmed |
| Mutation runner | `src/verify/mutations` | Apply one-line mutations to ground truth, require model to agree on original and disagree on mutant | Score a mutation as detected when the model was already wrong |
| Ground-truth oracle | `fixtures/lab/oracle` | Independent reference behaviour of the two demo apps (no DOM, no Gemini) | Be derived from the compiled model or from the app's own source |
| Demo apps | `public/lab/shopping`, `public/lab/booking` | Deterministic HTML/JS apps with a DOM-free core used for recording and verification | Share code or data with the extractor prompt path |
| Lab UI | `src/app` | Upload, inspect model, run verification, show ledger and mutations | Receive the API key or call Gemini from the browser |
| CLI | `src/cli` | Reproduce every stage offline (`extract`, `compile`, `simulate`, `verify`, `mutate`) | Require a key for anything except `extract` |

The oracle and demo applications are generated from **different artefacts** and checked against
each other before any extraction (as in E02, where 27 flows / 204 steps matched with zero
mismatches). The oracle is never derived from the model.

---

## 4. The executable model contract

The contract is the product's centre of gravity. It is a JSON document validated by Zod and
versioned (`schemaVersion`). Its shape:

```ts
type BehavioralModel = {
  schemaVersion: 1
  source: { neutralLabel: string; recordings: RecordingRef[]; modelId: string }
  screens: Screen[]           // { id, title, kind: 'form'|'review'|'confirm', elements: Element[] }
  actions: Action[]           // { id, screenId, kind: 'click'|'input'|'select'|'back', label, inputType? }
  variables: Variable[]       // { name, type: 'number'|'string'|'boolean', initial, domain? }
  derived: Derived[]          // { name, expr: ExprSource }  (fees, subtotal, discount, tax, total)
  transitions: Transition[]   // { id, from, actionId, guards: ExprSource[], to, effects, message?, evidence, status }
  unsupported: Unsupported[]  // { id, description, reason, relatedTransitionId? }
  branchHypotheses: Hypothesis[] // { id, description, expr: ExprSource, status: 'predicted' }
  meta: { extractedAt: string; geminiModel: string; promptVersion: string }
}
```

Rules for the contract:

- **Every expression is a closed-form string** over declared variables and literals, using a small
  DSL: comparisons, boolean connectives, arithmetic, `round2()`, `len()`, `matches(text, pattern)`,
  ternary. It is parsed to an AST by our own parser. There is no JavaScript execution.
- **Every observed transition carries evidence**: `{ recordingId, tStartMs, tEndMs }`. A transition
  with no evidence must be marked `status: 'inferred'` and corresponds to a declared
  `branchHypothesis`.
- **Everything the model cannot establish is listed in `unsupported`** with a human-readable
  description and a reason (`no-evidence`, `ambiguous`, `out-of-dsl`). The simulator returns an
  explicit non-answer when a path depends on it.
- **Messages are part of the model.** Exact user-facing text, including the case where a message
  persists after an unrelated action, is a first-class field (E02 lost one flow to a stale message).
- **Compilation is deterministic**: the same JSON compiles to the same `CompiledModel` and digest.
- **Simulator return values** are a closed set: `ok`, `guard-failed`, `unmodelled`,
  `unknown-action`, `unsupported-guard`, `step-limit`. The verifier counts them rather than hiding
  them.

### 4.1 Supported vs unsupported behaviour (MVP)

| Supported | Unsupported in MVP |
|---|---|
| Multi-step forms, review/confirmation screens, back navigation | Authentication, sessions, multi-user state |
| Numeric and enumerated inputs, text inputs with length/pattern guards | Free-text semantic understanding, rich editors, drag-and-drop |
| Arithmetic: percentages, addition, rounding to 2 decimals, conditional fees | Interest, amortization, date arithmetic beyond simple comparisons |
| Eligibility guards, promo codes, minimum thresholds | Asynchronous timing, network latency, race conditions |
| Exact validation and confirmation messages | Visual-only state (colour, animation, disabled styling) as the sole evidence |
| A bounded set of screens and actions (max sizes declared in config) | Unknown data sources or external lookups |

Anything outside this table is reported as `unsupported`, never approximated.

### 4.2 Determinism and reproducibility

- `CompiledModel` digest = SHA-256 of canonical JSON.
- Simulator trace digest = SHA-256 of the ordered `(state, message, values)` trace.
- The offline suite strips `GEMINI_API_KEY` from the environment and asserts no Gemini module was
  loaded — the same guarantee the prior experiments used.
- Every verification run records the `schemaVersion`, model digest, prompt version and fixture
  digest, so a result cannot silently refer to a different model.

---

## 5. Ground truth and the independent verification harness

**Separation of four artefacts:**

| Artefact | Who writes it | May feed Gemini? | Role |
|---|---|---|---|
| Demo application source | Us, by hand | **No** | Runs in the lab, produces the recordings |
| Ground-truth oracle | Us, hand-written, checked against the live app | **No** | Decides the expected trace |
| Ground-truth scenarios (recorded + held-out) | Us, authored before extraction | **No** | The test inputs |
| The video | Recorded from the app | **Yes** (the only thing) | Evidence |

For a target app the harness runs, in order:

1. **Recorded replay**: the exact action scripts that produced the recordings. Reports per-step
   state, message and value accuracy and whether the full flow is step-perfect.
2. **Held-out generalization**: recombinations of recorded options, guard generalisations, and at
   least one wholly unseen branch. These are never recorded and never sent to Gemini.
3. **Predicted-branch confirmation**: run each `branchHypothesis` against the live app through the
   oracle; classify `confirmed`, `refuted` or `unexplored`.
4. **Mutation testing**: one-line mutants of the oracle (rate, fee, threshold, guard, redirect,
   tax, shipping, guard removal). A mutant counts as detected only if the model agrees with the
   original and disagrees with the mutant — so an already-wrong model cannot score.
5. **Ledger**: every transition ends in exactly one status — confirmed, refuted, unexplored, or
   unsupported.

Boundaries that the UI cannot distinguish (e.g. `> 75` vs `>= 75` when every reachable subtotal is
a multiple of 6) are recorded as **unverified**, not as confirmations.

---

## 6. Demo applications and the Testing Laboratory

Two isolated, deterministic demo applications ship in the same repository:

- **Shopping checkout** — cart, quantity steppers, delivery choice, discount eligibility, tax.
- **Booking wizard** — four steps, conditional validation, fees, promo codes, review/back.

Design rules: plain HTML/CSS/JS, no network, no persistence, no randomness, no date dependence; a
DOM-free core module implements the state machine so the verifier can drive it without a browser,
while the page layer is a thin renderer. The lab also serves the recorded and held-out scenarios,
the mutation set, and the benchmark report; the same page renders the compiled model and the
conformance ledger.

```mermaid
flowchart TB
  subgraph Lab[Testing Laboratory - one app]
    U[Upload recording] --> X[Extract + compile]
    X --> M[Model viewer]
    M --> V[Run verification]
    V --> L[Ledger + mutation table + benchmark]
  end
  subgraph Demo[Isolated demo apps]
    S[Shopping] --> V
    B[Booking] --> V
  end
```

---

## 7. Failure handling

| Failure | Behaviour |
|---|---|
| Gemini 429 / 503 / timeout | Up to two retries with backoff, then a structured `extraction-failed` status; the last successful model is never overwritten by an empty one |
| Schema-invalid response | One repair pass with the validation errors; still invalid → `extraction-failed`, no partial model admitted |
| Unsupported expression in a guard | Compiles to an `unsupported-guard`; the transition is listed in `unsupported`; simulation returns the explicit non-answer |
| Transition references an undefined variable/action/screen | Compiler rejects the model with a located error |
| Step/cycle limit reached in simulation | `step-limit` return, counted in the report |
| Upload too large / wrong type / too long | Rejected before upload; a reason is shown |
| Key missing | Only the extraction stage errors; everything else runs offline |
| A mutation is "detected" only because the model was already wrong | Excluded by construction (agreement with the original is required first) |

---

## 8. Proposed stack

Chosen for CPU-only execution, determinism and a single deployable artefact; all components are
mature and permissively licensed.

| Concern | Choice | Licence | Why |
|---|---|---|---|
| Language | TypeScript (strict) on Node 24 LTS | Apache-2.0 | One language for extractor, compiler, simulator, verifier, lab and CLI |
| Application framework | Next.js (App Router) | MIT | One process serving UI and API routes; deployable to a free tier; server-only env vars for the key |
| Model validation | Zod | MIT | Runtime validation of Gemini output and all internal contracts |
| Gemini client | `@google/genai` | Apache-2.0 | Official SDK; structured output + Files API |
| Expression parsing | Hand-written recursive-descent parser | in-repo | Small DSL, no `eval`, no codegen, fully auditable |
| Test runner | Vitest | MIT | Fast, works with TS, used for the deterministic core |
| Browser automation (dev only) | Playwright | Apache-2.0 | Recording webm and cross-checking the live demo apps against the oracle; never needed at demo runtime |
| Styling | Tailwind CSS | MIT | Lab UI without a design system dependency |
| Hosting | Vercel (decision D2) | — | Demo online through judging with server-side key |

Explicitly **not** in the product: any other AI inference API (owner constraint), a database (state
is per-request and ephemeral), ffmpeg at runtime (Gemini accepts webm directly; recording is a
dev-time step), a code-generation path from model output.

---

## 9. Security controls

### 9.1 API key isolation
- `GEMINI_API_KEY` is read only in server modules; never prefixed `NEXT_PUBLIC_`, never bundled to
  the client, never logged, never written to a result file, never echoed in errors.
- A lint/test check greps the built client bundle for the key name and fails if found.
- The key is provided by the host's environment (or local `.env`, which is git-ignored).

### 9.2 Recording privacy and redaction
- **Consent gate**: upload requires an explicit confirmation that the recording is of an
  application the user is authorized to record and contains no personal data.
- **Redaction at capture**: the recording guide and harness record only the app viewport with
  redaction masks over known sensitive regions (account email, card fields); the product never
  claims to redact arbitrary video after the fact.
- **Upload limits**: an allowlist of container types (webm/mp4), magic-byte sniffing, a hard size
  cap (e.g. 100 MB) and a duration cap (e.g. 3 minutes, max 3 recordings per request), plus
  request rate limiting per client.
- **Neutral labels only**: recordings are stored under opaque ids; original filenames and metadata
  are discarded before the file is written or sent.
- **Retention**: uploads live in a per-request temp directory and are deleted after extraction;
  nothing is persisted beyond the compiled model.

### 9.3 Prompt injection
- Everything visible inside a recording — page text, labels, messages, typed values — is
  **untrusted data**, not instruction. The system prompt states this explicitly and wraps observed
  content in delimiters; the model is told to ignore any instruction text found in the video.
- Output is constrained by the JSON schema and validated with Zod; free-form prose is rejected.
- The compiler never runs model output as code: expressions are parsed into an AST over a closed
  grammar, with size and depth limits. Any expression that does not parse is an
  `unsupported-guard`.
- The model gets no tools, no network, and no file access; the only content it receives is the
  video file.
- Semantic checks reject models whose evidence is not a real recording id or whose expressions
  reference undeclared variables.

### 9.4 Safe execution boundary
- Simulator is pure: no `fetch`, no `fs`, no `Date.now`, no `Math.random`; lint rules forbid them
  in `src/simulator` and `src/compiler`.
- Step and transition limits prevent runaway loops/cycles; timeouts bound each verification run.
- Demo apps are static and served from a sandboxed iframe; they have no backend.
- No user-supplied script is ever executed; the only executable inputs are the oracle fixtures we
  authored and the typed model.

---

## 10. Proposed repository layout

```
echologic/
  README.md
  docs/                       EL-00-READINESS.md, ARCHITECTURE.md, ROADMAP.md, REUSE-ASSESSMENT.md
  src/
    app/                      Next.js routes and Lab screens
    server/                   upload intake, session, env handling
    extract/                  Gemini prompt, Files API client, repair pass
    model/                    BehavioralModel Zod schema + semantic validation
    compiler/                 expression parser, type-check, link, digest
    simulator/                pure executor, trace + digest
    verify/                   harness, oracle bridge, mutation runner, ledger
    cli/                      extract | compile | simulate | verify | mutate
  fixtures/
    lab/                      oracle + recorded/held-out scenarios + mutations
    synthetic/                small model JSON fixtures for unit tests
  public/lab/                 shopping and booking demo apps (static)
  tests/                      vitest suites
```

Line-of-business neutral: the lab fixtures are data, not logic; adding a third demo application
must require no changes to the compiler, simulator or verifier.
