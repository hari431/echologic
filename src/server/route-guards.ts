import { pruneEventLog } from "../extract/limiter.js";
import type { OperatingMode } from "./operating-mode.js";

export type GuardedRoute = "extract" | "import" | "simulate" | "scenario" | "verify" | "mutations" | "library";

type RoutePolicy = {
  perMinute: number;
  perDay: number;
  maxConcurrent: number;
};

const POLICIES: Record<GuardedRoute, { local: RoutePolicy; public: RoutePolicy }> = {
  extract: {
    local: { perMinute: 20, perDay: 200, maxConcurrent: 1 },
    public: { perMinute: 3, perDay: 10, maxConcurrent: 1 },
  },
  import: {
    local: { perMinute: 30, perDay: 200, maxConcurrent: 2 },
    public: { perMinute: 5, perDay: 40, maxConcurrent: 2 },
  },
  simulate: {
    local: { perMinute: 120, perDay: 2000, maxConcurrent: 2 },
    public: { perMinute: 30, perDay: 500, maxConcurrent: 2 },
  },
  scenario: {
    local: { perMinute: 120, perDay: 2000, maxConcurrent: 2 },
    public: { perMinute: 30, perDay: 500, maxConcurrent: 2 },
  },
  verify: {
    local: { perMinute: 60, perDay: 500, maxConcurrent: 1 },
    public: { perMinute: 10, perDay: 100, maxConcurrent: 1 },
  },
  mutations: {
    local: { perMinute: 6, perDay: 100, maxConcurrent: 1 },
    public: { perMinute: 0, perDay: 0, maxConcurrent: 0 },
  },
  library: {
    local: { perMinute: 300, perDay: 5000, maxConcurrent: 8 },
    public: { perMinute: 120, perDay: 2000, maxConcurrent: 8 },
  },
};

const MAX_EVENT_KEYS = 5000;

class RouteGuard {
  private readonly events = new Map<string, number[]>();
  private readonly active = new Map<GuardedRoute, number>();

  claim(route: GuardedRoute, key: string, mode: OperatingMode, nowMs: number = Date.now()):
    | { ok: true; release: () => void }
    | { ok: false; status: number; code: string; message: string; retryAfterSeconds: number } {
    const policy = POLICIES[route][mode];
    if (policy.perMinute <= 0 || policy.perDay <= 0) {
      return { ok: false, status: 403, code: "ROUTE_DISABLED", message: "This endpoint is disabled in the current operating mode.", retryAfterSeconds: 0 };
    }
    const scopedKey = `${route}:${key}`;
    if (!this.events.has(scopedKey)) pruneEventLog(this.events, MAX_EVENT_KEYS, nowMs);
    const cutoff = nowMs - 24 * 60 * 60 * 1000;
    const recent = (this.events.get(scopedKey) ?? []).filter((time) => time > cutoff);
    const minuteWindow = recent.filter((time) => time > nowMs - 60_000);
    if (minuteWindow.length >= policy.perMinute || recent.length >= policy.perDay) {
      this.events.set(scopedKey, recent);
      const oldest = minuteWindow.length >= policy.perMinute ? minuteWindow[0] : recent[0];
      const windowMs = minuteWindow.length >= policy.perMinute ? 60_000 : 24 * 60 * 60 * 1000;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (nowMs - (oldest ?? nowMs))) / 1000));
      return {
        ok: false,
        status: 429,
        code: "RATE_LIMITED",
        message: "Too many requests for this endpoint. Please wait before trying again.",
        retryAfterSeconds,
      };
    }
    const currentActive = this.active.get(route) ?? 0;
    if (currentActive >= policy.maxConcurrent) {
      return {
        ok: false,
        status: 429,
        code: "CONCURRENCY_LIMIT",
        message: "The server is handling as many requests for this endpoint as it can right now. Please retry shortly.",
        retryAfterSeconds: 1,
      };
    }
    recent.push(nowMs);
    this.events.set(scopedKey, recent);
    this.active.set(route, currentActive + 1);
    return {
      ok: true,
      release: () => {
        this.active.set(route, Math.max((this.active.get(route) ?? 1) - 1, 0));
      },
    };
  }

  reset(): void {
    this.events.clear();
    this.active.clear();
  }
}

const guards = new RouteGuard();

export type RouteClaim =
  | { ok: true; release: () => void }
  | { ok: false; status: number; code: string; message: string; retryAfterSeconds: number };

export function claimRoute(route: GuardedRoute, clientKey: string, mode: OperatingMode): RouteClaim {
  return guards.claim(route, clientKey, mode);
}

export function resetRouteGuards(): void {
  guards.reset();
}

export function routePolicy(route: GuardedRoute, mode: OperatingMode): RoutePolicy {
  return POLICIES[route][mode];
}
