import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { PUBLIC_LIMITS, type OperatingConfig } from "./operating-mode.js";

export const SESSION_COOKIE = "echologic_session";
const SESSION_ID_PATTERN = /^[a-f0-9]{32}$/;
const SESSION_DIR_PATTERN = /^[a-f0-9]{32}$/;

export type SessionPaths = {
  sessionId: string;
  dir: string;
  registryDir: string;
  evidenceDir: string;
  metaPath: string;
};

export type SessionResolution = {
  sessionId: string | null;
  created: boolean;
  setCookie: string | null;
};

export function sessionPaths(dataDir: string, sessionId: string): SessionPaths {
  if (!SESSION_ID_PATTERN.test(sessionId)) throw new Error("invalid session id");
  const dir = resolve(dataDir, "sessions", sessionId);
  return {
    sessionId,
    dir,
    registryDir: join(dir, "model-registry"),
    evidenceDir: join(dir, "evidence"),
    metaPath: join(dir, "session.json"),
  };
}

function signSessionId(sessionId: string, secret: string): string {
  return createHmac("sha256", secret).update(`echologic-session:${sessionId}`).digest("hex");
}

export function createSessionToken(sessionId: string, secret: string): string {
  return `${sessionId}.${signSessionId(sessionId, secret)}`;
}

export function verifySessionToken(token: string, secret: string): string | null {
  const separator = token.indexOf(".");
  if (separator <= 0 || separator !== token.length - 65) return null;
  const sessionId = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!SESSION_ID_PATTERN.test(sessionId) || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const expected = signSessionId(sessionId, secret);
  const provided = Buffer.from(signature, "hex");
  const wanted = Buffer.from(expected, "hex");
  if (provided.length !== wanted.length) return null;
  return timingSafeEqual(provided, wanted) ? sessionId : null;
}

function parseCookies(header: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (header === null) return out;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name !== "" && !out.has(name)) out.set(name, value);
  }
  return out;
}

export function sessionCookie(sessionId: string, config: OperatingConfig, requestUrl: string): string {
  const secret = config.sessionSecret;
  if (secret === null) throw new Error("session secret is not configured");
  const token = createSessionToken(sessionId, secret);
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(PUBLIC_LIMITS.sessionTtlMs / 1000)}`,
  ];
  let https = config.secureCookies;
  try {
    https = https || new URL(requestUrl).protocol === "https:";
  } catch {
    // keep configured value
  }
  if (https) parts.push("Secure");
  return parts.join("; ");
}

function ensureSession(config: OperatingConfig, sessionId: string, now: Date): void {
  const paths = sessionPaths(config.dataDir, sessionId);
  mkdirSync(paths.registryDir, { recursive: true });
  mkdirSync(paths.evidenceDir, { recursive: true });
  if (!existsSync(paths.metaPath)) {
    writeFileSync(paths.metaPath, `${JSON.stringify({ schemaVersion: 1, sessionId, createdAt: now.toISOString() })}\n`, "utf8");
  } else {
    try {
      utimesSync(paths.metaPath, now, now);
    } catch {
      // A concurrently removed session directory is recreated on next access.
    }
  }
  try {
    utimesSync(paths.dir, now, now);
  } catch {
    // A concurrently removed session directory is recreated on next access.
  }
}

let lastPruneMs = 0;
const PRUNE_INTERVAL_MS = 60_000;

/** Removes expired sessions and enforces the bounded session count. Returns removed ids. */
export function pruneSessions(config: OperatingConfig, now: Date = new Date(), force = false): string[] {
  if (!force && now.getTime() - lastPruneMs < PRUNE_INTERVAL_MS) return [];
  lastPruneMs = now.getTime();
  const root = resolve(config.dataDir, "sessions");
  if (!existsSync(root)) return [];
  const removed: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return removed;
  }
  const surviving: Array<{ name: string; mtimeMs: number }> = [];
  for (const name of entries) {
    if (!SESSION_DIR_PATTERN.test(name)) continue;
    const path = join(root, name);
    try {
      const info = statSync(path);
      if (!info.isDirectory()) continue;
      if (now.getTime() - info.mtimeMs > PUBLIC_LIMITS.sessionTtlMs) {
        rmSync(path, { recursive: true, force: true });
        removed.push(name);
      } else {
        surviving.push({ name, mtimeMs: info.mtimeMs });
      }
    } catch {
      // Concurrently removed session; nothing to do.
    }
  }
  if (surviving.length > PUBLIC_LIMITS.maxSessions) {
    surviving.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const leftover of surviving.slice(0, surviving.length - PUBLIC_LIMITS.maxSessions)) {
      const path = join(root, leftover.name);
      try {
        rmSync(path, { recursive: true, force: true });
        removed.push(leftover.name);
      } catch {
        // Best effort retention enforcement.
      }
    }
  }
  return removed;
}

export function resetSessionState(): void {
  lastPruneMs = 0;
}

/** Resolves the anonymous session for a public request, issuing a fresh signed identity when needed. */
export function resolveSession(request: Request, config: OperatingConfig, now: Date = new Date()): SessionResolution {
  if (config.mode !== "public" || config.sessionSecret === null) {
    return { sessionId: null, created: false, setCookie: null };
  }
  const cookies = parseCookies(request.headers.get("cookie"));
  const token = cookies.get(SESSION_COOKIE);
  if (token !== undefined) {
    const verified = verifySessionToken(token, config.sessionSecret);
    if (verified !== null) {
      ensureSession(config, verified, now);
      pruneSessions(config, now);
      return { sessionId: verified, created: false, setCookie: null };
    }
  }
  pruneSessions(config, now, true);
  const sessionId = randomBytes(16).toString("hex");
  ensureSession(config, sessionId, now);
  return { sessionId, created: true, setCookie: sessionCookie(sessionId, config, request.url) };
}

export function directorySizeBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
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
      if (info.isDirectory()) total += directorySizeBytes(path);
      else total += info.size;
    } catch {
      // Ignore concurrently removed files.
    }
  }
  return total;
}

export type SessionUsage = { bytes: number; models: number; evidence: number };

function countModels(dir: string): number {
  const indexPath = join(dir, "index.json");
  if (!existsSync(indexPath)) return 0;
  try {
    const parsed = JSON.parse(readFileSync(indexPath, "utf8")) as { models?: unknown[] };
    return Array.isArray(parsed.models) ? parsed.models.length : 0;
  } catch {
    return 0;
  }
}

function countEvidence(dir: string): number {
  if (!existsSync(dir)) return 0;
  try {
    return readdirSync(dir).filter((name) => name.endsWith(".json")).length;
  } catch {
    return 0;
  }
}

export function sessionUsage(config: OperatingConfig, sessionId: string): SessionUsage {
  const paths = sessionPaths(config.dataDir, sessionId);
  return {
    bytes: directorySizeBytes(paths.dir),
    models: countModels(paths.registryDir),
    evidence: countEvidence(paths.evidenceDir),
  };
}

export type QuotaCheck =
  | { ok: true; usage: SessionUsage }
  | { ok: false; code: string; message: string; usage: SessionUsage };

/** Bounded per-session retention and storage quotas for public mode. */
export function checkSessionQuota(
  config: OperatingConfig,
  sessionId: string,
  upcoming: { kind: "model" | "evidence"; additionalBytes: number },
): QuotaCheck {
  const usage = sessionUsage(config, sessionId);
  if (upcoming.kind === "model" && usage.models >= PUBLIC_LIMITS.maxSessionModels) {
    return {
      ok: false,
      code: "SESSION_MODEL_QUOTA_EXCEEDED",
      message: `This session already holds the maximum of ${PUBLIC_LIMITS.maxSessionModels} imported or extracted models.`,
      usage,
    };
  }
  if (upcoming.kind === "evidence" && usage.evidence >= PUBLIC_LIMITS.maxSessionEvidence) {
    return {
      ok: false,
      code: "SESSION_EVIDENCE_QUOTA_EXCEEDED",
      message: `This session already holds the maximum of ${PUBLIC_LIMITS.maxSessionEvidence} scenario evidence bundles.`,
      usage,
    };
  }
  if (usage.bytes + upcoming.additionalBytes > PUBLIC_LIMITS.maxSessionBytes) {
    return {
      ok: false,
      code: "SESSION_STORAGE_QUOTA_EXCEEDED",
      message: `This session has reached its ${Math.round(PUBLIC_LIMITS.maxSessionBytes / (1024 * 1024))} MB storage quota.`,
      usage,
    };
  }
  return { ok: true, usage };
}
