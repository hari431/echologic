import { EXTRACTION_LIMITS } from "./limits.js";

export type UploadedGeminiFile = { name: string; uri: string; mimeType: string; state: string };

export type GeminiGenerateRequest = {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  /** One or more uploaded recordings, in evidence order. */
  files: readonly UploadedGeminiFile[];
  jsonSchema: unknown;
  timeoutMs: number;
};

export type GeminiGenerateResponse = {
  text: string;
  finishReason?: string;
  promptBlockReason?: string;
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
};

/** Minimal transport surface so the pipeline can be unit-tested without any network call. */
export type GeminiTransport = {
  uploadFile(params: { path: string; mimeType: string; displayName: string }): Promise<UploadedGeminiFile>;
  getFile(name: string): Promise<UploadedGeminiFile>;
  deleteFile(name: string): Promise<void>;
  generate(request: GeminiGenerateRequest): Promise<GeminiGenerateResponse>;
  /** Deletes a local copy after upload (the transport owns the path it handed to the Files API). */
  disposeLocal?(path: string): Promise<void>;
};

export type TransportErrorKind = "rate-limited" | "unavailable" | "timeout" | "invalid" | "other";

export type ClassifiedTransportError = {
  kind: TransportErrorKind;
  retryable: boolean;
  httpStatus?: number;
  code: string;
  message: string;
};

function readStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode", "code"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
  }
  const response = record["response"];
  if (typeof response === "object" && response !== null) {
    const status = (response as Record<string, unknown>)["status"];
    if (typeof status === "number") return status;
  }
  return undefined;
}

/** Classifies an SDK/transport error. Only 429 and 503 are retryable. */
export function classifyTransportError(error: unknown): ClassifiedTransportError {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : "";
  const httpStatus = readStatus(error);
  if (name === "TimeoutError" || name === "AbortError" || /timed? ?out|timeout/i.test(message)) {
    return { kind: "timeout", retryable: false, code: "EXTRACTION_TIMEOUT", message };
  }
  if (httpStatus === 429) return { kind: "rate-limited", retryable: true, httpStatus, code: "GEMINI_RATE_LIMITED", message };
  if (httpStatus === 503) return { kind: "unavailable", retryable: true, httpStatus, code: "GEMINI_UNAVAILABLE", message };
  if (httpStatus === 401 || httpStatus === 403) {
    return { kind: "invalid", retryable: false, httpStatus, code: "GEMINI_AUTH_ERROR", message };
  }
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return { kind: "invalid", retryable: false, httpStatus, code: "GEMINI_INVALID_REQUEST", message };
  }
  return { kind: "other", retryable: false, code: "GEMINI_ERROR", ...(httpStatus === undefined ? {} : { httpStatus }), message };
}

type GeminiSdkModule = typeof import("@google/genai");

/**
 * Creates the real Gemini transport backed by the official `@google/genai` SDK.
 *
 * The SDK's own automatic retry loop is disabled so every request is counted against the
 * pipeline's generation budget and our bounded retry policy is the only retry.
 */
export function createGeminiTransport(
  apiKey: string,
  deps: { importSdk?: () => Promise<GeminiSdkModule> } = {},
): GeminiTransport {
  if (apiKey.trim() === "") throw new Error("GEMINI_API_KEY is empty");
  let clientPromise: Promise<import("@google/genai").GoogleGenAI> | null = null;
  const importSdk = deps.importSdk ?? ((): Promise<GeminiSdkModule> => import("@google/genai"));
  const client = async (): Promise<import("@google/genai").GoogleGenAI> => {
    clientPromise ??= importSdk().then(
      ({ GoogleGenAI }) =>
        new GoogleGenAI({
          apiKey,
          httpOptions: { retryOptions: { attempts: 1 }, timeout: EXTRACTION_LIMITS.uploadTimeoutMs },
        }),
    );
    return clientPromise;
  };

  return {
    async uploadFile({ path, mimeType, displayName }) {
      const ai = await client();
      const file = await ai.files.upload({ file: path, config: { mimeType, displayName } });
      if (typeof file.name !== "string" || typeof file.uri !== "string") throw new Error("Files API upload returned no name/uri");
      return { name: file.name, uri: file.uri, mimeType: file.mimeType ?? mimeType, state: file.state ?? "PROCESSING" };
    },
    async getFile(name) {
      const ai = await client();
      const file = await ai.files.get({ name });
      if (typeof file.name !== "string" || typeof file.uri !== "string") throw new Error("Files API get returned no name/uri");
      return { name: file.name, uri: file.uri, mimeType: file.mimeType ?? "video/webm", state: file.state ?? "PROCESSING" };
    },
    async deleteFile(name) {
      const ai = await client();
      await ai.files.delete({ name });
    },
    async generate({ model, systemInstruction, userPrompt, files, jsonSchema, timeoutMs }) {
      const ai = await client();
      const schemaEnabled = (process.env["GEMINI_RESPONSE_SCHEMA"] ?? "json-schema") !== "off";
      if (files.length === 0) throw new Error("at least one uploaded file is required for generation");
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              ...files.map((file) => ({
                fileData: { fileUri: file.uri, mimeType: file.mimeType },
                videoMetadata: { fps: EXTRACTION_LIMITS.videoFps },
              })),
              { text: userPrompt },
            ],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          ...(schemaEnabled ? { responseJsonSchema: jsonSchema } : {}),
          temperature: 0,
          maxOutputTokens: 16_384,
          abortSignal: AbortSignal.timeout(timeoutMs),
          httpOptions: { retryOptions: { attempts: 1 }, timeout: timeoutMs },
        },
      });
      const text = response.text ?? "";
      const finishReason = response.candidates?.[0]?.finishReason;
      const promptBlockReason = response.promptFeedback?.blockReason;
      const usage = response.usageMetadata;
      return {
        text,
        ...(finishReason === undefined || finishReason === null ? {} : { finishReason: String(finishReason) }),
        ...(promptBlockReason === undefined || promptBlockReason === null ? {} : { promptBlockReason: String(promptBlockReason) }),
        usage: {
          ...(usage?.promptTokenCount === undefined ? {} : { inputTokens: usage.promptTokenCount }),
          ...(usage?.candidatesTokenCount === undefined ? {} : { outputTokens: usage.candidatesTokenCount }),
          ...(usage?.totalTokenCount === undefined ? {} : { totalTokens: usage.totalTokenCount }),
        },
      };
    },
  };
}
