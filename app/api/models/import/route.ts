import { NextResponse } from "next/server";
import { defaultModelRegistry, summarizeRegistration, type RegisterModelInput } from "../../../../src/registry/model-registry.js";
import { apiError, apiJson, beginApiRequest } from "../../../../src/server/api-context.js";
import { readJsonLimited } from "../../../../src/server/http-security.js";
import { limitsForMode } from "../../../../src/server/operating-mode.js";
import { claimRoute } from "../../../../src/server/route-guards.js";
import { checkSessionQuota } from "../../../../src/server/sessions.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request, { mutating: true });
  if (!started.ok) return started.response;
  const { ctx } = started;
  const limits = limitsForMode(ctx.config.mode);
  const claim = claimRoute("import", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  try {
    const body = await readJsonLimited(request, limits.maxImportBytes);
    if (!body.ok) return apiError(body.status, body.code, body.message, ctx);
    const parsed = body.value;
    if (typeof parsed !== "object" || parsed === null) {
      return apiError(400, "invalid-json", "Request body must be a JSON object.", ctx);
    }
    const record = parsed as Record<string, unknown>;
    const wrapped = "model" in record;
    const model = wrapped ? record["model"] : parsed;
    const name = wrapped && typeof record["name"] === "string" ? record["name"] : undefined;
    const importedFrom = wrapped && typeof record["importedFrom"] === "string" ? record["importedFrom"] : undefined;
    if (model === undefined || model === null || typeof model !== "object") {
      return apiError(400, "invalid-json", "Provide a behavioral model JSON object in the `model` field.", ctx);
    }
    if (ctx.config.mode === "public" && ctx.sessionId !== null) {
      const quota = checkSessionQuota(ctx.config, ctx.sessionId, { kind: "model", additionalBytes: JSON.stringify(model).length + 1024 });
      if (!quota.ok) return apiError(429, quota.code, quota.message, ctx);
    }
    const input: RegisterModelInput = {
      model,
      provenance: "offline-import",
      label: "Offline import — user-supplied behavioral model JSON; not a Gemini extraction result",
      ...(name === undefined ? {} : { name }),
      ...(importedFrom === undefined ? {} : { importedFrom }),
    };
    const registry = defaultModelRegistry(ctx.scope.registryStoreDir === undefined ? {} : { storeDir: ctx.scope.registryStoreDir });
    const result = registry.register(input);
    const summary = summarizeRegistration(result);
    if (result.status === "registered") {
      return apiJson({ ok: true, ...summary, entryId: result.entry.id }, 200, ctx);
    }
    if (result.status === "duplicate") {
      return apiJson({ ok: true, ...summary, entryId: result.entry.id }, 200, ctx);
    }
    if (result.status === "invalid-model") {
      return apiJson({ ok: false, ...summary }, 422, ctx);
    }
    const publicSafeSummary =
      ctx.config.mode === "public" && result.status === "store-corrupt"
        ? { ...summary, message: "The model store is unavailable; nothing was saved." }
        : summary;
    return apiJson({ ok: false, ...publicSafeSummary }, result.status === "store-corrupt" ? 500 : 409, ctx);
  } catch {
    return apiError(500, "import-failed", "The model could not be imported.", ctx);
  } finally {
    claim.release();
  }
}
