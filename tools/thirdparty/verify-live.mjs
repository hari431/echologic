/**
 * EL-07 — live behaviour of the vendored third-party Tip Calculator.
 *
 * Serves thirdparty/ locally, drives the authored scenarios through Playwright and records or
 * compares the observable results (formatted tip, total, per-person amount, split state).
 * `--write` captures ground truth into fixtures/thirdparty/tip-calculator/expected.json;
 * `--check` verifies the live application still matches it. Scenario inputs and expected results
 * are never sent to Gemini.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deepStrictEqual } from "node:assert";
import { chromium } from "playwright";
import { startLabServer } from "../lab/serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const THIRD_PARTY_ROOT = resolve(ROOT, "thirdparty");
const SCENARIO_PATH = "fixtures/thirdparty/tip-calculator/scenarios.json";
const EXPECTED_PATH = "fixtures/thirdparty/tip-calculator/expected.json";

const args = process.argv.slice(2);
const write = args.includes("--write");
const check = args.includes("--check");

const scenarioFile = JSON.parse(readFileSync(resolve(ROOT, SCENARIO_PATH), "utf8"));

async function perform(page, step) {
  switch (step.action) {
    case "setBill":
      await page.fill("#bill", String(step.value));
      return;
    case "setTip":
      await page.fill("#tip", String(step.value));
      return;
    case "setPeople":
      await page.fill("#people", String(step.value));
      return;
    case "clickPreset":
      await page.click(`.presets button[data-tip="${step.value}"]`);
      return;
    case "clickSplit":
      await page.click("#split-toggle");
      return;
    case "clickPeoplePlus":
      await page.click("#people-plus");
      return;
    case "clickPeopleMinus":
      await page.click("#people-minus");
      return;
    case "clickTheme":
      await page.click("#theme-toggle");
      return;
    default:
      throw new Error(`unsupported third-party action ${step.action}`);
  }
}

async function snapshot(page) {
  return page.evaluate(() => {
    const moneyToCents = (text) => {
      const numeric = Number.parseFloat(String(text).replace(/[^0-9.-]/g, ""));
      return Number.isFinite(numeric) ? Math.round(numeric * 100) : null;
    };
    return {
      screen: "calculator",
      message: null,
      summary: {
        tipCents: moneyToCents(document.getElementById("tip-amount").textContent),
        totalCents: moneyToCents(document.getElementById("total").textContent),
        perPersonCents: document.getElementById("per-person-row").hidden
          ? null
          : moneyToCents(document.getElementById("per-person").textContent),
        people: Number.parseInt(document.getElementById("people").value, 10),
        tipPercent: Number.parseFloat(document.getElementById("tip").value),
        bill: Number.parseFloat(document.getElementById("bill").value),
        splitting: !document.getElementById("people-field").hidden,
      },
    };
  });
}

async function main() {
  const running = await startLabServer({ port: 0, root: THIRD_PARTY_ROOT });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.route("https://**", (route) => route.abort());
  try {
    const results = {};
    for (const tier of ["recording", "heldout", "boundary"]) {
      for (const scenario of scenarioFile.tiers[tier]) {
        await page.goto(`${running.baseUrl}/tip-calculator/`, { waitUntil: "load" });
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: "load" });
        const steps = [];
        for (const step of scenario.steps) {
          await perform(page, step);
          await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null))));
          steps.push(await snapshot(page));
        }
        results[scenario.id] = { tier, title: scenario.title, steps };
      }
    }
    const expected = { schemaVersion: 1, app: "tip-calculator", sourceCommit: scenarioFile.sourceCommit, scenarios: results };
    if (write) {
      mkdirSync(dirname(resolve(ROOT, EXPECTED_PATH)), { recursive: true });
      writeFileSync(resolve(ROOT, EXPECTED_PATH), `${JSON.stringify(expected, null, 2)}\n`, "utf8");
      console.log(`wrote ${EXPECTED_PATH}`);
    }
    if (check) {
      const frozen = JSON.parse(readFileSync(resolve(ROOT, EXPECTED_PATH), "utf8"));
      let failures = 0;
      let steps = 0;
      for (const [id, scenario] of Object.entries(results)) {
        const expectedSteps = frozen.scenarios[id]?.steps ?? [];
        for (const [index, actual] of scenario.steps.entries()) {
          steps += 1;
          try {
            deepStrictEqual(actual, expectedSteps[index]);
          } catch (error) {
            failures += 1;
            console.error(`FAIL ${id} step ${index}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
          }
        }
      }
      console.log(`third-party live verification: ${steps} steps, ${steps - failures} matched, ${failures} failed`);
      if (failures > 0) process.exitCode = 1;
    } else if (!write) {
      console.log(JSON.stringify(results, null, 2));
    }
  } finally {
    await context.close();
    await browser.close();
    await running.close();
  }
}

await main();
