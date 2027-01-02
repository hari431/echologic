import { SHARED_EXTRACTION_LIMITS } from "./shared-limits.js";

const parsedVideoFps = Number.parseFloat(process.env["GEMINI_VIDEO_FPS"] ?? "");
const parsedMaxRepairs = Number.parseInt(process.env["GEMINI_MAX_REPAIRS"] ?? "", 10);

/** Static bounds and controls for the EL-03 Gemini extraction pipeline. */
export const EXTRACTION_LIMITS = {
  /**
   * The verified free-tier model. GEMINI_MODEL may override it only when the pinned model is
   * unavailable (HTTP 503 capacity); the override is recorded in every usage entry and model
   * provenance. No other provider is ever used.
   */
  model: process.env["GEMINI_MODEL"]?.trim() || "gemini-3.8-flash",
  promptVersion: "el03-extract-v4",
  /**
   * Frames per second requested from Gemini's video sampler. The default API rate is 1 fps,
   * which can fall between 900 ms action steps; 2 fps gives at least one frame per recorded
   * action. Override with GEMINI_VIDEO_FPS.
   */
  videoFps: Number.isFinite(parsedVideoFps) && parsedVideoFps > 0 && parsedVideoFps <= 24 ? parsedVideoFps : 2,
  maxRecordingBytes: SHARED_EXTRACTION_LIMITS.maxRecordingBytes,
  maxDurationMs: SHARED_EXTRACTION_LIMITS.maxDurationMs,
  /** Upload timeout and Files API processing poll budget. */
  uploadTimeoutMs: 120_000,
  processingTimeoutMs: 120_000,
  pollIntervalMs: 2_000,
  /** Generation request timeout; a timed-out call still counts against the request budget. */
  generateTimeoutMs: 300_000,
  /** Bounded retries for 429 and 503 only. */
  maxRetries: 2,
  /**
   * Schema-repair passes allowed after an invalid model response. 1 is the default; a controlled
   * single-request experiment sets GEMINI_MAX_REPAIRS=0 so an invalid response costs no extra call.
   */
  maxRepairs: Number.isInteger(parsedMaxRepairs) && parsedMaxRepairs >= 0 ? parsedMaxRepairs : 1,
  /**
   * Capacity (HTTP 503) retries are capped separately and use a longer backoff so a burst of
   * provider capacity errors cannot consume the whole assignment budget in one extraction.
   */
  maxCapacityRetries: 1,
  capacityRetryBaseDelayMs: 5_000,
  retryBaseDelayMs: 2_000,
  retryJitterMs: 1_000,
  /** Assignment-wide cap on generation requests, including retries and the repair pass. */
  defaultGenerationBudget: 6,
  /** Offline raw-response diagnostics retention and size caps. */
  diagnosticsRetentionDays: 14,
  maxRawResponseBytes: 256 * 1024,
  maxConcurrentExtractions: 1,
  perClientRequestsPerMinute: 3,
  perClientRequestsPerDay: 10,
  maxPromptCharacters: 12_000,
  /** Maximum recordings accepted by one extraction request (UI/API/transport/schema must agree). */
  maxRecordings: SHARED_EXTRACTION_LIMITS.maxRecordings,
} as const;

export type AllowedVideoMime = "video/webm" | "video/mp4";

export const ALLOWED_VIDEO_TYPES: readonly AllowedVideoMime[] = ["video/webm", "video/mp4"];

/** Sniffs the container from magic bytes; the client-declared MIME type is never trusted alone. */
export function sniffVideoMime(bytes: Uint8Array): AllowedVideoMime | null {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  if (bytes.length >= 12) {
    const box = String.fromCharCode(bytes[4] as number, bytes[5] as number, bytes[6] as number, bytes[7] as number);
    if (box === "ftyp") return "video/mp4";
  }
  return null;
}

export function extensionForMime(mime: AllowedVideoMime): string {
  return mime === "video/webm" ? "webm" : "mp4";
}
