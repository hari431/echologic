import { NextResponse } from "next/server";
import { listDemoApps, listModelsForScope, listScenarios, loadCurrentEvidence, loadRegistryState, loadReports } from "../../../src/server/lab-library.js";
import { listEvidenceSummaries } from "../../../src/verify/evidence-store.js";
import { beginApiRequest } from "../../../src/server/api-context.js";
import { evidenceOptionsForScope } from "../../../src/server/access-scope.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request);
  if (!started.ok) return started.response;
  const { ctx } = started;
  const models = listModelsForScope(ctx.scope);
  const registry = loadRegistryState(ctx.scope);
  const publicMode = ctx.config.mode === "public";
  const publicModels = models.map((model) => ({
    ...model,
    path: model.origin === "builtin" ? `catalog/${model.id}` : `session/models/${model.id}.json`,
  }));
  const payload = {
    mode: ctx.config.mode,
    models: publicMode ? publicModels : models,
    reports: loadReports(ctx.config.mode),
    currentEvidence: loadCurrentEvidence(),
    demoApps: listDemoApps(),
    scenarios: listScenarios(),
    registry: publicMode
      ? {
          storeDir: "session",
          builtinCount: registry.builtinCount,
          userCount: registry.userCount,
          invalid: registry.invalid.map((entry) => ({ id: entry.id, name: entry.name, message: "entry unavailable", origin: entry.origin })),
          manifestError: registry.manifestError === null ? null : "registry index is unavailable",
        }
      : registry,
    verificationEvidence: listEvidenceSummaries(
      models.map((model) => model.id),
      evidenceOptionsForScope(ctx.scope),
    ),
    generatedAt: new Date().toISOString(),
  };
  const response = new NextResponse(JSON.stringify(payload), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
  if (ctx.setCookie !== null) response.headers.append("set-cookie", ctx.setCookie);
  return response;
}
