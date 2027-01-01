/**
 * EL-03 — Playwright recording harness.
 *
 * Records the 11 frozen recording-tier scenarios of the isolated demo applications to neutral
 * webm filenames under `recordings-local/` (git-ignored; recordings are evidence, not source),
 * then verifies each file's container integrity, duration, SHA-256 digest and visible-action
 * readability. It writes `fixtures/lab/recordings.manifest.json`, which never contains
 * application source, expected outcomes or answers.
 *
 * Only the webm file and its neutral `neutralLabel` are ever sent to Gemini. The scenario id,
 * application name and scenario steps stay in this local manifest.
 *
 * Usage:
 *   node tools/lab/record.mjs                 record every planned recording and verify
 *   node tools/lab/record.mjs --verify-only   verify existing files and rewrite the manifest
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { performStep, settle } from "./driver.mjs";
import { startLabServer } from "./serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const RECORDINGS_DIR = resolve(ROOT, "recordings-local");
const MANIFEST_PATH = resolve(ROOT, "fixtures/lab/recordings.manifest.json");
const VIEWPORT = { width: 1280, height: 800 };
const PAUSE_BEFORE_MS = 900;
const PAUSE_BETWEEN_MS = 650;
const PAUSE_AFTER_MS = 900;
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

const verifyOnly = process.argv.includes("--verify-only");

function readJson(path) {
  return JSON.parse(readFileSync(resolve(ROOT, path), "utf8"));
}

function recordingPath(recordingId) {
  return resolve(RECORDINGS_DIR, `${recordingId}.webm`);
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function buildScenarioIndex() {
  const index = new Map();
  for (const app of ["shopping", "booking"]) {
    const file = readJson(`fixtures/lab/scenarios/${app}.recording.json`);
    for (const scenario of file.scenarios) index.set(scenario.id, { app, scenario });
  }
  return index;
}

async function recordAll(plan, scenarioIndex) {
  mkdirSync(RECORDINGS_DIR, { recursive: true });
  const running = await startLabServer({ port: 0 });
  const browser = await chromium.launch({ headless: true });
  const tmpRoot = resolve(RECORDINGS_DIR, ".tmp-recordings");
  rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(tmpRoot, { recursive: true });
  try {
    for (const entry of plan.recordings) {
      const found = scenarioIndex.get(entry.scenarioId);
      if (!found) throw new Error(`recording plan references unknown scenario ${entry.scenarioId}`);
      const { app, scenario } = found;
      const tmpDir = resolve(tmpRoot, entry.recordingId);
      mkdirSync(tmpDir, { recursive: true });
      const context = await browser.newContext({
        viewport: VIEWPORT,
        recordVideo: { dir: tmpDir, size: VIEWPORT },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      try {
        await page.goto(`${running.baseUrl}/${app}/`, { waitUntil: "load" });
        await settle(page);
        await sleep(PAUSE_BEFORE_MS);
        for (const step of scenario.steps) {
          await performStep(page, app, step);
          await settle(page);
          await sleep(PAUSE_BETWEEN_MS);
        }
        await sleep(PAUSE_AFTER_MS);
      } finally {
        const video = page.video();
        await context.close();
        if (video === null) throw new Error(`no video recorded for ${entry.recordingId}`);
        const target = recordingPath(entry.recordingId);
        rmSync(target, { force: true });
        await video.saveAs(target);
        await video.delete();
      }
      rmSync(tmpDir, { recursive: true, force: true });
      console.log(`recorded ${entry.recordingId} (${entry.neutralLabel}) from scenario ${entry.scenarioId}`);
    }
  } finally {
    await browser.close();
    await running.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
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
    const contentType = extname(target) === ".webm" ? "video/webm" : "application/octet-stream";
    if (typeof range === "string" && range.startsWith("bytes=")) {
      const [startText, endText] = range.slice("bytes=".length).split("-");
      const start = Number.parseInt(startText ?? "0", 10);
      const end = endText === undefined || endText === "" ? data.length - 1 : Number.parseInt(endText, 10);
      const chunk = data.subarray(start, end + 1);
      response.writeHead(206, {
        "content-type": contentType,
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${data.length}`,
        "content-length": String(chunk.length),
      });
      response.end(chunk);
      return;
    }
    response.writeHead(200, { "content-type": contentType, "accept-ranges": "bytes", "content-length": String(data.length) });
    response.end(data);
  });
  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolveServer({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
      });
    });
  });
}

/**
 * Loads each recording in headless Chromium, reports duration and dimensions, and samples frames
 * to prove the recorded UI is visible and changing (not a blank or frozen surface).
 */
async function analyseRecordings(entries, browser) {
  const playback = await startPlaybackServer();
  const context = await browser.newContext({ viewport: { width: 960, height: 640 } });
  const page = await context.newPage();
  try {
    for (const entry of entries) {
      const file = recordingPath(entry.recordingId);
      await page.goto(`${playback.baseUrl}/__frame-host`, { waitUntil: "load" });
      const stats = await page.evaluate(async (src) => {
        const video = document.createElement("video");
        video.muted = true;
        video.preload = "auto";
        video.src = src;
        document.body.appendChild(video);
        await new Promise((resolveMeta, rejectMeta) => {
          video.addEventListener("loadedmetadata", resolveMeta, { once: true });
          video.addEventListener("error", () => rejectMeta(new Error("video failed to load")), { once: true });
        });
        const duration = video.duration;
        const canvas = document.createElement("canvas");
        canvas.width = 192;
        canvas.height = 120;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const frames = [];
        const fractions = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
        for (const fraction of fractions) {
          const targetTime = Math.min(Math.max(duration * fraction, 0), Math.max(duration - 0.05, 0));
          await new Promise((resolveSeek) => {
            const done = () => resolveSeek(null);
            video.addEventListener("seeked", done, { once: true });
            video.currentTime = targetTime;
          });
          await new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null)));
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 120));
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let sum = 0;
          let sumSq = 0;
          let lumaCount = 0;
          const lumaPixels = [];
          for (let index = 0; index < data.length; index += 4) {
            const luma = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
            sum += luma;
            sumSq += luma * luma;
            lumaCount += 1;
            lumaPixels.push(luma);
          }
          const mean = sum / lumaCount;
          const variance = Math.max(sumSq / lumaCount - mean * mean, 0);
          frames.push({
            atMs: Math.round(targetTime * 1000),
            meanLuma: Number(mean.toFixed(2)),
            stdLuma: Number(Math.sqrt(variance).toFixed(2)),
            pixels: lumaPixels,
          });
        }
        let distinctFrames = 0;
        let maxMeanAbsDiff = 0;
        for (let index = 1; index < frames.length; index += 1) {
          const a = frames[index - 1].pixels;
          const b = frames[index].pixels;
          let total = 0;
          for (let p = 0; p < Math.min(a.length, b.length); p += 1) total += Math.abs(a[p] - b[p]);
          const meanAbs = total / Math.min(a.length, b.length);
          maxMeanAbsDiff = Math.max(maxMeanAbsDiff, meanAbs);
          if (meanAbs > 0.35) distinctFrames += 1;
        }
        return {
          durationMs: Math.round(duration * 1000),
          width: video.videoWidth,
          height: video.videoHeight,
          frames: frames.map(({ pixels, ...rest }) => rest),
          distinctFramePairs: distinctFrames,
          maxMeanAbsDiff: Number(maxMeanAbsDiff.toFixed(3)),
        };
      }, `${playback.baseUrl}/${entry.recordingId}.webm`);
      const brightnessOk = stats.frames.every((frame) => frame.meanLuma > 5 && frame.stdLuma > 2);
      const minChangingPairs = stats.durationMs >= 5000 ? 2 : 1;
      const readable = brightnessOk && stats.distinctFramePairs >= minChangingPairs && stats.width >= 640 && stats.height >= 480;
      entry.verification = stats;
      entry.readable = readable;
      console.log(
        `verified ${entry.recordingId}: ${stats.durationMs} ms, ${stats.width}x${stats.height}, ` +
          `${stats.distinctFramePairs} changing frame pairs, readable=${readable}`,
      );
    }
  } finally {
    await context.close();
    await playback.close();
  }
}

async function main() {
  const plan = readJson("fixtures/lab/recording-plan.json");
  const scenarioIndex = buildScenarioIndex();
  const entries = plan.recordings.map((entry) => ({
    recordingId: entry.recordingId,
    neutralLabel: entry.neutralLabel,
    app: entry.app,
    scenarioId: entry.scenarioId,
    file: `recordings-local/${entry.recordingId}.webm`,
    mimeType: "video/webm",
  }));

  if (!verifyOnly) await recordAll(plan, scenarioIndex);

  for (const entry of entries) {
    const file = recordingPath(entry.recordingId);
    if (!existsSync(file)) throw new Error(`missing recording ${entry.recordingId}; run npm run lab:record`);
    const bytes = readFileSync(file);
    const header = bytes.subarray(0, 4);
    const containerOk = header.equals(WEBM_MAGIC);
    entry.bytes = bytes.length;
    entry.sha256 = sha256File(file);
    entry.container = { ebmlMagicOk: containerOk, checkedBytes: header.length };
  }

  const browser = await chromium.launch({ headless: true });
  try {
    await analyseRecordings(entries, browser);
  } finally {
    await browser.close();
  }

  const manifest = {
    schemaVersion: 1,
    fixtureSet: "el02-lab-v1",
    generatedBy: "tools/lab/record.mjs",
    note:
      "Recordings live under recordings-local/ (git-ignored). Only the webm file and the neutral " +
      "label are ever sent to Gemini; scenario ids, application names and steps stay local.",
    recordings: entries.map((entry) => ({
      recordingId: entry.recordingId,
      neutralLabel: entry.neutralLabel,
      file: entry.file,
      mimeType: entry.mimeType,
      bytes: entry.bytes,
      sha256: entry.sha256,
      durationMs: entry.verification.durationMs,
      width: entry.verification.width,
      height: entry.verification.height,
      container: entry.container,
      readability: {
        sampledFrames: entry.verification.frames,
        distinctFramePairs: entry.verification.distinctFramePairs,
        maxMeanAbsDiff: entry.verification.maxMeanAbsDiff,
        readable: entry.readable,
      },
      // Local-only provenance kept in this manifest; never included in a Gemini request.
      scenarioId: entry.scenarioId,
      app: entry.app,
    })),
  };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const failed = manifest.recordings.filter((entry) => !entry.readability.readable || !entry.container.ebmlMagicOk);
  console.log(`wrote ${MANIFEST_PATH}`);
  console.log(`recordings: ${manifest.recordings.length}, readable: ${manifest.recordings.length - failed.length}, failed: ${failed.length}`);
  if (failed.length > 0) {
    console.error(`readability or container check failed for: ${failed.map((entry) => entry.recordingId).join(", ")}`);
    process.exitCode = 1;
  }
}

await main();
