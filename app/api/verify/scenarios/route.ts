import { NextResponse } from "next/server";
import { compileModel } from "../../../../src/compiler/compile.js";
import { findModel } from "../../../../src/server/lab-library.js";
import { listEvidenceSummaries, loadEvidence, saveEvidence, type EvidenceSummary } from "../../../../src/verify/evidence-store.js";
import { verifyWithProfile, VerificationError } from "../../../../src/verify/generic.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const modelId = url.searchParams.get("modelId") ?? "";
  if (modelId !== "") {
    const loaded = loadEvidence(modelId);
    if (!loaded.ok) return NextResponse.json({ ok: true, modelId, exists: false, reason: loaded.reason, message: loaded.message });
    return NextResponse.json({ ok: true, modelId, exists: true, summary: loaded.summary });
  }
  return NextResponse.json({ ok: true, evidence: listEvidenceSummaries() });
}

export async function POST(request: Request): Promise<NextResponse> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "evidence-too-large", message: `Scenario evidence exceeds the ${MAX_BODY_BYTES}-byte limit.` }, { status: 413 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid-json" }, { status: 400 });
  }
  const record = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const modelId = typeof record["modelId"] === "string" ? record["modelId"] : "";
  if (modelId === "") return NextResponse.json({ ok: false, error: "model-id-required" }, { status: 400 });
  const entry = findModel(modelId);
  if (entry === null) return NextResponse.json({ ok: false, error: "model-not-found" }, { status: 404 });
  const compiled = compileModel(entry.model);
  if (!compiled.ok) {
    return NextResponse.json({ ok: false, error: "model-invalid", message: "The selected model does not compile.", diagnostics: compiled.diagnostics }, { status: 422 });
  }

  let summary: EvidenceSummary;
  let warnings: string[] = [];
  const useStored = record["useStoredEvidence"] === true;
  if (useStored) {
    const loaded = loadEvidence(modelId);
    if (!loaded.ok) {
      return NextResponse.json(
        { ok: false, error: loaded.reason === "corrupt" ? "evidence-corrupt" : "evidence-missing", message: loaded.message },
        { status: loaded.reason === "corrupt" ? 422 : 404 },
      );
    }
    summary = loaded.summary;
  } else {
    const saved = saveEvidence(modelId, record["bundle"]);
    if (!saved.ok) {
      return NextResponse.json({ ok: false, error: "invalid-evidence", message: "Scenario evidence failed validation.", issues: saved.issues }, { status: 422 });
    }
    summary = saved.summary;
    warnings = saved.warnings;
  }

  const loaded = loadEvidence(modelId);
  if (!loaded.ok) {
    return NextResponse.json({ ok: false, error: "evidence-unavailable", message: loaded.message }, { status: 500 });
  }
  try {
    const report = verifyWithProfile({
      model: entry.model,
      profile: loaded.stored.bundle.profile,
      scenarios: loaded.stored.bundle.scenarios,
      expected: loaded.stored.bundle.expected,
      appLabel: loaded.stored.bundle.profile.app ?? entry.id,
    });
    return NextResponse.json({
      ok: true,
      fresh: true,
      executedAt: new Date().toISOString(),
      modelId: entry.id,
      model: {
        name: entry.name,
        sourceKind: entry.sourceKind,
        extracted: entry.extracted,
        compiledDigest: entry.compiledDigest,
      },
      evidence: summary,
      warnings,
      report,
    });
  } catch (error) {
    if (error instanceof VerificationError) {
      return NextResponse.json({ ok: false, error: "verification-failed", message: error.message, diagnostics: error.diagnostics }, { status: 422 });
    }
    return NextResponse.json({ ok: false, error: "verification-failed", message: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
