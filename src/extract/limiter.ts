/** Budget contract shared by the in-memory and durable cross-process reservations. */
export interface BudgetReservation {
  usedCount(): number;
  remaining(): number;
  tryReserve(): boolean | Promise<boolean>;
}

/** Global generation-request budget (including retries and repair passes). */
export class GenerationBudget implements BudgetReservation {
  private used: number;
  private readonly limit: number;

  constructor(limit: number, alreadyUsed = 0) {
    if (!Number.isInteger(limit) || limit < 0) throw new RangeError("budget limit must be a non-negative integer");
    if (!Number.isInteger(alreadyUsed) || alreadyUsed < 0) throw new RangeError("alreadyUsed must be a non-negative integer");
    this.limit = limit;
    this.used = alreadyUsed;
  }

  usedCount(): number {
    return this.used;
  }

  remaining(): number {
    return Math.max(this.limit - this.used, 0);
  }

  /** Reserves one generation request. Returns false when the budget is exhausted. */
  tryReserve(): boolean {
    if (this.used >= this.limit) return false;
    this.used += 1;
    return true;
  }
}

/** Counting semaphore used to bound simultaneous Gemini extractions. */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly limit: number;
  private readonly waitTimeoutMs: number;

  constructor(limit: number, waitTimeoutMs = 30_000) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("semaphore limit must be a positive integer");
    this.limit = limit;
    this.waitTimeoutMs = waitTimeoutMs;
  }

  activeCount(): number {
    return this.active;
  }

  async acquire(): Promise<boolean> {
    if (this.active < this.limit) {
      this.active += 1;
      return true;
    }
    return new Promise<boolean>((resolveAcquire) => {
      let settled = false;
      const grant = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.active += 1;
        resolveAcquire(true);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const index = this.waiters.indexOf(grant);
        if (index >= 0) this.waiters.splice(index, 1);
        resolveAcquire(false);
      }, this.waitTimeoutMs);
      timer.unref?.();
      this.waiters.push(grant);
    });
  }

  release(): void {
    this.active = Math.max(this.active - 1, 0);
    const next = this.waiters.shift();
    if (next !== undefined) next();
  }

  async run<T>(task: () => Promise<T>): Promise<T | null> {
    const acquired = await this.acquire();
    if (!acquired) return null;
    try {
      return await task();
    } finally {
      this.release();
    }
  }
}

const EVENT_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Keeps a per-client event map bounded: removes expired keys and, if the map is still at its key
 * cap, evicts the least recently active keys so anonymous session churn cannot grow memory without
 * bound.
 */
export function pruneEventLog(events: Map<string, number[]>, maxKeys: number, nowMs: number): void {
  if (events.size < maxKeys) return;
  const cutoff = nowMs - EVENT_RETENTION_MS;
  for (const [key, times] of events) {
    const fresh = times.filter((time) => time > cutoff);
    if (fresh.length === 0) events.delete(key);
    else events.set(key, fresh);
  }
  if (events.size < maxKeys) return;
  const ordered = [...events.entries()].sort(
    (a, b) => (a[1][a[1].length - 1] ?? 0) - (b[1][b[1].length - 1] ?? 0),
  );
  for (const entry of ordered) {
    if (events.size < maxKeys) break;
    events.delete(entry[0]);
  }
}

/** Per-client sliding-window limiter (requests per minute and per day). */
export class ClientRateLimiter {
  private readonly events = new Map<string, number[]>();
  private readonly perMinute: number;
  private readonly perDay: number;
  private readonly maxKeys: number;

  constructor(options: { perMinute: number; perDay: number; maxKeys?: number }) {
    this.perMinute = options.perMinute;
    this.perDay = options.perDay;
    this.maxKeys = options.maxKeys ?? 5000;
  }

  /** Returns true when the request is allowed and records it. */
  allow(clientId: string, nowMs: number): boolean {
    if (!this.events.has(clientId)) pruneEventLog(this.events, this.maxKeys, nowMs);
    const cutoff = nowMs - EVENT_RETENTION_MS;
    const recent = (this.events.get(clientId) ?? []).filter((time) => time > cutoff);
    const inMinute = recent.filter((time) => time > nowMs - 60_000).length;
    if (inMinute >= this.perMinute || recent.length >= this.perDay) {
      this.events.set(clientId, recent);
      return false;
    }
    recent.push(nowMs);
    this.events.set(clientId, recent);
    return true;
  }

  reset(): void {
    this.events.clear();
  }
}

/** Exponential backoff with jitter for 429/503 retries. */
export function retryDelayMs(attempt: number, baseMs: number, jitterMs: number, random: () => number): number {
  const exponential = baseMs * 2 ** attempt;
  const jitter = Math.floor(random() * jitterMs);
  return exponential + jitter;
}
