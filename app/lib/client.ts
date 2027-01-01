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
