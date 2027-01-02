# EL-08 — Unified Testing Laboratory UI

**Status: complete (offline-verified, and live-verified with the actual extracted tip-calculator
model).** The existing Next.js application at `app/` is now a single Testing Laboratory that
drives the whole EchoLogic pipeline: recording upload and live extraction, model inspection,
deterministic simulation, side-by-side conformance, mutation laboratory, benchmarks and the demo
applications. The actual Gemini-extracted model is labelled "Live Gemini extraction", clearly
separate from the synthetic reference models, and is selectable in the model viewer and simulator.
Shopping/booking uploads during EL-03-R02 failed at Gemini capacity/validation; screenshots and
results are recorded in [EL-03-R02-LIVE-EXTRACTION.md](EL-03-R02-LIVE-EXTRACTION.md).

## 1. Navigation and features

| Tab | What it does |
|---|---|
| **Overview** | EchoLogic identity and tagline, six-step workflow cards, live counters (models, frozen scenarios scored, mutation detection, Gemini budget), proof checklist and evidence-label legend. |
| **Record & Upload** | Consent-gated multi-file upload (webm/mp4, up to 8), neutral label, duration probing, live extraction via `POST /api/extract`, loading/empty/failure/quota states, diagnostics with paths, usage table, budget meter and raw/exportable model JSON. |
| **Reconstructed Model** | Model library selector with an explicit source badge (Live Gemini vs synthetic reference), interactive SVG state-transition graph (click a screen to highlight/filter transitions), screens, actions, variables, derived calculations, transitions with guards/effects/messages and per-transition evidence timestamps, plus raw JSON and model export. |
| **Execute & Simulate** | Action palette from the model, editable action script, deterministic simulation through `POST /api/simulate` with per-step screen, message and derived values, final state and digests. A second panel compares predicted vs observed step-by-step against a frozen oracle scenario through `POST /api/scenario` (shopping and booking). |
| **Conformance** | Report selector, per-tier metric table with explicit numerators/denominators (screen, message, values, step-perfect steps and scenarios), overall row, confirmed/refuted/unexplored/unsupported ledger, refutations table, digests and report export. |
| **Mutation Laboratory** | Committed mutation report summary (16/16 synthetic reference), per-mutant selection checkboxes, fresh execution of selected mutants via `POST /api/mutations/run` (runs `tools/lab/mutate.mjs --only …`), per-mutant agreement details, live-run errors and run-report export. |
| **Benchmark Results** | Consolidated conformance and mutation summaries with denominators and digests, third-party validation status (PARTIAL, with the recorded blocker), Gemini budget usage and combined JSON export. |
| **Demo Applications** | Embedded, same-origin sandboxed lab apps (shopping and booking) with open-in-new-tab links. Demo links now target `/lab/<app>/index.html` so relative assets resolve correctly. |

Branding: EchoLogic wordmark, waveform logomark, tagline "See how software behaves — reconstructed
from a recording, simulated deterministically, verified against the truth", and a consistent
light, accessible visual system with focus outlines, keyboard-operable tabs/buttons and labelled
controls.

## 2. Evidence labels (never blurred)

- **Live Gemini extraction** (green): model came from a real generation call; accuracy claims
  apply only to these. Currently none exist because the generation budget was exhausted.
- **Synthetic reference — not Gemini** (indigo): hand-built offline reference models used to
  validate the harness and mutation lab. All current conformance/mutation numbers are of this
  kind and are labelled as such everywhere they appear.
- **Blocked / partial** (amber): reported when upstream failed; the UI never substitutes a cached
  or synthetic model for a live extraction.

## 3. API routes

| Route | Method | Purpose |
|---|---|---|
| `/api/extract` | POST | Existing consent-gated upload → live Gemini extraction → compile. |
| `/api/status` | GET | Budget, usage and key-configured flag. |
| `/api/library` | GET | Models (with compiled digests and diagnostics), conformance/mutation reports, demo apps and the immutable scenario catalog. |
| `/api/simulate` | POST | Compile + simulate an action script for a library model; returns trace, final state and digests or a located script error. |
| `/api/scenario` | POST | Run one frozen scenario against a model and return predicted-vs-observed steps with alignment counts. |
| `/api/mutations/run` | POST | Run selected mutants (IDs validated) in a temporary copy via the existing mutation runner, returning the fresh report; output is written to gitignored `reports/live/mutations-run.json`. |
| `/lab/*` | GET/HEAD | Existing static lab demo apps and assets. |

## 4. Verification performed

- `npm run typecheck` — pass.
- `npm test` — 18 files / 230 tests pass at EL-08 (19 files / 250 tests after EL-03-R01).
- `npm run build` and `npm run demo` — pass.
- `npm run lab:verify` — 42 scenarios / 408 steps passed against the live demo apps.
- `npm run web:build` — Next.js production build succeeds (webpack, `tsconfig.next.json`).
- API smoke tests: library returned both models + reports + scenario catalog; `/api/simulate`
  executed an action; `/api/scenario` produced aligned predicted-vs-observed steps for
  `shop-rec-01`; `/api/mutations/run` with `SH-01` returned detected.
- Browser capture (`npm run web:screenshot`): all eight tabs render with no console or page
  errors; screenshots are locally generated, git-ignored captures under `docs/screenshots/el-08-*.png` (see [SCREENSHOTS.md](SCREENSHOTS.md)) (overview, record-upload, model-graph,
  model-transitions, simulate, conformance, mutations, benchmark, demos).

## 5. Limitations

- A cold upload → live extraction → verification walkthrough in the UI is still blocked by the
  exhausted Gemini generation budget (8/8) and the upstream 503/400 errors; EL-03 and EL-07 record
  the exact ledger. The UI's failure states were exercised earlier in EL-03.
- Scenario comparison is available only for the two lab apps because only they have frozen
  oracle scenarios.
- Mutation runs spawn Playwright on the local machine and take seconds to minutes; they show a
  progress state and a 240-second timeout.
- The server is device-local; no public deployment (EL-09).
- No new dependencies were added: the UI uses the existing Next.js/React/Zod stack.
