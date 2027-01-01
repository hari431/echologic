/**
 * EL-03 live acceptance helper.
 *
 * Drives the running Next.js laboratory UI in Chromium: selects every planned recording for one
 * application, sets the neutral label, ticks the consent box, submits the upload and captures the
 * real `/api/extract` response. The extracted model and the response metadata are written to the
 * repository for offline EL-04/EL-05 use. It performs exactly one upload per invocation.
 *
 * Usage:
 *   node tools/web/live-extract.mjs --app shopping --label shopping-lab-v1 \
 *        --base http://127.0.0.1:3117 --out fixtures/extract/shopping.live.json \
 *        --report reports/live/shopping.extract.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
function valueOf(flag) {
  const index = args.indexOf(`--${flag}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const app = valueOf("app");
const label = valueOf("label") ?? `${app}-lab-v1`;
const baseUrl = valueOf("base") ?? "http://127.0.0.1:3117";
const outPath = valueOf("out") ?? `fixtures/extract/${app}.live.json`;
const reportPath = valueOf("report") ?? `reports/live/${app}.extract.json`;
if (app !== "shopping" && app !== "booking" && app !== "tip-calculator") {
  console.error("usage: node tools/web/live-extract.mjs --app <shopping|booking|tip-calculator> [--label l] [--base url] [--out path] [--report path]");
  process.exit(2);
}

const manifestPath = app === "tip-calculator" ? "fixtures/thirdparty/recordings.manifest.json" : "fixtures/lab/recordings.manifest.json";
const manifest = JSON.parse(readFileSync(resolve(ROOT, manifestPath), "utf8"));
const recordings = manifest.recordings.filter((entry) => entry.app === app);
if (recordings.length === 0) throw new Error(`no recordings for app ${app}`);
const files = recordings.map((entry) => resolve(ROOT, entry.file));
const recordingIds = recordings.map((entry) => entry.recordingId);
const durations = recordings.map((entry) => entry.durationMs);

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1320, height: 1100 } });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
try {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Record & Upload" }).click();
  await page.waitForSelector("#label");
  await page.fill("#label", label);
  await page.setInputFiles("#files", files);
  await page.check("#consent");

  const responsePromise = page.waitForResponse(
    (response) => response.url().endsWith("/api/extract") && response.request().method() === "POST",
    { timeout: 360_000 },
  );
  await page.click("button.primary[type=submit]");
  console.log(`submitted ${files.length} recordings for ${app}; waiting for the live Gemini response...`);
  const response = await responsePromise;
  const payload = await response.json();
  const elapsedMs = 0;
  console.log(`HTTP ${response.status()} status=${payload.status} attempts=${payload.attempts} repaired=${String(payload.repaired ?? false)}`);
  if (payload.usage !== undefined) {
    for (const entry of payload.usage) {
      console.log(
        `  ${entry.purpose} attempt=${entry.attempt} ok=${entry.ok} latencyMs=${entry.latencyMs} tokens=${entry.totalTokens ?? "?"}` +
          `${entry.errorCode === undefined ? "" : ` error=${entry.errorCode}`}`,
      );
    }
  }
  if (payload.diagnostics !== undefined && payload.diagnostics.length > 0) {
    console.log(`diagnostics: ${payload.diagnostics.length}`);
    for (const diagnostic of payload.diagnostics.slice(0, 10)) {
      console.log(`  ${diagnostic.severity ?? "error"} ${diagnostic.code ?? ""} at ${diagnostic.path}: ${diagnostic.message}`);
    }
  }

  const report = {
    schemaVersion: 1,
    app,
    neutralLabel: label,
    endpoint: `${baseUrl}/api/extract`,
    recordingIds,
    recordingDurationsMs: durations,
    httpStatus: response.status(),
    status: payload.status,
    code: payload.code,
    message: payload.message,
    attempts: payload.attempts,
    repaired: payload.repaired,
    compiledDigest: payload.compiledDigest,
    diagnostics: payload.diagnostics,
    usage: payload.usage,
    budget: payload.budget,
    modelWritten: false,
    // Deliberately no credential information of any kind.
  };

  mkdirSync(dirname(resolve(ROOT, reportPath)), { recursive: true });
  if (payload.status === "ok" && payload.model !== undefined) {
    writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(payload.model, null, 2)}\n`, "utf8");
    report.modelWritten = true;
    report.modelPath = outPath;
    console.log(`model written to ${outPath}`);
  }
  writeFileSync(resolve(ROOT, reportPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`report written to ${reportPath}`);
  await page.waitForTimeout(500);
} finally {
  await context.close();
  await browser.close();
}
