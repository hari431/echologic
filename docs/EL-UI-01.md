# EL-UI-01 — Product UI Transformation

**Status: complete (2027-01-01).** The existing Next.js/React application was adapted in place to
the provided visual direction. EchoLogic is now branded **“Software Behavior Intelligence”** with a
modern responsive sidebar, centralized design tokens, reusable components and the eight
product sections: Home, Reconstruct, Behavior Explorer, Simulator, Verification, Change Detection,
Testing Laboratory and Explore Demos. All existing functional capabilities (live Gemini
extraction, compiler, simulator, verification harness, mutation engine and every API route) were
preserved unchanged in behaviour. **Zero Gemini generation requests were made for this milestone.**

## 1. What changed

| Area | Change |
|---|---|
| Branding | `app/layout.tsx` title/description and the in-app shell now read *EchoLogic — Software Behavior Intelligence*. “Testing Laboratory” is no longer used as the product brand; it is one section under **Resources**. |
| Navigation | Responsive sidebar with the eight required sections, two groups (Workspace / Resources), active state, `aria-current`, a mobile drawer with backdrop and a sticky mobile bar. URL hash sync keeps deep links (`#explorer`, `#changes`, …) working and back/forward safe. |
| Design tokens | `app/globals.css` centralizes color, spacing, radius, shadow and typography tokens: violet `#5948df`, blue `#1769b5`, teal `#087e72`, amber `#9b5b0a`, hero gradient `#24205c → #41368b`, confirmation/refutation/unexplored/unsupported ledger colors. |
| Reusable components | `app/components/ui.tsx` (Card, SectionHead, Badge, SourceBadge, Chip, Button, MetricCard, ProgressBar, EvidenceLegend, LoadingState, EmptyState, ErrorState, UnsupportedState, WarningNote), `Icon.tsx` (inline SVG icon set + waveform logomark), `Sidebar.tsx`, `ModelSelect.tsx`, `GraphView.tsx`. |
| Views | Eight view components under `app/components/views/`, one per sidebar section, replacing the previous flat tab implementation. Shared API types live in `app/lib/types.ts`, navigation metadata in `app/lib/navigation.ts`, client helpers in `app/lib/client.ts`. |
| Homepage | Capability-focused: hero with pipeline stages (Video → Gemini → Logic → Verify), capability cards for Reconstruct / Behavior Explorer / Simulator / Verification plus Change Detection and Explore Demos, and a live library snapshot that counts models and reports directly from `/api/library`. No benchmark headline numbers, no hardcoded metrics. |
| Behavioral graph | Interactive graph improvements: hover and selection states, animated transition flow (disabled under reduced motion), per-screen accent colors, initial-screen marker, zoom controls (80–160%), self-loop and curved edge arrows with counts, keyboard-operable nodes, and a focused detail panel listing incoming/outgoing transitions with action, guard, message and evidence context. |
| Diagnostics & budget | Request-level diagnostics, per-request usage statements, the generation budget meter and model/prompt metadata moved into **Testing Laboratory → Diagnostics & budget**. Reconstruct still shows the necessary upload warnings (missing Gemini key, exhausted budget, consent and file limits) and a compact diagnostic count that links to the laboratory. |
| States | Every data surface has explicit loading, empty, error and unsupported states (`LoadingState`, `EmptyState`, `ErrorState`, `UnsupportedState`) — e.g. unparseable/compiling models report “did not compile”, models without oracle scenarios report the unsupported reason instead of an empty comparison. |

## 2. Navigation mapping

| Section | Previous tab | Surface |
|---|---|---|
| Home | Overview | Capability home, pipeline, live library snapshot, evidence legend |
| Reconstruct | Record & Upload | Consent-gated upload → live Gemini extraction, upload warnings, result summary |
| Behavior Explorer | Reconstructed Model | Model selector + evidence badge, interactive graph, screens/actions/variables/transitions/JSON |
| Simulator | Execute & Simulate | Action palette, deterministic trace, predicted-vs-observed oracle comparison |
| Verification | Conformance | Tier metrics with denominators, ledger, refutations, report export |
| Change Detection | Mutation Laboratory | Three mutation reports with evidence labels, runnable synthetic suite, per-mutant inspection |
| Testing Laboratory | Benchmark Results | Conformance + mutation summaries, third-party status, diagnostics & budget, combined export |
| Explore Demos | Demo Applications | Embedded lab apps, model provenance panel distinguishing live/synthetic |

## 3. Data reconciliation (no fabricated results)

The earlier UI mixed evidence labels and omitted the recovered shopping extraction. This milestone
fixes the source (`src/server/lab-library.ts`) and the presentation:

- **Recovered shopping model restored to the library.** `listModels()` now returns four models:
  `reference-shopping` (synthetic), `reference-booking` (synthetic), `live-shopping-recovered`
  (live Gemini extraction recovered offline from preserved request #12, compiled digest
  `93fabcf0…`) and `tip-calculator-extracted` (live Gemini). The library count therefore reconciles
  to 2 synthetic + 2 live Gemini instead of silently dropping the recovered model.
- **Incorrect “3/6 synthetic” label fixed.** `loadReports().mutations` is now a list of labelled
  entries rather than a single conflated report: `reports/mutations.verify.json` is the **synthetic
  reference** demo suite (**16/16**, runnable from the UI), while
  `reports/tip-calculator.mutations.json` (**3/6**, live Gemini) and
  `reports/mutations.shopping-live.json` (**0/8**, live Gemini recovered shopping) are reported
  separately with their own evidence badges. The old “Mutation detection (synthetic model) 3/6”
  card is gone.
- **Live conformance restored.** `reports/live/shopping.verify.json` (live, 9/185 step-perfect)
  and `reports/tip-calculator.verify.json` (live, 10/25) are listed alongside the two synthetic
  reference reports (173/185 and 193/218) with denominators and evidence badges.
- **Third-party status corrected.** The laboratory no longer claims the live tip extraction is
  blocked; it reports the successful extraction plus the EL-03-R04 revised-recording attempt that
  the provider rejected with HTTP 503.

## 4. Functional integrity

- Backend untouched: Gemini client, extraction pipeline, durable budget, compiler, simulator,
  verification harness, mutation runner, `/api/*` routes and `/lab/*` static apps are unmodified
  except for the library/report aggregation in `src/server/lab-library.ts`.
- No new dependencies, no AI provider changes, no paid services, no deployment.
- Zero Gemini generation requests: all verification used committed fixtures/reports and local
  APIs only; the generation usage ledger was not incremented (14 records before and after).
- No hardcoded metrics: every number is read from API responses; the UI regression suite asserts
  that view sources contain no literal `16/16`, `3/6`, `0/8` or accuracy strings.

## 5. Validation

| Check | Result |
|---|---|
| `npm test` | **291 tests pass** (24 files): all **266 baseline tests preserved** plus 25 new UI regression tests (`tests/ui.library.test.ts`, `tests/ui.regression.test.tsx`). |
| `npm run typecheck` | Pass (`tsconfig.json` core + tests and `tsconfig.ui.json` for the React views and UI test). |
| `npm run build` | Pass (strict TypeScript build to `dist/`). |
| `npm run web:build` | Pass (Next.js 16 production build, webpack). |
| Browser verification | `node tools/web/verify-ui.mjs` — **108/108 checks** passed against the production server: all eight sections at desktop (1366×1024), tablet (834×1112) and mobile (390×844), no horizontal overflow, no console/page errors, and end-to-end workflows: graph node focus + zoom, transitions filter, raw JSON, simulator run + oracle comparison, recovered live model badge, verification report switch, change-detection report switch (16/16, 3/6, 0/8 labelled correctly), laboratory diagnostics, reconstruct warnings/empty state, embedded demo app (HTTP 200) and the library API. |
| Lifecycle controls | `node tools/ops/selftest.mjs` lifecycle self-test and a managed `start`/`status`/`stop` cycle on port 3118 against the rebuilt production bundle. |
| Screenshots | Desktop, tablet and mobile captures for every section under the locally generated, git-ignored `docs/screenshots/el-ui-01-*.png` (24 layout shots plus `el-ui-01-simulator-workflow.png`; see [SCREENSHOTS.md](SCREENSHOTS.md)). |

### Screenshot index

| Section | Desktop | Tablet | Mobile |
|---|---|---|---|
| Home | `el-ui-01-home.png` | `el-ui-01-home-tablet.png` | `el-ui-01-home-mobile.png` |
| Reconstruct | `el-ui-01-reconstruct.png` | `el-ui-01-reconstruct-tablet.png` | `el-ui-01-reconstruct-mobile.png` |
| Behavior Explorer | `el-ui-01-explorer.png` | `el-ui-01-explorer-tablet.png` | `el-ui-01-explorer-mobile.png` |
| Simulator | `el-ui-01-simulator.png` | `el-ui-01-simulator-tablet.png` | `el-ui-01-simulator-mobile.png` |
| Verification | `el-ui-01-verification.png` | `el-ui-01-verification-tablet.png` | `el-ui-01-verification-mobile.png` |
| Change Detection | `el-ui-01-changes.png` | `el-ui-01-changes-tablet.png` | `el-ui-01-changes-mobile.png` |
| Testing Laboratory | `el-ui-01-laboratory.png` | `el-ui-01-laboratory-tablet.png` | `el-ui-01-laboratory-mobile.png` |
| Explore Demos | `el-ui-01-demos.png` | `el-ui-01-demos-tablet.png` | `el-ui-01-demos-mobile.png` |

## 6. Limitations

- No live Gemini upload was executed in this milestone (zero generation requests by requirement);
  the existing 14-record budget ledger is unchanged and exhausted, so the Reconstruct screen shows
  the budget warning on this machine. Upload failure/loading states are preserved from EL-03/EL-08.
- Oracle scenario comparison remains available only for the two EL-02 lab applications; other
  models show the explicit unsupported state.
- Mutation runs still spawn Playwright locally and are exposed only for the synthetic reference
  demo suite (the live reports are committed read-only evidence).
- Icons are inline SVG components rather than a licensed icon font; no external network assets are
  loaded. No deployment was performed (EL-09).
