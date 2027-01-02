import { NextResponse } from "next/server";
import { EXTRACTION_LIMITS } from "../../../src/extract/limits.js";
import type { ExtractionRecordingInput } from "../../../src/extract/pipeline.js";
import { getSharedExtractionService } from "../../../src/server/extract-service.js";
import { registerExtractedModel } from "../../../src/server/extraction-registration.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_FILES = EXTRACTION_LIMITS.maxRecordings;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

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
    { status, headers: JSON_HEADERS },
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

export async function POST(request: Request): Promise<NextResponse> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  const maxBody = EXTRACTION_LIMITS.maxRecordingBytes * MAX_FILES + 2 * 1024 * 1024;
  if (Number.isFinite(declaredLength) && declaredLength > maxBody) {
    return failure(413, "UPLOAD_TOO_LARGE", "Upload exceeds the allowed size.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return failure(400, "INVALID_FORM", "Request body must be multipart form data.");
  }

  const neutralLabel = String(form.get("neutralLabel") ?? "").trim();
  const consent = form.get("consent") === "true";
  const durationsRaw = form.get("durations");
  const recordingIdsRaw = form.get("recordingIds");
  const files = form.getAll("recordings").filter((entry): entry is File => typeof entry !== "string");

  if (neutralLabel === "") return failure(400, "INVALID_LABEL", "A neutral label is required.");
  if (files.length === 0) return failure(400, "NO_RECORDINGS", "At least one recording file is required.");
  if (files.length > MAX_FILES) return failure(400, "TOO_MANY_RECORDINGS", `At most ${MAX_FILES} recordings per request.`);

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

  const recordings: ExtractionRecordingInput[] = [];
  for (const [index, file] of files.entries()) {
    if (file.size > EXTRACTION_LIMITS.maxRecordingBytes) {
      return failure(413, "RECORDING_TOO_LARGE", `Recording ${index + 1} exceeds the ${EXTRACTION_LIMITS.maxRecordingBytes}-byte limit.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = recordingIds === null ? `${slugLabel(neutralLabel)}-recording-${index + 1}` : (recordingIds[index] as string);
    recordings.push({
      recordingId: id,
      neutralLabel,
      bytes,
      declaredMimeType: file.type === "" ? undefined : file.type,
      durationMs: Math.round(durations[index] as number),
    });
  }

  const clientId = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local-client";
  const service = getSharedExtractionService();
  const result = await service.run({ neutralLabel, recordings, consent, clientId });
  const registration = registerExtractedModel(result, neutralLabel);
  if (registration !== null) {
    return new NextResponse(JSON.stringify({ ...result, registration }), {
      status: statusCodeFor(result.status),
      headers: JSON_HEADERS,
    });
  }
  return new NextResponse(JSON.stringify(result), { status: statusCodeFor(result.status), headers: JSON_HEADERS });
}
