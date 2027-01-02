import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildModelCatalog,
  classifyDiscoveredModel,
  EXTRACTION_MODEL_ASSESSMENTS,
  quotaInfoFromConfig,
  resolveExtractionModel,
  type ModelCatalog,
} from "../src/extract/model-catalog.js";
import { discoverGeminiModels } from "../src/extract/model-discovery.js";
import { extractBehavioralModel } from "../src/extract/pipeline.js";
import { createMemoryTempStore } from "../src/extract/temp-store.js";
import type { GeminiTransport, UploadedGeminiFile } from "../src/extract/transport.js";
import { createMemoryDiagnosticsStore } from "../src/extract/diagnostics-store.js";
import { ExtractionService } from "../src/server/extract-service.js";
import { getModelCatalog, resetModelDiscoveryCache } from "../src/server/model-catalog-service.js";
import { resetRouteGuards } from "../src/server/route-guards.js";
import { tinyModel } from "./helpers.js";

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "echologic-model-selection-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value !== undefined) process.env[key] = value;
  }
  resetModelDiscoveryCache();
  resetRouteGuards();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

function webmBytes(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return bytes;
}

function modelBody(): Record<string, unknown> {
  const model = tinyModel();
  delete model.schemaVersion;
  delete model.source;
  delete model.meta;
  return model as Record<string, unknown>;
}

type FakeTransport = GeminiTransport & {
  calls: { upload: number; generate: number };
  generateRequests: Array<import("../src/extract/transport.js").GeminiGenerateRequest>;
};

function fakeTransport(text = JSON.stringify(modelBody())): FakeTransport {
  const calls = { upload: 0, generate: 0 };
  const generateRequests: FakeTransport["generateRequests"] = [];
  const uploaded: UploadedGeminiFile[] = [];
  return {
    calls,
    generateRequests,
    async uploadFile() {
      calls.upload += 1;
      const file: UploadedGeminiFile = { name: `files/f-${calls.upload}`, uri: `https://example.invalid/f-${calls.upload}`, mimeType: "video/webm", state: "ACTIVE" };
      uploaded.push(file);
      return file;
    },
    async getFile(name) {
      return uploaded.find((file) => file.name === name) ?? { name, uri: `https://example.invalid/${name}`, mimeType: "video/webm", state: "ACTIVE" };
    },
    async deleteFile() {},
    async generate(request) {
      calls.generate += 1;
      generateRequests.push(request);
      return { text, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } };
    },
  };
}

function extractionRequest(model?: string) {
  return {
    neutralLabel: "test-application",
    recordings: [
      { recordingId: "rec-1", neutralLabel: "test-application", bytes: webmBytes(), declaredMimeType: "video/webm", durationMs: 10_000 },
    ],
    ...(model === undefined ? {} : { model }),
  };
}

describe("model allowlist and compatibility assessments", () => {
  it("assesses all required Gemini candidates and distinguishes validated, compatible and unsupported", () => {
    const byId = new Map(EXTRACTION_MODEL_ASSESSMENTS.map((assessment) => [assessment.id, assessment]));
    expect(byId.get("gemini-3.8-flash")?.status).toBe("experimentally-validated");
    expect(byId.get("gemini-3.8-flash")?.approved).toBe(true);
    for (const id of ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen"]) {
      expect(byId.get(id)?.status).toBe("compatible");
      expect(byId.get(id)?.approved).toBe(true);
      expect(byId.get(id)?.videoInput.verdict).toBe("expected");
      expect(byId.get(id)?.structuredJson.verdict).toBe("expected");
    }
    expect(byId.get("gemini-helium")?.status).toBe("unsupported");
    expect(byId.get("gemini-helium")?.approved).toBe(false);
  });

  it("accepts approved models and rejects unapproved, malformed and Live API models", () => {
    const accepted = resolveExtractionModel("gemini-3.6-flash");
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.model).toBe("gemini-3.6-flash");

    const defaulted = resolveExtractionModel(undefined);
    expect(defaulted.ok).toBe(true);
    if (defaulted.ok) expect(defaulted.model).toBe("gemini-3.8-flash");

    const helium = resolveExtractionModel("gemini-helium");
    expect(helium.ok).toBe(false);
    if (!helium.ok) expect(helium.code).toBe("MODEL_NOT_ALLOWED");

    const live = resolveExtractionModel("gemini-2.5-flash-native-audio-latest");
    expect(live.ok).toBe(false);
    if (!live.ok) {
      expect(live.code).toBe("MODEL_NOT_ALLOWED");
      expect(live.message).toContain("Live API");
    }

    const bad = resolveExtractionModel("!!bad!!");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("INVALID_MODEL_SELECTION");
  });

  it("classifies discovered models as validated, compatible, unsupported or discovered-only", () => {
    expect(classifyDiscoveredModel("gemini-3.8-flash")).toBe("experimentally-validated");
    expect(classifyDiscoveredModel("gemini-3.6-flash")).toBe("compatible");
    expect(classifyDiscoveredModel("gemini-helium")).toBe("unsupported");
    expect(classifyDiscoveredModel("gemini-2.5-flash-native-audio-latest")).toBe("unsupported");
    expect(classifyDiscoveredModel("gemini-9-mystery")).toBe("discovered");

    const catalog = buildModelCatalog(
      [{ id: "gemini-3.8-flash" }, { id: "gemini-3.6-flash" }, { id: "gemini-9-mystery" }, { id: "gemini-live-2.5-flash" }],
      { fetchedAt: "2027-01-02T00:00:00.000Z" },
    );
    expect(catalog.discovery.status).toBe("ok");
    const flash38 = catalog.models.find((model) => model.id === "gemini-3.8-flash");
    expect(flash38?.classification).toBe("experimentally-validated");
    expect(flash38?.discovered).toBe(true);
    const flash36 = catalog.models.find((model) => model.id === "gemini-3.6-flash");
    expect(flash36?.classification).toBe("compatible");
    const mystery = catalog.discovered.find((model) => model.id === "gemini-9-mystery");
    expect(mystery?.classification).toBe("discovered");
    expect(mystery?.selectable).toBe(false);
    const live = catalog.discovered.find((model) => model.id === "gemini-live-2.5-flash");
    expect(live?.classification).toBe("unsupported");
    expect(live?.selectable).toBe(false);
  });

  it("shows quota limits only when verified configuration is supplied", () => {
    expect(quotaInfoFromConfig({}).known).toBe(false);
    expect(quotaInfoFromConfig({ GEMINI_VERIFIED_QUOTA_JSON: "not json" }).known).toBe(false);
    expect(
      quotaInfoFromConfig({ GEMINI_VERIFIED_QUOTA_JSON: JSON.stringify([{ model: "gemini-3.8-flash", requestsPerDay: 50, window: "day", verifiedFrom: "2027-01-01 free tier" }]) }),
    ).toEqual({
      known: true,
      source: "GEMINI_VERIFIED_QUOTA_JSON",
      limits: [{ model: "gemini-3.8-flash", requestsPerDay: 50, window: "day" }],
    });
    expect(quotaInfoFromConfig({ GEMINI_VERIFIED_QUOTA_JSON: JSON.stringify([{ model: "unapproved-model", requestsPerDay: 50, window: "day", verifiedFrom: "x" }]) }).known).toBe(false);
  });
});

describe("Gemini SDK model discovery", () => {
  function fakeSdk(models: Array<{ name?: string; displayName?: string; inputTokenLimit?: number }>, options: { throws?: Error; onGenerate?: () => void } = {}) {
    return {
      GoogleGenAI: class {
        models = {
          list: async () => ({
            async *[Symbol.asyncIterator]() {
              if (options.throws !== undefined) throw options.throws;
              for (const model of models) yield model;
            },
          }),
          generateContent: async () => {
            options.onGenerate?.();
            throw new Error("generateContent must not be called during discovery");
          },
        };
      },
    } as unknown as typeof import("@google/genai");
  }

  it("lists models through the SDK without any generation call", async () => {
    let generated = false;
    const result = await discoverGeminiModels("test-key-value", {
      importSdk: async () => fakeSdk([{ name: "models/gemini-3.8-flash", displayName: "3.8 Flash" }, { name: "models/gemini-4-hydrogen" }], { onGenerate: () => { generated = true; } }),
      now: () => new Date("2027-01-02T00:00:00.000Z"),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.models.map((model) => model.id)).toEqual(["gemini-3.8-flash", "gemini-4-hydrogen"]);
      expect(result.fetchedAt).toBe("2027-01-02T00:00:00.000Z");
    }
    expect(generated).toBe(false);
  });

  it("reports discovery failures without leaking the API key", async () => {
    const key = "AIzaSUPERSECRETKEYVALUE123456";
    const result = await discoverGeminiModels(key, {
      importSdk: async () => fakeSdk([], { throws: new Error(`permission denied for ${key}`) }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("GEMINI_MODEL_DISCOVERY_FAILED");
      expect(result.message).toContain("[REDACTED_KEY]");
      expect(result.message).not.toContain(key);
    }
  });

  it("requests discovery with a missing key and reports it without a network call", async () => {
    const result = await discoverGeminiModels("", { importSdk: async () => { throw new Error("sdk must not load"); } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("GEMINI_API_KEY_MISSING");
  });
});

describe("model catalog service", () => {
  it("merges discovery, caches results and falls back to the approved allowlist", async () => {
    resetModelDiscoveryCache();
    let calls = 0;
    const discover = async () => {
      calls += 1;
      return { ok: true as const, models: [{ id: "gemini-3.8-flash" }, { id: "gemini-3.6-flash" }], fetchedAt: "2027-01-02T00:00:00.000Z" };
    };
    const first = await getModelCatalog({ apiKey: "k", discover, now: () => new Date("2027-01-02T00:00:00.000Z") });
    expect(first.discovery.status).toBe("ok");
    expect(first.discovery.count).toBe(2);
    expect(first.models.filter((model) => model.selectable).map((model) => model.id)).toEqual([
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-4-hydrogen",
    ]);
    const second = await getModelCatalog({ apiKey: "k", discover, now: () => new Date("2027-01-02T00:05:00.000Z") });
    expect(second.discovery.status).toBe("ok");
    expect(calls).toBe(1);
    await getModelCatalog({ apiKey: "k", discover, now: () => new Date("2027-01-02T00:05:00.000Z"), forceRefresh: true });
    expect(calls).toBe(2);
  });

  it("returns the approved models with discovery marked unavailable when discovery fails", async () => {
    resetModelDiscoveryCache();
    const catalog = await getModelCatalog({ apiKey: "k", discover: async () => ({ ok: false as const, code: "GEMINI_MODEL_DISCOVERY_FAILED", message: "provider unavailable", fetchedAt: "2027-01-02T00:00:00.000Z" }) });
    expect(catalog.discovery.status).toBe("unavailable");
    expect(catalog.discovery.message).toBe("provider unavailable");
    expect(catalog.models.some((model) => model.id === "gemini-3.8-flash" && model.selectable)).toBe(true);
  });

  it("serves the catalog endpoint in local and public modes without a configured key", async () => {
    const { GET } = await import("../app/api/extract/models/route.js");
    const dir = tempDir();
    process.env["ECHOLOGIC_MODE"] = "local";
    process.env["ECHOLOGIC_DATA_DIR"] = dir;
    delete process.env["GEMINI_API_KEY"];
    resetModelDiscoveryCache();
    const local = await GET(new Request("http://localhost/api/extract/models"));
    expect(local.status).toBe(200);
    const localBody = (await local.json()) as ModelCatalog & { mode: string };
    expect(localBody.mode).toBe("local");
    expect(localBody.discovery.status).toBe("unavailable");
    expect(localBody.models.some((model) => model.id === "gemini-3.6-flash" && model.selectable)).toBe(true);
    expect(JSON.stringify(localBody)).not.toContain("GEMINI_API_KEY=");

    process.env["ECHOLOGIC_MODE"] = "public";
    process.env["ECHOLOGIC_SESSION_SECRET"] = "0123456789abcdef0123456789abcdef0123456789abcdef";
    delete process.env["ECHOLOGIC_PUBLIC_ORIGIN"];
    resetRouteGuards();
    resetModelDiscoveryCache();
    const pub = await GET(new Request("http://localhost/api/extract/models"));
    expect(pub.status).toBe(200);
    const pubBody = (await pub.json()) as ModelCatalog & { mode: string };
    expect(pubBody.mode).toBe("public");
    expect(pubBody.models.some((model) => model.id === "gemini-3.8-flash")).toBe(true);
    expect((pubBody as unknown as Record<string, unknown>)["usage"]).toBeUndefined();
  });
});

describe("per-request model routing, provenance and budget", () => {
  it("routes generation, provenance, diagnostics and usage to the selected model", async () => {
    const transport = fakeTransport();
    const diagnostics = createMemoryDiagnosticsStore();
    const result = await extractBehavioralModel(extractionRequest("gemini-3.6-flash"), {
      transport,
      tempStore: createMemoryTempStore(),
      diagnostics,
      sleep: async () => {},
      random: () => 0,
      pollIntervalMs: 1,
      generateTimeoutMs: 500,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(transport.generateRequests[0]?.model).toBe("gemini-3.6-flash");
    expect(result.geminiModel).toBe("gemini-3.6-flash");
    expect(result.model.meta.geminiModel).toBe("gemini-3.6-flash");
    expect(result.usage.every((entry) => entry.model === "gemini-3.6-flash")).toBe(true);
    expect(diagnostics.raw[0]?.model).toBe("gemini-3.6-flash");
    expect(diagnostics.outcomes[0]?.model).toBe("gemini-3.6-flash");
  });

  it("rejects an unapproved model before uploading or generating", async () => {
    const transport = fakeTransport();
    const result = await extractBehavioralModel(extractionRequest("gemini-helium"), {
      transport,
      tempStore: createMemoryTempStore(),
      sleep: async () => {},
      pollIntervalMs: 1,
    });
    expect(result.status).toBe("invalid-input");
    if (result.status !== "invalid-input") return;
    expect(result.code).toBe("MODEL_NOT_ALLOWED");
    expect(transport.calls.upload).toBe(0);
    expect(transport.calls.generate).toBe(0);
  });

  it("rejects an invalid model selection at the service layer without touching the budget", async () => {
    const dir = tempDir();
    const transport = fakeTransport();
    const service = new ExtractionService({
      apiKey: "test-key",
      usageLogPath: join(dir, "usage.jsonl"),
      budgetStatePath: join(dir, "budget.json"),
      budgetLimit: 2,
      transport,
    });
    const response = await service.run({
      neutralLabel: "test-application",
      recordings: [{ recordingId: "rec-1", neutralLabel: "test-application", bytes: webmBytes(), declaredMimeType: "video/webm", durationMs: 10_000 }],
      model: "gemini-2.5-flash-live",
      consent: true,
      clientId: "test",
    });
    expect(response.status).toBe("invalid-input");
    expect(response.code).toBe("MODEL_NOT_ALLOWED");
    expect(transport.calls.generate).toBe(0);
    expect(service.budgetSnapshot()).toEqual({ limit: 2, used: 0, remaining: 2 });
  });

  it("enforces one shared global budget across different selected models", async () => {
    const dir = tempDir();
    const transport = fakeTransport();
    const service = new ExtractionService({
      apiKey: "test-key",
      usageLogPath: join(dir, "usage.jsonl"),
      budgetStatePath: join(dir, "budget.json"),
      budgetLimit: 1,
      transport,
    });
    const base = {
      neutralLabel: "test-application",
      recordings: [{ recordingId: "rec-1", neutralLabel: "test-application", bytes: webmBytes(), declaredMimeType: "video/webm", durationMs: 10_000 }],
      consent: true,
      clientId: "test",
    };
    const first = await service.run({ ...base, model: "gemini-3.6-flash" });
    expect(first.status).toBe("ok");
    expect(first.geminiModel).toBe("gemini-3.6-flash");
    const second = await service.run({ ...base, model: "gemini-4-hydrogen" });
    expect(second.status).toBe("budget-exhausted");
    expect(second.code).toBe("GENERATION_BUDGET_EXHAUSTED");
    expect(transport.calls.generate).toBe(1);
    expect(service.budgetSnapshot()).toEqual({ limit: 1, used: 1, remaining: 0 });
  });
});
