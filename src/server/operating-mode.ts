import { resolve } from "node:path";

export type OperatingMode = "local" | "public";

export type OperatingConfig = {
  mode: OperatingMode;
  dataDir: string;
  sessionSecret: string | null;
  publicOrigin: string | null;
  publicReady: boolean;
  configIssues: string[];
  secureCookies: boolean;
};

export const SESSION_SECRET_MIN_LENGTH = 32;

const PLACEHOLDER_MARKERS = ["replace-with", "changeme", "change-me", "example-secret"];

export function parsePublicOrigin(value: string | undefined): { ok: true; origin: string | null } | { ok: false; message: string } {
  if (value === undefined || value.trim() === "") return { ok: true, origin: null };
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, message: "ECHOLOGIC_PUBLIC_ORIGIN must be an http(s) origin" };
    if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return { ok: false, message: "ECHOLOGIC_PUBLIC_ORIGIN must be a bare origin without a path" };
    return { ok: true, origin: url.origin };
  } catch {
    return { ok: false, message: "ECHOLOGIC_PUBLIC_ORIGIN is not a valid URL" };
  }
}

/**
 * Resolves the operating mode and public security configuration from the environment.
 * Any unrecognised mode or missing public security setting fails closed: the server reports
 * public mode as not ready and API routes refuse to serve stateful requests.
 */
export function getOperatingConfig(env: NodeJS.ProcessEnv = process.env): OperatingConfig {
  const rawMode = (env["ECHOLOGIC_MODE"] ?? "local").trim().toLowerCase();
  const issues: string[] = [];
  let mode: OperatingMode;
  if (rawMode === "" || rawMode === "local" || rawMode === "development") {
    mode = "local";
  } else if (rawMode === "public" || rawMode === "production") {
    mode = "public";
  } else {
    mode = "public";
    issues.push("ECHOLOGIC_MODE must be 'local' or 'public'");
  }

  const dataDir = resolve((env["ECHOLOGIC_DATA_DIR"] ?? "").trim() === "" ? resolve(process.cwd(), "data") : (env["ECHOLOGIC_DATA_DIR"] as string).trim());
  const originCheck = parsePublicOrigin(env["ECHOLOGIC_PUBLIC_ORIGIN"]);
  if (!originCheck.ok) issues.push(originCheck.message);
  const publicOrigin = originCheck.ok ? originCheck.origin : null;

  let sessionSecret: string | null = null;
  if (mode === "public") {
    const secret = env["ECHOLOGIC_SESSION_SECRET"] ?? "";
    const lowered = secret.toLowerCase();
    const placeholder = PLACEHOLDER_MARKERS.some((marker) => lowered.includes(marker));
    if (secret.length < SESSION_SECRET_MIN_LENGTH || placeholder) {
      issues.push(`ECHOLOGIC_SESSION_SECRET must be at least ${SESSION_SECRET_MIN_LENGTH} characters and not a placeholder`);
    } else {
      sessionSecret = secret;
    }
  } else {
    const secret = env["ECHOLOGIC_SESSION_SECRET"];
    sessionSecret = typeof secret === "string" && secret.length > 0 ? secret : null;
  }

  const secureCookies =
    mode === "public" && (publicOrigin?.startsWith("https://") === true || env["ECHOLOGIC_COOKIE_SECURE"] !== "0");

  return {
    mode,
    dataDir,
    sessionSecret,
    publicOrigin,
    publicReady: mode === "local" ? true : issues.length === 0 && sessionSecret !== null,
    configIssues: issues,
    secureCookies,
  };
}

export const PUBLIC_LIMITS = {
  maxRecordings: 4,
  maxRecordingBytes: 20 * 1024 * 1024,
  maxAggregateRecordingsBytes: 50 * 1024 * 1024,
  maxRecordingDurationMs: 60_000,
  maxAggregateDurationMs: 180_000,
  multipartOverheadBytes: 2 * 1024 * 1024,
  maxImportBytes: 1024 * 1024,
  maxEvidenceBytes: 1024 * 1024,
  maxSimulateBytes: 32 * 1024,
  maxScenarioBytes: 16 * 1024,
  maxMutationBodyBytes: 8 * 1024,
  maxSimulationSteps: 200,
  maxVerificationScenarios: 80,
  maxVerificationSteps: 1200,
  sessionTtlMs: 24 * 60 * 60 * 1000,
  maxSessions: 200,
  maxSessionBytes: 4 * 1024 * 1024,
  maxSessionModels: 4,
  maxSessionEvidence: 3,
  staleUploadMaxAgeMs: 2 * 60 * 60 * 1000,
  usageLogMaxBytes: 4 * 1024 * 1024,
} as const;

export const LOCAL_LIMITS = {
  maxImportBytes: 2 * 1024 * 1024,
  maxEvidenceBytes: 4 * 1024 * 1024,
  maxSimulateBytes: 512 * 1024,
  maxScenarioBytes: 64 * 1024,
  maxMutationBodyBytes: 64 * 1024,
  maxSimulationSteps: 2000,
  maxVerificationScenarios: 400,
  maxVerificationSteps: 6000,
  usageLogMaxBytes: 64 * 1024 * 1024,
} as const;

export function limitsForMode(mode: OperatingMode) {
  return mode === "public" ? PUBLIC_LIMITS : LOCAL_LIMITS;
}
