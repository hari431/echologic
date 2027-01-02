import { NextResponse } from "next/server";
import { getSharedExtractionService } from "../../../src/server/extract-service.js";
import { beginApiRequest } from "../../../src/server/api-context.js";
import { NO_STORE_JSON_HEADERS } from "../../../src/server/http-security.js";
import { EXTRACTION_LIMITS } from "../../../src/extract/limits.js";
import { resolveExtractionModel } from "../../../src/extract/model-catalog.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request);
  if (!started.ok) return started.response;
  const { ctx } = started;
  const config = ctx.config;
  const key = process.env["GEMINI_API_KEY"];
  const extractionConfigured = typeof key === "string" && key.trim() !== "";
  const budget = getSharedExtractionService().budgetSnapshot();
  const modelSelection = resolveExtractionModel(undefined, EXTRACTION_LIMITS.model);
  const payload =
    config.mode === "public"
      ? {
          mode: "public",
          geminiKeyConfigured: extractionConfigured,
          budget,
          usage: [],
        }
      : {
          mode: "local",
          model: modelSelection.ok ? modelSelection.model : "gemini-3.8-flash",
          promptVersion: "el03-extract-v4",
          geminiKeyConfigured: extractionConfigured,
          budget,
          usage: getSharedExtractionService().usageEntries().slice(-20),
        };
  const response = new NextResponse(JSON.stringify(payload), { headers: NO_STORE_JSON_HEADERS });
  if (ctx.setCookie !== null) response.headers.append("set-cookie", ctx.setCookie);
  return response;
}
