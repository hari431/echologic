import { NextResponse } from "next/server";
import { beginApiRequest } from "../../../../src/server/api-context.js";
import { NO_STORE_JSON_HEADERS } from "../../../../src/server/http-security.js";
import { getModelCatalog } from "../../../../src/server/model-catalog-service.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request);
  if (!started.ok) return started.response;
  const { ctx } = started;
  const catalog = await getModelCatalog();
  const response = new NextResponse(JSON.stringify({ mode: ctx.config.mode, ...catalog }), {
    headers: NO_STORE_JSON_HEADERS,
  });
  if (ctx.setCookie !== null) response.headers.append("set-cookie", ctx.setCookie);
  return response;
}
