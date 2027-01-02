import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DurableGenerationBudget, countLedgerGenerations } from "../src/extract/durable-budget.js";
import { EXTRACTION_LIMITS } from "../src/extract/limits.js";
import { extractBehavioralModel, wrapAndValidate } from "../src/extract/pipeline.js";
import { createMemoryTempStore } from "../src/extract/temp-store.js";
import type { GeminiTransport, UploadedGeminiFile } from "../src/extract/transport.js";
import { classifyTransportError, createGeminiTransport } from "../src/extract/transport.js";
import { ExtractionService } from "../src/server/extract-service.js";
import { registerExtractedModel } from "../src/server/extraction-registration.js";
import { tinyModel } from "./helpers.js";

const RECORDING_ID = "rec-1";
const DURATION_MS = 10_000;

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

function request(overrides: Partial<Parameters<typeof extractBehavioralModel>[0]> = {}): Parameters<typeof extractBehavioralModel>[0] {
  return {
    neutralLabel: "test-application",
    recordings: [
      {
        recordingId: RECORDING_ID,
        neutralLabel: "test-application",
        bytes: webmBytes(),
        declaredMimeType: "video/webm",
        durationMs: DURATION_MS,
      },
    ],
    ...overrides,
  };
}

type Step = { text: string; finishReason?: string; promptBlockReason?: string } | Error;

type StubTransport = GeminiTransport & { generateCalls: number; uploadCalls: number; deleted: string[] };

function stubTransport(steps: Step[] = [{ text: JSON.stringify(modelBody()) }]): StubTransport {
  const queue = [...steps];
  const uploaded: UploadedGeminiFile = {
    name: "files/qa02-1",
    uri: "https://example.invalid/qa02-1",
    mimeType: "video/webm",
    state: "ACTIVE",
  };
  const transport: StubTransport = {
    generateCalls: 0,
    uploadCalls: 0,
    deleted: [],
    async uploadFile() {
      transport.uploadCalls += 1;
      return uploaded;
    },
    async getFile() {
      return uploaded;
    },
    async deleteFile(name) {
      transport.deleted.push(name);
    },
    async generate() {
      transport.generateCalls += 1;
      const next = queue.shift();
      if (next === undefined) throw Object.assign(new Error("unexpected extra generation"), { status: 500 });
      if (next instanceof Error) throw next;
      return {
        text: next.text,
        ...(next.finishReason === undefined ? {} : { finishReason: next.finishReason }),
        ...(next.promptBlockReason === undefined ? {} : { promptBlockReason: next.promptBlockReason }),
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      };
    },
  };
  return transport;
}

function depsWith(transport: GeminiTransport, overrides: Record<string, unknown> = {}) {
  return {
    transport,
    tempStore: createMemoryTempStore(),
    sleep: async () => {},
    random: () => 0,
    pollIntervalMs: 1,
    generateTimeoutMs: 500,
    ...overrides,
  };
}

function tempLedger(): { dir: string; usageLogPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "echologic-qa02-"));
  return {
    dir,
    usageLogPath: join(dir, "extraction-usage.jsonl"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

describe("EL-QA-02 input validation", () => {
  it("rejects duplicate recording ids before upload", async () => {
    const transport = stubTransport();
    const result = await extractBehavioralModel(
      request({
        recordings: [
          { recordingId: "rec-1", neutralLabel: "a", bytes: webmBytes(32), declaredMimeType: "video/webm", durationMs: 1000 },
          { recordingId: "rec-1", neutralLabel: "b", bytes: webmBytes(48), declaredMimeType: "video/webm", durationMs: 2000 },
        ],
      }),
      depsWith(transport),
    );
    expect(result.status).toBe("invalid-input");
    if (result.status !== "ok") expect(result.code).toBe("DUPLICATE_RECORDING_ID");
    expect(transport.uploadCalls).toBe(0);
    expect(transport.generateCalls).toBe(0);
  });

  it("rejects empty, malformed and out-of-range metadata before upload", async () => {
    const transport = stubTransport();
    const cases = [
      { override: { bytes: new Uint8Array() }, code: "EMPTY_RECORDING" },
      { override: { recordingId: "not a valid id!" }, code: "INVALID_RECORDING_ID" },
      { override: { durationMs: 0 }, code: "INVALID_DURATION" },
      { override: { durationMs: 10.5 }, code: "INVALID_DURATION" },
    ];
    for (const { override, code } of cases) {
      const result = await extractBehavioralModel(
        request({ recordings: [{ ...request().recordings[0]!, ...override }] }),
        depsWith(transport),
      );
      expect(result.status).toBe("invalid-input");
      if (result.status !== "ok") expect(result.code).toBe(code);
    }
    const badLabel = await extractBehavioralModel(request({ neutralLabel: "   " }), depsWith(transport));
    expect(badLabel.status).toBe("invalid-input");
    const badModelId = await extractBehavioralModel(request({ modelId: "1bad-id" }), depsWith(transport));
    expect(badModelId.status).toBe("invalid-input");
    expect(transport.uploadCalls).toBe(0);
    expect(transport.generateCalls).toBe(0);
  });
});

describe("EL-QA-02 Gemini response handling", () => {
  it("reports a safety-blocked response explicitly and issues no repair request", async () => {
    for (const reason of ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"]) {
      const transport = stubTransport([{ text: "", finishReason: reason }]);
      const result = await extractBehavioralModel(request(), depsWith(transport));
      expect(result.status).toBe("extraction-failed");
      if (result.status === "ok") continue;
      expect(result.code).toBe("GEMINI_RESPONSE_BLOCKED");
      expect(result.diagnostics.some((diagnostic) => diagnostic.code === "GEMINI_RESPONSE_BLOCKED")).toBe(true);
      expect(result.message).toContain(reason);
      expect(transport.generateCalls).toBe(1);
      expect(result.attempts).toBe(1);
      expect(transport.deleted).toEqual(["files/qa02-1"]);
      expect(result).not.toHaveProperty("model");
    }
  });

  it("reports a prompt-blocked response and maps the SDK prompt feedback field", async () => {
    const transport = stubTransport([{ text: "", promptBlockReason: "SAFETY" }]);
    const result = await extractBehavioralModel(request(), depsWith(transport));
    expect(result.status).toBe("extraction-failed");
    if (result.status !== "ok") {
      expect(result.code).toBe("GEMINI_RESPONSE_BLOCKED");
      expect(result.message).toContain("PROMPT_SAFETY");
    }
    expect(transport.generateCalls).toBe(1);
    expect(result.attempts).toBe(1);

    const captured: Array<Record<string, unknown>> = [];
    const fakeSdk = {
      GoogleGenAI: class {
        files = {
          upload: async () => ({ name: "files/unused", uri: "https://example.invalid/unused", mimeType: "video/webm", state: "ACTIVE" }),
          get: async () => ({ name: "files/unused", uri: "https://example.invalid/unused", mimeType: "video/webm", state: "ACTIVE" }),
          delete: async () => {},
        };
        models = {
          generateContent: async (request: Record<string, unknown>) => {
            captured.push(request);
            return {
              text: "",
              candidates: [],
              promptFeedback: { blockReason: "SAFETY" },
              usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 0, totalTokenCount: 1 },
            };
          },
        };
      },
    } as unknown as typeof import("@google/genai");
    const sdkTransport = createGeminiTransport("test-key", { importSdk: async () => fakeSdk });
    const response = await sdkTransport.generate({
      model: EXTRACTION_LIMITS.model,
      systemInstruction: "system",
      userPrompt: "user",
      files: [{ name: "files/1", uri: "https://example.invalid/1", mimeType: "video/webm", state: "ACTIVE" }],
      jsonSchema: {},
      timeoutMs: 1000,
    });
    expect(response.promptBlockReason).toBe("SAFETY");
    expect(captured).toHaveLength(1);
  });

  it("rejects empty responses without accepting them as a model", async () => {
    const transport = stubTransport([{ text: "" }]);
    const result = await extractBehavioralModel(request(), depsWith(transport, { maxRepairs: 0 }));
    expect(result.status).toBe("invalid-model");
    if (result.status !== "ok") expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("INVALID_JSON");
    expect(result).not.toHaveProperty("model");
  });

  it("rejects unsupported enum values and out-of-range evidence metadata", () => {
    const badStatus = modelBody();
    (badStatus["transitions"] as Array<Record<string, unknown>>)[0]!["status"] = "guessed";
    const status = wrapAndValidate(badStatus, {
      neutralLabel: "test-application",
      modelId: "extraction-test",
      recordings: [{ recordingId: RECORDING_ID, durationMs: DURATION_MS }],
      extractedAt: new Date("2027-01-01T00:00:00.000Z"),
      model: "gemini-3.8-flash",
    });
    expect(status.ok).toBe(false);

    const badEvidence = modelBody();
    (badEvidence["transitions"] as Array<Record<string, unknown>>)[0]!["evidence"] = {
      recordingId: RECORDING_ID,
      tStartMs: 100,
      tEndMs: DURATION_MS + 1,
    };
    const evidence = wrapAndValidate(badEvidence, {
      neutralLabel: "test-application",
      modelId: "extraction-test",
      recordings: [{ recordingId: RECORDING_ID, durationMs: DURATION_MS }],
      extractedAt: new Date("2027-01-01T00:00:00.000Z"),
      model: "gemini-3.8-flash",
    });
    expect(evidence.ok).toBe(false);
    if (!evidence.ok) expect(evidence.diagnostics.map((diagnostic) => diagnostic.code)).toContain("MODEL_EVIDENCE_RANGE");
  });
});

describe("EL-QA-02 provider failure handling", () => {
  it("classifies authentication errors separately from invalid requests without retrying", async () => {
    for (const status of [401, 403]) {
      const classified = classifyTransportError(Object.assign(new Error("auth failed"), { status }));
      expect(classified).toMatchObject({ retryable: false, code: "GEMINI_AUTH_ERROR" });
      const transport = stubTransport([Object.assign(new Error("auth failed"), { status })]);
      const result = await extractBehavioralModel(request(), depsWith(transport));
      expect(result.status).toBe("extraction-failed");
      if (result.status !== "ok") expect(result.code).toBe("GEMINI_AUTH_ERROR");
      expect(transport.generateCalls).toBe(1);
      expect(result.attempts).toBe(1);
    }
    expect(classifyTransportError(Object.assign(new Error("bad request"), { status: 400 }))).toMatchObject({
      retryable: false,
      code: "GEMINI_INVALID_REQUEST",
    });
  });

  it("reports a network failure and a cancelled request without retrying or leaking model state", async () => {
    const network = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    const networkTransport = stubTransport([network]);
    const networkResult = await extractBehavioralModel(request(), depsWith(networkTransport));
    expect(networkResult.status).toBe("extraction-failed");
    if (networkResult.status !== "ok") expect(networkResult.code).toBe("GEMINI_ERROR");
    expect(networkTransport.generateCalls).toBe(1);
    expect(networkResult).not.toHaveProperty("model");

    const aborted = new Error("This operation was aborted");
    aborted.name = "AbortError";
    const abortTransport = stubTransport([aborted]);
    const abortResult = await extractBehavioralModel(request(), depsWith(abortTransport));
    expect(abortResult.status).toBe("timeout");
    if (abortResult.status !== "ok") expect(abortResult.code).toBe("EXTRACTION_TIMEOUT");
    expect(abortTransport.generateCalls).toBe(1);
  });

  it("does not retry provider 5xx errors other than 503", async () => {
    const serverError = Object.assign(new Error("internal provider failure"), { status: 500 });
    const transport = stubTransport([serverError]);
    const result = await extractBehavioralModel(request(), depsWith(transport));
    expect(result.status).toBe("extraction-failed");
    expect(transport.generateCalls).toBe(1);
    expect(result.attempts).toBe(1);
    expect(result.usage).toHaveLength(1);
    expect(result.usage[0]).toMatchObject({ ok: false, errorCode: "GEMINI_ERROR", httpStatus: 500 });
  });

  it("never exposes the API key or credential-shaped tokens in error messages", async () => {
    const secret = "super-secret-gemini-key-value";
    const providerError = Object.assign(
      new Error(`authentication failed for key ${secret} (AIzaSyA123456789012345678901234567890123)`),
      { status: 401 },
    );
    const transport = stubTransport([providerError]);
    const pipelineResult = await extractBehavioralModel(request(), depsWith(transport, { redactSecrets: [secret] }));
    expect(pipelineResult.status).toBe("extraction-failed");
    if (pipelineResult.status === "ok") return;
    const serialized = JSON.stringify(pipelineResult);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toMatch(/AIza[0-9A-Za-z_-]{16,}/);

    const service = new ExtractionService({ apiKey: secret, transport: stubTransport([providerError]), budgetLimit: 6 });
    const serviceResult = await service.run({
      neutralLabel: "server-test",
      recordings: [{ recordingId: RECORDING_ID, neutralLabel: "server-test", bytes: webmBytes(), durationMs: DURATION_MS }],
      consent: true,
      clientId: "qa02-client",
    });
    expect(serviceResult.status).toBe("extraction-failed");
    const serviceSerialized = JSON.stringify(serviceResult);
    expect(serviceSerialized).not.toContain(secret);
    expect(serviceSerialized).not.toMatch(/AIza[0-9A-Za-z_-]{16,}/);
  });
});

describe("EL-QA-02 budget integrity (isolated temporary ledgers)", () => {
  it("uses an isolated durable ledger and blocks an exhausted budget before upload", async () => {
    const ledger = tempLedger();
    try {
      const transport = stubTransport();
      const budget = new DurableGenerationBudget({ limit: 17, usageLogPath: ledger.usageLogPath });
      const result = await extractBehavioralModel(request(), depsWith(transport, { budget }));
      expect(result.status).toBe("ok");
      expect(countLedgerGenerations(ledger.usageLogPath)).toBe(0);

      const exhausted = new DurableGenerationBudget({ limit: 0, usageLogPath: ledger.usageLogPath });
      const blockedTransport = stubTransport();
      const blocked = await extractBehavioralModel(request(), depsWith(blockedTransport, { budget: exhausted }));
      expect(blocked.status).toBe("budget-exhausted");
      expect(blockedTransport.uploadCalls).toBe(0);
      expect(blockedTransport.generateCalls).toBe(0);
    } finally {
      ledger.cleanup();
    }
  });

  it("accounts for a simulated failed request in the isolated ledger without extra attempts", async () => {
    const ledger = tempLedger();
    try {
      const rateLimited = Object.assign(new Error("rate limited"), { status: 429 });
      const transport = stubTransport([rateLimited]);
      const budget = new DurableGenerationBudget({ limit: 1, usageLogPath: ledger.usageLogPath });
      let ledgerWrites = 0;
      const sink = (entry: unknown) => {
        ledgerWrites += 1;
        appendFileSync(ledger.usageLogPath, `${JSON.stringify(entry)}\n`, "utf8");
      };
      const result = await extractBehavioralModel(request(), depsWith(transport, { budget, usageSink: sink }));
      expect(result.status).toBe("budget-exhausted");
      expect(transport.generateCalls).toBe(1);
      expect(result.attempts).toBe(1);
      expect(result.usage).toHaveLength(1);
      expect(ledgerWrites).toBe(1);
      expect(countLedgerGenerations(ledger.usageLogPath)).toBe(1);
      expect(budget.usedCount()).toBe(1);
      expect(new DurableGenerationBudget({ limit: 1, usageLogPath: ledger.usageLogPath }).remaining()).toBe(0);
    } finally {
      ledger.cleanup();
    }
  });

  it("never issues a repair request when repair passes are disabled and reports failure honestly", async () => {
    const transport = stubTransport([{ text: "{}" }, { text: JSON.stringify(modelBody()) }]);
    const result = await extractBehavioralModel(request(), depsWith(transport, { maxRepairs: 0 }));
    expect(result.status).toBe("invalid-model");
    expect(transport.generateCalls).toBe(1);
    expect(result.attempts).toBe(1);
    expect(result).not.toHaveProperty("model");
    expect(result).not.toHaveProperty("compiled");
  });
});

describe("EL-QA-02 extraction integrity", () => {
  it("never registers a failed extraction", () => {
    expect(registerExtractedModel({ status: "invalid-model", requestId: "req-1" }, "test-application")).toBeNull();
    expect(registerExtractedModel({ status: "budget-exhausted", requestId: "req-1" }, "test-application")).toBeNull();
    expect(registerExtractedModel({ status: "extraction-failed", requestId: "req-1", model: tinyModel() }, "test-application")).toBeNull();
  });

  it("keeps error results free of a compiled model on validation failure", async () => {
    const transport = stubTransport([{ text: "{}" }]);
    const result = await extractBehavioralModel(request(), depsWith(transport, { maxRepairs: 0 }));
    expect(result.status).toBe("invalid-model");
    expect(result).not.toHaveProperty("model");
    expect(result).not.toHaveProperty("compiled");
    expect(result).not.toHaveProperty("compileDigest");
  });

  it("keeps extraction limits aligned across request validation and shared bounds", () => {
    expect(EXTRACTION_LIMITS.maxRecordings).toBe(8);
    expect(EXTRACTION_LIMITS.maxRecordingBytes).toBe(100 * 1024 * 1024);
    expect(EXTRACTION_LIMITS.maxDurationMs).toBe(3 * 60 * 1000);
  });
});
