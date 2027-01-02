# EL-AUDIT-R01-CLOSE — Residual Audit Corrections

**Status: complete.** Residual corrections from EL-AUDIT-02 and the reconciliation in
[EL-AUDIT-02.md](EL-AUDIT-02.md) are implemented on top of the latest main after EL-03-R05.
No new Gemini requests, paid services, deployment, major UI changes or schema redesign were
performed.

## 1. Evidence caveats for historical Gemini evidence

`fixtures/provenance/historical-evidence-caveats.json` is a separate provenance registry describing
the pre-EL-AUDIT-R01 single-recording transport defect and the affected artifacts:

- `fixtures/thirdparty/tip-calculator/extracted.model.json` — 3 recordings listed, 1 attached.
- `fixtures/extract/shopping.live.json` — 6 recordings listed, 1 attached.
- `reports/tip-calculator.verify.json` and `reports/live/shopping.verify.json` — conformance caveats.
- `reports/tip-calculator.mutations.json` and `reports/mutations.shopping-live.json` — mutation caveats.
- `reports/benchmark-audit.json` — benchmark caveat.

The original model and report files keep their original schema, values and digests. The strict
behavioral-model schema is unchanged; the caveats are attached as separate provenance metadata.

`src/server/evidence-caveats.ts` loads the registry; `src/server/lab-library.ts` attaches an
`evidenceCaveat` to models, conformance reports and mutation reports. The UI surfaces the caveat in
Explorer, Simulator, Verification, Change Detection, Laboratory and Demos through
`EvidenceCaveatNote`. The Laboratory benchmark export includes the caveat on each conformance and
mutation entry and adds the recovered provenance legend.

## 2. Benchmark audit provenance

`tools/benchmark/audit.mjs` now labels `shopping-recovered-gemini` as `recovered-gemini`, includes
the defect metadata and attaches `evidenceCaveat` to historical model and mutation rows. The
committed `reports/benchmark-audit.json` was regenerated offline; all metric values are unchanged.

## 3. Shared recording limits and documentation

- `src/extract/shared-limits.ts` holds the shared maximum recordings, recording bytes and duration.
- `src/extract/limits.ts` consumes the shared values.
- `app/components/views/ReconstructView.tsx` uses the shared limits for copy and file selection
  instead of hardcoded numbers.
- `docs/EL-08-LABORATORY-UI.md` now states the correct limit (8).

## 4. Four distinct metrics

`app/lib/metrics.ts` exposes:

- Full-scenario accuracy = step-perfect scenarios ÷ scenarios.
- All-authored-step accuracy = step-perfect steps ÷ all authored steps.
- Compared-step accuracy = step-perfect steps ÷ compared steps.
- Comparison coverage = compared steps ÷ total steps.

Verification and Testing Laboratory render all four separately with their own denominators.

## 5. Screenshots documentation

`docs/SCREENSHOTS.md` documents that `docs/screenshots/` is locally generated and ignored by Git;
README and milestone docs reference that policy.

## 6. Multi-recording repair payload regression

`tests/extract.reliability.test.ts` adds a real-SDK-payload regression that forces a repair pass and
asserts that both the extract and repair requests contain all three video parts in order plus the
text prompt.

## 7. Preserved audit reconciliation and deferred milestones

The original EL-AUDIT-01 findings reconciliation and EL-AUDIT-02 residual findings are preserved in
[EL-AUDIT-02.md](EL-AUDIT-02.md). The following remain open/deferred:

- Dynamic model registry.
- Generic verification beyond the EL-02 lab applications.
- Simplified-schema and model-contract schema limitations.
- Deployment security (hosting, key management, rate limiting, production deployment).

## 8. Validation (offline)

| Check | Result |
|---|---|
| `npm test` | 24 files, **302 tests passed** |
| `npm run typecheck` | Pass |
| `npm run build` | Pass |
| `npm run web:build` | Pass |
| Browser verification (`node tools/web/verify-ui.mjs`) | **141/141 checks passed** |
| Gemini generation requests | 0 |

Historical raw artifacts and metric values were preserved; no paid service was used.
