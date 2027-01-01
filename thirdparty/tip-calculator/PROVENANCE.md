# Third-party application provenance — Tip Calculator

- **Repository:** https://github.com/Hasalawa/tip-calculator
- **Pinned commit:** `9a7a9f3618e31eb8c490ab225c5c616e571fab5d`
- **License:** MIT (see `LICENSE` in this folder, © 2026 H.T.Kehan Hasalawa)
- **Files vendored:** `index.html` (single-file HTML + inline CSS + inline JavaScript), `LICENSE`
- **Modifications:** none — the application file is byte-for-byte the upstream file at the pinned
  commit. It references Google Fonts over HTTPS; when offline the browser falls back to system
  fonts and the calculations/validation are unaffected.
- **Why selected:** small (one static HTML file), deterministic arithmetic (bill × tip% and bill
  splitting), conditional UI (split mode with 2–50 people clamps, preset buttons, theme toggle),
  no backend or authentication, and a clear MIT licence with a LICENSE file in the repository.
- **Exclusion note:** the first candidate (`anka-oss/tip-calculator`) claimed MIT in its README but
  shipped no LICENSE file, so it was rejected in favour of this repository.
- **Isolation:** served locally from this folder only; no application source is sent to Gemini.
  Only recorded video and neutral labels are uploaded.

## Scenarios (authored before extraction)

`fixtures/thirdparty/tip-calculator/scenarios.json` contains recording, held-out and boundary
scenarios authored from the user-visible workflow (bill, tip percentage, presets, split toggle,
people steppers). They are not sent to Gemini. `fixtures/thirdparty/tip-calculator/expected.json`
records the observable behaviour of the live application (ground truth) for scoring.
