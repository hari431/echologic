import { tmpdir } from "node:os";
import { NextResponse } from "next/server";
import { EXTRACTION_LIMITS } from "../../../src/extract/limits.js";
import { cleanupStaleUploads } from "../../../src/extract/temp-store.js";
import type { ExtractionRecordingInput } from "../../../src/extract/pipeline.js";
import { getSharedExtractionService } from "../../../src/server/extract-service.js";
import { registerExtractedModel } from "../../../src/server/extraction-registration.js";
import { apiError, apiJson, beginApiRequest } from "../../../src/server/api-context.js";
import { readBodyLimited } from "../../../src/server/http-security.js";
import { probeMediaMetadata } from "../../../src/server/media-metadata.js";
import { PUBLIC_LIMITS } from "../../../src/server/operating-mode.js";
import { claimRoute } from "../../../src/server/route-guards.js";
import { checkSessionQuota } from "../../../src/server/sessions.js";
import { registryOptionsForScope } from "../../../src/server/access-scope.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function failure(status: number, code: string, message: string): NextResponse {
  return new NextResponse(
    JSON.stringify({
      status: "invalid-input",
      requestId: "",
      code,
      message,
      diagnostics: [],
      attempts: 0,
      usage: [],
      budget: { limit: 0, used: 0, remaining: 0 },
    }),
    { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
  );
}

function slugLabel(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40);
  return slug === "" ? "app" : slug;
}

function statusCodeFor(status: string): number {
  switch (status) {
    case "ok":
      return 200;
    case "consent-required":
    case "invalid-input":
      return 400;
    case "invalid-model":
      return 422;
    case "rate-limited":
    case "quota-exhausted":
    case "budget-exhausted":
      return 429;
    case "key-missing":
      return 503;
    case "timeout":
      return 504;
    default:
      return 502;
  }
}

let lastUploadSweepMs = 0;

export async function POST(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request, { mutating: true });
  if (!started.ok) return started.response;
  const { ctx } = started;
  const publicMode = ctx.config.mode === "public";
  const claim = claimRoute("extract", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  try {
    if (publicMode && Date.now() - lastUploadSweepMs > 5 * 60 * 1000) {
      lastUploadSweepMs = Date.now();
      void cleanupStaleUploads({ rootDirectory: tmpdir(), maxAgeMs: PUBLIC_LIMITS.staleUploadMaxAgeMs }).catch(() => undefined);
    }
    const maxFiles = publicMode ? PUBLIC_LIMITS.maxRecordings : EXTRACTION_LIMITS.maxRecordings;
    const maxRecordingBytes = publicMode ? PUBLIC_LIMITS.maxRecordingBytes : EXTRACTION_LIMITS.maxRecordingBytes;
    const maxBody = publicMode
      ? PUBLIC_LIMITS.maxAggregateRecordingsBytes + PUBLIC_LIMITS.multipartOverheadBytes
      : EXTRACTION_LIMITS.maxRecordingBytes * EXTRACTION_LIMITS.maxRecordings + 2 * 1024 * 1024;

    const body = await readBodyLimited(request, maxBody);
    if (!body.ok) {
      return body.reason === "too-large"
        ? failure(413, "UPLOAD_TOO_LARGE", body.message)
        : failure(400, "INVALID_FORM", body.message);
    }
    let form: FormData;
    try {
      const contentType = request.headers.get("content-type") ?? "";
      form = await new Response(body.bytes as unknown as BodyInit, { headers: { "content-type": contentType } }).formData();
    } catch {
      return failure(400, "INVALID_FORM", "Request body must be multipart form data.");
    }

    const neutralLabel = String(form.get("neutralLabel") ?? "").trim().slice(0, 120);
    const consent = form.get("consent") === "true";
    const modelRaw = form.get("model");
    const selectedModel = typeof modelRaw === "string" && modelRaw.trim() !== "" ? modelRaw.trim() : undefined;
    const durationsRaw = form.get("durations");
    const recordingIdsRaw = form.get("recordingIds");
    const files = form.getAll("recordings").filter((entry): entry is File => typeof entry !== "string");

    if (neutralLabel === "") return failure(400, "INVALID_LABEL", "A neutral label is required.");
    if (files.length === 0) return failure(400, "NO_RECORDINGS", "At least one recording file is required.");
    if (files.length > maxFiles) return failure(400, "TOO_MANY_RECORDINGS", `At most ${maxFiles} recordings per request.`);

    let durations: number[] = [];
    try {
      durations = JSON.parse(String(durationsRaw ?? "[]")) as number[];
    } catch {
      return failure(400, "INVALID_DURATIONS", "durations must be a JSON array of millisecond integers.");
    }
    if (!Array.isArray(durations) || durations.length !== files.length) {
      return failure(400, "INVALID_DURATIONS", "Provide one duration in milliseconds per recording.");
    }

    let recordingIds: string[] | null = null;
    if (recordingIdsRaw !== null && String(recordingIdsRaw).trim() !== "") {
      try {
        recordingIds = JSON.parse(String(recordingIdsRaw)) as string[];
      } catch {
        return failure(400, "INVALID_RECORDING_IDS", "recordingIds must be a JSON array of neutral identifiers.");
      }
      if (!Array.isArray(recordingIds) || recordingIds.length !== files.length) {
        return failure(400, "INVALID_RECORDING_IDS", "Provide one neutral recording id per recording.");
      }
    }

    if (publicMode && ctx.sessionId !== null) {
      const quota = checkSessionQuota(ctx.config, ctx.sessionId, { kind: "model", additionalBytes: 512 * 1024 });
      if (!quota.ok) {
        return apiError(429, quota.code, quota.message, ctx);
      }
    }

    const recordings: ExtractionRecordingInput[] = [];
    let aggregateBytes = 0;
    let aggregateDurationMs = 0;
    for (const [index, file] of files.entries()) {
      if (file.size > maxRecordingBytes) {
        return failure(413, "RECORDING_TOO_LARGE", `Recording ${index + 1} exceeds the ${maxRecordingBytes}-byte limit.`);
      }
      aggregateBytes += file.size;
      if (publicMode && aggregateBytes > PUBLIC_LIMITS.maxAggregateRecordingsBytes) {
        return failure(413, "UPLOAD_TOO_LARGE", `Recordings exceed the ${Math.round(PUBLIC_LIMITS.maxAggregateRecordingsBytes / (1024 * 1024))} MB aggregate upload limit.`);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const probe = probeMediaMetadata(bytes);
      const declaredDuration = Math.round(durations[index] as number);
      if (publicMode) {
        if (probe === null) return failure(400, "UNSUPPORTED_MEDIA", `Recording ${index + 1} is not a WebM or MP4 container.`);
        if (!probe.durationVerified || probe.durationMs === null) {
          return failure(400, "MEDIA_METADATA_UNVERIFIED", `Recording ${index + 1} duration could not be verified from its media metadata.`);
        }
        if (probe.durationMs > PUBLIC_LIMITS.maxRecordingDurationMs) {
          return failure(413, "RECORDING_TOO_LONG", `Recording ${index + 1} exceeds the ${Math.round(PUBLIC_LIMITS.maxRecordingDurationMs / 1000)} second duration limit.`);
        }
        aggregateDurationMs += probe.durationMs;
        if (aggregateDurationMs > PUBLIC_LIMITS.maxAggregateDurationMs) {
          return failure(413, "RECORDINGS_TOO_LONG", `Recordings exceed the ${Math.round(PUBLIC_LIMITS.maxAggregateDurationMs / 1000)} second aggregate duration limit.`);
        }
      } else if (probe?.durationMs != null && probe.durationMs > EXTRACTION_LIMITS.maxDurationMs) {
        return failure(413, "INVALID_DURATION", `Recording ${index + 1} exceeds the ${EXTRACTION_LIMITS.maxDurationMs} ms duration limit.`);
      }
      const verifiedDuration = probe?.durationMs ?? null;
      const id = recordingIds === null ? `${slugLabel(neutralLabel)}-recording-${index + 1}` : (recordingIds[index] as string);
      recordings.push({
        recordingId: id,
        neutralLabel,
        bytes,
        declaredMimeType: file.type === "" ? undefined : file.type,
        durationMs: verifiedDuration ?? declaredDuration,
      });
    }

    const service = getSharedExtractionService();
    const result = await service.run({
      neutralLabel,
      recordings,
      ...(selectedModel === undefined ? {} : { model: selectedModel }),
      consent,
      clientId: publicMode ? (ctx.clientKey ?? "public-session") : "local-client",
    });
    const registration = registerExtractedModel(result, neutralLabel, registryOptionsForScope(ctx.scope));
    const payload = registration !== null ? { ...result, registration } : result;
    if (publicMode) {
      return apiJson({ ...payload, usage: [], mode: "public" }, statusCodeFor(result.status), ctx);
    }
    return apiJson(payload, statusCodeFor(result.status), ctx);
  } catch {
    return failure(500, "INTERNAL_ERROR", "Extraction failed on the server.");
  } finally {
    claim.release();
  }
}
