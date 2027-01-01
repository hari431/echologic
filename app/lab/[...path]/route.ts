import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LAB_ROOT = resolve(process.cwd(), "public", "lab");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

async function serve(request: Request, context: { params: Promise<{ path?: string[] }> }): Promise<NextResponse> {
  const { path } = await context.params;
  let pathname = `/${(path ?? []).map((segment) => decodeURIComponent(segment)).join("/")}`;
  if (pathname === "/" || pathname.endsWith("/")) pathname += "index.html";
  const target = normalize(join(LAB_ROOT, pathname));
  if (target !== LAB_ROOT && !target.startsWith(LAB_ROOT + sep)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  try {
    let filePath = target;
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, "index.html");
    const body = await readFile(filePath);
    const contentType = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    return new NextResponse(request.method === "HEAD" ? null : new Uint8Array(body), {
      status: 200,
      headers: { "content-type": contentType, "cache-control": "no-store" },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}

export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }): Promise<NextResponse> {
  return serve(request, context);
}

export async function HEAD(request: Request, context: { params: Promise<{ path?: string[] }> }): Promise<NextResponse> {
  return serve(request, context);
}
