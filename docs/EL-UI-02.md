# EL-UI-02 — Minor UI Corrections

**Status: complete (2027-01-01), baseline `1aacf67`.** A focused correction pass over the EL-UI-01
product shell. The design, navigation and backend functionality are unchanged; this milestone
fixes evidence semantics and metric presentation, and polishes typography and tables across the
eight sections. **Zero Gemini generation requests were made** — the append-only usage ledger is
unchanged at 14 records.

## 1. What changed

### Provenance is now three distinct categories

`src/server/lab-library.ts` exposes a third provenance kind, and every badge, label, count and
sentence in the UI reads it:

| Provenance (`kind`) | Badge | Models | Reports |
|---|---|---|---|
| `synthetic-reference` | violet · beaker · “Synthetic reference — not Gemini” | Shopper's Corner, Willow & Stone reference models | reference shopping/booking conformance; synthetic mutation suite (16/16) |
| `live-gemini` | teal · spark · “Live Gemini extraction” | Tip Calculator live extraction | tip-calculator conformance; tip-calculator mutation report (3/6) |
| `recovered-gemini` | blue · reset · “Deterministically recovered Gemini” | Shopper's Corner recovered model (`93fabcf0…`) | recovered shopping conformance (9/185); recovered shopping mutation report (0/8) |

- `ModelEntry.sourceKind`, `ConformanceEntry.kind` and `MutationEntry.kind` are typed as
  `ProvenanceKind`; `SourceBadge` selects the badge from the kind, with a tooltip explaining the
  recovered-Gemini path (preserved request #12 payload normalized offline by the allowed alias and
  escape rules; no new generation call).
- The Home library snapshot, Testing Laboratory counters and the Demos provenance panel now show
  synthetic / live / recovered counts separately, and the evidence legend explains all three plus
  blocked/partial.
- Explorer and Simulator show the provenance sentence for the selected model instead of a binary
  live/synthetic toggle.

### Full-scenario accuracy, all-authored-step accuracy, compared-step accuracy and comparison coverage

`app/lib/metrics.ts` derives four separate metrics from the actual report fields
(`stepPerfectScenarios`, `stepPerfect`, `comparedSteps`, `steps`, `scenarios`) — no metric is
computed from anything else:

- **Full-scenario accuracy** = scenarios whose compared steps are all step-perfect ÷ scenarios.
- **All-authored-step accuracy** = step-perfect steps ÷ all authored steps in the report.
- **Compared-step accuracy** = step-perfect steps ÷ compared steps.
- **Comparison coverage** = compared steps ÷ total steps.

Verification shows the four as separate cards (with progress bars and their definitions), per tier
and in the overall row, plus a "not compared" chip. Testing Laboratory's conformance summary shows
the same four columns for every report. Values rendered from the committed reports:

| Report | Provenance | Coverage | All-authored-step accuracy | Compared-step accuracy | Full-scenario accuracy |
|---|---|---|---|---|---|
| `reports/reference-shopping.verify.json` | synthetic reference | 185 / 185 (100.0%) | 173 / 185 (93.5%) | 173 / 185 (93.5%) | 21 / 23 (91.3%) |
| `reports/reference-booking.verify.json` | synthetic reference | 218 / 223 (97.8%) | 193 / 223 (86.5%) | 193 / 218 (88.5%) | 13 / 19 (68.4%) |
| `reports/live/shopping.verify.json` | recovered Gemini | 23 / 185 (12.4%) | 9 / 185 (4.9%) | 9 / 23 (39.1%) | 0 / 23 (0.0%) |
| `reports/tip-calculator.verify.json` | live Gemini | 25 / 34 (73.5%) | 10 / 34 (29.4%) | 10 / 25 (40.0%) | 0 / 10 (0.0%) |

### Historical mutation evidence vs executable verification

- Change Detection labels the selected report either **“Executable verification — runnable in this
  session”** (the synthetic reference demo suite) or **“Historical evidence — committed report,
  read only”** (live and recovered Gemini reports), and explains the difference in a visible note.
  Only the runnable suite shows selection and run controls; run reports are marked “Fresh run —
  executable verification in this session”.
- Testing Laboratory’s mutation summary marks every committed report with a “Historical evidence —
  committed report” badge and a note stating that executable verification in this session comes
  from running the synthetic mutant suite and from simulator-vs-oracle comparison.
- Report labels were tightened (“historical evidence”, “rerunnable in this session”) without
  changing any result value.

### Diagnostics stay in Testing Laboratory

Reconstruct shows only the upload-level warnings (missing Gemini key, exhausted budget, consent,
file limits) and a compact “N extraction diagnostics recorded” notice that links to Testing
Laboratory → Diagnostics & budget, where the request-level diagnostic list, usage table, budget
meter and model/prompt metadata live. Severity breakdowns are no longer duplicated in Reconstruct.

### Typography, spacing, tables and responsive consistency

- Table cells wrap on word boundaries instead of breaking words mid-letter (`shopping` no longer
  renders as `shoppin g`); metric tables use a compact cell size with non-wrapping tier labels.
- Verification and Laboratory metric tables keep headers on one line and scroll horizontally inside
  their card rather than overflowing the page.
- No horizontal overflow on any section at 1366, 834 and 390 px (verified in the browser suite).

## 2. Validation

| Check | Result |
|---|---|
| `npm test` | **292 tests pass** (24 files): all **291 EL-UI-01 baseline tests preserved**, plus one new report-metrics regression test (`tests/ui.library.test.ts`) and expanded UI regression assertions (provenance badges, separated metrics, historical vs executable states). |
| `npm run typecheck` | Pass (core + UI tsconfig). |
| `npm run build` | Pass. |
| `npm run web:build` | Pass. |
| Browser verification | `node tools/web/verify-ui.mjs` — **134/134 checks** passed: eight sections at desktop/tablet/mobile with no horizontal overflow and no console errors; homepage actions (hero primary/secondary, capability cards, Change Detection card); graph focus + zoom, transitions filter, raw JSON; simulator trace, oracle comparison and all three provenance badges; verification metrics (21/23, 173/185, 185/185; recovered 0/23, 9/23, 23/185; tip 10/25, 25/34) and badges; change-detection report switching with historical/executable labels; laboratory historical evidence + separated metrics; reconstruct warnings/empty state; demo iframe; library API provenance. |
| Zero Gemini requests | `data/extraction-usage.jsonl` remains at 14 records. |
| Screenshots | Updated desktop/tablet/mobile captures for all eight sections and a new `el-ui-01-verification-metrics.png` under the locally generated, git-ignored `docs/screenshots/` directory (see [SCREENSHOTS.md](SCREENSHOTS.md)). |

## 3. Limitations

- No live Gemini upload was run (budget 14/14 used); Reconstruct reports the exhausted budget
  warning. All changes are presentation and client-side derivation over committed data.
- Fresh mutation runs remain limited to the synthetic reference demo suite (the API and runner are
  unchanged); live/recovered mutation reports are committed historical evidence.
- Oracle comparison remains limited to the two EL-02 lab apps; other models show the explicit
  unsupported state.
- No deployment; no new dependencies.
