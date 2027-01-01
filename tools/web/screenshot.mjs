/**
 * Captures documentation screenshots of the EL-08 Testing Laboratory UI.
 * Usage: node tools/web/screenshot.mjs [baseUrl]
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
  await page.waitForTimeout(300);
}

try {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Behavioral models in the library");
  await capture("el-08-overview.png");

  await openTab("Record & Upload");
  await capture("el-08-record-upload.png");

  await openTab("Reconstructed Model");
  await page.waitForSelector("svg.graph");
  await capture("el-08-model-graph.png");
  await page.getByRole("button", { name: "Transitions & evidence", exact: true }).click();
  await page.waitForTimeout(200);
  await capture("el-08-model-transitions.png");

  await openTab("Execute & Simulate");
  await page.waitForSelector("button.action-btn");
  await page.locator("button.action-btn").first().click();
  await page.locator("button.action-btn").first().click();
  await page.getByRole("button", { name: "Run simulation", exact: true }).click();
  await page.waitForSelector("text=Predicted trace");
  await page.getByRole("button", { name: "Compare with frozen oracle", exact: true }).click();
  await page.waitForSelector("table.compare-table");
  await page.waitForTimeout(300);
  await capture("el-08-simulate.png");

  await openTab("Conformance");
  await page.waitForSelector("text=Metrics by tier");
  await capture("el-08-conformance.png");

  await openTab("Mutation Laboratory");
  await page.waitForSelector("text=Mutants detected");
  await capture("el-08-mutations.png");

  await openTab("Benchmark Results");
  await page.waitForSelector("text=Conformance summary");
  await capture("el-08-benchmark.png");

  await openTab("Demo Applications");
  await page.waitForSelector("iframe.lab-frame");
  await capture("el-08-demos.png");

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
