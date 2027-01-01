import { NextResponse } from "next/server";
import { compareScenario, VERIFICATION_TIERS, type VerificationTier } from "../../../src/verify/harness.js";
import { loadAlignment, loadLabExpected, loadLabScenarios } from "../../../src/verify/lab-fixtures.js";
import { findModel } from "../../../src/server/lab-library.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid-json" }, { status: 400 });
  }
  const record = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const modelId = typeof record["modelId"] === "string" ? record["modelId"] : "";
  const tierValue = typeof record["tier"] === "string" ? record["tier"] : "";
  const scenarioId = typeof record["scenarioId"] === "string" ? record["scenarioId"] : "";
  const entry = findModel(modelId);
  if (entry === null) return NextResponse.json({ ok: false, error: "model-not-found" }, { status: 404 });
  if (entry.app !== "shopping" && entry.app !== "booking") {
    return NextResponse.json({ ok: false, error: "scenario-app-unavailable", message: "Frozen scenarios exist only for the el-02 lab apps." }, { status: 422 });
  }
  if (!(VERIFICATION_TIERS as readonly string[]).includes(tierValue)) {
    return NextResponse.json({ ok: false, error: "unknown-tier" }, { status: 400 });
  }
  const app = entry.app as "shopping" | "booking";
  const tier = tierValue as VerificationTier;
  const scenarios = loadLabScenarios(app)[tier];
  const expected = loadLabExpected(app)[tier];
  const scenario = scenarios.find((candidate) => candidate.id === scenarioId);
  if (scenario === undefined) return NextResponse.json({ ok: false, error: "scenario-not-found" }, { status: 404 });
  try {
    const comparison = compareScenario({
      app,
      model: entry.model,
      alignment: loadAlignment(app),
      scenario,
      expectedScenario: expected.find((candidate) => candidate.id === scenarioId),
    });
    return NextResponse.json({ ok: true, modelId: entry.id, sourceKind: entry.sourceKind, extracted: entry.extracted, tier, comparison });
  } catch (error) {
    return NextResponse.json({ ok: false, error: "comparison-failed", message: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
