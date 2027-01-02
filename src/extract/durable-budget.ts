import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import type { BudgetReservation } from "./limiter.js";

export class BudgetStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetStateError";
  }
}

type BudgetState = {
  schemaVersion: 1;
  baselineUsed: number;
  reserved: number;
  updatedAt: string;
};

type LockRecord = { pid: number; hostname: string; acquiredAt: string };

type DurableBudgetOptions = {
  limit: number;
  usageLogPath: string;
  statePath?: string;
  lockPath?: string;
  lockTimeoutMs?: number;
  lockStaleMs?: number;
  pollIntervalMs?: number;
  now?: () => Date;
  pid?: number;
};

const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_LOCK_STALE_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 10;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

/** Counts generation records in the append-only usage ledger; malformed lines are ignored. */
export function countLedgerGenerations(logPath: string): number {
  if (!existsSync(logPath)) return 0;
  let count = 0;
  for (const line of readFileSync(logPath, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(line) as { purpose?: string };
      if (entry.purpose === "extract" || entry.purpose === "repair") count += 1;
    } catch {
      // A malformed historical line is ignored exactly like the server's budget counter.
    }
  }
  return count;
}

function parseState(text: string, path: string): BudgetState {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BudgetStateError(`generation budget state at ${path} is not valid JSON`);
  }
  if (typeof value !== "object" || value === null) throw new BudgetStateError(`generation budget state at ${path} is not an object`);
  const record = value as Record<string, unknown>;
  if (record["schemaVersion"] !== 1) throw new BudgetStateError(`generation budget state at ${path} has an unsupported schemaVersion`);
  const baselineUsed = record["baselineUsed"];
  const reserved = record["reserved"];
  if (!Number.isInteger(baselineUsed) || (baselineUsed as number) < 0) {
    throw new BudgetStateError(`generation budget state at ${path} has an invalid baselineUsed`);
  }
  if (!Number.isInteger(reserved) || (reserved as number) < 0) {
    throw new BudgetStateError(`generation budget state at ${path} has an invalid reserved count`);
  }
  return {
    schemaVersion: 1,
    baselineUsed: baselineUsed as number,
    reserved: reserved as number,
    updatedAt: typeof record["updatedAt"] === "string" ? (record["updatedAt"] as string) : "",
  };
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

/**
 * Cross-process generation budget backed by an append-only ledger plus a durable reservation
 * state file protected by an exclusive lock. A reservation is written atomically before every
 * generation call (including retries and repair passes); reserved slots are never released, so a
 * crash can waste a request but can never exceed the configured cumulative cap. Whenever the state
 * cannot be read or verified, reservation fails closed.
 */
export class DurableGenerationBudget implements BudgetReservation {
  private readonly limit: number;
  private readonly usageLogPath: string;
  private readonly statePath: string;
  private readonly lockPath: string;
  private readonly lockTimeoutMs: number;
  private readonly lockStaleMs: number;
  private readonly pollIntervalMs: number;
  private readonly now: () => Date;
  private readonly pid: number;

  constructor(options: DurableBudgetOptions) {
    if (!Number.isInteger(options.limit) || options.limit < 0) throw new RangeError("budget limit must be a non-negative integer");
    this.limit = options.limit;
    this.usageLogPath = resolve(options.usageLogPath);
    this.statePath = resolve(options.statePath ?? resolve(dirname(this.usageLogPath), "generation-budget.json"));
    this.lockPath = resolve(options.lockPath ?? `${this.statePath}.lock`);
    this.lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    this.lockStaleMs = options.lockStaleMs ?? DEFAULT_LOCK_STALE_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.now = options.now ?? (() => new Date());
    this.pid = options.pid ?? process.pid;
  }

  stateFile(): string {
    return this.statePath;
  }

  lockFile(): string {
    return this.lockPath;
  }

  private readState(): BudgetState | null {
    if (!existsSync(this.statePath)) return null;
    let text: string;
    try {
      text = readFileSync(this.statePath, "utf8");
    } catch (error) {
      throw new BudgetStateError(`generation budget state could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    return parseState(text, this.statePath);
  }

  private writeState(next: BudgetState): void {
    mkdirSync(dirname(this.statePath), { recursive: true });
    const tempPath = `${this.statePath}.${this.pid}.${Date.now()}.tmp`;
    try {
      writeFileSync(tempPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      renameSync(tempPath, this.statePath);
    } catch (error) {
      try {
        if (existsSync(tempPath)) unlinkSync(tempPath);
      } catch {
        // Best effort cleanup; the reservation still fails closed.
      }
      throw new BudgetStateError(`generation budget state could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private lockIsStale(): boolean {
    try {
      const stats = statSync(this.lockPath);
      const ageMs = Date.now() - stats.mtimeMs;
      if (ageMs > this.lockStaleMs) return true;
      const parsed = JSON.parse(readFileSync(this.lockPath, "utf8")) as Partial<LockRecord>;
      if (typeof parsed.pid === "number" && parsed.hostname === hostname() && !isProcessAlive(parsed.pid)) return true;
      return false;
    } catch {
      // An unreadable or vanished lock is handled by the acquisition retry.
      try {
        return Date.now() - statSync(this.lockPath).mtimeMs > this.lockStaleMs;
      } catch {
        return true;
      }
    }
  }

  private async acquireLock(): Promise<() => void> {
    try {
      mkdirSync(dirname(this.lockPath), { recursive: true });
    } catch (error) {
      throw new BudgetStateError(
        `generation budget lock could not be created: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const deadline = Date.now() + this.lockTimeoutMs;
    const record: LockRecord = { pid: this.pid, hostname: hostname(), acquiredAt: this.now().toISOString() };
    for (;;) {
      try {
        const fd = openSync(this.lockPath, "wx");
        try {
          writeSync(fd, JSON.stringify(record));
        } finally {
          closeSync(fd);
        }
        return () => {
          try {
            unlinkSync(this.lockPath);
          } catch {
            // The lock may already have been cleared as stale.
          }
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "EEXIST") {
          throw new BudgetStateError(`generation budget lock could not be created: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (this.lockIsStale()) {
          try {
            unlinkSync(this.lockPath);
          } catch {
            // Another process won the race; retry.
          }
          continue;
        }
        if (Date.now() >= deadline) {
          throw new BudgetStateError("generation budget lock could not be acquired before the timeout; failing closed");
        }
        await sleep(this.pollIntervalMs);
      }
    }
  }

  /** True when the state file is readable and valid, or absent (initialized from the ledger). */
  verifyState(): { ok: true; used: number } | { ok: false; error: string } {
    try {
      return { ok: true, used: this.usedCount() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  usedCount(): number {
    const ledger = countLedgerGenerations(this.usageLogPath);
    const state = this.readState();
    if (state === null) return ledger;
    return Math.max(state.baselineUsed + state.reserved, ledger);
  }

  remaining(): number {
    return Math.max(this.limit - this.usedCount(), 0);
  }

  async tryReserve(): Promise<boolean> {
    const release = await this.acquireLock();
    try {
      const ledger = countLedgerGenerations(this.usageLogPath);
      const state = this.readState();
      const baselineUsed = state?.baselineUsed ?? ledger;
      const currentUsed = Math.max((state?.baselineUsed ?? ledger) + (state?.reserved ?? 0), ledger);
      if (currentUsed >= this.limit) return false;
      const reserved = currentUsed - baselineUsed + 1;
      this.writeState({ schemaVersion: 1, baselineUsed, reserved, updatedAt: this.now().toISOString() });
      return true;
    } finally {
      release();
    }
  }
}
