export function downloadJson(name: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function probeDurationMs(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const done = (value: number): void => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.onloadedmetadata = () => {
      const seconds = Number.isFinite(video.duration) ? video.duration : 0;
      done(Math.max(1, Math.round(seconds * 1000)));
    };
    video.onerror = () => done(1000);
    video.src = url;
  });
}

export function pct(numerator: number, denominator: number): string {
  if (denominator <= 0) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

export function sourceLabel(extracted: boolean): { text: string; tone: "live" | "synthetic" } {
  return extracted
    ? { text: "Live Gemini extraction", tone: "live" }
    : { text: "Synthetic reference — not Gemini", tone: "synthetic" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes an unknown extraction response payload (including API guard errors such as
 * `{ ok: false, error, status, message }`) into the shape the Reconstruct panel renders.
 * Returns null when the payload is too malformed to interpret.
 */
export function normalizeExtractResponse(raw: unknown): import("./types").ExtractResponse | null {
  if (!isRecord(raw)) return null;
  const status =
    typeof raw["status"] === "string" && raw["status"] !== ""
      ? raw["status"]
      : typeof raw["error"] === "string" && raw["error"] !== ""
        ? raw["error"]
        : null;
  if (status === null) return null;
  const budgetRaw = isRecord(raw["budget"]) ? raw["budget"] : null;
  const budget =
    budgetRaw !== null
      ? {
          limit: typeof budgetRaw["limit"] === "number" ? budgetRaw["limit"] : 0,
          used: typeof budgetRaw["used"] === "number" ? budgetRaw["used"] : 0,
          remaining: typeof budgetRaw["remaining"] === "number" ? budgetRaw["remaining"] : 0,
        }
      : { limit: 0, used: 0, remaining: 0 };
  const diagnostics = Array.isArray(raw["diagnostics"])
    ? raw["diagnostics"].filter(
        (entry): entry is import("./types").Diagnostic =>
          isRecord(entry) && typeof entry["path"] === "string" && typeof entry["message"] === "string",
      )
    : [];
  const usage = Array.isArray(raw["usage"])
    ? raw["usage"].filter((entry): entry is import("./types").UsageEntry => isRecord(entry) && typeof entry["requestId"] === "string")
    : [];
  const normalized: import("./types").ExtractResponse = {
    status,
    requestId: typeof raw["requestId"] === "string" ? raw["requestId"] : "",
    diagnostics,
    attempts: typeof raw["attempts"] === "number" && Number.isFinite(raw["attempts"]) ? raw["attempts"] : 0,
    usage,
    budget,
  };
  if (typeof raw["code"] === "string") normalized.code = raw["code"];
  else if (typeof raw["error"] === "string") normalized.code = raw["error"];
  if (typeof raw["message"] === "string") normalized.message = raw["message"];
  if (typeof raw["geminiModel"] === "string") normalized.geminiModel = raw["geminiModel"];
  if (typeof raw["compiledDigest"] === "string") normalized.compiledDigest = raw["compiledDigest"];
  if (typeof raw["repaired"] === "boolean") normalized.repaired = raw["repaired"];
  if (raw["model"] !== undefined) normalized.model = raw["model"];
  if (isRecord(raw["registration"]) && typeof raw["registration"]["status"] === "string") {
    normalized.registration = raw["registration"] as unknown as import("./types").RegistrationSummary;
  }
  return normalized;
}

export const STATUS_LABELS: Record<string, string> = {
  ok: "Extraction complete",
  "invalid-input": "Upload rejected",
  "budget-exhausted": "Generation budget exhausted",
  "quota-exhausted": "Gemini quota exhausted",
  timeout: "Extraction timed out",
  "invalid-model": "Model failed validation",
  "extraction-failed": "Extraction failed",
  "consent-required": "Consent is required",
  "rate-limited": "Rate limited",
  "key-missing": "Gemini key missing",
};
