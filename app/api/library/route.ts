import { NextResponse } from "next/server";
import { listDemoApps, listModels, listScenarios, loadRegistryState, loadReports } from "../../../src/server/lab-library.js";
import { listEvidenceSummaries } from "../../../src/verify/evidence-store.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const models = listModels();
  return new NextResponse(
    JSON.stringify({
      models,
      reports: loadReports(),
      demoApps: listDemoApps(),
      scenarios: listScenarios(),
      registry: loadRegistryState(),
      verificationEvidence: listEvidenceSummaries(models.map((model) => model.id)),
      generatedAt: new Date().toISOString(),
    }),
    { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
  );
}
