/**
 * Captures documentation screenshots of the live Gemini extracted model in the Testing Laboratory.
 * Usage: node tools/web/screenshot-live.mjs [baseUrl]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const baseUrl = process.argv[2] ?? "http://127.0.0.1:3117";
const outputDir = resolve(ROOT, "docs/screenshots");
mkdirSync(outputDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1360, height: 1100 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});

async function capture(name) {
  await page.screenshot({ path: resolve(outputDir, name), fullPage: true });
  console.log(`captured ${name}`);
}
async function openTab(label) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForTimeout(400);
}

try {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Behavioral models in the library");
  await capture("el-03-r02-library.png");

  await openTab("Reconstructed Model");
  await page.selectOption("#model-select", "tip-calculator-extracted");
  await page.waitForSelector("svg.graph");
  await page.waitForTimeout(400);
  await capture("el-03-r02-model-viewer.png");

  await openTab("Execute & Simulate");
  await page.selectOption("#sim-model-select", "tip-calculator-extracted");
  await page.waitForSelector("button.action-btn");
  await page.fill("#pending-value", "100");
  await page.getByRole("button", { name: "Bill amount", exact: true }).click();
  await page.getByRole("button", { name: "20%", exact: true }).click();
  await page.getByRole("button", { name: "Run simulation", exact: true }).click();
  await page.waitForSelector("text=Predicted trace");
  await page.waitForTimeout(400);
  await capture("el-03-r02-simulator.png");

  await openTab("Conformance");
  await page.selectOption("#report-select", "reports/tip-calculator.verify.json");
  await page.waitForSelector("text=Metrics by tier (tip-calculator)");
  await page.waitForTimeout(400);
  await capture("el-03-r02-conformance.png");

  await openTab("Mutation Laboratory");
  await page.waitForSelector("text=Mutants detected");
  await page.waitForTimeout(400);
  await capture("el-03-r02-mutations.png");

  if (errors.length > 0) {
    console.error("Browser console/page errors:");
    for (const error of errors) console.error(`  ${error}`);
    process.exitCode = 1;
  } else {
    console.log("no browser errors");
  }
} finally {
  await browser.close();
}
