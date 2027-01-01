import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const record = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const ids = Array.isArray(record["ids"]) ? record["ids"].filter((id): id is string => typeof id === "string" && /^[A-Z]{2}-\d{2}$/.test(id)) : [];
  if (ids.length === 0) return NextResponse.json({ ok: false, error: "no-mutants-selected" }, { status: 400 });
  const root = process.cwd();
  const out = resolve(root, "reports/live/mutations-run.json");
  const isTipSuite = ids.every((id) => id.startsWith("TP-"));
  const script = resolve(root, isTipSuite ? "tools/thirdparty/mutate-tip.mjs" : "tools/lab/mutate.mjs");
  const args = [script, "--only", ids.join(","), "--out", out];
  const outcome = await new Promise<{ code: number | null; stderr: string; stdout: string }>((resolvePromise) => {
    const child = spawn(process.execPath, args, { cwd: root, env: process.env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        resolvePromise({ code: null, stderr: "mutation run timed out after 240 seconds", stdout });
      }
    }, 240_000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ code: null, stderr: error.message, stdout });
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ code, stderr, stdout });
      }
    });
  });
  if (outcome.code !== 0 || !existsSync(out)) {
    return NextResponse.json({ ok: false, error: "mutation-run-failed", exitCode: outcome.code, stderr: outcome.stderr.slice(-2000) }, { status: 500 });
  }
  try {
    const report = JSON.parse(readFileSync(out, "utf8")) as unknown;
    return NextResponse.json({ ok: true, report, selected: ids, runAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, error: "mutation-report-unreadable" }, { status: 500 });
  }
}
