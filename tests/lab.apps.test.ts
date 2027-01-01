import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";
import {
  bookingExpectedFileSchema,
  bookingScenarioFileSchema,
  shoppingExpectedFileSchema,
  shoppingScenarioFileSchema,
  type BookingScenarioFile,
  type BookingSnapshot,
  type LabTier,
  type ShoppingScenarioFile,
  type ShoppingSnapshot,
} from "../fixtures/lab/oracle/types.js";
import * as shoppingCore from "../public/lab/shopping/core.js";
import * as bookingCore from "../public/lab/booking/core.js";

const APPS = ["shopping", "booking"] as const;
const TIERS: LabTier[] = ["recording", "heldout", "unseen", "boundary"];

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8")) as unknown;
}

function load(app: (typeof APPS)[number], tier: LabTier) {
  if (app === "shopping") {
    return {
      scenarios: shoppingScenarioFileSchema.parse(readJson(`fixtures/lab/scenarios/shopping.${tier}.json`)),
      expected: shoppingExpectedFileSchema.parse(readJson(`fixtures/lab/expected/shopping.${tier}.expected.json`)),
    };
  }
  return {
    scenarios: bookingScenarioFileSchema.parse(readJson(`fixtures/lab/scenarios/booking.${tier}.json`)),
    expected: bookingExpectedFileSchema.parse(readJson(`fixtures/lab/expected/booking.${tier}.expected.json`)),
  };
}

function runShopping(scenario: ShoppingScenarioFile["scenarios"][number]): ShoppingSnapshot[] {
  let state = shoppingCore.createState();
  const snapshots: ShoppingSnapshot[] = [];
  for (const step of scenario.steps) {
    state = shoppingCore.applyAction(state, step as never);
    snapshots.push(shoppingCore.snapshot(state) as ShoppingSnapshot);
  }
  return snapshots;
}

function runBooking(scenario: BookingScenarioFile["scenarios"][number]): BookingSnapshot[] {
  let state = bookingCore.createState();
  const snapshots: BookingSnapshot[] = [];
  for (const step of scenario.steps) {
    state = bookingCore.applyAction(state, step as never);
    snapshots.push(bookingCore.snapshot(state) as BookingSnapshot);
  }
  return snapshots;
}

describe("demo application cores agree with frozen ground truth", () => {
  for (const app of APPS) {
    for (const tier of TIERS) {
      const { scenarios, expected } = load(app, tier);
      describe(`${app} ${tier}`, () => {
        for (const [index, scenario] of scenarios.scenarios.entries()) {
          const frozen = expected.scenarios[index] as { steps: ShoppingSnapshot[] | BookingSnapshot[] } | undefined;
          it(`${scenario.id} — ${scenario.title}`, () => {
            expect(frozen).toBeDefined();
            const snapshots = app === "shopping" ? runShopping(scenario as never) : runBooking(scenario as never);
            expect(snapshots).toEqual(frozen?.steps ?? []);
          });
        }
      });
    }
  }

  it("is pure: applying an action never mutates the previous state", () => {
    const initial = shoppingCore.createState();
    const before = JSON.stringify(initial);
    const next = shoppingCore.applyAction(initial, { action: "increment", product: "lamp" });
    expect(JSON.stringify(initial)).toBe(before);
    expect(next).not.toBe(initial);
    expect(next.cart.lamp).toBe(1);

    const bookingInitial = bookingCore.createState();
    const bookingBefore = JSON.stringify(bookingInitial);
    const bookingNext = bookingCore.applyAction(bookingInitial, { action: "selectService", service: "facial" });
    expect(JSON.stringify(bookingInitial)).toBe(bookingBefore);
    expect(bookingNext).not.toBe(bookingInitial);
    expect(bookingNext.service).toBe("facial");
  });

  it("resets every application to its initial state", () => {
    let shopping = shoppingCore.createState();
    shopping = shoppingCore.applyAction(shopping, { action: "increment", product: "clock" });
    shopping = shoppingCore.applyAction(shopping, { action: "setField", field: "fullName", value: "Maya" });
    const resetShopping = shoppingCore.applyAction(shopping, { action: "reset" });
    expect(resetShopping).toEqual(shoppingCore.createState());
    expect(shoppingCore.snapshot(resetShopping)).toEqual(shoppingCore.snapshot(shoppingCore.createState()));

    let booking = bookingCore.createState();
    booking = bookingCore.applyAction(booking, { action: "selectService", service: "deep-tissue" });
    booking = bookingCore.applyAction(booking, { action: "continue" });
    booking = bookingCore.applyAction(booking, { action: "toggleAddon", addon: "hotstones" });
    const resetBooking = bookingCore.applyAction(booking, { action: "reset" });
    expect(resetBooking).toEqual(bookingCore.createState());
    expect(bookingCore.snapshot(resetBooking)).toEqual(bookingCore.snapshot(bookingCore.createState()));
  });
});
