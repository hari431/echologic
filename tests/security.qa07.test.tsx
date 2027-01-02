import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { GET as libraryGet } from "../app/api/library/route.js";
import { POST as importPost } from "../app/api/models/import/route.js";
import { POST as simulatePost } from "../app/api/simulate/route.js";
import { POST as scenarioPost } from "../app/api/scenario/route.js";
import { GET as verifyGet, POST as verifyPost } from "../app/api/verify/scenarios/route.js";
import { GET as statusGet } from "../app/api/status/route.js";
import { POST as extractPost } from "../app/api/extract/route.js";
import { ModelSelect } from "../app/components/ModelSelect.js";
import type { LibraryResponse } from "../app/lib/types.js";
import { ExtractionService, setSharedExtractionService } from "../src/server/extract-service.js";
import { claimRoute, resetRouteGuards } from "../src/server/route-guards.js";
import { ClientRateLimiter, pruneEventLog } from "../src/extract/limiter.js";
import { resetSessionState, sessionPaths } from "../src/server/sessions.js";
import { DurableGenerationBudget } from "../src/extract/durable-budget.js";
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
const SECRET = "fedcba9876543210fedcba9876543210fedcba9876543210";
const sampleModel = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/import-samples/parcel-postage.model.json"), "utf8"));
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "echologic-qa07-"));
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

function configurePublic(dir: string, apiKey?: string): void {
  process.env.ECHOLOGIC_MODE = "public";
  process.env.ECHOLOGIC_SESSION_SECRET = SECRET;
  delete process.env.ECHOLOGIC_PUBLIC_ORIGIN;
  process.env.ECHOLOGIC_DATA_DIR = dir;
  delete process.env.ECHOLOGIC_MODEL_STORE;
  delete process.env.ECHOLOGIC_EVIDENCE_STORE;
  if (apiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = apiKey;
  delete process.env.EXTRACTION_DIAGNOSTICS;
  resetRouteGuards();
  resetSessionState();
  setSharedExtractionService(
    new ExtractionService({
      apiKey: process.env.GEMINI_API_KEY,
      usageLogPath: join(dir, "usage.jsonl"),
      budgetStatePath: join(dir, "budget.json"),
      budgetLimit: 2,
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
    if (dir !== undefined && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

function url(path: string): string {
  return `http://localhost${path}`;
}

function jsonRequest(path: string, options: { body?: unknown; cookie?: string; method?: string; origin?: string | null } = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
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

async function newPublicSession(): Promise<string> {
  const response = await libraryGet(new Request(url("/api/library")));
  expect(response.status).toBe(200);
  return ((response.headers.get("set-cookie") as string).split(";")[0]) as string;
}

async function importModel(cookie: string, model: unknown): Promise<{ status: number; body: any }> {
  const response = await importPost(jsonRequest("/api/models/import", { cookie, body: model }));
  return { status: response.status, body: await bindJson(response) };
}

describe("EL-QA-07 defensive access control", () => {
  it("does not expose server filesystem paths in public API responses", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const imported = await importModel(cookie, sampleModel);
    expect(imported.status).toBe(200);

    const library = await libraryGet(new Request(url("/api/library"), { headers: { cookie } }));
    const text = await library.text();
    expect(text).not.toContain(dir);
    expect(text).not.toContain(process.cwd());
    expect(text).not.toMatch(/[A-Za-z]:\\\\/);
    const body = JSON.parse(text) as any;
    for (const model of body.models) {
      expect(model.path).not.toContain(":");
      expect(model.path).not.toContain("\\\\");
      expect(model.path.startsWith("/")).toBe(false);
    }
    const status = await (await statusGet(new Request(url("/api/status"), { headers: { cookie } }))).text();
    expect(status).not.toContain(dir);
    const evidence = await (await verifyGet(new Request(url("/api/verify/scenarios"), { headers: { cookie } }))).text();
    expect(evidence).not.toContain(dir);
  });

  it("keeps built-in reference models accessible to public sessions", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const simulate = await simulatePost(
      jsonRequest("/api/simulate", { cookie, body: { modelId: "reference-shopping", steps: [] } }),
    );
    expect(simulate.status).toBe(200);
    const body = await bindJson(simulate);
    expect(body.ok).toBe(true);
    expect(body.modelId).toBe("reference-shopping");
  });

  it("rejects malformed identifiers and malformed requests safely", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    for (const modelId of ["../../fixtures/models/catalog", "reference-shopping/../x", "UPPER", "a".repeat(200)]) {
      const simulate = await simulatePost(jsonRequest("/api/simulate", { cookie, body: { modelId, steps: [] } }));
      expect(simulate.status).toBe(404);
      expect((await bindJson(simulate)).error).toBe("model-not-found");
    }
    const invalidBody = await simulatePost(
      new Request(url("/api/simulate"), {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin: "http://localhost" },
        body: "{not json",
      }),
    );
    expect(invalidBody.status).toBe(400);
    const badTier = await scenarioPost(
      jsonRequest("/api/scenario", { cookie, body: { modelId: "reference-shopping", tier: "bogus", scenarioId: "x" } }),
    );
    expect(badTier.status).toBe(400);
    const unsafeEvidence = await verifyGet(new Request(url("/api/verify/scenarios?modelId=../../etc/passwd"), { headers: { cookie } }));
    expect(unsafeEvidence.status).toBe(404);
  });

  it("treats removed or expired session storage as an empty session without leaking prior data", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const imported = await importModel(cookie, sampleModel);
    expect(imported.status).toBe(200);
    const entryId = imported.body.entryId as string;
    const sessionId = cookie.split("=")[1]?.split(".")[0] as string;
    rmSync(sessionPaths(dir, sessionId).dir, { recursive: true, force: true });

    const library = await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie } })));
    expect(library.mode).toBe("public");
    expect(library.models.map((model: any) => model.id)).not.toContain(entryId);
    expect(library.models).toHaveLength(4);
    const simulate = await simulatePost(jsonRequest("/api/simulate", { cookie, body: { modelId: entryId, steps: [] } }));
    expect(simulate.status).toBe(404);
  });
});

describe("EL-QA-07 resource protection", () => {
  it("rejects too many uploaded recordings before any provider work", async () => {
    const dir = tempDir();
    configurePublic(dir, "fake-key-not-used-1234567890");
    const cookie = await newPublicSession();
    const form = new FormData();
    form.set("neutralLabel", "label");
    form.set("consent", "true");
    form.set("durations", JSON.stringify([1000, 1000, 1000, 1000, 1000]));
    for (let index = 0; index < 5; index += 1) {
      form.append("recordings", new File([new Uint8Array([1, 2, 3])], `r${index}.webm`, { type: "video/webm" }));
    }
    const response = await extractPost(
      new Request(url("/api/extract"), { method: "POST", headers: { cookie, origin: "http://localhost" }, body: form }),
    );
    expect(response.status).toBe(400);
    expect((await bindJson(response)).code).toBe("TOO_MANY_RECORDINGS");
  });

  it("enforces the import request body limit for streamed bodies without Content-Length", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024 + 2048).fill(0x20));
        controller.close();
      },
    });
    const response = await importPost(
      new Request(url("/api/models/import"), {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin: "http://localhost" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect((await bindJson(response)).error).toBe("REQUEST_TOO_LARGE");
  });

  it("bounds in-process rate-limit event maps under anonymous session churn", () => {
    const nowMs = Date.now();
    const events = new Map<string, number[]>();
    events.set("stale", [nowMs - 25 * 60 * 60 * 1000]);
    for (let index = 0; index < 9; index += 1) events.set(`fresh-${index}`, [nowMs - index * 1000]);
    pruneEventLog(events, 5, nowMs);
    expect(events.has("stale")).toBe(false);
    expect(events.size).toBeLessThan(5);

    const limiter = new ClientRateLimiter({ perMinute: 2, perDay: 10, maxKeys: 3 });
    for (let index = 0; index < 5; index += 1) {
      expect(limiter.allow(`anonymous-${index}`, nowMs + index)).toBe(true);
    }
    expect(limiter.allow("anonymous-5", nowMs + 10)).toBe(true);

    for (let index = 0; index < 5005; index += 1) {
      const claim = claimRoute("simulate", `session-${index}`, "public");
      expect(claim.ok).toBe(true);
      if (claim.ok) claim.release();
    }
    const finalClaim = claimRoute("simulate", "session-final", "public");
    expect(finalClaim.ok).toBe(true);
    if (finalClaim.ok) finalClaim.release();
  });

  it("rejects malformed evidence bundles without persisting anything", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const imported = await importModel(cookie, sampleModel);
    const modelId = imported.body.entryId as string;
    const response = await verifyPost(
      jsonRequest("/api/verify/scenarios", { cookie, body: { modelId, bundle: { schemaVersion: 99, scenarios: "nope" } } }),
    );
    expect(response.status).toBe(422);
    const listed = await verifyGet(new Request(url(`/api/verify/scenarios?modelId=${modelId}`), { headers: { cookie } }));
    expect((await bindJson(listed)).exists).toBe(false);
  });
});

describe("EL-QA-07 budget and credential protection", () => {
  it("fails closed on an exhausted durable budget without issuing a provider request", async () => {
    const dir = tempDir();
    const usageLogPath = join(dir, "usage.jsonl");
    const statePath = join(dir, "generation-budget.json");
    writeFileSync(usageLogPath, `${JSON.stringify({ requestId: "a", purpose: "extract", ok: true })}\n${JSON.stringify({ requestId: "b", purpose: "extract", ok: true })}\n`, "utf8");
    configurePublic(dir, "fake-key-not-used-1234567890");
    setSharedExtractionService(
      new ExtractionService({ apiKey: "fake-key-not-used-1234567890", usageLogPath, budgetStatePath: statePath, budgetLimit: 2 }),
    );
    const response = await bindJson(
      await statusGet(new Request(url("/api/status"), { headers: { cookie: await newPublicSession() } })),
    );
    expect(response.budget.used).toBe(2);
    expect(response.budget.remaining).toBe(0);

    const service = new ExtractionService({ apiKey: "fake-key-not-used-1234567890", usageLogPath, budgetStatePath: statePath, budgetLimit: 2 });
    const result = await service.run({
      neutralLabel: "label",
      recordings: [],
      consent: true,
      clientId: "session",
    });
    expect(result.status).toBe("budget-exhausted");
    expect(existsSync(statePath)).toBe(false);
    expect(readFileSync(usageLogPath, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("fails closed when the durable budget state is corrupt", async () => {
    const dir = tempDir();
    const usageLogPath = join(dir, "usage.jsonl");
    const statePath = join(dir, "generation-budget.json");
    writeFileSync(statePath, "{ corrupted", "utf8");
    const service = new ExtractionService({ apiKey: "fake-key-not-used-1234567890", usageLogPath, budgetStatePath: statePath, budgetLimit: 5 });
    const result = await service.run({ neutralLabel: "label", recordings: [], consent: true, clientId: "session" });
    expect(result.status).toBe("extraction-failed");
    expect(result.code).toBe("BUDGET_STATE_UNVERIFIABLE");
    expect(readFileSync(statePath, "utf8")).toBe("{ corrupted");
    const budget = new DurableGenerationBudget({ limit: 5, usageLogPath, statePath });
    expect(budget.verifyState().ok).toBe(false);
  });

  it("keeps the API key server-side and returns only intended public status fields", async () => {
    const dir = tempDir();
    const key = "unit-test-gemini-key-value-9876543210";
    configurePublic(dir, key);
    const cookie = await newPublicSession();
    const response = await statusGet(new Request(url("/api/status"), { headers: { cookie } }));
    const text = await response.text();
    expect(text).not.toContain(key);
    const body = JSON.parse(text) as any;
    expect(body.mode).toBe("public");
    expect(body.geminiKeyConfigured).toBe(true);
    expect(body.usage).toEqual([]);
    expect(body.model).toBeUndefined();
    expect(body.promptVersion).toBeUndefined();
  });
});

describe("EL-QA-07 input and output safety", () => {
  it("rejects malformed imported model JSON without writing to the session store", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const response = await importModel(cookie, { schemaVersion: 1, source: {}, screens: "nope" });
    expect(response.status).toBe(422);
    expect(response.body.ok).toBe(false);
    const sessionId = cookie.split("=")[1]?.split(".")[0] as string;
    const registryDir = sessionPaths(dir, sessionId).registryDir;
    expect(existsSync(join(registryDir, "index.json"))).toBe(false);
  });

  it("escapes user-controlled labels when rendered in the UI", async () => {
    const dir = tempDir();
    configurePublic(dir);
    const cookie = await newPublicSession();
    const model = tinyModel();
    model.source.modelId = "escaped-label-model";
    model.source.neutralLabel = "escaped-label-model";
    const name = `<img src=x onerror="alert(1)">`;
    const imported = await importPost(jsonRequest("/api/models/import", { cookie, body: { model, name } }));
    expect(imported.status).toBe(200);
    const library = (await bindJson(await libraryGet(new Request(url("/api/library"), { headers: { cookie } })))) as LibraryResponse;
    const markup = renderToStaticMarkup(
      <ModelSelect models={library.models} value={library.models[0]?.id ?? ""} onChange={() => undefined} id="qa07-model" />,
    );
    expect(markup).not.toContain(name);
    expect(markup).toContain("&lt;img src=x onerror=");
  });
});
