# EL-02 — Demo Applications and Ground Truth

**Status:** complete (2027-01-01). No Gemini call, no API key and no network at any point.
**Repository:** `C:\Muni\echologic` · branch `main` · baseline `86d0e89`
**Scope delivered:** two fresh deterministic browser applications, an independent ground-truth
oracle, 42 frozen scenarios (recording, held-out, unseen, boundary) and Playwright verification
of the live UI against the frozen outcomes.
**Out of scope and not started:** Gemini extraction (EL-03), automated video recording, the
Testing Laboratory UI (EL-08), mutation testing (EL-06) and deployment.

---

## 1. What exists now

| Path | Responsibility |
|---|---|
| `public/lab/index.html` | Lab landing page listing both applications |
| `public/lab/shopping/` | Shopper's Corner checkout: `core.js` (DOM-free), `main.js` (renderer), `index.html`, `styles.css`, `core.d.ts` |
| `public/lab/booking/` | Willow & Stone Studio booking wizard: same five-file layout |
| `fixtures/lab/oracle/` | Independent oracle: `money.ts`, `types.ts` (Zod contracts), `shopping-oracle.ts`, `booking-oracle.ts` |
| `fixtures/lab/scenarios/` | 8 scenario files: `<app>.<tier>.json` for recording, heldout, unseen and boundary |
| `fixtures/lab/expected/` | 8 frozen outcome files: `<app>.<tier>.expected.json` (benchmark answers) |
| `fixtures/lab/frozen.json` | Freeze manifest: counts and SHA-256 digests of scenarios, expected outcomes and oracle source |
| `fixtures/lab/recording-plan.json` | Recording-tier scenario ids only, renamed to neutral `application-a/b_recording_NN` labels |
| `tools/lab/serve.mjs` | Local static server for `public/lab` on `127.0.0.1` (no access to repository files) |
| `tools/lab/freeze.mts` | Regenerates expected outcomes from the oracle and rewrites the freeze manifest |
| `tools/lab/verify-browser.mjs` | Playwright driver: performs every scenario in the real browser and compares every step with frozen outcomes |
| `tools/lab/capture-screenshots.mjs` | Captures the four documentation screenshots |
| `docs/screenshots/el-02-*.png` | Screenshots of checkout, confirmation, booking options and booking review |
| `tests/lab.oracle.test.ts` | Inventory, oracle vs frozen outcomes, manifest digests, recording split, rounding, tag coverage |
| `tests/lab.apps.test.ts` | App cores vs frozen outcomes on every step, purity and reset |
| `tests/lab.isolation.test.ts` | Evidence isolation, deterministic scans, static-server boundary, dependency audit |
| `tests/compiler.findings.test.ts` | Pins the EL-01 behaviours tracked in `docs/COMPILER-HARDENING-FINDINGS.md` |

Both applications are plain HTML/CSS/JS with a DOM-free core module. The page layer only renders
the state machine; the verifier can therefore compare the core in Node and the same code through
the rendered DOM in Chromium. Neither application has a backend, storage, network, clock or
random source.

---

## 2. Application behaviour

### 2.1 Monetary semantics (both applications)

- Every amount is an **integer number of cents**; no binary floating-point arithmetic decides a cent.
- Percentages use integer arithmetic with **half-up rounding (ties away from zero)**:
  `roundHalfUp(numerator, denominator) = floor(n / d) + (remainder * 2 >= d ? 1 : 0)`.
  `percentOfCents(c, p) = roundHalfUp(c * p, 100)`; tax uses basis points:
  `roundHalfUp(taxable * 825, 10000)`.
- Tax is 8.25% of the amount stated per application; shipping is not taxed.
- Display formatting is `$` plus integer dollars and two-digit cents, generated from the cent value.
- Order of calculation is fixed and documented below for every application.

### 2.2 Shopping checkout — Shopper's Corner

**Catalog** (unit price):

| Product id | Name | Price |
|---|---|---|
| `lamp` | Aster Desk Lamp | $48.00 |
| `mug` | Kiln Ceramic Mug | $12.00 |
| `apron` | Field Linen Apron | $35.00 |
| `clock` | Oak Wall Clock | $75.00 |
| `tray` | Walnut Serving Tray | $50.00 |
| `planter` | Glazed Planter | $42.00 |

Cart quantities are `0–9` per product. A tenth increment is rejected with
`Maximum quantity for <product> is 9.` and leaves the cart unchanged.

**Coupons**

| Code | Rule | Discount |
|---|---|---|
| `WELCOME10` | Merchandise subtotal ≥ $50.00 | 10% of subtotal, capped at $20.00 |
| `FREESHIP` | Delivery (not pickup), subtotal ≥ $35.00 | Waives the shipping fee (standard or express) |
| `SAVE5` | At least two distinct products and subtotal ≥ $60.00 | $5.00 |

- Applying an empty code: `Enter a coupon code.`
- Unknown code: `That coupon code is not recognised.`
- Empty cart: `Add an item to your cart before applying a coupon.`
- `WELCOME10`: `WELCOME10 requires a merchandise subtotal of $50.00 or more.`
- `FREESHIP`: pickup first gives `FREESHIP applies to delivery orders only.`, then minimum gives
  `FREESHIP requires a merchandise subtotal of $35.00 or more.`
- `SAVE5`: distinct products first gives `SAVE5 requires at least two different products in your cart.`,
  then minimum gives `SAVE5 requires a merchandise subtotal of $60.00 or more.`
- Same code already applied: `Coupon <code> is already applied.`
- Success: `Coupon <code> applied.` Removal: `Coupon removed.`
- If a cart, quantity or delivery change makes an applied coupon ineligible, it is removed
  automatically with `Coupon <code> was removed because it no longer applies.`

**Delivery and shipping**

- `standard`: $6.95, free when **discounted merchandise** (subtotal minus coupon discount) is $75.00 or more.
- `express`: $14.95, free only with an eligible `FREESHIP` coupon.
- `pickup`: $0.00, and the delivery postcode is not required (the field is hidden).
- An empty cart has $0.00 shipping.

**Calculation order**

1. Merchandise subtotal = Σ(unit price × quantity).
2. Coupon eligibility and discount on merchandise only.
3. Discounted merchandise = subtotal − discount.
4. Shipping per the delivery method and threshold above.
5. Tax = half-up 8.25% of discounted merchandise.
6. Total = discounted merchandise + shipping + tax.

**Checkout validation** (fixed order on **Place order**):

1. Empty cart → `Your cart is empty.`
2. Blank full name → `Enter your full name.`
3. Email not matching `^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$` → `Enter a valid email address.`
4. Delivery with blank postcode → `Enter a delivery postcode.`
5. Delivery with postcode not matching `^\d{4,6}$` → `Enter a valid delivery postcode (4-6 digits).`
6. Returns policy unchecked → `Please accept the returns policy to place your order.`
7. Success → confirmation screen, message cleared.

**Message clearing:** typing in a field, toggling the returns checkbox, changing quantity or
changing delivery clears the current message unless the action triggers the automatic coupon
removal message. `Reset demo` restores the initial empty checkout state from any screen.

### 2.3 Appointment booking — Willow & Stone Studio

**Services**

| Service id | Name | Duration | Base price |
|---|---|---|---|
| `deep-tissue` | Deep Tissue Massage | 60 min | $95.00 |
| `express` | Express Massage | 30 min | $55.00 |
| `facial` | Radiance Facial | 45 min | $70.00 |

**Add-ons**

| Add-on id | Name | Price | Available with |
|---|---|---|---|
| `aromatherapy` | Aromatherapy Oils | $12.00 | all services |
| `hotstones` | Hot Stone Therapy | $18.00 | `deep-tissue` only |
| `scalp` | Scalp Renewal | $15.00 | `deep-tissue`, `facial` |

**Day preference** — `weekday` (default) or `saturday`. Saturday adds a **15% surcharge on the
service base only**, rounded half-up to the cent.

**Promo codes**

| Code | Rule | Discount |
|---|---|---|
| `WELCOME15` | Service base ≥ $60.00 | 15% of service base, capped at $12.00 |
| `STUDENT20` | Weekday and service base ≥ $60.00 | 20% of service base, capped at $15.00 |
| `ADDON5` | At least two add-ons selected | $5.00 |

- Empty code: `Enter a promo code.` Unknown code: `That promo code is not recognised.`
- `WELCOME15`: `WELCOME15 requires a service priced at $60.00 or more.`
- `STUDENT20`: weekday checked first → `STUDENT20 is only available on weekdays.`, then minimum →
  `STUDENT20 requires a service priced at $60.00 or more.`
- `ADDON5`: `ADDON5 requires at least two add-ons.`
- Already applied: `Promo <code> is already applied.` Success: `Promo <code> applied.`
  Removed: `Promo removed.`
- If a service, add-on or day change makes an applied promo ineligible, it is removed with
  `Promo <code> was removed because it no longer applies.`
- Changing service to one that cannot take a selected add-on removes that add-on with
  `<name> was removed because it is not available with <service>.` (plural `were` / `they are` for
  two or more). Selecting a service clears a stale message unless a promo is withdrawn.

**Calculation order**

1. Service base price.
2. Add-ons total.
3. Saturday surcharge = half-up 15% of service base (weekday: $0).
4. Pre-discount total = service + add-ons + surcharge.
5. Promo discount (service base only, capped as above; cannot exceed the pre-discount total by construction).
6. Taxable = pre-discount total − discount.
7. Tax = half-up 8.25% of taxable.
8. Total = taxable + tax.

**Wizard steps and navigation**

1. **Service** — choose one of three services; Continue without a service gives
   `Choose a service to continue.`
2. **Options** — add-ons (incompatible ones are disabled), day preference, promo code.
3. **Details** — full name, email, 10-digit phone, optional notes (≤ 120 characters).
4. **Review** — summary of every selection and customer input; Confirm booking.
5. **Confirmation** — fixed reference `WS-2041`, total due and a reset control.

Back navigation exists on Options, Details and Review and preserves every value. Details
validation order on Continue: name (`trim().length >= 2`), email pattern, phone `^\d{10}$`,
notes length. The first failure is shown and the step stays; correcting a field clears the
message; a successful Continue to Review clears it. Promo messages persist across add-on and day
toggles until the promo input is edited, another promo action occurs, or navigation clears the
message. `Reset demo` restores step 1 with all fields and add-ons cleared.

---

## 3. Scenario inventory and freeze

| App | recording | heldout | unseen | boundary | Total |
|---|---:|---:|---:|---:|---:|
| Shopping | 6 | 6 | 4 | 7 | **23** |
| Booking | 5 | 5 | 4 | 5 | **19** |
| **Total** | **11** | **11** | **8** | **12** | **42** |

- 35 scenarios are valid transactions (end on a confirmation screen); 7 are invalid transactions
  (validation errors, rejected coupons/promos, empty cart, maximum quantity, reset mid-flow).
- Each file has one tier only: `fixtures/lab/scenarios/<app>.<tier>.json`.
- Recording tier ids (`shop-rec-*`, `book-rec-*`) are the only entries in
  `fixtures/lab/recording-plan.json`, renamed to neutral `application-a_recording_NN` /
  `application-b_recording_NN` ids. Held-out, unseen and boundary scenario ids never appear in the
  plan, so they cannot be recorded or uploaded by mistake.
- Tags on scenarios record the behaviors covered: all three shopping coupons, shipping threshold,
  tax rounding, delivery/pickup, validation, empty cart, max quantity, reset, auto-removal and
  discount cap; both booking promo caps, Saturday surcharge, add-on compatibility, promo
  persistence, validation, back navigation and reset.
- **Frozen before extraction.** `fixtures/lab/frozen.json` records `frozenBeforeGeminiExtraction:
  true`, `extractionState.geminiIntegration: "not-started"`, counts and SHA-256 digests of every
  scenario file, expected file and oracle source file. `npm test` recomputes every digest and
  fails if a scenario, answer or oracle changes without re-freezing.
- Expected outcomes are produced by the independent oracle and frozen; the oracle source never
  imports or reads `public/lab`, `src/`, `tools/` or `tests/`.

---

## 4. Evidence isolation

The laboratory keeps four artefacts separate for the future Gemini pipeline:

| Artefact | Location | May reach Gemini? |
|---|---|---|
| Application source | `public/lab/**` | **No** |
| Ground-truth oracle | `fixtures/lab/oracle/**` | **No** |
| Scenario inputs and benchmark answers | `fixtures/lab/scenarios/**`, `fixtures/lab/expected/**`, `frozen.json` | **No** |
| Video evidence (future EL-03) | not yet produced | **Yes — video only, with a neutral label** |

Enforced mechanically by `tests/lab.isolation.test.ts`:

- `public/lab/**` contains no reference to `fixtures/`, the oracle, expected outcomes, scenarios,
  the recording plan, answer keys or Gemini, and imports only `./core.js`.
- `public/lab/**` contains no network, clock, randomness, timer, storage or crypto-random API.
- `fixtures/lab/oracle/**` imports neither application nor engine source and has no network or
  Gemini access.
- The static server serves only `public/lab`; path traversal and direct requests to expected files
  return non-200 statuses.
- `package.json` has only `zod` as a runtime dependency and no `@google/genai`.

When EL-03 adds extraction, only the uploaded video and its neutral label may cross the boundary;
the paths above must remain unreadable to the prompt builder.

---

## 5. Launch, verify and freeze

```bash
npm ci
npm run lab:serve          # http://127.0.0.1:4317/ (or pass -- --port 4320)
#   http://127.0.0.1:4317/shopping/
#   http://127.0.0.1:4317/booking/
npm run lab:verify         # Playwright drives all 42 scenarios (408 steps) in Chromium
npm run lab:screenshots    # rewrites docs/screenshots/el-02-*.png
npm run lab:freeze         # maintainers only: regenerate expected outcomes + frozen manifest
```

Both apps can also be embedded in a future Testing Laboratory page via
`http://127.0.0.1:<port>/shopping/` and `/booking/`; each has a `Reset demo` control and no
shared state with the other.

--- 

## 6. Validation evidence

- `npm run typecheck` (`tsc -p tsconfig.json`) — clean.
- `npm run build` (`tsc -p tsconfig.build.json`) — clean.
- `npm test` — **172 tests across 14 files**, all passing (111 EL-01 baseline tests preserved +
  61 new EL-02 tests).
- `npm run lab:verify` with Chromium — **42 scenarios, 408 steps, 408 passed, 0 failed**:
  - shopping: 23 scenarios / 185 steps / 0 failed
  - booking: 19 scenarios / 223 steps / 0 failed
- Playwright verification compares the rendered `data-screen`/`data-step`, visible message
  kind/text, summary cents, counts, coupon/promo state, delivery and day after every single action.
- Screenshots (captured through the live app):
  - `docs/screenshots/el-02-shopping-checkout.png`
  - `docs/screenshots/el-02-shopping-confirmation.png`
  - `docs/screenshots/el-02-booking-options.png`
  - `docs/screenshots/el-02-booking-review.png`

---

## 7. Known limitations and tracked findings

- **Playwright is not part of `npm test`.** The browser run is a separate `npm run lab:verify`
  command because it needs Chromium; the Node tests still verify the app cores against the same
  frozen outcomes on every step.
- **The apps are browser ES modules**, so they should be launched through `npm run lab:serve` (or
  another static server) rather than opened over `file://` where module loading is blocked.
- **No recordings exist yet.** EL-02 defines the recording scenarios and neutral labels; automated
  video recording is explicitly out of scope for this milestone.
- **Exact coupon/service thresholds that no catalog combination can reach** are represented by
  adjacent reachable values (for example booking's `WELCOME15` minimum $60.00 is tested with
  express at $55.00 vs facial at $70.00). These boundaries remain unobservable through the UI and
  are not claimed as exact-threshold confirmations.
- **EL-01 compiler findings are tracked, not fixed.** See
  [docs/COMPILER-HARDENING-FINDINGS.md](COMPILER-HARDENING-FINDINGS.md) for CH-01 (binary-double
  `round2`), CH-02 (non-finite arithmetic) and CH-03 (regex subset and limits). The demo apps
  deliberately use integer cents and explicit half-up rounding so they do not inherit CH-01.
- **Blockers:** none for EL-02. EL-03 (Gemini extraction) has not been started and requires a
  configured `GEMINI_API_KEY` in the host environment before it can run.

---

## 8. Handover

- Branch `main`; EL-01 engine files (`src/model`, `src/compiler`, `src/simulator`, `src/cli`) are
  untouched. All 111 baseline tests pass; only the dependency-allowlist assertion in
  `tests/purity.test.ts` was extended to include the task-mandated `playwright` and `tsx` dev
  dependencies, still asserting no Gemini SDK.
- EL-03 should use `fixtures/lab/recording-plan.json` for neutral recording ids and must never read
  `public/lab/**`, `fixtures/lab/oracle/**`, `fixtures/lab/scenarios/**` or
  `fixtures/lab/expected/**` into a Gemini prompt.
- EL-04/compiler hardening should start from `docs/COMPILER-HARDENING-FINDINGS.md`.
