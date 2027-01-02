# EL-AUDIT-R02 — Dynamic Model Registry

**Status: complete.** Implemented on the latest `main` after EL-AUDIT-R01-CLOSE. Extracting or
importing a new behavioral model no longer requires editing application source code. No Gemini
requests, budget changes, paid services, deployment, new inference providers or behavioral-schema
changes were made.

## 1. What changed

The hardcoded model list in `src/server/lab-library.ts` is gone. Models are now resolved by a
manifest-backed registry (`src/registry/model-registry.ts`) with two sources:

| Source | Location | Committed | Purpose |
|---|---|---|---|
| Reference catalog | `fixtures/models/catalog.json` + `fixtures/reference`, `fixtures/extract`, `fixtures/thirdparty` | Yes | Preserves the four existing models, labels and evidence caveats |
| Runtime store | `data/model-registry/` (`index.json`, `models/<id>.json`, `registry.lock`) | No (`data/` is gitignored) | Live Gemini extractions and offline imports |

The four existing models keep their identifiers, names, provenance, compiled digests and
evidence caveats:

- `reference-shopping` (synthetic reference)
- `reference-booking` (synthetic reference)
- `live-shopping-recovered` (deterministically recovered Gemini, digest `93fabcf0…68ef7`)
- `tip-calculator-extracted` (live Gemini)

## 2. Registration contract

`src/registry/model-registry.ts` exposes `ModelRegistry` (`list`, `find`, `register`).

- **Validation before persistence.** Every registration runs `compileModel` (strict Zod schema plus
  semantic checks and expression compilation). A model that fails is returned as
  `invalid-model` with its diagnostics and nothing is written.
- **Stable identifiers.** `import-<slug of source.modelId>-<first 12 hex of compiled digest>` for
  offline imports and `extraction-<slug>-<digest12>` for live extractions. The identifier is
  deterministic for a given model, passes `^[a-z][a-z0-9-]{2,80}$`, and never derives from a user
  filename.
- **Duplicates.** A compiled digest already present in the reference catalog or runtime store is
  rejected as `duplicate` with the `existingId`; no second artifact or index row is written.
- **Provenance.** Offline imports are stored with a new `offline-import` provenance kind,
  `extracted: false`, and the label "Offline import — user-supplied behavioral model JSON; not a
  Gemini extraction result". Compiled digests, source model digests, `modelId`, registration time,
  sanitised `importedFrom` name and extraction metadata (`requestId`, `neutralLabel`, recordings)
  are preserved in the index.
- **Path safety.** Store files must match `models/[a-z0-9._-]+\.json` and resolve inside the store
  directory. Model lookups validate the identifier pattern and only resolve entries present in the
  catalog or index, so `../` identifiers and manifest entries pointing outside the store are
  ignored and reported as invalid registry entries.
- **Corrupted artifacts.** A missing or unparsable artifact is reported in `registry.invalid` with a
  message instead of crashing the library. A corrupt `index.json` is reported as `manifestError`
  and registration refuses to overwrite it (`store-corrupt`).
- **Concurrent writers.** Registration takes an exclusive lock file (`registry.lock`, with stale
  lock reclamation for dead PIDs and a five-second timeout) before re-reading the index, then writes
  the artifact and index with temp-file + rename. A second writer either waits and succeeds
  serially or returns `conflict`; the index cannot be lost-updated.
- **Persistence.** The store is directory-backed and re-read on every request, so registered models
  survive application and process restarts.

## 3. Automatic extraction registration

`src/server/extraction-registration.ts` (`registerExtractedModel`) is called by
`app/api/extract/route.ts` only when the extraction result has `status: "ok"` and a model. It
registers the model as `live-gemini` in the default runtime store and adds a `registration` summary
to the extraction response (shown in Reconstruct). Failed, model-less or invalid results are never
registered. No Gemini call is made or required to test this path.

## 4. Offline import API and UI

- `POST /api/models/import` accepts a behavioral-model JSON object (optionally wrapped as
  `{ model, name?, importedFrom? }`). It returns `registered`, `duplicate`, `invalid-model`
  (HTTP 422 with diagnostics), or `conflict` / `store-corrupt`.
- `GET /api/library` now also returns `registry: { storeDir, builtinCount, userCount, invalid,
  manifestError }`; `models` includes every valid registered model.
- **Behavior Explorer** has an "Import a behavioral model (offline)" panel with loading, success,
  duplicate, invalid-model and invalid-registry-entry states. Selecting an invalid or non-compiling
  model shows an unsupported state with its diagnostics instead of a graph.
- **Simulator** immediately lists registered models and runs them; models without oracle evidence
  show an explicit "Unsupported verification — no independent scenario evidence" state.
- **Verification** shows a "Model verification availability" table distinguishing models with frozen
  oracle scenarios (shopping, booking) from models with no scenario evidence yet.
- **Home** counts include a separate "offline import" badge when such models exist, and provenance
  sentences/badges distinguish offline imports from Gemini output and synthetic references.

## 5. Offline synthetic acceptance demonstration

`fixtures/import-samples/parcel-postage.model.json` is a hand-authored, unfamiliar synthetic
application ("Parcel Postage Estimator": weight, zone and express inputs that compute
`baseCents`, `expressFeeCents` and `totalCents`). It is clearly labelled as a synthetic offline
import sample, not a Gemini extraction result.

Validation performed in a real browser against a production build of the app (port 3199, offline):

1. Behavior Explorer → Import model JSON with the sample file → registered as
   `import-synthetic-parcel-postage-v1-7030b0cbc7f8`.
2. The model appears immediately in the Behavior Explorer model selector with the
   "Offline import — not Gemini" badge, graph and screens (`Parcel details`, `Postage quote`).
3. Simulator → Weight (kg) = 4, then Calculate postage → predicted trace shows the confirmation
   message "Postage calculated." and `totalCents = 1120` (4 × 250 + 1 × 120).
4. `POST /api/models/import` with invalid JSON-shaped input → HTTP 422, `invalid-model`, 12
   diagnostics; importing the same valid model again → `duplicate` with the same `existingId`.
5. The Next server was stopped and restarted; the library still reported 5 models and
   `userCount: 1`, and the simulation produced the same trace after restart.
6. The runtime store directory was removed after validation so the repository and test baseline
   remain clean (the file `data/` is gitignored and was never committed).

No application-specific runtime code was modified to support this model.

## 6. Validation (offline)

| Check | Result |
|---|---|
| `npm test` | 25 files, **316 tests passed** (302 existing + 11 registry + 3 UI regression) |
| `npm run typecheck` | Pass |
| `npm run build` | Pass |
| `npm run web:build` | Pass (new `/api/models/import` route built) |
| Browser validation (Playwright, production build) | Import, explore, simulate, invalid/duplicate handling, unsupported-verification state, persistence across restart — all passed |
| Gemini requests | 0 |

## 7. Known limitations and deferred work

- Imported models are registered and simulatable, but generic verification against independent
  scenario evidence is deferred to EL-AUDIT-R03 (currently only the EL-02 lab apps have frozen
  oracle scenarios).
- There is no delete or rename UI for user models; removing a store entry is a manual file operation
  in the gitignored `data/model-registry` directory.
- The automatic Gemini-extraction registration path is verified by unit tests against
  `registerExtractedModel`; no live extraction was performed (zero Gemini requests permitted).
- The runtime store is local to one machine; multi-user tenancy and hosting are out of scope.
