import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { getOperatingConfig } from "../../../src/server/operating-mode.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function storageWritable(dataDir: string): boolean {
  const probe = join(dataDir, `.health-${randomBytes(6).toString("hex")}`);
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(probe, "ok", "utf8");
    rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function GET(): Promise<NextResponse> {
  const config = getOperatingConfig();
  const storageOk = storageWritable(config.dataDir);
  const configurationOk = config.publicReady;
  const ready = storageOk && configurationOk;
  return new NextResponse(
    JSON.stringify({
      ok: ready,
      status: ready ? "ready" : "not-ready",
      mode: config.mode,
      checks: {
        configuration: { ok: configurationOk },
        persistentStorage: { ok: storageOk },
      },
    }),
    {
      status: ready ? 200 : 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    },
  );
}
