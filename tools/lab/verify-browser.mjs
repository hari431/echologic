import { deepStrictEqual } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startLabServer } from "./serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const APPS = ["shopping", "booking"];
const TIERS = ["recording", "heldout", "unseen", "boundary"];

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}

async function readShoppingSnapshot(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#app");
    const messageEl = document.querySelector('[data-testid="message"]');
    const cents = (id) => Number(document.querySelector(`[data-testid="${id}"]`).getAttribute("data-cents"));
    const value = (id) => document.querySelector(`[data-testid="${id}"]`).getAttribute("data-value");
    const message =
      messageEl && !messageEl.hidden
        ? { kind: messageEl.getAttribute("data-kind"), text: messageEl.textContent.trim() }
        : null;
    return {
      screen: root.getAttribute("data-screen"),
      message,
      summary: {
        subtotalCents: cents("summary-subtotal"),
        discountCents: cents("summary-discount"),
        shippingCents: cents("summary-shipping"),
        taxCents: cents("summary-tax"),
        totalCents: cents("summary-total"),
        itemCount: Number(value("summary-item-count")),
        distinctCount: Number(value("summary-distinct-count")),
        appliedCoupon: value("summary-applied-coupon") || null,
        delivery: value("summary-delivery"),
      },
    };
  });
}

async function readBookingSnapshot(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#app");
    const messageEl = document.querySelector('[data-testid="message"]');
    const cents = (id) => Number(document.querySelector(`[data-testid="${id}"]`).getAttribute("data-cents"));
    const value = (id) => document.querySelector(`[data-testid="${id}"]`).getAttribute("data-value");
    const message =
      messageEl && !messageEl.hidden
        ? { kind: messageEl.getAttribute("data-kind"), text: messageEl.textContent.trim() }
        : null;
    return {
      step: root.getAttribute("data-step"),
      message,
      summary: {
        service: value("summary-service") || null,
        serviceBaseCents: cents("summary-service-base"),
        addonsTotalCents: cents("summary-addons-total"),
        surchargeCents: cents("summary-surcharge"),
        discountCents: cents("summary-discount"),
        taxCents: cents("summary-tax"),
        totalCents: cents("summary-total"),
        addonCount: Number(value("summary-addon-count")),
        day: value("summary-day"),
        appliedPromo: value("summary-applied-promo") || null,
      },
    };
  });
}

async function performShoppingStep(page, step) {
  const testId = (id) => page.locator(`[data-testid="${id}"]`);
  switch (step.action) {
    case "reset":
      await testId("reset").click();
      break;
    case "increment":
      await testId(`increment-${step.product}`).click();
      break;
    case "decrement":
      await testId(`decrement-${step.product}`).click();
      break;
    case "setCouponInput":
      await testId("coupon-input").fill(step.value);
      break;
    case "applyCoupon":
      await testId("apply-coupon").click();
      break;
    case "removeCoupon":
      await testId("remove-coupon").click();
      break;
    case "setDelivery":
      await testId(`delivery-${step.method}`).check();
      break;
    case "setField":
      await testId(`field-${step.field}`).fill(step.value);
      break;
    case "toggleReturns":
      await testId("field-acceptsReturns").setChecked(step.value);
      break;
    case "placeOrder":
      await testId("place-order").click();
      break;
    default:
      throw new Error(`unsupported shopping action ${step.action}`);
  }
}

async function performBookingStep(page, step) {
  const testId = (id) => page.locator(`[data-testid="${id}"]`);
  switch (step.action) {
    case "reset":
      await testId("reset").click();
      break;
    case "selectService":
      await testId(`service-${step.service}`).check();
      break;
    case "toggleAddon":
      await testId(`addon-${step.addon}`).click();
      break;
    case "setDay":
      await testId(`day-${step.day}`).check();
      break;
    case "setPromoInput":
      await testId("promo-input").fill(step.value);
      break;
    case "applyPromo":
      await testId("apply-promo").click();
      break;
    case "removePromo":
      await testId("remove-promo").click();
      break;
    case "setField":
      await testId(`field-${step.field}`).fill(step.value);
      break;
    case "continue":
      await testId("continue").click();
      break;
    case "back":
      await testId("back").click();
      break;
    case "confirm":
      await testId("confirm").click();
      break;
    default:
      throw new Error(`unsupported booking action ${step.action}`);
  }
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null))));
}

const reportArgIndex = process.argv.indexOf("--report");
const reportPath = reportArgIndex >= 0 ? process.argv[reportArgIndex + 1] : null;

const running = await startLabServer({ port: 0 });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 960 } });
const page = await context.newPage();
page.setDefaultTimeout(5000);

const report = {
  schemaVersion: 1,
  fixtureSet: "el02-lab-v1",
  apps: {
    shopping: { scenarios: 0, steps: 0, passed: 0, failed: 0 },
    booking: { scenarios: 0, steps: 0, passed: 0, failed: 0 },
  },
  failures: [],
};

try {
  for (const app of APPS) {
    for (const tier of TIERS) {
      const scenarioFile = readJson(`fixtures/lab/scenarios/${app}.${tier}.json`);
      const expectedFile = readJson(`fixtures/lab/expected/${app}.${tier}.expected.json`);
      const expectedById = new Map(expectedFile.scenarios.map((entry) => [entry.id, entry]));
      for (const scenario of scenarioFile.scenarios) {
        const expected = expectedById.get(scenario.id);
        if (!expected) throw new Error(`no frozen outcome for ${scenario.id}`);
        report.apps[app].scenarios += 1;
        await page.goto(`${running.baseUrl}/${app}/`, { waitUntil: "load" });
        let scenarioFailed = false;
        for (const [index, step] of scenario.steps.entries()) {
          try {
            if (app === "shopping") await performShoppingStep(page, step);
            else await performBookingStep(page, step);
            await settle(page);
            const actual = app === "shopping" ? await readShoppingSnapshot(page) : await readBookingSnapshot(page);
            const wanted = expected.steps[index];
            report.apps[app].steps += 1;
            try {
              deepStrictEqual(actual, wanted);
              report.apps[app].passed += 1;
            } catch (error) {
              scenarioFailed = true;
              report.apps[app].failed += 1;
              report.failures.push({
                app,
                tier,
                scenarioId: scenario.id,
                stepIndex: index,
                action: step,
                expected: wanted,
                actual,
                message: error instanceof Error ? error.message : String(error),
              });
            }
          } catch (error) {
            scenarioFailed = true;
            report.apps[app].failed += 1;
            report.failures.push({
              app,
              tier,
              scenarioId: scenario.id,
              stepIndex: index,
              action: step,
              message: `browser action failed: ${error instanceof Error ? error.message : String(error)}`,
            });
            break;
          }
        }
        if (scenarioFailed) {
          report.failures.push({ app, tier, scenarioId: scenario.id, message: "scenario did not match" });
        }
      }
    }
  }
} finally {
  await browser.close();
  await running.close();
}

const totalScenarios = report.apps.shopping.scenarios + report.apps.booking.scenarios;
const totalSteps = report.apps.shopping.steps + report.apps.booking.steps;
const totalFailed = report.apps.shopping.failed + report.apps.booking.failed;
console.log(
  `Browser verification: ${totalScenarios} scenarios, ${totalSteps} steps, ${totalSteps - totalFailed} passed, ${totalFailed} failed.`,
);
console.log(
  `  shopping: ${report.apps.shopping.scenarios} scenarios / ${report.apps.shopping.steps} steps (${report.apps.shopping.failed} failed)`,
);
console.log(
  `  booking:  ${report.apps.booking.scenarios} scenarios / ${report.apps.booking.steps} steps (${report.apps.booking.failed} failed)`,
);
if (reportPath) {
  writeFileSync(resolve(process.cwd(), reportPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Report written to ${reportPath}`);
}
if (report.failures.length > 0) {
  console.error(JSON.stringify(report.failures.slice(0, 10), null, 2));
  process.exitCode = 1;
}
