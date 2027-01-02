import { NextResponse } from "next/server";
import { listDemoApps, listModels, listScenarios, loadRegistryState, loadReports } from "../../../src/server/lab-library.js";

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
      generatedAt: new Date().toISOString(),
    }),
    { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
  );
}
