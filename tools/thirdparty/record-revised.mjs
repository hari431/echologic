/**
 * EL-03-R04 — records the revised tip-calculator recording set.
 *
 * Improvements over the original recorder:
 *   - 2.2 s dwell after every meaningful action (minimum 2 s);
 *   - a visible cursor overlay that travels to and clicks each control;
 *   - input values are typed character by character so the new value is visible;
 *   - flows cover every tip preset, custom bill/tip input, split toggle and people control;
 *   - the original recordings and manifest are never modified: files go to a new folder and a
 *     versioned manifest is written separately.
 *
 * Only the webm files and neutral labels are ever sent to Gemini. Recording flows stay local.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startLabServer } from "../lab/serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const RECORDINGS_DIR = resolve(ROOT, "recordings-local");
const REVISED_DIR = resolve(RECORDINGS_DIR, "tip-calculator-revised");
const MANIFEST_PATH = resolve(ROOT, "fixtures/thirdparty/recordings.revised.manifest.json");
const PLAN_PATH = resolve(ROOT, "fixtures/thirdparty/tip-calculator/recording-plan.revised.json");
const THIRD_PARTY_ROOT = resolve(ROOT, "thirdparty");
const VIEWPORT = { width: 760, height: 960 };
const DWELL_MS = 2200;
const BEFORE_MS = 2200;
const AFTER_MS = 2500;
const TYPE_DELAY_MS = 150;
const SET_NAME = "tip-calculator-revised-v1";
const RECORDING_PREFIX = "application-c-rev";
const CURSOR_INIT = `
(() => {
  const ensure = () => {
    if (document.getElementById("__echo_cursor")) return;
    const cursor = document.createElement("div");
    cursor.id = "__echo_cursor";
    cursor.style.cssText = "position:fixed;left:-40px;top:-40px;width:20px;height:20px;border-radius:50%;" +
      "background:rgba(220,20,60,0.9);border:3px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,0.45),0 0 18px rgba(220,20,60,0.8);" +
      "pointer-events:none;z-index:2147483647;transform:translate(-50%,-50%);transition:background 120ms ease;";
    document.documentElement.appendChild(cursor);
    window.addEventListener("mousemove", (event) => {
      cursor.style.left = event.clientX + "px";
      cursor.style.top = event.clientY + "px";
    }, true);
    window.addEventListener("mousedown", () => {
      cursor.style.background = "rgba(20,90,220,0.95)";
      setTimeout(() => { cursor.style.background = "rgba(220,20,60,0.9)"; }, 180);
    }, true);
    window.addEventListener("mouseup", () => { cursor.style.background = "rgba(220,20,60,0.9)"; }, true);
  };
  if (document.documentElement) ensure();
  else window.addEventListener("DOMContentLoaded", ensure, { once: true });
})();
`;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const plan = JSON.parse(readFileSync(PLAN_PATH, "utf8"));

async function moveTo(page, selector) {
  const locator = page.locator(selector).first();
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`selector ${selector} has no bounding box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
  await sleep(200);
  return locator;
}

async function typeInto(page, selector, value) {
  const locator = await moveTo(page, selector);
  await locator.click();
  await sleep(150);
  // Selecting and typing over the selection replaces the value in one step. Pressing Backspace
  // first would fire the app's input listener with an empty number field, which resets the
  // people counter to its minimum and appends the new digits to that reset value.
  await page.keyboard.press("Control+A");
  await page.keyboard.type(String(value), { delay: TYPE_DELAY_MS });
  await sleep(150);
}

async function appState(page) {
  return page.evaluate(() => ({
    bill: document.getElementById("bill").value,
    tip: document.getElementById("tip").value,
    people: document.getElementById("people").value,
    splitting: !document.getElementById("people-field").hidden,
    tipAmount: document.getElementById("tip-amount").textContent,
    total: document.getElementById("total").textContent,
    perPerson: document.getElementById("per-person").textContent,
    perPersonVisible: !document.getElementById("per-person-row").hidden,
  }));
}

async function clickControl(page, selector) {
  const locator = await moveTo(page, selector);
  await locator.click();
  await sleep(150);
}

async function perform(page, step) {
  switch (step.action) {
    case "setBill":
      await typeInto(page, "#bill", step.value);
      return;
    case "setTip":
      await typeInto(page, "#tip", step.value);
      return;
    case "setPeople":
      await typeInto(page, "#people", step.value);
      return;
    case "clickPreset":
      await clickControl(page, `.presets button[data-tip="${step.value}"]`);
      return;
    case "clickSplit":
      await clickControl(page, "#split-toggle");
      return;
    case "clickPeoplePlus":
      await clickControl(page, "#people-plus");
      return;
    case "clickPeopleMinus":
      await clickControl(page, "#people-minus");
      return;
    default:
      throw new Error(`unsupported recording action ${step.action}`);
  }
}

async function recordAll() {
  mkdirSync(REVISED_DIR, { recursive: true });
  const running = await startLabServer({ port: 0, root: THIRD_PARTY_ROOT });
  const browser = await chromium.launch({ headless: true });
  const tmpRoot = resolve(RECORDINGS_DIR, ".tmp-revised");
  rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(tmpRoot, { recursive: true });
  const entries = [];
  try {
    for (const [index, flow] of plan.flows.entries()) {
      const recordingId = `${RECORDING_PREFIX}_recording_${String(index + 1).padStart(2, "0")}`;
      const neutralLabel = `${RECORDING_PREFIX.replaceAll("_", "-")}-${index + 1}`;
      const tmpDir = resolve(tmpRoot, recordingId);
      mkdirSync(tmpDir, { recursive: true });
      const startedAt = Date.now();
      const context = await browser.newContext({ viewport: VIEWPORT, recordVideo: { dir: tmpDir, size: VIEWPORT } });
      await context.addInitScript(CURSOR_INIT);
      const page = await context.newPage();
      await page.route("https://**", (route) => route.abort());
      const marks = [];
      try {
        await page.goto(`${running.baseUrl}/tip-calculator/`, { waitUntil: "load" });
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: "load" });
        await page.mouse.move(120, 120, { steps: 4 });
        await sleep(BEFORE_MS);
        for (const step of flow.steps) {
          const actionStartMs = Date.now() - startedAt;
          await perform(page, step);
          const atMs = Date.now() - startedAt;
          const observed = await appState(page);
          await sleep(DWELL_MS);
          marks.push({
            action: step.action,
            ...(step.value === undefined ? {} : { value: String(step.value) }),
            actionStartMs,
            atMs,
            dwellMs: DWELL_MS,
            observed,
          });
        }
        await sleep(AFTER_MS);
      } finally {
        const video = page.video();
        await context.close();
        if (video === null) throw new Error("no video recorded");
        const target = resolve(REVISED_DIR, `${recordingId}.webm`);
        rmSync(target, { force: true });
        await video.saveAs(target);
        await video.delete();
      }
      rmSync(tmpDir, { recursive: true, force: true });
      const bytes = readFileSync(resolve(REVISED_DIR, `${recordingId}.webm`));
      entries.push({
        recordingId,
        neutralLabel,
        file: `recordings-local/tip-calculator-revised/${recordingId}.webm`,
        mimeType: "video/webm",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        container: { ebmlMagicOk: bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3, checkedBytes: 4 },
        flowId: flow.id,
        app: "tip-calculator",
        actionMarks: marks,
      });
      console.log(`recorded ${recordingId} (${neutralLabel}) from ${flow.id}: ${marks.length} actions`);
    }
  } finally {
    await browser.close();
    await running.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  return entries;
}

function startPlaybackServer() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/__frame-host") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><html><body></body></html>");
      return;
    }
    const name = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const target = normalize(join(RECORDINGS_DIR, name));
    if (!target.startsWith(RECORDINGS_DIR + sep) || !existsSync(target) || statSync(target).isDirectory()) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("Not found");
      return;
    }
    const data = await readFile(target);
    const range = request.headers.range;
    const headers = { "content-type": extname(target) === ".webm" ? "video/webm" : "application/octet-stream", "accept-ranges": "bytes" };
    if (typeof range === "string" && range.startsWith("bytes=")) {
      const [startText, endText] = range.slice(6).split("-");
      const start = Number.parseInt(startText ?? "0", 10);
      const end = endText === undefined || endText === "" ? data.length - 1 : Number.parseInt(endText, 10);
      const chunk = data.subarray(start, end + 1);
      response.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": String(chunk.length) });
      response.end(chunk);
      return;
    }
    response.writeHead(200, { ...headers, "content-length": String(data.length) });
    response.end(data);
  });
  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolveServer({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((close) => server.close(() => close())) });
    });
  });
}

async function analyse(entries, browser) {
  const playback = await startPlaybackServer();
  const context = await browser.newContext({ viewport: { width: 960, height: 640 } });
  const page = await context.newPage();
  try {
    for (const entry of entries) {
      await page.goto(`${playback.baseUrl}/__frame-host`, { waitUntil: "load" });
      const times = entry.actionMarks.map((mark) => Math.min(mark.atMs + 350, mark.atMs + mark.dwellMs - 100));
      const relativePath = entry.file.replace(/^recordings-local\//, "");
      const result = await page.evaluate(
        async ({ src, timesMs }) => {
          const video = document.createElement("video");
          video.muted = true;
          video.preload = "auto";
          video.src = src;
          document.body.appendChild(video);
          await new Promise((resolveMeta, rejectMeta) => {
            video.addEventListener("loadedmetadata", resolveMeta, { once: true });
            video.addEventListener("error", () => rejectMeta(new Error("video failed to load")), { once: true });
          });
          const canvas = document.createElement("canvas");
          canvas.width = 380;
          canvas.height = 480;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          const frames = [];
          for (const timeMs of timesMs) {
            const target = Math.min(Math.max(timeMs / 1000, 0), Math.max(video.duration - 0.05, 0));
            await new Promise((resolveSeek) => {
              video.addEventListener("seeked", () => resolveSeek(null), { once: true });
              video.currentTime = target;
            });
            await new Promise((r) => requestAnimationFrame(() => r(null)));
            await new Promise((r) => setTimeout(r, 120));
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const gray = new Float32Array(canvas.width * canvas.height);
            for (let p = 0, i = 0; i < data.length; i += 4, p += 1) gray[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            let sum = 0;
            let sumSq = 0;
            for (const value of gray) {
              sum += value;
              sumSq += value * value;
            }
            const mean = sum / gray.length;
            let edge = 0;
            let count = 0;
            for (let y = 0; y < canvas.height - 1; y += 1) {
              for (let x = 0; x < canvas.width - 1; x += 1) {
                const i = y * canvas.width + x;
                edge += Math.abs(gray[i + 1] - gray[i]) + Math.abs(gray[i + canvas.width] - gray[i]);
                count += 1;
              }
            }
            frames.push({
              atMs: Math.round(target * 1000),
              meanLuma: Number(mean.toFixed(2)),
              stdLuma: Number(Math.sqrt(Math.max(sumSq / gray.length - mean * mean, 0)).toFixed(2)),
              edgeDensity: Number((edge / count).toFixed(3)),
              gray,
            });
          }
          const diffs = [];
          for (let index = 1; index < frames.length; index += 1) {
            let total = 0;
            const a = frames[index - 1].gray;
            const b = frames[index].gray;
            for (let p = 0; p < a.length; p += 1) total += Math.abs(a[p] - b[p]);
            diffs.push(Number((total / a.length).toFixed(3)));
          }
          return {
            durationMs: Math.round(video.duration * 1000),
            width: video.videoWidth,
            height: video.videoHeight,
            frames: frames.map(({ gray, ...rest }) => rest),
            diffs,
          };
        },
        { src: `${playback.baseUrl}/${relativePath}`, timesMs: times },
      );
      const readableFrames = result.frames.filter((frame) => frame.meanLuma > 8 && frame.stdLuma > 3 && frame.edgeDensity >= 1.2);
      const distinctPairs = result.diffs.filter((diff) => diff > 0.05).length;
      const required = Math.max(1, Math.ceil(result.diffs.length * 0.75));
      const dwells = entry.actionMarks.slice(1).map((mark, index) => mark.actionStartMs - entry.actionMarks[index].atMs);
      const minDwellMs = Math.min(...dwells);
      const readable = readableFrames.length === result.frames.length && distinctPairs >= required && minDwellMs >= 2000 && result.width >= 640 && result.height >= 480;
      entry.durationMs = result.durationMs;
      entry.width = result.width;
      entry.height = result.height;
      entry.readability = {
        frames: result.frames,
        frameDiffs: result.diffs,
        minDwellMs,
        readableFrames: readableFrames.length,
        requiredDistinctPairs: required,
        distinctPairs,
        readable,
      };
      console.log(
        `verified ${entry.recordingId}: ${result.durationMs} ms, readableFrames=${readableFrames.length}/${result.frames.length}, ` +
          `changes=${distinctPairs}/${result.diffs.length}, minDwell=${minDwellMs}ms, readable=${readable}`,
      );
    }
  } finally {
    await context.close();
    await playback.close();
  }
}

function observedChecks(entries) {
  const failures = [];
  for (const entry of entries) {
    let previous = null;
    for (const [index, mark] of entry.actionMarks.entries()) {
      const observed = mark.observed;
      if (observed === undefined) {
        failures.push(`${entry.recordingId}:${index} missing observed state`);
        continue;
      }
      if (mark.action === "setBill" && observed.bill !== mark.value) failures.push(`${entry.recordingId}:${index} bill ${observed.bill} != ${mark.value}`);
      if (mark.action === "setTip" && observed.tip !== mark.value) failures.push(`${entry.recordingId}:${index} tip ${observed.tip} != ${mark.value}`);
      if (mark.action === "setPeople" && observed.people !== mark.value) failures.push(`${entry.recordingId}:${index} people ${observed.people} != ${mark.value}`);
      if (mark.action === "clickPreset" && Number(observed.tip) !== Number(mark.value)) failures.push(`${entry.recordingId}:${index} preset ${observed.tip} != ${mark.value}`);
      if (mark.action === "clickPeoplePlus" && previous !== null && Number(observed.people) !== Number(previous.observed.people) + 1) failures.push(`${entry.recordingId}:${index} plus did not increment`);
      if (mark.action === "clickPeopleMinus" && previous !== null && Number(observed.people) !== Number(previous.observed.people) - 1) failures.push(`${entry.recordingId}:${index} minus did not decrement`);
      if (mark.action === "clickSplit" && previous !== null && observed.splitting === previous.observed.splitting) failures.push(`${entry.recordingId}:${index} split did not toggle`);
      if (!/^\$[0-9]+\.[0-9]{2}$/.test(observed.tipAmount) || !/^\$[0-9]+\.[0-9]{2}$/.test(observed.total)) failures.push(`${entry.recordingId}:${index} outputs not visible`);
      previous = mark;
    }
  }
  return { checked: entries.reduce((sum, entry) => sum + entry.actionMarks.length, 0), failures };
}

function coverageOf(entries) {
  const marks = entries.flatMap((entry) => entry.actionMarks);
  const presets = [...new Set(marks.filter((mark) => mark.action === "clickPreset").map((mark) => mark.value))].sort((a, b) => Number(a) - Number(b));
  return {
    presets,
    presetsComplete: ["10", "15", "18", "20", "25"].every((value) => presets.includes(value)),
    customBill: marks.some((mark) => mark.action === "setBill"),
    customTip: marks.some((mark) => mark.action === "setTip"),
    splitToggle: marks.filter((mark) => mark.action === "clickSplit").length,
    peoplePlus: marks.some((mark) => mark.action === "clickPeoplePlus"),
    peopleMinus: marks.some((mark) => mark.action === "clickPeopleMinus"),
    peopleInput: marks.some((mark) => mark.action === "setPeople"),
  };
}

const entries = await recordAll();
const browser = await chromium.launch({ headless: true });
try {
  await analyse(entries, browser);
} finally {
  await browser.close();
}
const coverage = coverageOf(entries);
const checks = observedChecks(entries);
const manifest = {
  schemaVersion: 2,
  recordingSet: SET_NAME,
  revisedFrom: "fixtures/thirdparty/recordings.manifest.json",
  app: "tip-calculator",
  generatedBy: "tools/thirdparty/record-revised.mjs",
  plan: "fixtures/thirdparty/tip-calculator/recording-plan.revised.json",
  verification: {
    dwellPolicy: `>= ${DWELL_MS} ms after every meaningful action`,
    minDwellMs: 2000,
    dwellMs: DWELL_MS,
    typeDelayMs: TYPE_DELAY_MS,
    cursor: "visible cursor overlay moves to and clicks every control",
    method:
      "Frames sampled 350 ms after each action must be non-blank with text-like edge density, at least 75% of consecutive frames must change, and each action must be followed by at least 2000 ms of dwell.",
  },
  note: "Only the webm file and neutral label are sent to Gemini. Flow ids, action marks and coverage stay local. The original recordings and fixtures/thirdparty/recordings.manifest.json are unchanged.",
  coverage,
  observedStateChecks: checks,
  recordings: entries,
};
writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`wrote ${MANIFEST_PATH}`);
console.log(`coverage: ${JSON.stringify(coverage)}`);
console.log(`observed state checks: ${checks.checked} steps, ${checks.failures.length} failures`);
const failed = entries.filter((entry) => !entry.readability.readable || !entry.container.ebmlMagicOk);
if (
  failed.length > 0 ||
  checks.failures.length > 0 ||
  !coverage.presetsComplete ||
  !coverage.customBill ||
  !coverage.customTip ||
  coverage.splitToggle < 2 ||
  !coverage.peoplePlus ||
  !coverage.peopleMinus ||
  !coverage.peopleInput
) {
  console.error("revised recording set failed verification", failed.map((entry) => entry.recordingId), checks.failures.slice(0, 10));
  process.exitCode = 1;
}
