import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { NextResponse } from "next/server";
import { apiError, apiJson, beginApiRequest } from "../../../../src/server/api-context.js";
import { readJsonLimited } from "../../../../src/server/http-security.js";
import { limitsForMode } from "../../../../src/server/operating-mode.js";
import { claimRoute } from "../../../../src/server/route-guards.js";
import { minimalMutationEnvironment } from "../../../../src/server/mutation-environment.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let mutationRunActive = false;

export async function POST(request: Request): Promise<NextResponse> {
  const started = beginApiRequest(request, { mutating: true });
  if (!started.ok) return started.response;
  const { ctx } = started;
  if (ctx.config.mode === "public") {
    return apiError(403, "mutation-run-disabled", "Mutation execution is disabled in public mode. Committed mutation reports remain available as historical evidence.", ctx);
  }
  const limits = limitsForMode(ctx.config.mode);
  const claim = claimRoute("mutations", ctx.clientKey, ctx.config.mode);
  if (!claim.ok) {
    return apiError(claim.status, claim.code, claim.message, ctx, {}, claim.retryAfterSeconds > 0 ? { "retry-after": String(claim.retryAfterSeconds) } : {});
  }
  const requestId = randomUUID();
  let out: string | null = null;
  let acquiredRun = false;
  try {
    const body = await readJsonLimited(request, limits.maxMutationBodyBytes, { allowEmpty: true });
    if (!body.ok) return apiError(body.status, body.code, body.message, ctx);
    const record = (typeof body.value === "object" && body.value !== null ? body.value : {}) as Record<string, unknown>;
    const ids = Array.isArray(record["ids"]) ? record["ids"].filter((id): id is string => typeof id === "string" && /^[A-Z]{2}-\d{2}$/.test(id)) : [];
    if (ids.length === 0) return apiError(400, "no-mutants-selected", "Select at least one mutant to run.", ctx);
    if (mutationRunActive) {
      return apiError(409, "mutation-run-busy", "Another mutation run is already in progress. Wait for it to finish.", ctx);
    }
    mutationRunActive = true;
    acquiredRun = true;
    const root = process.cwd();
    out = resolve(root, "data", "mutation-runs", `${requestId}.json`);
    mkdirSync(dirname(out), { recursive: true });
    const isTipSuite = ids.every((id) => id.startsWith("TP-"));
    const script = resolve(root, isTipSuite ? "tools/thirdparty/mutate-tip.mjs" : "tools/lab/mutate.mjs");
    const args = [script, "--only", ids.join(","), "--out", out];
    const outcome = await new Promise<{ code: number | null }>((resolvePromise) => {
      const child = spawn(process.execPath, args, {
        cwd: root,
        env: minimalMutationEnvironment(),
        windowsHide: true,
        stdio: ["ignore", "ignore", "ignore"],
      });
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill();
          resolvePromise({ code: null });
        }
      }, 240_000);
      timer.unref?.();
      child.on("error", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolvePromise({ code: null });
        }
      });
      child.on("close", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolvePromise({ code });
        }
      });
    });
    if (outcome.code !== 0 || !existsSync(out)) {
      return apiError(500, "mutation-run-failed", "Mutation execution failed.", ctx, { requestId });
    }
    try {
      const report = JSON.parse(readFileSync(out, "utf8")) as unknown;
      return apiJson({ ok: true, report, selected: ids, runAt: new Date().toISOString(), requestId }, 200, ctx);
    } catch {
      return apiError(500, "mutation-report-unreadable", "The mutation report could not be read.", ctx, { requestId });
    }
  } catch {
    return apiError(500, "mutation-run-failed", "Mutation execution failed.", ctx, { requestId });
  } finally {
    if (out !== null) {
      try {
        rmSync(out, { force: true });
      } catch {
        // Best effort cleanup of the per-run scratch report.
      }
    }
    if (acquiredRun) mutationRunActive = false;
    claim.release();
  }
}
