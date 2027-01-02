/**
 * EL-UI-01 browser verification: validates all eight redesigned navigation sections,
 * existing workflows and desktop / tablet / mobile layouts, and captures screenshots.
 * Usage: node tools/web/verify-ui.mjs [baseUrl]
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
  { id: "home", label: "Home", heading: "Discover software behavior" },
  { id: "reconstruct", label: "Reconstruct", heading: "Reconstruct an application" },
  { id: "explorer", label: "Behavior Explorer", heading: "Explore the behavioral model" },
  { id: "simulator", label: "Simulator", heading: "Execute reconstructed behavior" },
  { id: "verification", label: "Verification", heading: "Verify behavioral evidence" },
  { id: "changes", label: "Change Detection", heading: "Detect meaningful behavior changes" },
  { id: "laboratory", label: "Testing Laboratory", heading: "Benchmarks and diagnostics" },
  { id: "demos", label: "Explore Demos", heading: "Explore demo applications" },
];

const VIEWPORTS = [
  { name: "desktop", width: 1366, height: 1024 },
  { name: "tablet", width: 834, height: 1112 },
  { name: "mobile", width: 390, height: 844 },
];

const problems = [];
const checks = [];

function check(condition, message) {
  if (condition) {
    checks.push(`ok   ${message}`);
  } else {
    problems.push(message);
    checks.push(`FAIL ${message}`);
  }
}

async function openSection(page, section, viewport) {
  const menuButton = page.locator('button[aria-label="Open navigation"]');
  if (viewport.width < 980) {
    await menuButton.click();
    await page.locator("aside.sidebar.open").waitFor();
  }
  await page.locator("aside.sidebar nav button.nav-item", { hasText: section.label }).first().click();
  await page.locator("main h1", { hasText: section.heading }).waitFor();
  await page.waitForTimeout(250);
}

async function assertLayout(page, section, viewport) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `${viewport.name}/${section.label}: no horizontal page overflow (overflow=${overflow}px)`);
  const heading = await page.locator("main h1").innerText();
  check(heading === section.heading, `${viewport.name}/${section.label}: heading "${heading}"`);
}

const browser = await chromium.launch({ headless: true });
const pages = [];
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    pages.push(page);
    page.on("pageerror", (error) => problems.push(`${viewport.name}: pageerror ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`${viewport.name}: console error ${message.text()}`);
    });

    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.waitForSelector("text=Behavioral library");
    const title = await page.title();
    check(title.includes("Software Behavior Intelligence"), `${viewport.name}: document title "${title}"`);

    for (const section of SECTIONS) {
      await openSection(page, section, viewport);
      await assertLayout(page, section, viewport);
      if (section.id === "explorer") {
        await page.waitForSelector("svg.graph");
        await page.getByRole("tab", { name: "Graph", exact: true }).click();
        await page.waitForSelector("svg.graph");
      }
      if (section.id === "verification") {
        await page.waitForSelector("text=Metrics by tier");
      }
      if (section.id === "changes") {
        await page.waitForSelector("text=Mutants detected");
      }
      if (section.id === "laboratory") {
        await page.waitForSelector("text=Diagnostics & budget");
      }
      if (section.id === "demos") {
        await page.waitForSelector("iframe.lab-frame");
      }
      const filename = viewport.name === "desktop" ? `el-ui-01-${section.id}.png` : `el-ui-01-${section.id}-${viewport.name}.png`;
      await page.screenshot({ path: resolve(outputDir, filename), fullPage: true });
      checks.push(`shot ${filename}`);
    }
    await context.close();
  }

  // Functional workflows on desktop.
  const context = await browser.newContext({ viewport: { width: 1366, height: 1024 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`workflow: pageerror ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`workflow: console error ${message.text()}`);
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Behavioral library");

  // Home: snapshot provenance counts and every homepage action
  const homeText = await page.locator("main").innerText();
  check(homeText.includes("1 live Gemini") && homeText.includes("1 recovered Gemini"), "home: library snapshot distinguishes live and recovered Gemini counts");
  await page.getByRole("button", { name: /Reconstruct an application/ }).click();
  await page.locator("main h1", { hasText: "Reconstruct an application" }).waitFor();
  check(true, "home hero primary action navigates to Reconstruct");
  await page.locator("aside.sidebar nav button.nav-item", { hasText: "Home" }).click();
  await page.getByRole("button", { name: /Explore a demo/ }).click();
  await page.locator("main h1", { hasText: "Explore demo applications" }).waitFor();
  check(true, "home hero secondary action navigates to Explore Demos");
  await page.locator("aside.sidebar nav button.nav-item", { hasText: "Home" }).click();
  await page.getByRole("button", { name: /Change Detection/ }).first().click();
  await page.locator("main h1", { hasText: "Detect meaningful behavior changes" }).waitFor();
  check(true, "home Change Detection card navigates to Change Detection");
  await page.locator("aside.sidebar nav button.nav-item", { hasText: "Home" }).click();
  await page.getByRole("button", { name: /Behavior Explorer/ }).first().click();
  await page.locator("main h1", { hasText: "Explore the behavioral model" }).waitFor();
  check(true, "home capability card navigates to Behavior Explorer");

  // Explorer: graph interaction, zoom, transitions filter and JSON view
  await page.waitForSelector("svg.graph");
  await page.locator("g.node").first().click();
  await page.waitForSelector(".graph-detail");
  check(await page.locator(".graph-detail").isVisible(), "explorer: selecting a graph node opens its transition detail");
  const zoomBefore = await page.locator(".zoom-value").innerText();
  await page.getByRole("button", { name: "Zoom in" }).click();
  const zoomAfter = await page.locator(".zoom-value").innerText();
  check(zoomBefore !== zoomAfter, `explorer: graph zoom changes (${zoomBefore} -> ${zoomAfter})`);
  await page.getByRole("button", { name: "Clear focus" }).click();
  await page.getByRole("tab", { name: "Transitions & evidence" }).click();
  await page.getByLabel("Filter transitions").fill("zzz-no-match");
  await page.waitForSelector("text=No transitions match the current filter");
  await page.getByLabel("Filter transitions").fill("");
  check((await page.locator("table.data tbody tr").count()) > 0, "explorer: transitions table renders rows");
  await page.getByRole("tab", { name: "Raw JSON" }).click();
  check(await page.locator("pre.json").first().isVisible(), "explorer: raw JSON view renders");
  await page.getByRole("tab", { name: "Graph", exact: true }).click();

  // Simulator: action script, deterministic trace, oracle comparison, live model badge
  await openSection(page, SECTIONS[3], VIEWPORTS[0]);
  await page.waitForSelector("button.action-btn");
  await page.locator("button.action-btn").first().click();
  await page.locator("button.action-btn").first().click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await page.waitForSelector("text=Predicted trace");
  check(true, "simulator: deterministic prediction trace renders");
  await page.getByRole("button", { name: "Compare with frozen oracle" }).click();
  await page.waitForSelector("table.compare-table");
  check(true, "simulator: predicted vs observed comparison renders");
  await page.selectOption("#sim-model-select", "live-shopping-recovered");
  await page.waitForSelector(".badge.info");
  check(
    (await page.locator("section.card").first().innerText()).includes("Deterministically recovered Gemini"),
    "simulator: recovered shopping model shows the recovered-Gemini badge",
  );
  await page.selectOption("#sim-model-select", "tip-calculator-extracted");
  await page.waitForSelector(".badge.live");
  check(
    (await page.locator("section.card").first().innerText()).includes("Live Gemini extraction"),
    "simulator: tip-calculator model shows the live Gemini badge",
  );
  await page.selectOption("#sim-model-select", "reference-shopping");
  await page.waitForSelector(".badge.synthetic");
  await page.screenshot({ path: resolve(outputDir, "el-ui-01-simulator-workflow.png"), fullPage: true });
  checks.push("shot el-ui-01-simulator-workflow.png");

  // Verification: separate accuracy/coverage metrics and provenance badges
  await openSection(page, SECTIONS[4], VIEWPORTS[0]);
  const syntheticVerificationText = (await page.locator("main").innerText()).toLowerCase();
  check(syntheticVerificationText.includes("full-scenario accuracy"), "verification: full-scenario accuracy is shown separately");
  check(syntheticVerificationText.includes("all-authored-step accuracy"), "verification: all-authored-step accuracy is shown separately");
  check(syntheticVerificationText.includes("compared-step accuracy"), "verification: compared-step accuracy is shown separately");
  check(syntheticVerificationText.includes("comparison coverage"), "verification: comparison coverage is shown separately");
  check(syntheticVerificationText.includes("21 / 23 (91.3%)"), "verification: synthetic shopping full-scenario accuracy matches report 21/23");
  await page.selectOption("#report-select", "reports/live/shopping.verify.json");
  await page.waitForTimeout(200);
  const verificationText = await page.locator("main").innerText();
  check(verificationText.includes("185"), "verification: recovered shopping report shows its 185-step denominator");
  check(verificationText.includes("0 / 23 (0.0%)"), "verification: recovered shopping full-scenario accuracy is 0/23");
  check(verificationText.includes("9 / 185 (4.9%)"), "verification: recovered shopping all-authored-step accuracy is 9/185");
  check(verificationText.includes("9 / 23 (39.1%)"), "verification: recovered shopping compared-step accuracy is 9/23");
  check(verificationText.includes("23 / 185 (12.4%)"), "verification: recovered shopping comparison coverage is 23/185");
  check(verificationText.includes("Deterministically recovered Gemini"), "verification: recovered report carries the recovered-Gemini badge");
  check(verificationText.includes("Historical evidence caveat"), "verification: recovered report shows the single-recording evidence caveat");
  await page.selectOption("#report-select", "reports/tip-calculator.verify.json");
  await page.waitForTimeout(200);
  const tipVerificationText = await page.locator("main").innerText();
  check(tipVerificationText.includes("Live Gemini extraction"), "verification: tip report carries the live Gemini badge");
  check(tipVerificationText.includes("10 / 25 (40.0%)") && tipVerificationText.includes("25 / 34 (73.5%)") && tipVerificationText.includes("10 / 34 (29.4%)"), "verification: tip report shows all-authored-step 10/34, step accuracy 10/25 and 73.5% coverage");
  check(tipVerificationText.includes("Historical evidence caveat"), "verification: tip report shows the single-recording evidence caveat");
  check(tipVerificationText.includes("Accepted benchmark — tip-calculator"), "verification: accepted benchmark card is shown");
  check(
    tipVerificationText.includes("10 / 10 scenarios") &&
      tipVerificationText.includes("34 / 34 authored steps") &&
      tipVerificationText.includes("136 / 136 comparisons") &&
      tipVerificationText.includes("4 / 4 matches") &&
      tipVerificationText.includes("9 confirmed transitions") &&
      tipVerificationText.includes("3 unexplored — not confirmed"),
    "verification: accepted benchmark displays 10/10 scenarios, 34/34 steps, 136/136 comparisons, 4/4 representative matches, 9 confirmed and 3 unexplored transitions",
  );
  check(tipVerificationText.includes("not proof of complete application equivalence"), "verification: declared comparisons are not described as complete equivalence");
  await page.screenshot({ path: resolve(outputDir, "el-ui-01-verification-metrics.png"), fullPage: true });
  checks.push("shot el-ui-01-verification-metrics.png");

  // Change detection: three reports, correct labels, read-only behaviour
  await openSection(page, SECTIONS[5], VIEWPORTS[0]);
  const mutationOptions = await page.locator("#mutation-report-select option").allInnerTexts();
  check(mutationOptions.length === 3, `change detection: three mutation reports listed (${mutationOptions.length})`);
  check(mutationOptions.some((text) => text.includes("16/16 detected")), "change detection: synthetic 16/16 report listed");
  check(mutationOptions.some((text) => text.includes("3/6 detected")), "change detection: live 3/6 report listed");
  check(mutationOptions.some((text) => text.includes("0/8 detected")), "change detection: live 0/8 report listed");
  await page.selectOption("#mutation-report-select", "reports/tip-calculator.mutations.json");
  await page.waitForTimeout(200);
  const tipText = await page.locator("main").innerText();
  const historicalTipCard = await page.locator("section.card", { has: page.locator("#mutation-report-select") }).innerText();
  check(tipText.includes("3 / 6"), "change detection: live tip report displays 3 / 6");
  check(historicalTipCard.includes("Live Gemini extraction"), "change detection: live tip report is labelled live Gemini");
  check(historicalTipCard.includes("Synthetic reference — not Gemini") === false, "change detection: live tip report is not labelled synthetic");
  check(tipText.includes("Fresh mutation evidence — current candidate"), "change detection: fresh mutation evidence card is shown separately");
  check(
    tipText.includes("5 / 6 detected (83.33%)") && tipText.includes("TP-06 missed") && tipText.includes("Missed (not detected): TP-06"),
    "change detection: fresh tip evidence reports 5/6 with TP-06 missed and not detected",
  );
  check(tipText.includes("16 / 16 detected (100.00%)"), "change detection: fresh lab evidence reports 16/16");
  check(tipText.includes("Historical evidence — committed report, read only"), "change detection: live tip report is marked as historical evidence");
  check(tipText.includes("Historical evidence vs executable verification"), "change detection: historical vs executable explanation is present");
  check(tipText.includes("Run selected (") === false, "change detection: historical report exposes no run controls");
  await page.selectOption("#mutation-report-select", "reports/mutations.shopping-live.json");
  await page.waitForTimeout(200);
  const recoveredText = await page.locator("main").innerText();
  check(recoveredText.includes("0 / 8"), "change detection: recovered shopping report displays 0 / 8");
  check(recoveredText.includes("Deterministically recovered Gemini"), "change detection: recovered shopping report carries the recovered-Gemini badge");
  await page.selectOption("#mutation-report-select", "reports/mutations.verify.json");
  await page.waitForTimeout(200);
  const syntheticText = await page.locator("main").innerText();
  check(syntheticText.includes("16 / 16"), "change detection: synthetic report displays 16 / 16");
  check(syntheticText.includes("Run selected (16)"), "change detection: synthetic report exposes the runnable mutants");
  check(syntheticText.includes("Executable verification — runnable in this session"), "change detection: runnable suite is marked executable");

  // Laboratory: diagnostics, budget, historical mutation evidence and accuracy metrics
  await openSection(page, SECTIONS[6], VIEWPORTS[0]);
  const labText = await page.locator("main").innerText();
  const labLower = labText.toLowerCase();
  check(labText.includes("16 / 16 detected"), "laboratory: synthetic mutation summary is 16 / 16");
  check(labText.includes("3 / 6 detected"), "laboratory: live tip mutation summary is 3 / 6");
  check(labText.includes("0 / 8 detected"), "laboratory: recovered shopping mutation summary is 0 / 8");
  check(labText.includes("Recovered Gemini conformance reports"), "laboratory: recovered Gemini conformance count is shown separately");
  check(labText.includes("Historical evidence — committed report"), "laboratory: mutation reports are marked historical evidence");
  check(labText.includes("Historical evidence vs executable verification"), "laboratory: historical vs executable distinction is stated");
  check(
    labLower.includes("full-scenario accuracy") && labLower.includes("all-authored-step accuracy") && labLower.includes("compared-step accuracy") && labLower.includes("comparison coverage"),
    "laboratory: conformance summary separates the four metrics",
  );
  check(labText.includes("Historical evidence caveat"), "laboratory: historical evidence caveat is shown for affected reports");
  check(labText.includes("Diagnostics & budget"), "laboratory: diagnostics and budget section present");
  check(labText.includes("Generation usage"), "laboratory: generation usage table present");
  check(
    labText.includes("Current accepted benchmark (EL-03-R09") && labText.includes("Fresh mutation evidence (EL-QA-04 — not historical)"),
    "laboratory: current accepted benchmark and fresh mutation evidence are labelled separately",
  );

  // Reconstruct: upload warnings and empty state, without calling Gemini
  await openSection(page, SECTIONS[1], VIEWPORTS[0]);
  const reconstructText = await page.locator("main").innerText();
  check(
    reconstructText.includes("Generation budget exhausted") || reconstructText.includes("Gemini key missing"),
    "reconstruct: upload blocker warning is shown when the runtime cannot extract",
  );
  check(reconstructText.includes("No extraction in this session"), "reconstruct: empty state shown before any upload");
  check(reconstructText.includes("up to 8 files"), "reconstruct: recording limit copy comes from shared configuration");
  check((await page.locator("#label").count()) === 1, "reconstruct: neutral label field present");
  check((await page.locator("#consent").count()) === 1, "reconstruct: consent control present");

  // Demos: embedded lab app responds
  await openSection(page, SECTIONS[7], VIEWPORTS[0]);
  const demoResponse = await page.request.get(`${baseUrl}/lab/shopping/index.html`);
  check(demoResponse.status() === 200, `demos: embedded shopping app responds (${demoResponse.status()})`);
  check((await page.locator("main").innerText()).includes("Model provenance"), "demos: model provenance panel present");

  // Library API keeps four models and three labelled mutation reports
  const libraryResponse = await page.request.get(`${baseUrl}/api/library`);
  const library = await libraryResponse.json();
  check(library.models.length === 4, `api: library returns four models (${library.models.length})`);
  check(
    library.reports.mutations.length === 3 &&
      library.reports.mutations.some((entry) => entry.kind === "synthetic-reference" && !entry.extracted) &&
      library.reports.mutations.some((entry) => entry.kind === "live-gemini" && entry.extracted) &&
      library.reports.mutations.some((entry) => entry.kind === "recovered-gemini" && entry.extracted),
    "api: mutation reports keep their three provenance kinds",
  );
  check(
    library.models.filter((model) => model.sourceKind === "recovered-gemini").length === 1 &&
      library.models.filter((model) => model.sourceKind === "live-gemini").length === 1 &&
      library.models.filter((model) => model.sourceKind === "synthetic-reference").length === 2,
    "api: models keep synthetic, live and recovered provenance",
  );
  check(
    library.models.filter((model) => model.evidenceCaveat?.recordingsAttached === 1).length === 2 &&
      library.reports.conformance.filter((entry) => entry.evidenceCaveat?.recordingsAttached === 1).length === 2 &&
      library.reports.mutations.filter((entry) => entry.evidenceCaveat?.recordingsAttached === 1).length === 2,
    "api: historical single-recording evidence caveats are attached to models, conformance and mutation reports",
  );
  check(
    library.currentEvidence?.acceptedVerification?.report?.overall?.scenarios === 10 &&
      library.currentEvidence?.acceptedVerification?.freshMatchesAccepted === true &&
      library.currentEvidence?.freshMutations?.length === 2,
    "api: current accepted benchmark and fresh mutation evidence are exposed separately from historical reports",
  );

  await context.close();
} finally {
  await browser.close();
}

console.log(checks.join("\n"));
console.log(`\n${checks.length - problems.length}/${checks.length} checks passed`);
if (problems.length > 0) {
  console.error("Problems:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
}
