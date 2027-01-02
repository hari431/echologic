import type { OperatingConfig } from "./operating-mode.js";

export type LimitedBody =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "too-large"; message: string }
  | { ok: false; reason: "invalid"; message: string };

/**
 * Reads a request body while enforcing a real byte cap. The Content-Length header is a fast
 * rejection path only; streamed and chunked bodies without it are counted as they arrive.
 */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<LimitedBody> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return { ok: false, reason: "too-large", message: `Request body exceeds the ${formatBytes(maxBytes)} limit.` };
    }
  }
  if (request.body === null) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already be closed.
        }
        return { ok: false, reason: "too-large", message: `Request body exceeds the ${formatBytes(maxBytes)} limit.` };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "invalid", message: "Request body could not be read." };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: number; code: string; message: string };

export async function readJsonLimited(request: Request, maxBytes: number, options: { allowEmpty?: boolean } = {}): Promise<JsonBodyResult> {
  const body = await readBodyLimited(request, maxBytes);
  if (!body.ok) {
    return {
      ok: false,
      status: body.reason === "too-large" ? 413 : 400,
      code: body.reason === "too-large" ? "REQUEST_TOO_LARGE" : "INVALID_BODY",
      message: body.message,
    };
  }
  if (body.bytes.byteLength === 0) {
    if (options.allowEmpty === true) return { ok: true, value: {} };
    return { ok: false, status: 400, code: "INVALID_JSON", message: "Request body must be JSON." };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body.bytes);
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", message: "Request body must be valid JSON." };
  }
}

function allowedOrigins(request: Request, config: OperatingConfig): Set<string> {
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    // Ignore malformed internal URLs.
  }
  const host = request.headers.get("host");
  if (host !== null && host.trim() !== "") {
    allowed.add(`http://${host.trim()}`);
    allowed.add(`https://${host.trim()}`);
  }
  if (config.publicOrigin !== null) allowed.add(config.publicOrigin);
  return allowed;
}

/**
 * Same-origin protection for mutating requests. Browser requests must carry an Origin or
 * Sec-Fetch-Site header that matches this server; non-browser local tooling (curl/tests) may omit
 * both in local mode only. Public mode rejects headerless mutating requests.
 */
export function checkSameOrigin(request: Request, config: OperatingConfig): { ok: true } | { ok: false; reason: string } {
  const origin = request.headers.get("origin");
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (origin !== null) {
    const trimmed = origin.trim();
    if (trimmed === "" || trimmed === "null") return { ok: false, reason: "origin-null" };
    return allowedOrigins(request, config).has(trimmed) ? { ok: true } : { ok: false, reason: "origin-mismatch" };
  }
  if (secFetchSite !== null) {
    return secFetchSite.trim().toLowerCase() === "same-origin" ? { ok: true } : { ok: false, reason: "fetch-site-mismatch" };
  }
  return config.mode === "local" ? { ok: true } : { ok: false, reason: "origin-missing" };
}

export const NO_STORE_JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
} as const;

export function errorPayload(code: string, message: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ok: false, error: code, status: code, message, ...extra };
}

/** Strips filesystem paths, stack traces and provider internals from externally returned errors. */
export function sanitizedError(code: string, message = "The request could not be completed."): { ok: false; error: string; message: string } {
  return { ok: false, error: code, message };
}
