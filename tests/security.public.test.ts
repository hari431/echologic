import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GET as healthGet } from "../app/api/health/route.js";
import { GET as statusGet } from "../app/api/status/route.js";
import { GET as libraryGet } from "../app/api/library/route.js";
import { POST as importPost } from "../app/api/models/import/route.js";
import { POST as simulatePost } from "../app/api/simulate/route.js";
import { POST as scenarioPost } from "../app/api/scenario/route.js";
import { GET as verifyGet, POST as verifyPost } from "../app/api/verify/scenarios/route.js";
import { POST as mutationPost } from "../app/api/mutations/run/route.js";
import { POST as extractPost } from "../app/api/extract/route.js";
import { ExtractionService, setSharedExtractionService } from "../src/server/extract-service.js";
import { resetRouteGuards, claimRoute, routePolicy } from "../src/server/route-guards.js";
import { resetSessionState, sessionPaths, verifySessionToken } from "../src/server/sessions.js";
import { getOperatingConfig, PUBLIC_LIMITS } from "../src/server/operating-mode.js";
import { cleanupStaleUploads, createFsTempStore, activeUploadDirectoriesSnapshot } from "../src/extract/temp-store.js";
import { probeMediaMetadata } from "../src/server/media-metadata.js";
import { minimalMutationEnvironment } from "../src/server/mutation-environment.js";
import { defaultModelRegistry } from "../src/registry/model-registry.js";
import { tinyModel } from "./helpers.js";

const ORIGINAL_ENV = { ...process.env };
const ENV_KEYS = [
  "ECHOLOGIC_MODE",
  "ECHOLOGIC_SESSION_SECRET",
  "ECHOLOGIC_PUBLIC_ORIGIN",
  "ECHOLOGIC_DATA_DIR",
  "ECHOLOGIC_MODEL_STORE",
  "ECHOLOGIC_EVIDENCE_STORE",
  "GEMINI_API_KEY",
  "EXTRACTION_DIAGNOSTICS",
  "GEMINI_MAX_GENERATION_REQUESTS",
];
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const sampleModel = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/import-samples/parcel-postage.model.json"), "utf8"));
const sampleBundle = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/import-samples/parcel-postage.scenarios.json"), "utf8"));
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "echologic-security-"));
  tempDirs.push(dir);
  return dir;
}

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function configurePublic(dir: string, options: { secret?: string | null; apiKey?: string } = {}): void {
  process.env.ECHOLOGIC_MODE = "public";
  if (options.secret === null) delete process.env.ECHOLOGIC_SESSION_SECRET;
  else process.env.ECHOLOGIC_SESSION_SECRET = options.secret ?? SECRET;
  delete process.env.ECHOLOGIC_PUBLIC_ORIGIN;
  process.env.ECHOLOGIC_DATA_DIR = dir;
  delete process.env.ECHOLOGIC_MODEL_STORE;
  delete process.env.ECHOLOGIC_EVIDENCE_STORE;
  if (options.apiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = options.apiKey;
  delete process.env.EXTRACTION_DIAGNOSTICS;
  resetRouteGuards();
  resetSessionState();
  setSharedExtractionService(
    new ExtractionService({
      apiKey: options.apiKey,
      usageLogPath: join(dir, "usage.jsonl"),
      budgetStatePath: join(dir, "budget.json"),
    }),
  );
}

function configureLocal(dir: string): void {
  process.env.ECHOLOGIC_MODE = "local";
  delete process.env.ECHOLOGIC_SESSION_SECRET;
  delete process.env.ECHOLOGIC_PUBLIC_ORIGIN;
  process.env.ECHOLOGIC_DATA_DIR = dir;
  process.env.ECHOLOGIC_MODEL_STORE = join(dir, "local-models");
  process.env.ECHOLOGIC_EVIDENCE_STORE = join(dir, "local-evidence");
  delete process.env.GEMINI_API_KEY;
  delete process.env.EXTRACTION_DIAGNOSTICS;
  resetRouteGuards();
  resetSessionState();
  setSharedExtractionService(
    new ExtractionService({
      apiKey: undefined,
      usageLogPath: join(dir, "usage.jsonl"),
      budgetStatePath: join(dir, "budget.json"),
    }),
  );
}

afterEach(() => {
  restoreEnv();
  resetRouteGuards();
  resetSessionState();
  setSharedExtractionService(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function url(path: string): string {
  return `http://localhost${path}`;
}

function cookiePair(response: Response): string {
  const header = response.headers.get("set-cookie");
  expect(header, "session cookie header").toBeTruthy();
  return (header as string).split(";")[0] as string;
}

async function newPublicSession(): Promise<string> {
  const response = await libraryGet(new Request(url("/api/library")));
  expect(response.status).toBe(200);
  return cookiePair(response);
}

function jsonRequest(path: string, options: { body?: unknown; cookie?: string; method?: string; origin?: string | null; extraHeaders?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json", ...(options.extraHeaders ?? {}) };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.origin === undefined) headers["origin"] = "http://localhost";
  else if (options.origin !== null) headers["origin"] = options.origin;
  return new Request(url(path), {
    method: options.method ?? "POST",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function bindJson(response: Response): Promise<any> {
  return (await response.json()) as any;
}

async function importModel(cookie: string, model: unknown): Promise<{ status: number; body: any }> {
  const response = await importPost(jsonRequest("/api/models/import", { cookie, body: model }));
  return { status: response.status, body: await bindJson(response) };
}

function ebmlSize(length: number): Buffer {
  if (length < 0x7f) return Buffer.from([0x80 | length]);
  const buffer = Buffer.alloc(2);
  buffer[0] = 0x40 | ((length >> 8) & 0x3f);
  buffer[1] = length & 0xff;
  return buffer;
}

function ebmlElement(idHex: string, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from(idHex, "hex"), ebmlSize(payload.length), payload]);
}

function makeWebm(durationMs: number): Buffer {
  const timecodeScale = ebmlElement("2ad7b1", Buffer.from([0x0f, 0x42, 0x40]));
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(durationMs, 0);
  const info = ebmlElement("1549a966", Buffer.concat([timecodeScale, ebmlElement("4489", duration)]));
  const segment = ebmlElement("18538067", info);
  const header = ebmlElement("1a45dfa3", Buffer.alloc(0));
  return Buffer.concat([header, segment]);
}

function makeMp4(durationMs: number): Buffer {
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write("ftyp", 4, "latin1");
  ftyp.write("isom", 8, "latin1");
  const mvhdPayload = Buffer.alloc(20);
  mvhdPayload.writeUInt32BE(0, 0);
  mvhdPayload.writeUInt32BE(1000, 12);
  mvhdPayload.writeUInt32BE(durationMs, 16);
  const mvhd = Buffer.alloc(8 + mvhdPayload.length);
  mvhd.writeUInt32BE(8 + mvhdPayload.length, 0);
  mvhd.write("mvhd", 4, "latin1");
  mvhdPayload.copy(mvhd, 8);
  const moov = Buffer.alloc(8 + mvhd.length);
  moov.writeUInt32BE(8 + mvhd.length, 0);
  moov.write("moov", 4, "latin1");
  mvhd.copy(moov, 8);
  return Buffer.concat([ftyp, moov]);
}

function blobPart(buffer: Buffer): BlobPart {
  return new Uint8Array(buffer) as unknown as BlobPart;
}

function formRequest(path: string, cookie: string | null, form: FormData, origin?: string | null): Request {
  const headers: Record<string, string> = {};
  if (cookie !== null) headers["cookie"] = cookie;
  if (origin === undefined) headers["origin"] = "http://localhost";
  else if (origin !== null) headers["origin"] = origin;
  return new Request(url(path), { method: "POST", headers, body: form });
}

function streamBody(totalBytes: number, chunkSize = 64 * 1024): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunkSize, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
}

describe("EL-09-B operating modes and fail-closed configuration", () => {
  it("fails closed in public mode when the session secret is missing or weak", async () => {
    const dir = tempDir();
    configurePublic(dir, { secret: null });
    expect(getOperatingConfig().publicReady).toBe(false);
    const health = await healthGet();
    expect(health.status).toBe(503);
    const healthBody = await bindJson(health);
    expect(healthBody.checks.configuration.ok).toBe(false);

    const library = await libraryGet(new Request(url("/api/library")));
    expect(library.status).toBe(503);
    expect((await bindJson(library)).error).toBe("public-configuration-incomplete");

    const imported = await importPost(jsonRequest("/api/models/import", { body: sampleModel }));
    expect(imported.status).toBe(503);
    expect((await bindJson(imported)).error).toBe("public-configuration-incomplete");

    configurePublic(dir, { secret: "too-short" });
    expect(getOperatingConfig().publicReady).toBe(false);

    process.env.ECHOLOGIC_MODE = "staging";
    process.env.ECHOLOGIC_SESSION_SECRET = SECRET;
    expect(getOperatingConfig().publicReady).toBe(false);
    expect((await libraryGet(new Request(url("/api/library")))).status).toBe(503);
  });

  it("issues a signed HttpOnly anonymous session cookie and rejects tampering with a fresh identity", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const first = await libraryGet(new Request(url("/api/library")));
    const header = first.headers.get("set-cookie") as string;
    expect(header).toContain("echologic_session=");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    const cookie = cookiePair(first);
    const token = cookie.slice(cookie.indexOf("=") + 1);
    const [sessionId, signature] = token.split(".");
    expect(sessionId).toMatch(/^[a-f0-9]{32}$/);
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(verifySessionToken(token, SECRET)).toBe(sessionId);
    expect(verifySessionToken(token, "another-secret-another-secret-another-secret")).toBeNull();
    const paths = sessionPaths(dir, sessionId as string);
    expect(existsSync(paths.dir)).toBe(true);

    const imported = await importModel(cookie, sampleModel);
    expect(imported.status).toBe(200);
    expect(imported.body.ok).toBe(true);

    const tamperedId = `${sessionId?.charAt(0) === "a" ? "b" : "a"}${(sessionId as string).slice(1)}.${signature}`;
    const tamperedResponse = await libraryGet(new Request(url("/api/library"), { headers: { cookie: `echologic_session=${tamperedId}` } }));
    expect(tamperedResponse.status).toBe(200);
    const newCookie = cookiePair(tamperedResponse);
    expect(newCookie).not.toBe(cookie);
    const tamperedBody = await bindJson(tamperedResponse);
    expect(tamperedBody.models.some((model: any) => model.id === imported.body.entryId)).toBe(false);

    const forged = await libraryGet(
      new Request(url("/api/library"), { headers: { cookie: `echologic_session=${sessionId}.${"0".repeat(64)}` } }),
    );
    expect(forged.status).toBe(200);
    expect(cookiePair(forged)).not.toBe(cookie);
  });

  it("isolates imported models per session across read, simulate, scenario and verification APIs", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const sessionA = await newPublicSession();
    const sessionB = await newPublicSession();
    const imported = await importModel(sessionA, sampleModel);
    expect(imported.status).toBe(200);
    const modelId = imported.body.entryId as string;

    const libraryA = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie: sessionA } })));
    const libraryB = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie: sessionB } })));
    expect(libraryA.models.some((model: any) => model.id === modelId)).toBe(true);
    expect(libraryB.models.some((model: any) => model.id === modelId)).toBe(false);
    expect(libraryB.models.every((model: any) => model.origin === "builtin")).toBe(true);

    const simulateA = await simulatePost(jsonRequest("/api/simulate", { cookie: sessionA, body: { modelId, steps: [] } }));
    expect(simulateA.status).toBe(200);
    const simulateB = await simulatePost(jsonRequest("/api/simulate", { cookie: sessionB, body: { modelId, steps: [] } }));
    expect(simulateB.status).toBe(404);
    const scenarioB = await scenarioPost(jsonRequest("/api/scenario", { cookie: sessionB, body: { modelId, tier: "recording", scenarioId: "x" } }));
    expect(scenarioB.status).toBe(404);
    const evidenceReadB = await verifyGet(new Request(url(`/api/verify/scenarios?modelId=${modelId}`), { headers: { cookie: sessionB } }));
    expect(evidenceReadB.status).toBe(404);
    const evidenceWriteB = await verifyPost(jsonRequest("/api/verify/scenarios", { cookie: sessionB, body: { modelId, bundle: sampleBundle } }));
    expect(evidenceWriteB.status).toBe(404);

    const evidenceListB = await bindJson(await verifyGet(new Request(url("/api/verify/scenarios"), { headers: { cookie: sessionB } })));
    expect(evidenceListB.evidence).toEqual([]);
  });

  it("keeps committed reference models and historical reports readable but immutable in public mode", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const library = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie } })));
    expect(library.models.map((model: any) => model.id)).toEqual([
      "reference-shopping",
      "reference-booking",
      "live-shopping-recovered",
      "tip-calculator-extracted",
    ]);
    expect(library.reports.mutations.every((entry: any) => entry.runnable === false)).toBe(true);
    expect(library.reports.mutations.some((entry: any) => /historical report/i.test(entry.label))).toBe(true);

    const referenceModel = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/reference/shopping.model.json"), "utf8"));
    const duplicate = await importModel(cookie, referenceModel);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.status).toBe("duplicate");
    const afterDuplicate = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie } })));
    expect(afterDuplicate.models).toHaveLength(4);
    expect(afterDuplicate.registry.userCount).toBe(0);

    const referenceEvidence = await verifyPost(
      jsonRequest("/api/verify/scenarios", { cookie, body: { modelId: "reference-shopping", bundle: sampleBundle } }),
    );
    expect(referenceEvidence.status).toBe(403);
    expect((await bindJson(referenceEvidence)).error).toBe("reference-model-immutable");
  });

  it("isolates scenario evidence, blocks evidence overwrites and keeps other sessions from writing it", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const sessionA = await newPublicSession();
    const sessionB = await newPublicSession();
    const imported = await importModel(sessionA, sampleModel);
    const modelId = imported.body.entryId as string;

    const saved = await verifyPost(jsonRequest("/api/verify/scenarios", { cookie: sessionA, body: { modelId, bundle: sampleBundle } }));
    expect([200, 422]).toContain(saved.status);
    const token = sessionA.slice(sessionA.indexOf("=") + 1);
    const sessionId = token.split(".")[0] as string;
    const evidenceFile = join(sessionPaths(dir, sessionId).evidenceDir, `${modelId}.json`);
    expect(existsSync(evidenceFile)).toBe(true);
    const original = readFileSync(evidenceFile, "utf8");

    const overwrite = await verifyPost(jsonRequest("/api/verify/scenarios", { cookie: sessionA, body: { modelId, bundle: sampleBundle } }));
    expect(overwrite.status).toBe(409);
    expect((await bindJson(overwrite)).error).toBe("evidence-already-saved");

    const crossWrite = await verifyPost(jsonRequest("/api/verify/scenarios", { cookie: sessionB, body: { modelId, bundle: sampleBundle } }));
    expect(crossWrite.status).toBe(404);
    expect(readFileSync(evidenceFile, "utf8")).toBe(original);

    const listA = await bindJson(await verifyGet(new Request(url("/api/verify/scenarios"), { headers: { cookie: sessionA } })));
    expect(listA.evidence.map((entry: any) => entry.modelId)).toContain(modelId);
  });

  it("persists session models and signed identity on disk across handler restarts", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const imported = await importModel(cookie, sampleModel);
    const modelId = imported.body.entryId as string;
    const token = cookie.slice(cookie.indexOf("=") + 1);
    const sessionId = verifySessionToken(token, SECRET);
    expect(sessionId).not.toBeNull();

    resetRouteGuards();
    resetSessionState();
    const library = await libraryGet(new Request(url("/api/library"), { headers: { cookie } }));
    expect(library.status).toBe(200);
    expect(library.headers.get("set-cookie")).toBeNull();
    const body = await bindJson(library);
    expect(body.models.some((model: any) => model.id === modelId)).toBe(true);
    const freshRegistry = defaultModelRegistry({ storeDir: sessionPaths(dir, sessionId as string).registryDir });
    expect(freshRegistry.find(modelId)?.id).toBe(modelId);
  });
});

describe("EL-09-B mutation execution security", () => {
  it("disables server-side mutation execution in public mode and blocks bypasses", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const blocked = await mutationPost(jsonRequest("/api/mutations/run", { cookie, body: { ids: ["M-01"] } }));
    expect(blocked.status).toBe(403);
    expect((await bindJson(blocked)).error).toBe("mutation-run-disabled");

    const noOrigin = await mutationPost(
      jsonRequest("/api/mutations/run", { cookie, body: { ids: ["M-01"] }, origin: null }),
    );
    expect(noOrigin.status).toBe(403);
    expect((await bindJson(noOrigin)).error).toBe("cross-origin-request-blocked");
    expect(existsSync(join(dir, "mutation-runs"))).toBe(false);
  });

  it("preserves local mutation routing while rejecting cross-origin calls and invalid selections", async () => {
    const dir = tempDir();
    configureLocal(dir);
    const crossOrigin = await mutationPost(jsonRequest("/api/mutations/run", { body: { ids: ["M-01"] }, origin: "https://evil.example" }));
    expect(crossOrigin.status).toBe(403);
    const invalid = await mutationPost(jsonRequest("/api/mutations/run", { body: { ids: [] }, origin: null }));
    expect(invalid.status).toBe(400);
    expect((await bindJson(invalid)).error).toBe("no-mutants-selected");
  });

  it("strips inherited secrets from the mutation subprocess environment", () => {
    const env = minimalMutationEnvironment({
      PATH: "/usr/bin",
      SYSTEMROOT: "C:\\Windows",
      GEMINI_API_KEY: "secret-key",
      ECHOLOGIC_SESSION_SECRET: SECRET,
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      NODE_OPTIONS: "--require evil",
    });
    expect(env["PATH"]).toBe("/usr/bin");
    expect(env["SYSTEMROOT"]).toBe("C:\\Windows");
    expect(env["GEMINI_API_KEY"]).toBeUndefined();
    expect(env["ECHOLOGIC_SESSION_SECRET"]).toBeUndefined();
    expect(env["AWS_SECRET_ACCESS_KEY"]).toBeUndefined();
    expect(env["NODE_OPTIONS"]).toBeUndefined();
  });

  it("uses a minimal allowlist for local mutation subprocesses", () => {
    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "secret";
    const env = minimalMutationEnvironment();
    expect(env["GEMINI_API_KEY"]).toBeUndefined();
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
});

describe("EL-09-B request, resource and abuse controls", () => {
  it("enforces actual body limits for requests without Content-Length and rejects malformed JSON", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const oversized = new Request(url("/api/models/import"), {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", cookie },
      body: streamBody(PUBLIC_LIMITS.maxImportBytes + 64 * 1024),
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const response = await importPost(oversized);
    expect(response.status).toBe(413);
    expect((await bindJson(response)).error).toBe("REQUEST_TOO_LARGE");

    const declared = await importPost(
      jsonRequest("/api/models/import", {
        cookie,
        body: sampleModel,
        extraHeaders: { "content-length": String(PUBLIC_LIMITS.maxImportBytes + 10) },
      }),
    );
    expect(declared.status).toBe(413);

    const malformed = new Request(url("/api/models/import"), {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", cookie },
      body: "{not-json",
    });
    const malformedResponse = await importPost(malformed);
    expect(malformedResponse.status).toBe(400);
    expect((await bindJson(malformedResponse)).error).toBe("INVALID_JSON");

    const simulateOversized = new Request(url("/api/simulate"), {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", cookie },
      body: streamBody(PUBLIC_LIMITS.maxSimulateBytes + 1024),
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const simulateResponse = await simulatePost(simulateOversized);
    expect(simulateResponse.status).toBe(413);
    expect((await bindJson(simulateResponse)).error).toBe("REQUEST_TOO_LARGE");
  });

  it("validates video container metadata server-side and rejects unverifiable or oversized media", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();

    const unverifiedWebm = Buffer.from("1a45dfa3", "hex");
    const unverifiedForm = new FormData();
    unverifiedForm.append("neutralLabel", "unverified");
    unverifiedForm.append("consent", "true");
    unverifiedForm.append("durations", JSON.stringify([5000]));
    unverifiedForm.append("recordings", new File([blobPart(unverifiedWebm)], "recording.webm", { type: "video/webm" }));
    const unverified = await extractPost(formRequest("/api/extract", cookie, unverifiedForm));
    expect(unverified.status).toBe(400);
    expect((await bindJson(unverified)).code).toBe("MEDIA_METADATA_UNVERIFIED");

    const tooLong = makeWebm(90_000);
    const tooLongForm = new FormData();
    tooLongForm.append("neutralLabel", "too-long");
    tooLongForm.append("consent", "true");
    tooLongForm.append("durations", JSON.stringify([5000]));
    tooLongForm.append("recordings", new File([blobPart(tooLong)], "recording.webm", { type: "video/webm" }));
    const tooLongResponse = await extractPost(formRequest("/api/extract", cookie, tooLongForm));
    expect(tooLongResponse.status).toBe(413);
    expect((await bindJson(tooLongResponse)).code).toBe("RECORDING_TOO_LONG");

    const aggregateForm = new FormData();
    aggregateForm.append("neutralLabel", "aggregate");
    aggregateForm.append("consent", "true");
    aggregateForm.append("durations", JSON.stringify([50_000, 50_000, 50_000, 50_000]));
    for (let index = 0; index < 4; index += 1) {
      aggregateForm.append("recordings", new File([blobPart(makeWebm(50_000))], `recording-${index}.webm`, { type: "video/webm" }));
    }
    const aggregate = await extractPost(formRequest("/api/extract", cookie, aggregateForm));
    expect(aggregate.status).toBe(413);
    expect((await bindJson(aggregate)).code).toBe("RECORDINGS_TOO_LONG");
  });

  it("parses WebM and MP4 metadata in-process", () => {
    const webm = probeMediaMetadata(makeWebm(12_345));
    expect(webm?.container).toBe("video/webm");
    expect(webm?.durationVerified).toBe(true);
    expect(webm?.durationMs).toBe(12_345);
    const mp4 = probeMediaMetadata(makeMp4(9_876));
    expect(mp4?.container).toBe("video/mp4");
    expect(mp4?.durationMs).toBe(9_876);
    expect(probeMediaMetadata(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("applies lazy verification acceptance and no Gemini call when the key is missing", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const form = new FormData();
    form.append("neutralLabel", "valid-webm");
    form.append("consent", "true");
    form.append("durations", JSON.stringify([5_000]));
    form.append("recordings", new File([blobPart(makeWebm(5_000))], "recording.webm", { type: "video/webm" }));
    const response = await extractPost(formRequest("/api/extract", cookie, form));
    expect(response.status).toBe(503);
    expect((await bindJson(response)).code).toBe("GEMINI_API_KEY_MISSING");
  });

  it("enforces route-specific rate limits and concurrency caps per session", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    let lastStatus = 0;
    for (let index = 0; index < 30; index += 1) {
      const response = await simulatePost(
        jsonRequest("/api/simulate", { cookie, body: { modelId: "reference-shopping", steps: [] } }),
      );
      lastStatus = response.status;
      expect(response.status).toBe(200);
    }
    expect(lastStatus).toBe(200);
    const limited = await simulatePost(jsonRequest("/api/simulate", { cookie, body: { modelId: "reference-shopping", steps: [] } }));
    expect(limited.status).toBe(429);
    expect((await bindJson(limited)).error).toBe("RATE_LIMITED");

    const otherSession = await newPublicSession();
    const other = await simulatePost(jsonRequest("/api/simulate", { cookie: otherSession, body: { modelId: "reference-shopping", steps: [] } }));
    expect(other.status).toBe(200);

    resetRouteGuards();
    const policy = routePolicy("simulate", "public");
    const first = claimRoute("simulate", "session-key", "public");
    const second = claimRoute("simulate", "session-key", "public");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(policy.maxConcurrent).toBe(2);
      const third = claimRoute("simulate", "session-key", "public");
      expect(third.ok).toBe(false);
      if (!third.ok) expect(third.code).toBe("CONCURRENCY_LIMIT");
      first.release();
      const retry = claimRoute("simulate", "session-key", "public");
      expect(retry.ok).toBe(true);
      if (retry.ok) retry.release();
      second.release();
    }
  });

  it("rejects cross-origin mutating requests and headerless public mutations", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const cases: Array<{ origin?: string | null; extraHeaders?: Record<string, string> }> = [
      { origin: "https://evil.example" },
      { origin: null },
      { origin: null, extraHeaders: { "sec-fetch-site": "cross-site" } },
      { origin: "null" },
    ];
    for (const testCase of cases) {
      const response = await importPost(jsonRequest("/api/models/import", { cookie, body: sampleModel, ...testCase }));
      expect(response.status).toBe(403);
      expect((await bindJson(response)).error).toBe("cross-origin-request-blocked");
    }
    const sameSite = await importPost(
      jsonRequest("/api/models/import", { cookie, body: sampleModel, origin: null, extraHeaders: { "sec-fetch-site": "same-origin" } }),
    );
    expect(sameSite.status).toBe(200);

    const localDir = tempDir();
    configureLocal(localDir);
    const localImport = await importPost(jsonRequest("/api/models/import", { body: sampleModel, origin: null }));
    expect(localImport.status).toBe(200);
  });

  it("caps simulation and verification workload with clear resource-limit messages", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const steps = Array.from({ length: PUBLIC_LIMITS.maxSimulationSteps + 1 }, () => ({ actionId: "act-x" }));
    const tooManySteps = await simulatePost(
      jsonRequest("/api/simulate", { cookie, body: { modelId: "reference-shopping", steps } }),
    );
    expect(tooManySteps.status).toBe(413);
    expect((await bindJson(tooManySteps)).error).toBe("simulation-too-large");

    const imported = await importModel(cookie, sampleModel);
    const modelId = imported.body.entryId as string;
    const hugeBundle = {
      ...sampleBundle,
      scenarios: {
        recording: Array.from({ length: 81 }, (_, index) => ({ id: `scenario-${index}`, steps: [{ action: "calculate" }] })),
        heldout: [],
        unseen: [],
        boundary: [],
      },
    };
    const tooLargeEvidence = await verifyPost(
      jsonRequest("/api/verify/scenarios", { cookie, body: { modelId, bundle: hugeBundle } }),
    );
    expect(tooLargeEvidence.status).toBe(413);
    expect((await bindJson(tooLargeEvidence)).error).toBe("verification-too-large");
  });

  it("enforces per-session model/evidence quotas and bounded session retention", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const ids: string[] = [];
    for (let index = 0; index < PUBLIC_LIMITS.maxSessionModels; index += 1) {
      const model = tinyModel();
      model.source.modelId = `tiny-${index}`;
      model.source.neutralLabel = `tiny-${index}`;
      model.variables[0].initial = index + 1;
      const imported = await importModel(cookie, model);
      expect(imported.status).toBe(200);
      ids.push(imported.body.entryId as string);
    }
    const extra = tinyModel();
    extra.source.modelId = "tiny-overflow";
    extra.source.neutralLabel = "tiny-overflow";
    extra.variables[0].initial = 99;
    const overQuota = await importModel(cookie, extra);
    expect(overQuota.status).toBe(429);
    expect(overQuota.body.error).toBe("SESSION_MODEL_QUOTA_EXCEEDED");

    const evidenceModel = ids[0] as string;
    const firstEvidence = await verifyPost(
      jsonRequest("/api/verify/scenarios", { cookie, body: { modelId: evidenceModel, bundle: sampleBundle } }),
    );
    expect(firstEvidence.status).not.toBe(429);
    for (let index = 1; index < PUBLIC_LIMITS.maxSessionEvidence; index += 1) {
      const response = await verifyPost(
        jsonRequest("/api/verify/scenarios", { cookie, body: { modelId: ids[index] as string, bundle: sampleBundle } }),
      );
      expect(response.status).not.toBe(429);
    }
    const quotaResponse = await verifyPost(
      jsonRequest("/api/verify/scenarios", { cookie, body: { modelId: ids[3] as string, bundle: sampleBundle } }),
    );
    expect(quotaResponse.status).toBe(429);
    expect((await bindJson(quotaResponse)).error).toBe("SESSION_EVIDENCE_QUOTA_EXCEEDED");

    const sessionsRoot = join(dir, "sessions");
    const oldSession = join(sessionsRoot, "a".repeat(32));
    const recentSession = join(sessionsRoot, "b".repeat(32));
    const unrelated = join(sessionsRoot, "not-a-session");
    mkdirSync(oldSession, { recursive: true });
    mkdirSync(recentSession, { recursive: true });
    mkdirSync(unrelated, { recursive: true });
    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    utimesSync(oldSession, oldTime, oldTime);
    resetSessionState();
    const response = await libraryGet(new Request(url("/api/library")));
    expect(response.status).toBe(200);
    expect(existsSync(oldSession)).toBe(false);
    expect(existsSync(recentSession)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
  });

  it("cleans only stale upload directories and preserves active requests and unrelated files", async () => {
    const dir = tempDir();
    const stale = join(dir, "echologic-extract-stale");
    const active = join(dir, "echologic-extract-active");
    const unrelated = join(dir, "notes.txt");
    mkdirSync(stale, { recursive: true });
    mkdirSync(active, { recursive: true });
    writeFileSync(unrelated, "keep", "utf8");
    const oldTime = new Date(Date.now() - 5 * 60 * 60 * 1000);
    utimesSync(stale, oldTime, oldTime);
    utimesSync(active, oldTime, oldTime);
    utimesSync(unrelated, oldTime, oldTime);
    const removed = await cleanupStaleUploads({
      rootDirectory: dir,
      maxAgeMs: 60 * 60 * 1000,
      nowMs: Date.now(),
      activeDirectories: new Set([resolve(active)]),
    });
    expect(removed).toEqual([resolve(stale)]);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(active)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);

    const store = createFsTempStore(dir);
    const handle = await store.write({ id: "rec", bytes: new Uint8Array([1, 2, 3]), extension: "webm" });
    expect(activeUploadDirectoriesSnapshot().has(resolve(handle.directory))).toBe(true);
    const removedActive = await cleanupStaleUploads({
      rootDirectory: dir,
      maxAgeMs: 1,
      nowMs: Date.now() + 60_000,
    });
    expect(removedActive).not.toContain(resolve(handle.directory));
    expect(existsSync(handle.directory)).toBe(true);
    await store.delete(handle);
    expect(existsSync(handle.directory)).toBe(false);
  });
});

describe("EL-09-B privacy and public/local separation", () => {
  it("never exposes Gemini credentials or internal diagnostics through public responses", async () => {
    const dir = tempDir();
    const secretKey = "unit-test-gemini-secret-value-1234567890";
    configurePublic(dir, { apiKey: secretKey });
    const cookie = await newPublicSession();
    const responses = [
      await statusGet(new Request(url("/api/status"), { headers: { cookie } })),
      await healthGet(),
      await libraryGet(new Request(url("/api/library"), { headers: { cookie } })),
    ];
    for (const response of responses) {
      const text = await response.text();
      expect(text).not.toContain(secretKey);
    }
    const publicStatusText = await (await statusGet(new Request(url("/api/status"), { headers: { cookie } }))).text();
    expect(publicStatusText).not.toContain("promptVersion");
    const statusBody = JSON.parse(await (await statusGet(new Request(url("/api/status"), { headers: { cookie } }))).text()) as any;
    expect(statusBody.mode).toBe("public");
    expect(statusBody.geminiKeyConfigured).toBe(true);
    expect(statusBody.usage).toEqual([]);
    expect(statusBody.model).toBeUndefined();
    const healthBody = await bindJson(await healthGet());
    expect(healthBody.mode).toBe("public");
    expect(JSON.stringify(healthBody)).not.toContain(secretKey);

    const dirLocal = tempDir();
    configureLocal(dirLocal);
    const localStatus = await bindJson(await statusGet(new Request(url("/api/status"))));
    expect(localStatus.mode).toBe("local");
    expect(localStatus.promptVersion).toBeTruthy();
    expect(localStatus.model).toBeTruthy();
  });

  it("keeps local and public libraries, mutation availability and stores separated", async () => {
    const dir = tempDir();
    configureLocal(dir);
    const localImport = await importPost(jsonRequest("/api/models/import", { body: sampleModel, origin: null }));
    expect(localImport.status).toBe(200);
    const localLibrary = await bindJson(await libraryGet(new Request(url("/api/library"))));
    expect(localLibrary.mode).toBe("local");
    expect(localLibrary.models).toHaveLength(5);
    expect(localLibrary.reports.mutations.some((entry: any) => entry.runnable === true)).toBe(true);

    configurePublic(dir);
    const publicCookie = await newPublicSession();
    const publicLibrary = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie: publicCookie } })));
    expect(publicLibrary.mode).toBe("public");
    expect(publicLibrary.models).toHaveLength(4);
    expect(publicLibrary.reports.mutations.every((entry: any) => entry.runnable === false)).toBe(true);
  });

  it("retains existing local workflows: import, simulate, scenario, evidence listing and status", async () => {
    const dir = tempDir();
    configureLocal(dir);
    const imported = await importPost(jsonRequest("/api/models/import", { body: sampleModel, origin: null }));
    expect(imported.status).toBe(200);
    const importedBody = await bindJson(imported);
    expect(importedBody.ok).toBe(true);
    const entryId = importedBody.entryId as string;

    const simulate = await simulatePost(jsonRequest("/api/simulate", { body: { modelId: "reference-shopping", steps: [] }, origin: null }));
    expect(simulate.status).toBe(200);
    const simulated = await bindJson(simulate);
    expect(simulated.ok).toBe(true);

    const scenario = await scenarioPost(
      jsonRequest("/api/scenario", { body: { modelId: "reference-shopping", tier: "recording", scenarioId: "shop-rec-01" }, origin: null }),
    );
    expect([200, 404]).toContain(scenario.status);
    const evidenceList = await verifyGet(new Request(url("/api/verify/scenarios")));
    expect(evidenceList.status).toBe(200);
    expect((await bindJson(evidenceList)).ok).toBe(true);

    const status = await bindJson(await statusGet(new Request(url("/api/status"))));
    expect(status.mode).toBe("local");
    expect(status.budget.remaining).toBeGreaterThanOrEqual(0);

    const importedModel = await bindJson(
      await verifyGet(new Request(url(`/api/verify/scenarios?modelId=${entryId}`))),
    );
    expect(importedModel.ok).toBe(true);
  });
});
