import { NextResponse } from "next/server";
import { compileModel } from "../../../src/compiler/compile.js";
import { simulate, SimulationScriptError } from "../../../src/simulator/simulate.js";
import { actionScriptSchema } from "../../../src/simulator/script.js";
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
  const entry = findModel(modelId);
  if (entry === null) return NextResponse.json({ ok: false, error: "model-not-found" }, { status: 404 });
  const compiled = compileModel(entry.model);
  if (!compiled.ok) return NextResponse.json({ ok: false, error: "compile-failed", diagnostics: compiled.diagnostics }, { status: 422 });
  const script = actionScriptSchema.safeParse({
    schemaVersion: 1,
    name: typeof record["name"] === "string" && record["name"] !== "" ? record["name"] : "laboratory-run",
    steps: Array.isArray(record["steps"]) ? record["steps"] : [],
  });
  if (!script.success) return NextResponse.json({ ok: false, error: "invalid-script", issues: script.error.issues }, { status: 400 });
  try {
    const result = simulate(compiled.compiled, script.data);
    return NextResponse.json({ ok: true, modelId: entry.id, sourceKind: entry.sourceKind, extracted: entry.extracted, compiledDigest: compiled.digest, result });
  } catch (error) {
    if (error instanceof SimulationScriptError) {
      return NextResponse.json({ ok: false, error: "script-error", message: error.message }, { status: 422 });
    }
    return NextResponse.json({ ok: false, error: "simulation-failed", message: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
