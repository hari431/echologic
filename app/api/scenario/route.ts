import { NextResponse } from "next/server";
import { compareScenario, VERIFICATION_TIERS, type VerificationTier } from "../../../src/verify/harness.js";
import { loadAlignment, loadLabExpected, loadLabScenarios } from "../../../src/verify/lab-fixtures.js";
import { findModelForScope } from "../../../src/server/lab-library.js";
import { apiError, apiJson, beginApiRequest } from "../../../src/server/api-context.js";
import { readJsonLimited } from "../../../src/server/http-security.js";
import { limitsForMode } from "../../../src/server/operating-mode.js";
import { claimRoute } from "../../../src/server/route-guards.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request, { mutating: true });
  if (!started.ok) return started.response;
  const { ctx } = started;
  const limits = limitsForMode(ctx.config.mode);
  const claim = claimRoute("scenario", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  try {
    const body = await readJsonLimited(request, limits.maxScenarioBytes);
    if (!body.ok) return apiError(body.status, body.code, body.message, ctx);
    const record = (typeof body.value === "object" && body.value !== null ? body.value : {}) as Record<string, unknown>;
    const modelId = typeof record["modelId"] === "string" ? record["modelId"] : "";
    const tierValue = typeof record["tier"] === "string" ? record["tier"] : "";
    const scenarioId = typeof record["scenarioId"] === "string" ? record["scenarioId"] : "";
    const entry = findModelForScope(modelId, ctx.scope);
    if (entry === null) return apiError(404, "model-not-found", "The selected model was not found.", ctx);
    if (entry.app !== "shopping" && entry.app !== "booking") {
      return apiJson({ ok: false, error: "scenario-app-unavailable", message: "Frozen scenarios exist only for the el-02 lab apps." }, 422, ctx);
    }
    if (!(VERIFICATION_TIERS as readonly string[]).includes(tierValue)) {
      return apiError(400, "unknown-tier", "Unknown verification tier.", ctx);
    }
    const app = entry.app as "shopping" | "booking";
    const tier = tierValue as VerificationTier;
    const scenarios = loadLabScenarios(app)[tier];
    const expected = loadLabExpected(app)[tier];
    const scenario = scenarios.find((candidate) => candidate.id === scenarioId);
    if (scenario === undefined) return apiError(404, "scenario-not-found", "The selected scenario was not found.", ctx);
    try {
      const comparison = compareScenario({
        app,
        model: entry.model,
        alignment: loadAlignment(app),
        scenario,
        expectedScenario: expected.find((candidate) => candidate.id === scenarioId),
      });
      return apiJson({ ok: true, modelId: entry.id, sourceKind: entry.sourceKind, extracted: entry.extracted, tier, comparison }, 200, ctx);
    } catch {
      return apiError(500, "comparison-failed", "The scenario comparison could not be completed.", ctx);
    }
  } catch {
    return apiError(500, "comparison-failed", "The scenario comparison could not be completed.", ctx);
  } finally {
    claim.release();
  }
}
