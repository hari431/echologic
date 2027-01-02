/**
 * EL-03-R07 — records the compact three-flow tip-calculator recording set (R06 strategy D).
 *
 *   - three flows of roughly 20 s, one per visible control family;
 *   - at least 1.6 s dwell after every meaningful action so each action is observable at 1 fps;
 *   - visible cursor overlay, character-by-character typing;
 *   - 1 fps frame readability analysis to match the Gemini video sampling rate;
 *   - previous recordings and manifests are never modified: new folder, new manifest.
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
const COMPACT_DIR = resolve(RECORDINGS_DIR, "tip-calculator-compact");
const MANIFEST_PATH = resolve(ROOT, "fixtures/thirdparty/recordings.compact.manifest.json");
const PLAN_PATH = resolve(ROOT, "fixtures/thirdparty/tip-calculator/recording-plan.compact.json");
const THIRD_PARTY_ROOT = resolve(ROOT, "thirdparty");
const VIEWPORT = { width: 760, height: 960 };
const DWELL_MS = 1800;
const MIN_DWELL_MS = 1600;
const BEFORE_MS = 1500;
const AFTER_MS = 1800;
const TYPE_DELAY_MS = 150;
const SAMPLING_FPS = 1;
const SET_NAME = "tip-calculator-compact-v1";
const RECORDING_PREFIX = "application-c-compact";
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
  mkdirSync(COMPACT_DIR, { recursive: true });
  const running = await startLabServer({ port: 0, root: THIRD_PARTY_ROOT });
  const browser = await chromium.launch({ headless: true });
  const tmpRoot = resolve(RECORDINGS_DIR, ".tmp-compact");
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
        const target = resolve(COMPACT_DIR, `${recordingId}.webm`);
        rmSync(target, { force: true });
        await video.saveAs(target);
        await video.delete();
      }
      rmSync(tmpDir, { recursive: true, force: true });
      const bytes = readFileSync(resolve(COMPACT_DIR, `${recordingId}.webm`));
      entries.push({
        recordingId,
        neutralLabel,
        file: `recordings-local/tip-calculator-compact/${recordingId}.webm`,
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

async function sampleFrames(page, src, timesMs) {
  return page.evaluate(
    async ({ source, times }) => {
      const video = document.createElement("video");
      video.muted = true;
      video.preload = "auto";
      video.src = source;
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
      for (const timeMs of times) {
        const target = Math.min(Math.max(timeMs / 1000, 0), Math.max(video.duration - 0.05, 0));
        await new Promise((resolveSeek) => {
          video.addEventListener("seeked", () => resolveSeek(null), { once: true });
          video.currentTime = target;
        });
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => setTimeout(r, 110));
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
    { source: src, times: timesMs },
  );
}

async function analyse(entries, browser) {
  const playback = await startPlaybackServer();
  const context = await browser.newContext({ viewport: { width: 960, height: 640 } });
  const page = await context.newPage();
  try {
    for (const entry of entries) {
      await page.goto(`${playback.baseUrl}/__frame-host`, { waitUntil: "load" });
      const relativePath = entry.file.replace(/^recordings-local\//, "");
      const src = `${playback.baseUrl}/${relativePath}`;
      const actionTimes = entry.actionMarks.map((mark) => Math.min(mark.atMs + 350, mark.atMs + mark.dwellMs - 100));
      const actionResult = await sampleFrames(page, src, actionTimes);
      entry.durationMs = actionResult.durationMs;
      entry.width = actionResult.width;
      entry.height = actionResult.height;
      const frames1fps = [];
      for (let ms = 0; ms <= actionResult.durationMs; ms += Math.round(1000 / SAMPLING_FPS)) frames1fps.push(ms);
      const sampledAt1fps = await sampleFrames(page, src, frames1fps);
      const readableActionFrames = actionResult.frames.filter((frame) => frame.meanLuma > 8 && frame.stdLuma > 3 && frame.edgeDensity >= 1.2);
      const readable1fps = sampledAt1fps.frames.filter((frame) => frame.meanLuma > 8 && frame.stdLuma > 3 && frame.edgeDensity >= 1.2);
      const actionChanges = actionResult.diffs.filter((diff) => diff > 0.05).length;
      const requiredActionChanges = Math.max(1, Math.ceil(actionResult.diffs.length * 0.75));
      const changes1fps = sampledAt1fps.diffs.filter((diff) => diff > 0.05).length;
      const required1fpsChanges = Math.max(1, Math.ceil(sampledAt1fps.diffs.length * 0.25));
      const dwells = entry.actionMarks.slice(1).map((mark, index) => mark.actionStartMs - entry.actionMarks[index].atMs);
      const minDwellMs = Math.min(...dwells);
      const readable =
        readableActionFrames.length === actionResult.frames.length &&
        actionChanges >= requiredActionChanges &&
        readable1fps.length === sampledAt1fps.frames.length &&
        changes1fps >= required1fpsChanges &&
        minDwellMs >= MIN_DWELL_MS &&
        actionResult.width >= 640 &&
        actionResult.height >= 480;
      entry.samplingFps = SAMPLING_FPS;
      entry.sampledFrameCount = Math.floor(actionResult.durationMs / (1000 / SAMPLING_FPS));
      entry.readability = {
        actionFrames: actionResult.frames,
        actionFrameDiffs: actionResult.diffs,
        frames1fps: sampledAt1fps.frames,
        frameDiffs1fps: sampledAt1fps.diffs,
        minDwellMs,
        readableActionFrames: readableActionFrames.length,
        requiredActionChanges,
        actionChanges,
        readable1fpsFrames: readable1fps.length,
        required1fpsChanges,
        changes1fps,
        readable,
      };
      console.log(
        `verified ${entry.recordingId}: ${actionResult.durationMs} ms, actions=${actionResult.frames.length}, ` +
          `1fps=${sampledAt1fps.frames.length}, minDwell=${minDwellMs}ms, readable=${readable}`,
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
  compactFrom: "fixtures/thirdparty/recordings.revised.manifest.json",
  app: "tip-calculator",
  generatedBy: "tools/thirdparty/record-compact.mjs",
  plan: "fixtures/thirdparty/tip-calculator/recording-plan.compact.json",
  verification: {
    dwellPolicy: `>= ${DWELL_MS} ms after every meaningful action (minimum accepted ${MIN_DWELL_MS} ms)`,
    minDwellMs: MIN_DWELL_MS,
    dwellMs: DWELL_MS,
    typeDelayMs: TYPE_DELAY_MS,
    samplingFps: SAMPLING_FPS,
    cursor: "visible cursor overlay moves to and clicks every control",
    method:
      "Action frames sampled 350 ms after each action must be non-blank with text-like edge density, at least 75% of consecutive action frames must change; frames sampled at 1 fps must all be readable and at least 25% of consecutive 1 fps frames must change; every action must be followed by at least 1600 ms of dwell.",
  },
  note: "Only the webm file and neutral label are sent to Gemini. Flow ids, action marks and coverage stay local. Previous recording sets and fixtures/thirdparty/recordings.manifest.json and recordings.revised.manifest.json are unchanged.",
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
  console.error("compact recording set failed verification", failed.map((entry) => entry.recordingId), checks.failures.slice(0, 10));
  process.exitCode = 1;
}
