import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BudgetStateError, DurableGenerationBudget, countLedgerGenerations } from "../src/extract/durable-budget.js";
import { ExtractionService } from "../src/server/extract-service.js";

const WORKER = fileURLToPath(new URL("./helpers/budget-worker.mjs", import.meta.url));
const dirs: string[] = [];

function tempDir(ledgerLines: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "echologic-budget-"));
  dirs.push(dir);
  writeFileSync(join(dir, "extraction-usage.jsonl"), `${ledgerLines.join("\n")}\n`, "utf8");
  return dir;
}

function usageLine(index: number): string {
  return JSON.stringify({ requestId: `r-${index}`, purpose: index % 3 === 0 ? "repair" : "extract", ok: true });
}

function runWorker(usageLog: string, statePath: string, limit: number, attempts: number): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [WORKER, usageLog, statePath, String(limit), String(attempts)], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`worker exited ${code}: ${stderr}`));
      else resolvePromise((JSON.parse(stdout.trim()) as { reserved: number }).reserved);
    });
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("durable cross-process generation budget", () => {
  it("initializes from the append-only ledger and reserves up to the cumulative cap", async () => {
    const ledger = Array.from({ length: 13 }, (_, index) => usageLine(index));
    const dir = tempDir(ledger);
    const usageLog = join(dir, "extraction-usage.jsonl");
    const budget = new DurableGenerationBudget({ limit: 16, usageLogPath: usageLog, statePath: join(dir, "state.json") });
    expect(countLedgerGenerations(usageLog)).toBe(13);
    expect(budget.usedCount()).toBe(13);
    expect(budget.remaining()).toBe(3);
    expect(await budget.tryReserve()).toBe(true);
    expect(await budget.tryReserve()).toBe(true);
    expect(await budget.tryReserve()).toBe(true);
    expect(await budget.tryReserve()).toBe(false);
    expect(budget.usedCount()).toBe(16);
    expect(budget.remaining()).toBe(0);
    expect(readFileSync(usageLog, "utf8").trim().split("\n")).toHaveLength(13);
  });

  it("prevents simultaneous independent processes from exceeding the cap", async () => {
    const dir = tempDir(Array.from({ length: 13 }, (_, index) => usageLine(index)));
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    const results = await Promise.all(Array.from({ length: 8 }, () => runWorker(usageLog, statePath, 16, 3)));
    expect(results.reduce((sum, value) => sum + value, 0)).toBe(3);
    const state = JSON.parse(readFileSync(statePath, "utf8")) as { baselineUsed: number; reserved: number };
    expect(state.baselineUsed).toBe(13);
    expect(state.reserved).toBe(3);
    const budget = new DurableGenerationBudget({ limit: 16, usageLogPath: usageLog, statePath });
    expect(budget.usedCount()).toBe(16);
    expect(await budget.tryReserve()).toBe(false);
  });

  it("clears a stale lock from a dead process and still reserves safely", async () => {
    const dir = tempDir([usageLine(1)]);
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    writeFileSync(`${statePath}.lock`, JSON.stringify({ pid: 999_999, hostname: "stale-host", acquiredAt: "2020-01-01T00:00:00.000Z" }), "utf8");
    const budget = new DurableGenerationBudget({ limit: 2, usageLogPath: usageLog, statePath, lockStaleMs: 1, pollIntervalMs: 1 });
    expect(await budget.tryReserve()).toBe(true);
    expect(existsSync(`${statePath}.lock`)).toBe(false);
    expect(budget.usedCount()).toBe(2);
  });

  it("fails closed when the budget state cannot be verified", async () => {
    const dir = tempDir([usageLine(1)]);
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    writeFileSync(statePath, "{not valid json", "utf8");
    const budget = new DurableGenerationBudget({ limit: 5, usageLogPath: usageLog, statePath });
    await expect(budget.tryReserve()).rejects.toBeInstanceOf(BudgetStateError);
    expect(readFileSync(statePath, "utf8")).toBe("{not valid json");
    expect(budget.verifyState().ok).toBe(false);
  });

  it("keeps a reservation across a restart and blocks a resized instance until the cap is raised", async () => {
    const dir = tempDir(Array.from({ length: 13 }, (_, index) => usageLine(index)));
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    const first = new DurableGenerationBudget({ limit: 14, usageLogPath: usageLog, statePath });
    expect(await first.tryReserve()).toBe(true);
    expect(first.remaining()).toBe(0);

    const afterRestart = new DurableGenerationBudget({ limit: 14, usageLogPath: usageLog, statePath });
    expect(afterRestart.usedCount()).toBe(14);
    expect(afterRestart.remaining()).toBe(0);
    expect(await afterRestart.tryReserve()).toBe(false);

    const raised = new DurableGenerationBudget({ limit: 15, usageLogPath: usageLog, statePath });
    expect(await raised.tryReserve()).toBe(true);
    expect(raised.usedCount()).toBe(15);
    expect(JSON.parse(readFileSync(statePath, "utf8"))).toMatchObject({ baselineUsed: 13, reserved: 2 });
    expect(readFileSync(usageLog, "utf8").trim().split("\n")).toHaveLength(13);
  });

  it("shares one durable budget between independent service instances (CLI and web entry points)", async () => {
    const dir = tempDir(Array.from({ length: 13 }, (_, index) => usageLine(index)));
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    const base = { apiKey: "test-key", usageLogPath: usageLog, budgetStatePath: statePath, budgetLimit: 14 };
    const serviceA = new ExtractionService(base);
    expect(serviceA.budgetSnapshot()).toEqual({ limit: 14, used: 13, remaining: 1 });
    const invalid = await serviceA.run({ neutralLabel: "label", recordings: [], consent: true, clientId: "cli" });
    expect(invalid.status).toBe("invalid-input");
    expect(invalid.budget).toEqual({ limit: 14, used: 13, remaining: 1 });

    const shared = new DurableGenerationBudget({ limit: 14, usageLogPath: usageLog, statePath });
    expect(await shared.tryReserve()).toBe(true);

    const serviceB = new ExtractionService(base);
    expect(serviceB.budgetSnapshot()).toEqual({ limit: 14, used: 14, remaining: 0 });
    const refused = await serviceB.run({
      neutralLabel: "label",
      recordings: [{ recordingId: "rec-1", neutralLabel: "label", bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), durationMs: 1000 }],
      consent: true,
      clientId: "web",
    });
    expect(refused.status).toBe("budget-exhausted");
    expect(refused.code).toBe("GENERATION_BUDGET_EXHAUSTED");
    expect(readFileSync(usageLog, "utf8").trim().split("\n")).toHaveLength(13);
  });

  it("does not consume a slot when the ledger already reached the cap", async () => {
    const dir = tempDir(Array.from({ length: 13 }, (_, index) => usageLine(index)));
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "state.json");
    const budget = new DurableGenerationBudget({ limit: 13, usageLogPath: usageLog, statePath });
    expect(await budget.tryReserve()).toBe(false);
    expect(budget.usedCount()).toBe(13);
  });
});
