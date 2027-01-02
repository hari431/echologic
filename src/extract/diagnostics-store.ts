import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { NormalizationNote } from "./adapter.js";

/**
 * Offline troubleshooting store for raw extraction responses and diagnostics.
 *
 * Privacy and retention controls:
 *   - raw text is sanitized before it is written (known secret values and credential-shaped
 *     tokens are redacted, control characters stripped);
 *   - only the model response text is kept, never the request prompt, video bytes or API key;
 *   - each raw response is capped at maxRawBytes;
 *   - directories older than retentionDays are pruned on every write.
 */
export type RawResponseRecord = {
  requestId: string;
  purpose: "extract" | "repair";
  attempt: number;
  model: string;
  receivedAt: string;
  latencyMs?: number;
  finishReason?: string;
  text: string;
  truncated: boolean;
};

export type OutcomeRecord = {
  requestId: string;
  /** The Gemini model actually used for this extraction request. */
  model: string;
  recordedAt: string;
  status: string;
  attempts: number;
  repaired: boolean;
  diagnostics: unknown[];
  normalization: NormalizationNote[];
  usage: unknown[];
  code?: string;
  message?: string;
};

export interface ExtractionDiagnosticsStore {
  recordRawResponse(entry: RawResponseRecord): void;
  recordOutcome(entry: OutcomeRecord): void;
}

export type SanitizedText = { text: string; truncated: boolean; redacted: boolean };

const MAX_DIAGNOSTIC_TEXT_BYTES = 256 * 1024;

/** Redacts credential-shaped values and strips control characters from diagnostic text. */
export function sanitizeDiagnosticText(text: string, secrets: readonly string[] = [], maxBytes = MAX_DIAGNOSTIC_TEXT_BYTES): SanitizedText {
  let output = text.replace(/\u0000/g, "");
  let redacted = false;
  for (const secret of secrets) {
    if (secret.length >= 8 && output.includes(secret)) {
      output = output.split(secret).join("[REDACTED_SECRET]");
      redacted = true;
    }
  }
  const patterns: Array<{ pattern: RegExp; replacement: string }> = [
    { pattern: /AIza[0-9A-Za-z_-]{16,}/g, replacement: "[REDACTED_KEY]" },
    { pattern: /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, replacement: "$1[REDACTED_TOKEN]" },
    { pattern: /((?:["']?)(?:api[_-]?key|x-goog-api-key)(?:["']?)\s*[=:]\s*)(["']?)[^"',}\s]+/gi, replacement: "$1$2[REDACTED_KEY]" },
  ];
  for (const { pattern, replacement } of patterns) {
    const next = output.replace(pattern, replacement);
    if (next !== output) redacted = true;
    output = next;
  }
  if (Buffer.byteLength(output, "utf8") > maxBytes) {
    const buffer = Buffer.from(output, "utf8").subarray(0, maxBytes);
    output = `${buffer.toString("utf8")}\n[truncated for diagnostics]`;
    return { text: output, truncated: true, redacted };
  }
  return { text: output, truncated: false, redacted };
}

export type DiagnosticsStoreOptions = {
  dir: string;
  retentionDays?: number;
  maxRawBytes?: number;
  redactSecrets?: readonly string[];
  now?: () => Date;
  maxTotalBytes?: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_DIAGNOSTICS_BYTES = 64 * 1024 * 1024;

function directoryBytes(dir: string): number {
  let total = 0;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry);
    try {
      const info = statSync(path);
      total += info.isDirectory() ? directoryBytes(path) : info.size;
    } catch {
      // Ignore files removed concurrently.
    }
  }
  return total;
}

function pruneOldDirectories(dir: string, retentionDays: number, now: Date, maxTotalBytes = DEFAULT_MAX_DIAGNOSTICS_BYTES): void {
  if (retentionDays <= 0) return;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  for (const entry of entries) {
    const path = join(dir, entry);
    try {
      if (statSync(path).mtimeMs < cutoff) rmSync(path, { recursive: true, force: true });
    } catch {
      // A directory that vanished concurrently is already pruned.
    }
  }
  if (directoryBytes(dir) <= maxTotalBytes) return;
  const remaining = readdirSync(dir)
    .map((entry) => {
      try {
        return { entry, mtimeMs: statSync(join(dir, entry)).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((item): item is { entry: string; mtimeMs: number } => item !== null)
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const item of remaining) {
    if (directoryBytes(dir) <= maxTotalBytes) break;
    try {
      rmSync(join(dir, item.entry), { recursive: true, force: true });
    } catch {
      // Best effort disk bound.
    }
  }
}

/** Filesystem-backed store rooted at `dir` (one directory per extraction request). */
export function createFsDiagnosticsStore(options: DiagnosticsStoreOptions): ExtractionDiagnosticsStore {
  const dir = resolve(options.dir);
  const retentionDays = options.retentionDays ?? 14;
  const maxRawBytes = options.maxRawBytes ?? MAX_DIAGNOSTIC_TEXT_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_DIAGNOSTICS_BYTES;
  const secrets = options.redactSecrets ?? [];
  const now = options.now ?? (() => new Date());

  const requestDir = (requestId: string): string => {
    const safe = requestId.replace(/[^A-Za-z0-9._-]/g, "_");
    const path = join(dir, safe);
    mkdirSync(path, { recursive: true });
    return path;
  };

  return {
    recordRawResponse(entry) {
      try {
        const sanitized = sanitizeDiagnosticText(entry.text, secrets, maxRawBytes);
        const targetDir = requestDir(entry.requestId);
        const header = [
          `purpose: ${entry.purpose}`,
          `attempt: ${entry.attempt}`,
          `model: ${entry.model}`,
          `receivedAt: ${entry.receivedAt}`,
          ...(entry.latencyMs === undefined ? [] : [`latencyMs: ${entry.latencyMs}`]),
          ...(entry.finishReason === undefined ? [] : [`finishReason: ${entry.finishReason}`]),
          `truncated: ${String(entry.truncated || sanitized.truncated)}`,
          `redacted: ${String(sanitized.redacted)}`,
          "--- raw response (sanitized) ---",
        ].join("\n");
        const fileName = `raw-${entry.purpose}-${entry.attempt}.txt`;
        writeFileSync(join(targetDir, fileName), `${header}\n${sanitized.text}\n`, "utf8");
        pruneOldDirectories(dir, retentionDays, now(), maxTotalBytes);
      } catch {
        // Diagnostics are best-effort and never change the extraction outcome.
      }
    },
    recordOutcome(entry) {
      try {
        const targetDir = requestDir(entry.requestId);
        writeFileSync(join(targetDir, "outcome.json"), `${JSON.stringify(entry, null, 2)}\n`, "utf8");
        pruneOldDirectories(dir, retentionDays, now(), maxTotalBytes);
      } catch {
        // Best-effort.
      }
    },
  };
}

export type MemoryDiagnosticsStore = ExtractionDiagnosticsStore & {
  raw: Array<RawResponseRecord & { sanitizedText: string; redacted: boolean }>;
  outcomes: OutcomeRecord[];
};

/** In-memory store used by offline tests; applies the same sanitization as the FS store. */
export function createMemoryDiagnosticsStore(secrets: readonly string[] = [], maxRawBytes = MAX_DIAGNOSTIC_TEXT_BYTES): MemoryDiagnosticsStore {
  const raw: MemoryDiagnosticsStore["raw"] = [];
  const outcomes: OutcomeRecord[] = [];
  return {
    raw,
    outcomes,
    recordRawResponse(entry) {
      const sanitized = sanitizeDiagnosticText(entry.text, secrets, maxRawBytes);
      raw.push({ ...entry, sanitizedText: sanitized.text, redacted: sanitized.redacted, truncated: entry.truncated || sanitized.truncated });
    },
    recordOutcome(entry) {
      outcomes.push(entry);
    },
  };
}
