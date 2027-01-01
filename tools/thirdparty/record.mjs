/**
 * EL-07 — records the third-party Tip Calculator's recording-tier scenarios to neutral webm files.
 * Only the video files and neutral labels are ever uploaded to Gemini; scenario ids and steps stay
 * in this repository.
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
const MANIFEST_PATH = resolve(ROOT, "fixtures/thirdparty/recordings.manifest.json");
const THIRD_PARTY_ROOT = resolve(ROOT, "thirdparty");
const LOGICAL_APP = "application-c";
const VIEWPORT = { width: 1280, height: 900 };
const PAUSE_BEFORE_MS = 1200;
const PAUSE_BETWEEN_MS = 900;
const PAUSE_AFTER_MS = 1200;
const MIN_DWELL_MS = 800;

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const scenarioFile = JSON.parse(readFileSync(resolve(ROOT, "fixtures/thirdparty/tip-calculator/scenarios.json"), "utf8"));

async function perform(page, step) {
  switch (step.action) {
    case "setBill":
      await page.fill("#bill", String(step.value));
      return;
    case "setTip":
      await page.fill("#tip", String(step.value));
      return;
    case "clickPreset":
      await page.click(`.presets button[data-tip="${step.value}"]`);
      return;
    case "clickSplit":
      await page.click("#split-toggle");
      return;
    case "clickPeoplePlus":
      await page.click("#people-plus");
      return;
    default:
      throw new Error(`unsupported action ${step.action}`);
  }
}

async function recordAll() {
  mkdirSync(RECORDINGS_DIR, { recursive: true });
  const running = await startLabServer({ port: 0, root: THIRD_PARTY_ROOT });
  const browser = await chromium.launch({ headless: true });
  const tmpRoot = resolve(RECORDINGS_DIR, ".tmp-thirdparty");
  rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(tmpRoot, { recursive: true });
  const entries = [];
  try {
    for (const [index, scenario] of scenarioFile.tiers.recording.entries()) {
      const recordingId = `${LOGICAL_APP}_recording_${String(index + 1).padStart(2, "0")}`;
      const neutralLabel = `application-c-${index + 1}`;
      const tmpDir = resolve(tmpRoot, recordingId);
      mkdirSync(tmpDir, { recursive: true });
      const startedAt = Date.now();
      const context = await browser.newContext({ viewport: VIEWPORT, recordVideo: { dir: tmpDir, size: VIEWPORT } });
      const page = await context.newPage();
      await page.route("https://**", (route) => route.abort());
      const marks = [];
      try {
        await page.goto(`${running.baseUrl}/tip-calculator/`, { waitUntil: "load" });
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: "load" });
        await sleep(PAUSE_BEFORE_MS);
        for (const step of scenario.steps) {
          await perform(page, step);
          await sleep(PAUSE_BETWEEN_MS);
          marks.push({ action: step.action, atMs: Date.now() - startedAt });
        }
        await sleep(PAUSE_AFTER_MS);
      } finally {
        const video = page.video();
        await context.close();
        if (video === null) throw new Error("no video recorded");
        const target = resolve(RECORDINGS_DIR, `${recordingId}.webm`);
        rmSync(target, { force: true });
        await video.saveAs(target);
        await video.delete();
      }
      rmSync(tmpDir, { recursive: true, force: true });
      const bytes = readFileSync(resolve(RECORDINGS_DIR, `${recordingId}.webm`));
      entries.push({
        recordingId,
        neutralLabel,
        file: `recordings-local/${recordingId}.webm`,
        mimeType: "video/webm",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        container: { ebmlMagicOk: bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3, checkedBytes: 4 },
        actionMarks: marks,
        scenarioId: scenario.id,
        app: "tip-calculator",
      });
      console.log(`recorded ${recordingId} (${neutralLabel}) from ${scenario.id}`);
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
      const times = [Math.max(0, entry.actionMarks[0].atMs - PAUSE_BETWEEN_MS), ...entry.actionMarks.map((mark) => mark.atMs)];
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
          canvas.width = 256;
          canvas.height = 160;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          const frames = [];
          for (const timeMs of timesMs) {
            const target = Math.min(Math.max(timeMs / 1000, 0), Math.max(video.duration - 0.05, 0));
            await new Promise((resolveSeek) => {
              video.addEventListener("seeked", () => resolveSeek(null), { once: true });
              video.currentTime = target;
            });
            await new Promise((r) => requestAnimationFrame(() => r(null)));
            await new Promise((r) => setTimeout(r, 100));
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
        { src: `${playback.baseUrl}/${entry.recordingId}.webm`, timesMs: times },
      );
      const actionFrames = result.frames.slice(1);
      const readableFrames = actionFrames.filter((frame) => frame.meanLuma > 8 && frame.stdLuma > 3 && frame.edgeDensity >= 1.2);
      const distinctPairs = result.diffs.filter((diff) => diff > 0.12).length;
      const required = Math.max(1, Math.ceil(result.diffs.length / 2));
      const dwell = entry.actionMarks.map((mark, index) => (index === 0 ? mark.atMs - PAUSE_BEFORE_MS : mark.atMs - entry.actionMarks[index - 1].atMs));
      const minDwellMs = Math.min(...dwell);
      const readable = readableFrames.length === actionFrames.length && distinctPairs >= required && minDwellMs >= MIN_DWELL_MS && result.width >= 640 && result.height >= 480;
      entry.durationMs = result.durationMs;
      entry.width = result.width;
      entry.height = result.height;
      entry.readability = { actionFrames, frameDiffs: result.diffs, minDwellMs, readable };
      console.log(`verified ${entry.recordingId}: ${result.durationMs} ms, readableFrames=${readableFrames.length}/${actionFrames.length}, changes=${distinctPairs}/${result.diffs.length}, minDwell=${minDwellMs}ms, readable=${readable}`);
    }
  } finally {
    await context.close();
    await playback.close();
  }
}

const entries = await recordAll();
const browser = await chromium.launch({ headless: true });
try {
  await analyse(entries, browser);
} finally {
  await browser.close();
}
const manifest = {
  schemaVersion: 1,
  app: "tip-calculator",
  verification: { dwellMs: PAUSE_BETWEEN_MS, minDwellMs: MIN_DWELL_MS, method: "Frames at recorded action timestamps must be non-blank with text-like edge density and change between actions; dwell >= minimum." },
  note: "Only the webm file and neutral label are sent to Gemini. Scenario ids and action marks stay local.",
  recordings: entries,
};
writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`wrote ${MANIFEST_PATH}`);
if (entries.some((entry) => !entry.readability.readable || !entry.container.ebmlMagicOk)) {
  console.error("one or more third-party recordings failed verification");
  process.exitCode = 1;
}
