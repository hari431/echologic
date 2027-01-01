import { NextResponse } from "next/server";
import { EXTRACTION_LIMITS } from "../../../src/extract/limits.js";
import { getSharedExtractionService } from "../../../src/server/extract-service.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const service = getSharedExtractionService();
  const key = process.env["GEMINI_API_KEY"];
  return new NextResponse(
    JSON.stringify({
      model: EXTRACTION_LIMITS.model,
      promptVersion: EXTRACTION_LIMITS.promptVersion,
      geminiKeyConfigured: typeof key === "string" && key.trim() !== "",
      budget: service.budgetSnapshot(),
      usage: service.usageEntries().slice(-20),
    }),
    { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
  );
}
