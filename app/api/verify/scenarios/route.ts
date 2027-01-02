import { NextResponse } from "next/server";
import { compileModel } from "../../../../src/compiler/compile.js";
import { findModelForScope, listModelsForScope } from "../../../../src/server/lab-library.js";
import { listEvidenceSummaries, loadEvidence, saveEvidence, type EvidenceSummary } from "../../../../src/verify/evidence-store.js";
import { verifyWithProfile, VerificationError } from "../../../../src/verify/generic.js";
import { parseScenarioEvidenceBundle, VERIFICATION_TIERS } from "../../../../src/verify/contracts.js";
import { apiError, apiJson, beginApiRequest } from "../../../../src/server/api-context.js";
import { readJsonLimited } from "../../../../src/server/http-security.js";
import { limitsForMode } from "../../../../src/server/operating-mode.js";
import { claimRoute } from "../../../../src/server/route-guards.js";
import { checkSessionQuota } from "../../../../src/server/sessions.js";
import { evidenceOptionsForScope } from "../../../../src/server/access-scope.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request);
  if (!started.ok) return started.response;
  const { ctx } = started;
  const options = evidenceOptionsForScope(ctx.scope);
  const url = new URL(request.url);
  const modelId = url.searchParams.get("modelId") ?? "";
  if (modelId !== "") {
    const entry = findModelForScope(modelId, ctx.scope);
    if (entry === null) return apiError(404, "model-not-found", "The selected model was not found.", ctx);
    const loaded = loadEvidence(modelId, options);
    if (!loaded.ok) return apiJson({ ok: true, modelId, exists: false, reason: loaded.reason, message: loaded.message }, 200, ctx);
    return apiJson({ ok: true, modelId, exists: true, summary: loaded.summary }, 200, ctx);
  }
  const models = listModelsForScope(ctx.scope);
  const evidence = listEvidenceSummaries(
    models.map((model) => model.id),
    options,
  );
  return apiJson({ ok: true, evidence }, 200, ctx);
}

export async function POST(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request, { mutating: true });
  if (!started.ok) return started.response;
  const { ctx } = started;
  const publicMode = ctx.config.mode === "public";
  const limits = limitsForMode(ctx.config.mode);
  const claim = claimRoute("verify", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  try {
    const body = await readJsonLimited(request, limits.maxEvidenceBytes);
    if (!body.ok) return apiError(body.status, body.code, body.message, ctx);
    const record = (typeof body.value === "object" && body.value !== null ? body.value : {}) as Record<string, unknown>;
    const modelId = typeof record["modelId"] === "string" ? record["modelId"] : "";
    if (modelId === "") return apiError(400, "model-id-required", "A model id is required.", ctx);
    const entry = findModelForScope(modelId, ctx.scope);
    if (entry === null) return apiError(404, "model-not-found", "The selected model was not found.", ctx);
    if (publicMode && entry.origin !== "user") {
      return apiError(403, "reference-model-immutable", "Committed reference models and their reports are read-only in public mode.", ctx);
    }
    const options = evidenceOptionsForScope(ctx.scope);
    const useStored = record["useStoredEvidence"] === true;
    if (publicMode && !useStored && loadEvidence(modelId, options).ok) {
      return apiError(409, "evidence-already-saved", "Scenario evidence already exists for this session model and cannot be overwritten.", ctx);
    }
    if (publicMode && !useStored) {
      const parsedBundle = parseScenarioEvidenceBundle(record["bundle"]);
      if (parsedBundle.ok) {
        let scenarios = 0;
        let steps = 0;
        for (const tier of VERIFICATION_TIERS) {
          const list = parsedBundle.bundle.scenarios[tier];
          scenarios += list.length;
          for (const scenario of list) steps += scenario.steps.length;
        }
        if (scenarios > limits.maxVerificationScenarios || steps > limits.maxVerificationSteps) {
          return apiError(
            413,
            "verification-too-large",
            `Scenario evidence is limited to ${limits.maxVerificationScenarios} scenarios and ${limits.maxVerificationSteps} steps.`,
            ctx,
          );
        }
      }
      if (ctx.sessionId !== null) {
        const quota = checkSessionQuota(ctx.config, ctx.sessionId, { kind: "evidence", additionalBytes: JSON.stringify(record["bundle"]).length + 1024 });
        if (!quota.ok) return apiError(429, quota.code, quota.message, ctx);
      }
    }
    const compiled = compileModel(entry.model);
    if (!compiled.ok) {
      return apiError(422, "model-invalid", "The selected model does not compile.", ctx, publicMode ? {} : { diagnostics: compiled.diagnostics });
    }

    let summary: EvidenceSummary;
    let warnings: string[] = [];
    if (useStored) {
      const loaded = loadEvidence(modelId, options);
      if (!loaded.ok) {
        return apiError(
          loaded.reason === "corrupt" ? 422 : 404,
          loaded.reason === "corrupt" ? "evidence-corrupt" : "evidence-missing",
          loaded.message,
          ctx,
        );
      }
      summary = loaded.summary;
    } else {
      const saved = saveEvidence(modelId, record["bundle"], options);
      if (!saved.ok) {
        return apiJson({ ok: false, error: "invalid-evidence", message: "Scenario evidence failed validation.", issues: saved.issues }, 422, ctx);
      }
      summary = saved.summary;
      warnings = saved.warnings;
    }

    const loaded = loadEvidence(modelId, options);
    if (!loaded.ok) return apiError(500, "evidence-unavailable", "Scenario evidence is unavailable.", ctx);
    try {
      const report = verifyWithProfile({
        model: entry.model,
        profile: loaded.stored.bundle.profile,
        scenarios: loaded.stored.bundle.scenarios,
        expected: loaded.stored.bundle.expected,
        appLabel: loaded.stored.bundle.profile.app ?? entry.id,
      });
      return apiJson(
        {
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
        },
        200,
        ctx,
      );
    } catch (error) {
      if (error instanceof VerificationError) {
        return apiError(422, "verification-failed", publicMode ? "Scenario verification failed." : error.message, ctx, publicMode ? {} : { diagnostics: error.diagnostics });
      }
      return apiError(500, "verification-failed", "Scenario verification failed.", ctx);
    }
  } catch {
    return apiError(500, "verification-failed", "Scenario verification failed.", ctx);
  } finally {
    claim.release();
  }
}
