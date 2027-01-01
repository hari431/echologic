/**
 * Captures documentation screenshots of the EL-03 Testing Laboratory UI.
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
const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 1 });
const page = await context.newPage();
try {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.screenshot({ path: resolve(outputDir, "el-03-extraction-ui.png"), fullPage: true });
  console.log("captured el-03-extraction-ui.png");
} finally {
  await browser.close();
}
