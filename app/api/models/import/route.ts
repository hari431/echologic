import { NextResponse } from "next/server";
import { defaultModelRegistry, summarizeRegistration, type RegisterModelInput } from "../../../../src/registry/model-registry.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

function error(status: number, code: string, message: string, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ ok: false, status: code, message, ...extra }, { status });
}

export async function POST(request: Request): Promise<NextResponse> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMPORT_BYTES) {
    return error(413, "import-too-large", `Model JSON exceeds the ${MAX_IMPORT_BYTES}-byte import limit.`);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "invalid-json", "Request body must be valid JSON describing a behavioral model.");
  }
  if (typeof body !== "object" || body === null) {
    return error(400, "invalid-json", "Request body must be a JSON object.");
  }
  const record = body as Record<string, unknown>;
  const wrapped = "model" in record;
  const model = wrapped ? record["model"] : body;
  const name = wrapped && typeof record["name"] === "string" ? record["name"] : undefined;
  const importedFrom = wrapped && typeof record["importedFrom"] === "string" ? record["importedFrom"] : undefined;
  if (model === undefined || model === null || typeof model !== "object") {
    return error(400, "invalid-json", "Provide a behavioral model JSON object in the `model` field.");
  }
  const input: RegisterModelInput = {
    model,
    provenance: "offline-import",
    label: "Offline import — user-supplied behavioral model JSON; not a Gemini extraction result",
    ...(name === undefined ? {} : { name }),
    ...(importedFrom === undefined ? {} : { importedFrom }),
  };
  const result = defaultModelRegistry().register(input);
  const summary = summarizeRegistration(result);
  if (result.status === "registered") {
    return NextResponse.json({ ok: true, ...summary, entryId: result.entry.id });
  }
  if (result.status === "duplicate") {
    return NextResponse.json({ ok: true, ...summary, entryId: result.entry.id });
  }
  if (result.status === "invalid-model") {
    return NextResponse.json({ ok: false, ...summary }, { status: 422 });
  }
  return NextResponse.json({ ok: false, ...summary }, { status: result.status === "store-corrupt" ? 500 : 409 });
}
