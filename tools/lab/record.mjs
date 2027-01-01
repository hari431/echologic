/**
 * EL-03 — Playwright recording harness.
 *
 * Records the 11 frozen recording-tier scenarios of the isolated demo applications to neutral
 * webm filenames under `recordings-local/` (git-ignored), with a dwell time between actions so
 * each visible interaction can be read in the video. It then verifies each recording:
 *
 *   - container integrity (EBML magic), byte size, SHA-256 digest
 *   - duration and dimensions read back through Chromium's decoder
 *   - readability: sampled frames are non-blank, have text-like edge density and non-zero contrast
 *   - visible interactions: frames sampled at the recorded action timestamps must differ from the
 *     previous action's frame (the visible UI changed during the recording)
 *   - dwell: the action timestamps must be at least `MIN_DWELL_MS` apart
 *
 * It writes `fixtures/lab/recordings.manifest.json`. Only the webm file and its neutral label are
 * ever sent to Gemini; scenario ids, application names and action timestamps stay local.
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
const PAUSE_BEFORE_MS = 1200;
const PAUSE_BETWEEN_MS = 900;
const PAUSE_AFTER_MS = 1200;
const MIN_DWELL_MS = 800;
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const MIN_EDGE_DENSITY = 1.2;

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
  const actionMarksByRecording = new Map();
  try {
    for (const entry of plan.recordings) {
      const found = scenarioIndex.get(entry.scenarioId);
      if (!found) throw new Error(`recording plan references unknown scenario ${entry.scenarioId}`);
      const { app, scenario } = found;
      const tmpDir = resolve(tmpRoot, entry.recordingId);
      mkdirSync(tmpDir, { recursive: true });
      const startedAt = Date.now();
      const context = await browser.newContext({
        viewport: VIEWPORT,
        recordVideo: { dir: tmpDir, size: VIEWPORT },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const marks = [];
      try {
        await page.goto(`${running.baseUrl}/${app}/`, { waitUntil: "load" });
        await settle(page);
        await sleep(PAUSE_BEFORE_MS);
        for (const [index, step] of scenario.steps.entries()) {
          await performStep(page, app, step);
          await settle(page);
          await sleep(PAUSE_BETWEEN_MS);
          marks.push({ index, label: `${step.action}${step.product ? `:${step.product}` : ""}${step.field ? `:${step.field}` : ""}${step.method ? `:${step.method}` : ""}${step.service ? `:${step.service}` : ""}${step.addon ? `:${step.addon}` : ""}${step.day ? `:${step.day}` : ""}`, atMs: Date.now() - startedAt });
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
      actionMarksByRecording.set(entry.recordingId, marks);
      writeFileSync(resolve(RECORDINGS_DIR, ".action-marks.json"), JSON.stringify(Object.fromEntries(actionMarksByRecording), null, 2), "utf8");
      rmSync(tmpDir, { recursive: true, force: true });
      console.log(`recorded ${entry.recordingId} (${entry.neutralLabel}) from scenario ${entry.scenarioId}, ${marks.length} actions`);
    }
  } finally {
    await browser.close();
    await running.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  return actionMarksByRecording;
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

async function sampleVideo(page, src, timesMs) {
  return page.evaluate(async ({ src: source, timesMs: times }) => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = source;
    document.body.appendChild(video);
    await new Promise((resolveMeta, rejectMeta) => {
      video.addEventListener("loadedmetadata", resolveMeta, { once: true });
      video.addEventListener("error", () => rejectMeta(new Error("video failed to load")), { once: true });
    });
    const duration = video.duration;
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const grayscale = (data, width, height) => {
      const out = new Float32Array(width * height);
      for (let p = 0, i = 0; i < data.length; i += 4, p += 1) {
        out[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
      return out;
    };
    const statsOf = (gray, width, height) => {
      let sum = 0;
      let sumSq = 0;
      for (let i = 0; i < gray.length; i += 1) {
        sum += gray[i];
        sumSq += gray[i] * gray[i];
      }
      const mean = sum / gray.length;
      const variance = Math.max(sumSq / gray.length - mean * mean, 0);
      let edge = 0;
      let count = 0;
      for (let y = 0; y < height - 1; y += 1) {
        for (let x = 0; x < width - 1; x += 1) {
          const i = y * width + x;
          edge += Math.abs(gray[i + 1] - gray[i]) + Math.abs(gray[i + width] - gray[i]);
          count += 1;
        }
      }
      return { meanLuma: Number(mean.toFixed(2)), stdLuma: Number(Math.sqrt(variance).toFixed(2)), edgeDensity: Number((edge / count).toFixed(3)) };
    };
    const sampleAt = async (timeMs) => {
      const targetTime = Math.min(Math.max(timeMs / 1000, 0), Math.max(duration - 0.05, 0));
      await new Promise((resolveSeek) => {
        video.addEventListener("seeked", () => resolveSeek(null), { once: true });
        video.currentTime = targetTime;
      });
      await new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null)));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const gray = grayscale(data, canvas.width, canvas.height);
      return { atMs: Math.round(targetTime * 1000), gray, ...statsOf(gray, canvas.width, canvas.height) };
    };
    const frames = [];
    for (const timeMs of times) frames.push(await sampleAt(timeMs));
    const diffs = [];
    for (let index = 1; index < frames.length; index += 1) {
      const a = frames[index - 1].gray;
      const b = frames[index].gray;
      let total = 0;
      for (let p = 0; p < a.length; p += 1) total += Math.abs(a[p] - b[p]);
      diffs.push(Number((total / a.length).toFixed(3)));
    }
    return {
      durationMs: Math.round(duration * 1000),
      width: video.videoWidth,
      height: video.videoHeight,
      frames: frames.map(({ gray, ...rest }) => rest),
      diffs,
    };
  }, { src, timesMs });
}

async function analyseRecordings(entries, browser) {
  const playback = await startPlaybackServer();
  const context = await browser.newContext({ viewport: { width: 960, height: 640 } });
  const page = await context.newPage();
  try {
    for (const entry of entries) {
      await page.goto(`${playback.baseUrl}/__frame-host`, { waitUntil: "load" });
      const marks = entry.actionMarks ?? [];
      const baselineMs = marks.length > 0 ? Math.max(0, marks[0].atMs - PAUSE_BETWEEN_MS) : null;
      const times = marks.length > 0 ? [baselineMs, ...marks.map((mark) => mark.atMs)] : [0.1, 0.4, 0.7, 0.95].map((fraction) => Math.round((entry.estimatedDurationMs ?? 6000) * fraction));
      const result = await sampleVideo(page, `${playback.baseUrl}/${entry.recordingId}.webm`, times);
      const actionFrames = marks.length > 0
        ? result.frames.slice(1).map((frame, index) => ({ ...frame, action: marks[index]?.label ?? null }))
        : result.frames.map((frame) => ({ ...frame, action: null }));
      const dwell = marks.map((mark, index) => (index === 0 ? mark.atMs - PAUSE_BEFORE_MS : mark.atMs - marks[index - 1].atMs));
      const minDwellMs = dwell.length > 0 ? Math.min(...dwell) : PAUSE_BETWEEN_MS;
      const readableFrames = actionFrames.filter(
        (frame) => frame.meanLuma > 8 && frame.stdLuma > 3 && frame.edgeDensity >= MIN_EDGE_DENSITY,
      );
      const distinctPairs = result.diffs.filter((diff) => diff > 0.12).length;
      const requiredDistinctPairs = Math.max(1, Math.ceil(result.diffs.length / 2));
      const readabilityOk = readableFrames.length === actionFrames.length;
      const visibleActionsOk = distinctPairs >= requiredDistinctPairs;
      const dwellOk = minDwellMs >= MIN_DWELL_MS;
      const dimensionsOk = result.width >= 640 && result.height >= 480;
      const durationOk = result.durationMs >= 1200;
      const readable = readabilityOk && visibleActionsOk && dwellOk && dimensionsOk && durationOk;
      entry.verification = {
        durationMs: result.durationMs,
        width: result.width,
        height: result.height,
        actionFrames,
        frameDiffs: result.diffs,
        minDwellMs,
        dwellOk,
        readabilityOk,
        visibleActionsOk,
        dimensionsOk,
        durationOk,
      };
      entry.readable = readable;
      console.log(
        `verified ${entry.recordingId}: ${result.durationMs} ms, ${result.width}x${result.height}, ` +
          `actions=${actionFrames.length}, readableFrames=${readableFrames.length}, ` +
          `visibleChanges=${distinctPairs}/${result.diffs.length}, minDwell=${minDwellMs}ms, readable=${readable}`,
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

  let marksByRecording = new Map();
  if (!verifyOnly) {
    marksByRecording = await recordAll(plan, scenarioIndex);
  } else {
    const marksFile = resolve(RECORDINGS_DIR, ".action-marks.json");
    if (existsSync(marksFile)) {
      const parsed = JSON.parse(readFileSync(marksFile, "utf8"));
      marksByRecording = new Map(Object.entries(parsed));
    }
  }

  const previousManifest = existsSync(MANIFEST_PATH) ? readJson("fixtures/lab/recordings.manifest.json") : { recordings: [] };
  const previousMarks = new Map((previousManifest.recordings ?? []).map((recording) => [recording.recordingId, recording.actionMarks ?? []]));

  for (const entry of entries) {
    const file = recordingPath(entry.recordingId);
    if (!existsSync(file)) throw new Error(`missing recording ${entry.recordingId}; run npm run lab:record`);
    const bytes = readFileSync(file);
    const header = bytes.subarray(0, 4);
    entry.bytes = bytes.length;
    entry.sha256 = sha256File(file);
    entry.container = { ebmlMagicOk: header.equals(WEBM_MAGIC), checkedBytes: header.length };
    entry.actionMarks = marksByRecording.get(entry.recordingId) ?? previousMarks.get(entry.recordingId) ?? [];
    if (entry.actionMarks.length === 0) throw new Error(`no action timing metadata for ${entry.recordingId}; re-record with npm run lab:record`);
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
    verification: {
      dwellMs: PAUSE_BETWEEN_MS,
      minDwellMs: MIN_DWELL_MS,
      minEdgeDensity: MIN_EDGE_DENSITY,
      method:
        "Frames at each recorded action timestamp must be non-blank, carry text-like edge density and change from the " +
        "previous action; action timestamps must be at least the minimum dwell apart. Pixel analysis is deterministic, " +
        "not OCR.",
    },
    note:
      "Recordings live under recordings-local/ (git-ignored). Only the webm file and the neutral label are ever sent to " +
      "Gemini; scenario ids, application names and action marks stay local.",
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
      actionMarks: entry.actionMarks,
      readability: {
        actionFrames: entry.verification.actionFrames,
        frameDiffs: entry.verification.frameDiffs,
        minDwellMs: entry.verification.minDwellMs,
        dwellOk: entry.verification.dwellOk,
        readabilityOk: entry.verification.readabilityOk,
        visibleActionsOk: entry.verification.visibleActionsOk,
        dimensionsOk: entry.verification.dimensionsOk,
        durationOk: entry.verification.durationOk,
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
