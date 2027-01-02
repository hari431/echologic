# EL-AUDIT-R03 — Generic Verification

**Status: complete.** Implemented after EL-AUDIT-R02 on `main`. The verification harness no longer
contains application-specific assumptions: scenario/expected-state contracts are validated, all
alignment rules live in declarative profiles, and a profile-driven engine verifies any registered
model from independently imported scenario evidence. Zero Gemini requests, no budget changes, no
paid services, no deployment, no new providers, no schema expansion and no UI redesign.

## 1. Validated contracts (`src/verify/contracts.ts`)

- **Scenario step** — `action` (an action key, or a model action identifier when no alias exists),
  optional `actionId` (direct model action identifier), optional `label` (visible label), optional
  `params` (arbitrary typed parameter map of string/number/boolean) and optional `value`. Legacy
  top-level scalar fields (the frozen EL-02 files) are merged into `params` by
  `normalizeScenarioStep`, so the frozen scenario files are unchanged.
- **Expected state** — declares a screen state (`screen`, or the legacy `step` alias), a message
  (`{ kind?, text } | null`), arbitrary `variables` and `derived` expected values, and the legacy
  `summary` oracle fields. Any number of declared values can be compared per step.
- **Profile** — declarative alignment rules: `stepKeys` templates (`"{action}:{product}"`,
  `"{action}"`…), `actionAliases` (including `{value}` interpolation such as `"{value}%"`),
  `screenTitles`, `comparisons` (named model value, or unique-name include/exclude matching, exact
  or cents comparison) and `valueBinding` (parameter name, numeric-string coercion, whether values
  are dropped on non-value actions).
- **Evidence bundle** — `{ schemaVersion: 1, profile, scenarios: {recording, heldout, unseen,
  boundary}, expected: {...} }`. `parseScenarioEvidenceBundle` validates structure, normalizes
  steps, rejects duplicate scenario ids, rejects non-scalar parameters and rejects empty bundles.

## 2. Generic engine (`src/verify/generic.ts`)

`verifyWithProfile` and `compareScenarioWithProfile` contain **no application-specific branches**:
they resolve steps through the profile (`actionId` → direct model action; profile aliases; visible
`label`; direct action identifier fallback), map model screens to profile states, run the
deterministic simulator, compare screen state, message text, profile value comparisons and any
declared `variables` / `derived` values, and keep explicit outcomes:

- `alignment.missing` (unresolved step, incompatible script) and `alignment.ambiguous` (candidate
  lists, never guessed);
- `nonAnswers` from the simulator (`unmodelled`, `unsupported-guard`, …), never counted as matched;
- `alignment.valueMappingMissing` / `valueMappingAmbiguous`;
- `steps` vs `comparedSteps` so not-compared steps remain visible in coverage metrics.

The report structure and canonical digest are unchanged (schemaVersion, tiers, overall, ledger,
predictedBranches, alignment, refutations, optional report extras), so all accuracy and coverage
metrics are calculated from actual verification artifacts.

## 3. Declarative profiles (`fixtures/verify/profiles/`)

- `shopping.json` and `booking.json` — step-key templates plus the existing action aliases, screen
  titles and unique-name value comparison from `fixtures/verify/alignment.json`.
- `tip-calculator.json` — visible-label aliases, `calculator` screen mapping, four named
  comparisons (`tipCents`, `totalCents` derived; `bill`, `tipPercent` variables) and numeric-string
  coercion.
- `fixtures/verify/alignment.json`, `fixtures/lab/**` and `fixtures/thirdparty/**` are untouched.

`src/verify/harness.ts` is now a thin adapter: the legacy `verifyModel`/`compareScenario` API maps
its input into the generic contracts and the app's profile file. `src/cli/verify.ts` and
`tools/thirdparty/verify-model.mjs` call the generic engine directly.

### Reproducibility evidence

| App | Result |
|---|---|
| shopping (`reports/reference-shopping.verify.json`) | Generic engine reproduces the committed `reportDigest` and all metrics exactly |
| tip-calculator (`reports/tip-calculator.verify.json`) | Migrated `tools/thirdparty/verify-model.mjs` reproduces the committed `reportDigest`, metrics, alignment and refutations exactly |
| booking | Generic engine reproduces the pre-R03 `HEAD` harness output exactly (`reportDigest 0c3dbf47…`, 223/223 compared steps, 198 step-perfect, 14 perfect scenarios) |

**Pre-existing historical difference, not introduced by R03:** the committed
`reports/reference-booking.verify.json` was generated before the EL-03-R04 first-step alignment fix
and records 218 compared / 193 step-perfect. The harness at pre-R03 `HEAD` already produced the
223 / 198 figures that the generic engine reproduces. No committed artifact or expectation was
modified to change any score.

## 4. Independent scenario evidence for registered models

- `src/verify/evidence-store.ts` persists one validated bundle per registered model in the
  gitignored `data/verification-evidence/<modelId>.json` (env override
  `ECHOLOGIC_EVIDENCE_STORE`), with safe model-id validation, atomic writes, corrupt-artifact
  reporting and summaries.
- `GET /api/verify/scenarios` lists evidence summaries or reports whether a model has evidence.
- `POST /api/verify/scenarios` accepts `{ modelId, bundle }` or `{ modelId, useStoredEvidence }`,
  validates the model and the bundle, persists it, and runs a **fresh** verification against the
  registered model. It returns the report, compiled digest, evidence profile/digest and execution
  time. `GET /api/library` includes `verificationEvidence` summaries.
- **Verification UI** adds a "Generic scenario verification" card: model selector, stored-evidence
  state ("Run fresh verification"), JSON bundle import with loading / empty / invalid-evidence /
  unsupported-model states, and a result panel that shows the four accuracy/coverage metrics from
  the fresh report, tier table, ledger counts and digests. It is clearly badged
  "Fresh executable verification — executed <time> — not a committed historical report", while the
  committed conformance reports above are badged "Historical evidence — committed report on disk".
- The separate frozen EL-02 `alignment.json` route (`/api/scenario`) and lab oracles remain in
  place and are not used by the generic path.

## 5. Offline synthetic acceptance demonstration

`fixtures/import-samples/parcel-postage.scenarios.json` is a hand-authored evidence bundle for the
unfamiliar synthetic parcel-postage model imported in EL-AUDIT-R02 (profile `parcel-postage`, 4
scenarios across recording/heldout/boundary, 9 steps, expected screens, messages, variables and
derived values). It is clearly an offline synthetic test, not Gemini output.

Browser validation against a production build:

1. Imported `fixtures/import-samples/parcel-postage.model.json` through Behavior Explorer
   (`import-synthetic-parcel-postage-v1-7030b0cbc7f8`, offline import provenance).
2. Verification → selected the model → empty state shown ("No scenario evidence for this model yet").
3. Imported the scenario evidence bundle → **fresh executable verification**: full-scenario accuracy
   4 / 4 (100.0%), all-authored-step accuracy 9 / 9 (100.0%), compared-step accuracy 9 / 9
   (100.0%), comparison coverage 9 / 9 (100.0%); 0 refutations; 5 confirmed, 0 refuted,
   1 unexplored, 0 unsupported. Provenance is displayed as "Offline import — not Gemini".
4. Reloaded the page: stored evidence offered "Run fresh verification", producing the same report.
5. Invalid evidence bundles → HTTP 422 `invalid-evidence` with validation issues; the model was not
   flagged as verified.
6. Stopped and restarted the Next server: model, evidence and fresh verification still worked
   (`POST /api/verify/scenarios` with `useStoredEvidence` returned the same overall metrics).
7. Removed `data/model-registry` and `data/verification-evidence` after validation (both gitignored;
   never committed).

No application-specific runtime code was modified to register, simulate or verify this application.

## 6. Validation (offline)

| Check | Result |
|---|---|
| `npm test` | 26 files, **330 tests passed** (302 EL baseline + 316 at R02 + 13 generic verification + 1 UI regression) |
| `npm run typecheck` | Pass |
| `npm run build` | Pass |
| `npm run web:build` | Pass (new `/api/verify/scenarios` route built) |
| Browser validation (Playwright, production build) | Fresh verification, metrics, provenance, empty/invalid/unsupported states, reload and restart persistence — all passed |
| Reproducibility | shopping and tip report digests equal committed artifacts; booking matches pre-R03 HEAD harness (historical committed report preserved, see §3) |
| Gemini requests | 0 |

## 7. Known limitations and deferred work

- One evidence bundle per model: re-importing replaces the stored bundle (no version history).
- Evidence bundles are imported as JSON files; there is no in-UI scenario editor.
- The legacy `verify` CLI still selects profiles by the two lab app names; models with imported
  scenario evidence are verified through the API/UI or by reusing the generic engine directly.
- The frozen EL-02 oracle route and mutation lab retain their existing app-scoped inputs; mutation
  verification continues to go through the legacy adapter into the generic engine.
- No deployment or hosting work (EL-09) was performed.
