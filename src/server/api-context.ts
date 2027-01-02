import { NextResponse } from "next/server";
import { createAccessScope, type AccessScope } from "./access-scope.js";
import { checkSameOrigin, NO_STORE_JSON_HEADERS } from "./http-security.js";
import { getOperatingConfig, type OperatingConfig } from "./operating-mode.js";
import { resolveSession } from "./sessions.js";

export type ApiContext = {
  config: OperatingConfig;
  scope: AccessScope;
  sessionId: string | null;
  clientKey: string;
  setCookie: string | null;
};

export type BeginResult =
  | { ok: true; ctx: ApiContext }
  | { ok: false; response: NextResponse };

export function withContextHeaders(response: NextResponse, ctx: ApiContext): NextResponse {
  if (ctx.setCookie !== null) response.headers.append("set-cookie", ctx.setCookie);
  return response;
}

export function apiJson(payload: unknown, status: number, ctx?: ApiContext, extraHeaders: Record<string, string> = {}): NextResponse {
  const response = new NextResponse(JSON.stringify(payload), {
    status,
    headers: { ...NO_STORE_JSON_HEADERS, ...extraHeaders },
  });
  if (ctx !== undefined && ctx.setCookie !== null) response.headers.append("set-cookie", ctx.setCookie);
  return response;
}

export function apiError(status: number, code: string, message: string, ctx?: ApiContext, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): NextResponse {
  return apiJson({ ok: false, error: code, status: code, message, ...extra }, status, ctx, headers);
}

/**
 * Shared entry gate for API route handlers: enforces fail-closed public configuration, same-origin
 * protection on mutating methods, and resolves the anonymous session identity in public mode.
 */
export function beginApiRequest(request: Request, options: { mutating?: boolean } = {}): BeginResult {
  const config = getOperatingConfig();
  if (config.mode === "public" && !config.publicReady) {
    return {
      ok: false,
      response: apiError(503, "public-configuration-incomplete", "The server is not configured for public operation."),
    };
  }
  if (options.mutating === true) {
    const originCheck = checkSameOrigin(request, config);
    if (!originCheck.ok) {
      return {
        ok: false,
        response: apiError(403, "cross-origin-request-blocked", "Mutating requests must originate from this application."),
      };
    }
  }
  let session: ReturnType<typeof resolveSession>;
  let scope: AccessScope;
  try {
    session = resolveSession(request, config);
    scope = createAccessScope(config, session.sessionId);
  } catch {
    return {
      ok: false,
      response: apiError(503, "session-storage-unavailable", "Session storage is unavailable; no request state was changed."),
    };
  }
  const clientKey = config.mode === "public" && session.sessionId !== null ? session.sessionId : "local-client";
  return {
    ok: true,
    ctx: { config, scope, sessionId: session.sessionId, clientKey, setCookie: session.setCookie },
  };
}
