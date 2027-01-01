/**
 * Captures documentation screenshots of the EchoLogic UI (EL-UI-01 redesign).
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

const SECTIONS = [
  { id: "home", label: "Home" },
  { id: "reconstruct", label: "Reconstruct" },
  { id: "explorer", label: "Behavior Explorer" },
  { id: "simulator", label: "Simulator" },
  { id: "verification", label: "Verification" },
  { id: "changes", label: "Change Detection" },
  { id: "laboratory", label: "Testing Laboratory" },
  { id: "demos", label: "Explore Demos" },
];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1366, height: 1024 }, deviceScaleFactor: 1 });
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

async function openSection(label) {
  await page.locator("aside.sidebar nav button.nav-item", { hasText: label }).first().click();
  await page.waitForTimeout(300);
}

try {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Behavioral library");

  for (const section of SECTIONS) {
    await openSection(section.label);
    if (section.id === "explorer") {
      await page.getByRole("tab", { name: "Graph", exact: true }).click();
      await page.waitForSelector("svg.graph");
    }
    if (section.id === "verification") await page.waitForSelector("text=Metrics by tier");
    if (section.id === "changes") await page.waitForSelector("text=Mutants detected");
    if (section.id === "laboratory") await page.waitForSelector("text=Diagnostics & budget");
    if (section.id === "demos") await page.waitForSelector("iframe.lab-frame");
    await capture(`el-ui-01-${section.id}.png`);
  }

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
