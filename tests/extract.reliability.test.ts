import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptGeminiModelResponse } from "../src/extract/adapter.js";
import { createFsDiagnosticsStore, createMemoryDiagnosticsStore, sanitizeDiagnosticText } from "../src/extract/diagnostics-store.js";
import { EXTRACTION_LIMITS } from "../src/extract/limits.js";
import { GenerationBudget } from "../src/extract/limiter.js";
import { EXTRACTION_RESPONSE_JSON_SCHEMA, GEMINI_EXTRACTION_SCHEMA, measureSchemaComplexity } from "../src/extract/json-schema.js";
import { extractBehavioralModel, wrapAndValidate } from "../src/extract/pipeline.js";
import { createMemoryTempStore } from "../src/extract/temp-store.js";
import { createGeminiTransport, type GeminiTransport, type UploadedGeminiFile } from "../src/extract/transport.js";
import { tinyModel } from "./helpers.js";

const RECORDING_ID = "rec-1";
const DURATION_MS = 10_000;

const VALIDATE_CONTEXT = {
  neutralLabel: "test-application",
  modelId: "extraction-test",
  recordings: [{ recordingId: RECORDING_ID, durationMs: DURATION_MS }],
  extractedAt: new Date("2027-01-01T00:00:00.000Z"),
  model: "gemini-3.8-flash",
};

/** The model body in the compact Gemini-facing shape (no server-bound provenance fields). */
function geminiBody(): Record<string, unknown> {
  const model = tinyModel();
  const { schemaVersion: _schemaVersion, source: _source, meta: _meta, initialScreen, variables, branchHypotheses, ...rest } = model;
  return {
    ...rest,
    initial: initialScreen,
    vars: variables,
    hypotheses: branchHypotheses,
  };
}

function webmBytes(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return bytes;
}

function request(): Parameters<typeof extractBehavioralModel>[0] {
  return {
    neutralLabel: "test-application",
    recordings: [
      { recordingId: RECORDING_ID, neutralLabel: "test-application", bytes: webmBytes(), declaredMimeType: "video/webm", durationMs: DURATION_MS },
    ],
  };
}

type ResponseStep = { text: string; finishReason?: string } | Error;

type ReliableTransport = GeminiTransport & {
  generateCalls: number;
  jsonSchemas: unknown[];
};

function reliableTransport(steps: ResponseStep[]): ReliableTransport {
  const queue = [...steps];
  const uploaded: UploadedGeminiFile = { name: "files/test-1", uri: "https://example.invalid/test-1", mimeType: "video/webm", state: "ACTIVE" };
  const transport: ReliableTransport = {
    generateCalls: 0,
    jsonSchemas: [],
    async uploadFile() {
      return uploaded;
    },
    async getFile() {
      return uploaded;
    },
    async deleteFile() {},
    async generate(generateRequest) {
      transport.generateCalls += 1;
      transport.jsonSchemas.push(generateRequest.jsonSchema);
      const next = queue.shift();
      if (next === undefined) throw Object.assign(new Error("unexpected extra generation"), { status: 500 });
      if (next instanceof Error) throw next;
      return {
        text: next.text,
        ...(next.finishReason === undefined ? {} : { finishReason: next.finishReason }),
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      };
    },
  };
  return transport;
}

function deps(transport: GeminiTransport, overrides: Record<string, unknown> = {}) {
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

describe("EL-03-R01 deterministic adapter", () => {
  it("drops redundant non-contract id fields on variables and derived with provenance", () => {
    const body = geminiBody();
    (body["vars"] as Array<Record<string, unknown>>)[0]!["id"] = "var-x";
    (body["derived"] as Array<Record<string, unknown>>)[0]!["id"] = "derived-doubled";
    const outcome = wrapAndValidate(body, VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const normalizedNotes = outcome.notes.filter((note) => note.code === "EXTRACTION_NORMALIZED");
    expect(normalizedNotes.map((note) => note.path)).toEqual(["variables[0].id", "derived[0].id"]);
    expect(outcome.model.variables[0]).not.toHaveProperty("id");
    expect(outcome.model.derived[0]).not.toHaveProperty("id");
    const warnings = outcome.diagnostics.filter((diagnostic) => diagnostic.severity === "warning" && diagnostic.code === "EXTRACTION_NORMALIZED");
    expect(warnings).toHaveLength(2);
  });

  it("maps the compact simplified keys and nullable message/evidence into the strict contract", () => {
    const outcome = wrapAndValidate(geminiBody(), VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.model.initialScreen).toBe("scr-a");
    expect(outcome.model.branchHypotheses).toEqual([]);
    expect(outcome.model.transitions[0]?.message).toBeNull();
    expect(outcome.notes.map((note) => note.path)).toEqual(expect.arrayContaining(["initialScreen", "variables", "branchHypotheses"]));
  });

  it("refuses to discard unexpected fields instead of dropping them silently", () => {
    const body = { ...geminiBody(), notes: "confidence high" };
    const outcome = wrapAndValidate(body, VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    const unexpected = outcome.diagnostics.find((diagnostic) => diagnostic.code === "EXTRACTION_UNEXPECTED_FIELD");
    expect(unexpected?.path).toBe("notes");
  });

  it("rejects missing required behavior rather than inventing defaults", () => {
    const body = geminiBody();
    delete body["unsupported"];
    const outcome = wrapAndValidate(body, VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.diagnostics.some((diagnostic) => diagnostic.path === "unsupported")).toBe(true);

    const missingAction = geminiBody();
    delete (missingAction["actions"] as Array<Record<string, unknown>>)[0]!["variable"];
    const second = wrapAndValidate(missingAction, VALIDATE_CONTEXT);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.diagnostics.some((diagnostic) => diagnostic.path.startsWith("actions."))).toBe(true);
  });

  it("rejects invalid references and malformed expressions through the strict compiler", () => {
    const badReference = geminiBody();
    (badReference["transitions"] as Array<Record<string, unknown>>)[0]!["to"] = "scr-missing";
    const reference = wrapAndValidate(badReference, VALIDATE_CONTEXT);
    expect(reference.ok).toBe(false);
    if (!reference.ok) expect(reference.diagnostics.map((diagnostic) => diagnostic.code)).toContain("MODEL_UNKNOWN_TRANSITION_SCREEN");

    const badExpression = geminiBody();
    (badExpression["transitions"] as Array<Record<string, unknown>>)[0]!["guards"] = ["x >"];
    const expression = wrapAndValidate(badExpression, VALIDATE_CONTEXT);
    expect(expression.ok).toBe(false);
    if (!expression.ok) {
      expect(expression.diagnostics.some((diagnostic) => diagnostic.path.startsWith("transitions[") && diagnostic.path.includes("guards"))).toBe(true);
    }

    const undeclaredDerived = geminiBody();
    (undeclaredDerived["derived"] as Array<Record<string, unknown>>)[0]!["expr"] = "mystery * 2";
    const derived = wrapAndValidate(undeclaredDerived, VALIDATE_CONTEXT);
    expect(derived.ok).toBe(false);
  });

  it("reports ambiguous identifiers without renaming or merging them", () => {
    const duplicate = geminiBody();
    (duplicate["vars"] as Array<Record<string, unknown>>).push({ name: "x", type: "number", initial: 2 });
    const outcome = wrapAndValidate(duplicate, VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.diagnostics.some((diagnostic) => diagnostic.code === "EXTRACTION_AMBIGUOUS_IDENTIFIER")).toBe(true);
      expect(outcome.diagnostics.some((diagnostic) => diagnostic.message.includes("variables[0]") && diagnostic.message.includes("variables[1]"))).toBe(true);
    }

    const shadow = geminiBody();
    (shadow["derived"] as Array<Record<string, unknown>>).push({ name: "x", expr: "x + 1" });
    const shadowed = wrapAndValidate(shadow, VALIDATE_CONTEXT);
    expect(shadowed.ok).toBe(false);
    if (!shadowed.ok) expect(shadowed.diagnostics.map((diagnostic) => diagnostic.code)).toContain("EXTRACTION_AMBIGUOUS_IDENTIFIER");

    const aliasCollision = { ...geminiBody(), variables: [] };
    const collision = adaptGeminiModelResponse(aliasCollision);
    expect(collision.ok).toBe(false);
    if (!collision.ok) expect(collision.diagnostics.map((diagnostic) => diagnostic.code)).toContain("EXTRACTION_AMBIGUOUS_FIELD");
  });

  it("returns only JSON-safe diagnostics and never mutates the raw input", () => {
    const body = geminiBody();
    (body["vars"] as Array<Record<string, unknown>>)[0]!["id"] = "var-x";
    const snapshot = JSON.stringify(body);
    const outcome = wrapAndValidate(body, VALIDATE_CONTEXT);
    expect(outcome.ok).toBe(true);
    expect(JSON.stringify(body)).toBe(snapshot);
  });
});

describe("EL-03-R01 schema simplification", () => {
  function collectKeywords(node: unknown, found: Set<string>): void {
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) collectKeywords(item, found);
      return;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      found.add(key);
      collectKeywords(value, found);
    }
  }

  it("removes the constrained-decoding complexity contributors from the Gemini-facing schema", () => {
    const keywords = new Set<string>();
    collectKeywords(GEMINI_EXTRACTION_SCHEMA, keywords);
    for (const forbidden of ["pattern", "minLength", "maxLength", "minimum", "maximum", "maxItems", "minItems", "additionalProperties", "format"]) {
      expect(keywords.has(forbidden)).toBe(false);
    }
    const schema = GEMINI_EXTRACTION_SCHEMA as unknown as { required: readonly string[]; properties: Record<string, unknown> };
    expect([...schema.required]).toEqual(["initial", "screens", "actions", "vars", "derived", "transitions", "unsupported", "hypotheses"]);
    expect(Object.keys(schema.properties)).not.toContain("source");
    expect(Object.keys(schema.properties)).not.toContain("meta");
  });

  it("flattens the action union and keeps nullable message/evidence branches", () => {
    const actions = (GEMINI_EXTRACTION_SCHEMA as unknown as { properties: { actions: { items: unknown } } }).properties.actions.items;
    expect(JSON.stringify(actions)).not.toContain("anyOf");
    const transition = (GEMINI_EXTRACTION_SCHEMA as unknown as { properties: { transitions: { items: Record<string, unknown> } } }).properties.transitions.items;
    const message = (transition["properties"] as Record<string, unknown>)["message"] as Record<string, unknown>;
    const evidence = (transition["properties"] as Record<string, unknown>)["evidence"] as Record<string, unknown>;
    expect(message["nullable"]).toBe(true);
    expect(evidence["nullable"]).toBe(true);
    expect(JSON.stringify(message)).not.toContain("anyOf");
  });

  it("measures a materially lower state-complexity estimate than the legacy schema", () => {
    const legacy = measureSchemaComplexity(EXTRACTION_RESPONSE_JSON_SCHEMA);
    const simplified = measureSchemaComplexity(GEMINI_EXTRACTION_SCHEMA);
    expect(simplified.score).toBeLessThanOrEqual(legacy.score * 0.5);
    expect(simplified.boundedArrays).toBe(0);
    expect(simplified.stringConstraints).toBe(0);
    expect(simplified.numericBounds).toBe(0);
    expect(simplified.unions).toBeLessThan(legacy.unions);
    expect(legacy.boundedArrays).toBeGreaterThan(0);
  });

  it("sends the simplified schema to Gemini", async () => {
    const transport = reliableTransport([{ text: JSON.stringify(geminiBody()) }]);
    const result = await extractBehavioralModel(request(), deps(transport));
    expect(result.status).toBe("ok");
    expect(transport.jsonSchemas[0]).toBe(GEMINI_EXTRACTION_SCHEMA);
  });

  it("passes every uploaded recording to Gemini in order with the configured sampling rate", async () => {
    const generateRequests: Array<import("../src/extract/transport.js").GeminiGenerateRequest> = [];
    const uploaded: UploadedGeminiFile[] = [];
    const transport: GeminiTransport = {
      async uploadFile({ mimeType, displayName }) {
        const index = uploaded.length + 1;
        const file = { name: `files/${index}`, uri: `https://example.invalid/${index}`, mimeType, state: "ACTIVE" } as UploadedGeminiFile;
        uploaded.push(file);
        expect(displayName).toBe(`rec-${index}`);
        return file;
      },
      async getFile(name) {
        const found = uploaded.find((file) => file.name === name);
        if (found === undefined) throw new Error(`missing ${name}`);
        return { ...found, state: "ACTIVE" };
      },
      async deleteFile() {},
      async generate(request) {
        generateRequests.push(request);
        return { text: JSON.stringify(geminiBody()), usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
      },
    };
    const result = await extractBehavioralModel(
      {
        neutralLabel: "multi-recording",
        recordings: [
          { recordingId: "rec-1", neutralLabel: "a", bytes: webmBytes(10), declaredMimeType: "video/webm", durationMs: 1000 },
          { recordingId: "rec-2", neutralLabel: "b", bytes: webmBytes(11), declaredMimeType: "video/webm", durationMs: 1200 },
          { recordingId: "rec-3", neutralLabel: "c", bytes: webmBytes(12), declaredMimeType: "video/webm", durationMs: 1400 },
        ],
      },
      deps(transport),
    );
    expect(result.status).toBe("ok");
    expect(generateRequests).toHaveLength(1);
    expect(generateRequests[0]?.files.map((file) => ({ name: file.name, uri: file.uri, mimeType: file.mimeType }))).toEqual([
      { name: "files/1", uri: "https://example.invalid/1", mimeType: "video/webm" },
      { name: "files/2", uri: "https://example.invalid/2", mimeType: "video/webm" },
      { name: "files/3", uri: "https://example.invalid/3", mimeType: "video/webm" },
    ]);
    expect(EXTRACTION_LIMITS.videoFps).toBeGreaterThan(0);
  });

  it("builds the real SDK request with one video part per recording in order", async () => {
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
            return { text: "{}", candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } };
          },
        };
      },
    } as unknown as typeof import("@google/genai");
    const transport = createGeminiTransport("test-key", { importSdk: async () => fakeSdk });
    await transport.generate({
      model: EXTRACTION_LIMITS.model,
      systemInstruction: "system",
      userPrompt: "user",
      files: [
        { name: "files/1", uri: "https://example.invalid/1", mimeType: "video/webm", state: "ACTIVE" },
        { name: "files/2", uri: "https://example.invalid/2", mimeType: "video/mp4", state: "ACTIVE" },
      ],
      jsonSchema: GEMINI_EXTRACTION_SCHEMA,
      timeoutMs: 1000,
    });
    expect(captured).toHaveLength(1);
    const request = captured[0] as { contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>; config: Record<string, unknown> };
    expect(request.contents[0]?.role).toBe("user");
    expect(request.contents[0]?.parts).toEqual([
      { fileData: { fileUri: "https://example.invalid/1", mimeType: "video/webm" }, videoMetadata: { fps: EXTRACTION_LIMITS.videoFps } },
      { fileData: { fileUri: "https://example.invalid/2", mimeType: "video/mp4" }, videoMetadata: { fps: EXTRACTION_LIMITS.videoFps } },
      { text: "user" },
    ]);
    expect(request.config["responseMimeType"]).toBe("application/json");
    expect(request.config["temperature"]).toBe(0);
  });

  it("attaches every recording in order to both extract and repair SDK payloads", async () => {
    const captured: Array<{ contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> }> = [];
    let uploadCount = 0;
    let generateCount = 0;
    const fakeSdk = {
      GoogleGenAI: class {
        files = {
          upload: async () => {
            uploadCount += 1;
            return {
              name: `files/${uploadCount}`,
              uri: `https://example.invalid/${uploadCount}`,
              mimeType: "video/webm",
              state: "ACTIVE",
            };
          },
          get: async ({ name }: { name: string }) => ({
            name,
            uri: `https://example.invalid/${name.split("/").pop() ?? "unused"}`,
            mimeType: "video/webm",
            state: "ACTIVE",
          }),
          delete: async () => {},
        };
        models = {
          generateContent: async (request: { contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> }) => {
            captured.push(request);
            generateCount += 1;
            return {
              text: generateCount === 1 ? "not-valid-json" : JSON.stringify(geminiBody()),
              candidates: [{ finishReason: "STOP" }],
              usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
            };
          },
        };
      },
    } as unknown as typeof import("@google/genai");
    const transport = createGeminiTransport("test-key", { importSdk: async () => fakeSdk });
    const result = await extractBehavioralModel(
      {
        neutralLabel: "multi-recording-repair",
        recordings: [
          { recordingId: "rec-1", neutralLabel: "a", bytes: webmBytes(10), declaredMimeType: "video/webm", durationMs: 1000 },
          { recordingId: "rec-2", neutralLabel: "b", bytes: webmBytes(11), declaredMimeType: "video/webm", durationMs: 1200 },
          { recordingId: "rec-3", neutralLabel: "c", bytes: webmBytes(12), declaredMimeType: "video/webm", durationMs: 1400 },
        ],
      },
      deps(transport),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.repaired).toBe(true);
    expect(captured).toHaveLength(2);
    const expectedVideoParts = [1, 2, 3].map((index) => ({
      fileData: { fileUri: `https://example.invalid/${index}`, mimeType: "video/webm" },
      videoMetadata: { fps: EXTRACTION_LIMITS.videoFps },
    }));
    for (const request of captured) {
      const parts = request.contents[0]?.parts ?? [];
      expect(parts).toHaveLength(4);
      expect(parts.slice(0, 3)).toEqual(expectedVideoParts);
      expect(typeof parts[3]?.["text"]).toBe("string");
    }
    const repairPrompt = String(captured[1]?.contents[0]?.parts[3]?.["text"] ?? "");
    expect(repairPrompt).toContain("PREVIOUS_RESPONSE");
    expect(repairPrompt).toContain("Return the complete corrected JSON document only");
  });
});

describe("EL-03-R01 truncated and malformed responses", () => {
  it("rejects a truncated JSON body with an explicit diagnostic and no partial acceptance", async () => {
    const truncated = JSON.stringify(geminiBody()).slice(0, 120);
    const transport = reliableTransport([{ text: truncated }]);
    const result = await extractBehavioralModel(request(), deps(transport, { budget: new GenerationBudget(1) }));
    expect(result.status).toBe("invalid-model");
    if (result.status === "ok") return;
    expect(result.diagnostics[0]?.code).toBe("EXTRACTION_TRUNCATED_RESPONSE");
    expect(result.diagnostics[0]?.path).toBe("(root)");
  });

  it("rejects an output-token-limited response even when it looks like JSON", async () => {
    const transport = reliableTransport([{ text: JSON.stringify(geminiBody()), finishReason: "MAX_TOKENS" }]);
    const result = await extractBehavioralModel(request(), deps(transport, { budget: new GenerationBudget(1) }));
    expect(result.status).toBe("invalid-model");
    if (result.status !== "ok") expect(result.diagnostics[0]?.code).toBe("EXTRACTION_TRUNCATED_RESPONSE");
  });

  it("keeps the repair path for a truncated first response and records both raw responses", async () => {
    const memory = createMemoryDiagnosticsStore();
    const truncated = JSON.stringify(geminiBody()).slice(0, 120);
    const transport = reliableTransport([{ text: truncated }, { text: JSON.stringify(geminiBody()) }]);
    const result = await extractBehavioralModel(request(), deps(transport, { diagnostics: memory }));
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.repaired).toBe(true);
    expect(memory.raw.map((entry) => entry.purpose)).toEqual(["extract", "repair"]);
    expect(memory.raw[0]?.truncated).toBe(false);
    expect(memory.outcomes).toHaveLength(1);
    expect(memory.outcomes[0]?.status).toBe("ok");
  });
});

describe("EL-03-R01 capacity retry budget preservation", () => {
  it("retries a 503 capacity failure once and preserves the rest of the generation budget", async () => {
    const unavailable = Object.assign(new Error("unavailable"), { status: 503 });
    const sleeps: number[] = [];
    const transport = reliableTransport([unavailable, unavailable, { text: JSON.stringify(geminiBody()) }]);
    const budget = new GenerationBudget(6);
    const first = await extractBehavioralModel(request(), deps(transport, {
      budget,
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    }));
    expect(first.status).toBe("extraction-failed");
    if (first.status !== "ok") expect(first.code).toBe("GEMINI_UNAVAILABLE");
    expect(first.attempts).toBe(2);
    expect(budget.usedCount()).toBe(2);
    expect(budget.remaining()).toBe(4);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(EXTRACTION_LIMITS.capacityRetryBaseDelayMs);

    const second = await extractBehavioralModel(request(), deps(transport, { budget }));
    expect(second.status).toBe("ok");
    expect(second.attempts).toBe(1);
    expect(budget.usedCount()).toBe(3);
    expect(budget.remaining()).toBe(3);
  });

  it("still allows two bounded retries for 429 rate limiting", async () => {
    const rateLimited = Object.assign(new Error("rate limited"), { status: 429 });
    const transport = reliableTransport([rateLimited, rateLimited, rateLimited]);
    const budget = new GenerationBudget(6);
    const result = await extractBehavioralModel(request(), deps(transport, { budget }));
    expect(result.status).toBe("quota-exhausted");
    expect(result.attempts).toBe(3);
    expect(budget.remaining()).toBe(3);
  });

  it("never exceeds a small budget even when capacity errors repeat", async () => {
    const unavailable = Object.assign(new Error("unavailable"), { status: 503 });
    const transport = reliableTransport([unavailable, unavailable, unavailable, unavailable]);
    const budget = new GenerationBudget(2);
    const result = await extractBehavioralModel(request(), deps(transport, { budget }));
    expect(result.status).not.toBe("ok");
    expect(transport.generateCalls).toBe(2);
    expect(budget.usedCount()).toBe(2);
  });
});

describe("EL-03-R01 diagnostics persistence, sanitization and retention", () => {
  it("sanitizes credential-shaped values and strips NUL bytes", () => {
    const sanitized = sanitizeDiagnosticText("key AIzaSyA1234567890abcdefghij\0 token Bearer abc.def.ghi api_key=secretvalue", []);
    expect(sanitized.text).not.toContain("AIzaSyA1234567890abcdefghij");
    expect(sanitized.text).not.toContain("abc.def.ghi");
    expect(sanitized.text).toContain("[REDACTED_KEY]");
    expect(sanitized.text).not.toContain("\u0000");
    expect(sanitized.redacted).toBe(true);
  });

  it("writes sanitized raw responses and an outcome record, applies retention and never stores the API key", () => {
    const dir = mkdtempSync(join(tmpdir(), "echologic-diag-"));
    try {
      const oldDir = join(dir, "old-request");
      mkdirSync(oldDir, { recursive: true });
      writeFileSync(join(oldDir, "outcome.json"), "{}", "utf8");
      const oldTime = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
      utimesSync(oldDir, oldTime, oldTime);

      const secret = "AIzaSySuperSecretKeyValue1234567890";
      const store = createFsDiagnosticsStore({ dir, retentionDays: 14, redactSecrets: [secret] });
      store.recordRawResponse({
        requestId: "req-1",
        purpose: "extract",
        attempt: 0,
        model: "gemini-3.8-flash",
        receivedAt: "2027-01-01T00:00:00.000Z",
        text: `{"echo":"${secret}","api_key":"literal-secret","ok":true}`,
        truncated: false,
      });
      store.recordOutcome({
        requestId: "req-1",
        model: "gemini-3.8-flash",
        recordedAt: "2027-01-01T00:00:01.000Z",
        status: "invalid-model",
        code: "MODEL_VALIDATION_FAILED",
        attempts: 1,
        repaired: false,
        diagnostics: [{ path: "variables[0].id", message: "dropped", code: "EXTRACTION_NORMALIZED" }],
        normalization: [{ path: "variables[0].id", message: "dropped", code: "EXTRACTION_NORMALIZED" }],
        usage: [],
      });

      const raw = readFileSync(join(dir, "req-1", "raw-extract-0.txt"), "utf8");
      expect(raw).not.toContain(secret);
      expect(raw).not.toContain("literal-secret");
      expect(raw).toContain("[REDACTED_KEY]");
      expect(raw).toContain("redacted: true");
      const outcome = JSON.parse(readFileSync(join(dir, "req-1", "outcome.json"), "utf8")) as { normalization: unknown[] };
      expect(outcome.normalization).toHaveLength(1);
      expect(readdirSync(dir)).toEqual(["req-1"]);
      expect(JSON.stringify(outcome)).not.toContain(secret);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("records raw responses and normalization provenance for an extraction that succeeds after normalization", async () => {
    const memory = createMemoryDiagnosticsStore();
    const body = geminiBody();
    (body["vars"] as Array<Record<string, unknown>>)[0]!["id"] = "var-x";
    const transport = reliableTransport([{ text: JSON.stringify(body) }]);
    const result = await extractBehavioralModel(request(), deps(transport, { diagnostics: memory }));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.normalization.filter((note) => note.code === "EXTRACTION_NORMALIZED").map((note) => note.path)).toEqual(["variables[0].id"]);
    expect(memory.raw).toHaveLength(1);
    expect(memory.raw[0]?.text).toContain("var-x");
    expect(memory.outcomes[0]?.normalization.filter((note) => note.code === "EXTRACTION_NORMALIZED").map((note) => note.path)).toEqual(["variables[0].id"]);
  });
});
