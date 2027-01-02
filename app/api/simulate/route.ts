import { NextResponse } from "next/server";
import { compileModel } from "../../../src/compiler/compile.js";
import { simulate, SimulationScriptError } from "../../../src/simulator/simulate.js";
import { actionScriptSchema } from "../../../src/simulator/script.js";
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
  const claim = claimRoute("simulate", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  try {
    const body = await readJsonLimited(request, limits.maxSimulateBytes);
    if (!body.ok) return apiError(body.status, body.code, body.message, ctx);
    const record = (typeof body.value === "object" && body.value !== null ? body.value : {}) as Record<string, unknown>;
    const modelId = typeof record["modelId"] === "string" ? record["modelId"] : "";
    const stepsRaw = Array.isArray(record["steps"]) ? record["steps"] : [];
    if (stepsRaw.length > limits.maxSimulationSteps) {
      return apiError(413, "simulation-too-large", `Simulations are limited to ${limits.maxSimulationSteps} steps per request.`, ctx);
    }
    const entry = findModelForScope(modelId, ctx.scope);
    if (entry === null) return apiError(404, "model-not-found", "The selected model was not found.", ctx);
    const compiled = compileModel(entry.model);
    if (!compiled.ok) return apiJson({ ok: false, error: "compile-failed", diagnostics: compiled.diagnostics }, 422, ctx);
    const script = actionScriptSchema.safeParse({
      schemaVersion: 1,
      name: typeof record["name"] === "string" && record["name"] !== "" ? record["name"].slice(0, 120) : "laboratory-run",
      steps: stepsRaw,
    });
    if (!script.success) return apiJson({ ok: false, error: "invalid-script", issues: script.error.issues }, 400, ctx);
    try {
      const result = simulate(compiled.compiled, script.data);
      return apiJson(
        {
          ok: true,
          modelId: entry.id,
          sourceKind: entry.sourceKind,
          extracted: entry.extracted,
          compiledDigest: compiled.digest,
          result,
        },
        200,
        ctx,
      );
    } catch (error) {
      if (error instanceof SimulationScriptError) {
        return apiJson({ ok: false, error: "script-error", message: error.message }, 422, ctx);
      }
      return apiError(500, "simulation-failed", "The simulation could not be completed.", ctx);
    }
  } catch {
    return apiError(500, "simulation-failed", "The simulation could not be completed.", ctx);
  } finally {
    claim.release();
  }
}
