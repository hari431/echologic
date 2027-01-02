import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DurableGenerationBudget } from "../extract/durable-budget.js";
import { EXTRACTION_LIMITS } from "../extract/limits.js";
import { resolveExtractionModel } from "../extract/model-catalog.js";
import { getOperatingConfig, limitsForMode } from "./operating-mode.js";
import { ClientRateLimiter, GenerationBudget, Semaphore, type BudgetReservation } from "../extract/limiter.js";
import {
  extractBehavioralModel,
  type ExtractionRecordingInput,
  type ExtractionResult,
} from "../extract/pipeline.js";
import type { ExtractionDiagnosticsStore } from "../extract/diagnostics-store.js";
import { createFsDiagnosticsStore } from "../extract/diagnostics-store.js";
import type { NormalizationNote } from "../extract/adapter.js";
import type { GeminiTransport } from "../extract/transport.js";
import { createGeminiTransport } from "../extract/transport.js";
import { createUsageRecorder, type ExtractionUsageEntry, type UsageRecorder } from "../extract/usage.js";
import type { CompileDiagnostic } from "../compiler/compile.js";
import type { BehavioralModel } from "../model/schema.js";

const DEFAULT_USAGE_LOG = resolve(process.cwd(), "data/extraction-usage.jsonl");

function configuredBudgetLimit(): number | undefined {
  const parsed = Number.parseInt(process.env["GEMINI_MAX_GENERATION_REQUESTS"] ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export type ServerExtractionRequest = {
  neutralLabel: string;
  recordings: ExtractionRecordingInput[];
  modelId?: string;
  /** Approved Gemini model selected for this request; defaults to the configured baseline. */
  model?: string;
  consent: boolean;
  clientId: string;
};

export type ServerExtractionResponse = {
  status: ExtractionResult["status"] | "consent-required" | "rate-limited" | "key-missing";
  requestId: string;
  code?: string;
  message?: string;
  model?: BehavioralModel;
  /** The Gemini model that actually handled this request. */
  geminiModel?: string;
  compiledDigest?: string;
  diagnostics: Array<CompileDiagnostic | { path: string; message: string; code?: string }>;
  normalization?: NormalizationNote[];
  repaired?: boolean;
  attempts: number;
  usage: ExtractionUsageEntry[];
  budget: { limit: number; used: number; remaining: number };
};

export type ExtractionServiceOptions = {
  apiKey?: string;
  usageLogPath?: string;
  budgetStatePath?: string;
  budgetLimit?: number;
  transport?: GeminiTransport;
  now?: () => Date;
  rateLimiter?: ClientRateLimiter;
  concurrency?: Semaphore;
  maxRetries?: number;
  maxRepairs?: number;
  diagnostics?: ExtractionDiagnosticsStore;
};

function fileUsageSink(logPath: string): (entry: ExtractionUsageEntry) => void {
  return (entry) => {
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${JSON.stringify(entry)}\n`, "utf8");
  };
}

/**
 * Server-side extraction service. The Gemini key is read from the host environment here and
 * handed only to the transport; it is never returned, logged or written to a usage record.
 */
export class ExtractionService {
  private readonly apiKey: string | undefined;
  private readonly budget: BudgetReservation;
  private readonly budgetLimit: number;
  private readonly rateLimiter: ClientRateLimiter;
  private readonly concurrency: Semaphore;
  private readonly usage: UsageRecorder;
  private readonly transport: GeminiTransport | undefined;
  private readonly now: () => Date;
  private readonly maxRetries: number;
  private readonly maxRepairs: number;
  private readonly diagnostics: ExtractionDiagnosticsStore | undefined;
  private readonly usageLogPath: string;

  constructor(options: ExtractionServiceOptions = {}) {
    const logPath = options.usageLogPath ?? DEFAULT_USAGE_LOG;
    this.usageLogPath = logPath;
    const limit = options.budgetLimit ?? configuredBudgetLimit() ?? EXTRACTION_LIMITS.defaultGenerationBudget;
    this.apiKey = options.apiKey ?? process.env["GEMINI_API_KEY"];
    this.budgetLimit = limit;
    this.budget =
      options.transport === undefined
        ? new DurableGenerationBudget({
            limit,
            usageLogPath: logPath,
            ...(options.budgetStatePath === undefined ? {} : { statePath: options.budgetStatePath }),
          })
        : new GenerationBudget(limit);
    this.rateLimiter = options.rateLimiter ?? new ClientRateLimiter({
      perMinute: EXTRACTION_LIMITS.perClientRequestsPerMinute,
      perDay: EXTRACTION_LIMITS.perClientRequestsPerDay,
    });
    this.concurrency = options.concurrency ?? new Semaphore(EXTRACTION_LIMITS.maxConcurrentExtractions, 15_000);
    this.usage = createUsageRecorder(options.transport === undefined ? fileUsageSink(logPath) : undefined);
    this.transport = options.transport;
    this.now = options.now ?? (() => new Date());
    const retriesEnv = Number.parseInt(process.env["GEMINI_MAX_RETRIES"] ?? "", 10);
    this.maxRetries = options.maxRetries ?? (Number.isInteger(retriesEnv) && retriesEnv >= 0 ? retriesEnv : EXTRACTION_LIMITS.maxRetries);
    const repairsEnv = Number.parseInt(process.env["GEMINI_MAX_REPAIRS"] ?? "", 10);
    this.maxRepairs = options.maxRepairs ?? (Number.isInteger(repairsEnv) && repairsEnv >= 0 ? repairsEnv : EXTRACTION_LIMITS.maxRepairs);
    const diagnosticsEnabled = getOperatingConfig().mode !== "public" && (process.env["EXTRACTION_DIAGNOSTICS"] ?? "on") !== "off";
    this.diagnostics =
      options.diagnostics ??
      (options.transport === undefined && diagnosticsEnabled
        ? createFsDiagnosticsStore({
            dir: resolve(process.cwd(), "data/extraction-diagnostics"),
            retentionDays: EXTRACTION_LIMITS.diagnosticsRetentionDays,
            maxRawBytes: EXTRACTION_LIMITS.maxRawResponseBytes,
            redactSecrets: this.apiKey === undefined ? [] : [this.apiKey],
          })
        : undefined);
  }

  budgetSnapshot(): { limit: number; used: number; remaining: number } {
    try {
      const used = this.budget.usedCount();
      return { limit: this.budgetLimit, used, remaining: Math.max(this.budgetLimit - used, 0) };
    } catch {
      return { limit: this.budgetLimit, used: this.budgetLimit, remaining: 0 };
    }
  }

  usageEntries(): ExtractionUsageEntry[] {
    return this.usage.entries();
  }

  async run(request: ServerExtractionRequest): Promise<ServerExtractionResponse> {
    const budget = this.budgetSnapshot();
    const base = {
      requestId: "",
      diagnostics: [] as ServerExtractionResponse["diagnostics"],
      attempts: 0,
      usage: [] as ExtractionUsageEntry[],
      budget,
    };
    const modelSelection = resolveExtractionModel(request.model, EXTRACTION_LIMITS.model);
    if (!modelSelection.ok) {
      return {
        ...base,
        status: "invalid-input",
        code: modelSelection.code,
        message: modelSelection.message,
      };
    }
    if (this.budget instanceof DurableGenerationBudget) {
      const health = this.budget.verifyState();
      if (!health.ok) {
        return {
          ...base,
          status: "extraction-failed",
          code: "BUDGET_STATE_UNVERIFIABLE",
          message: `Generation budget state could not be verified; no request was made: ${health.error}`,
        };
      }
    }
    const mode = getOperatingConfig().mode;
    try {
      if (statSync(this.usageLogPath).size > limitsForMode(mode).usageLogMaxBytes) {
        return {
          ...base,
          status: "extraction-failed",
          code: "STORAGE_QUOTA_EXHAUSTED",
          message: "The durable usage ledger has reached its storage limit; extraction is disabled until an operator rotates it.",
        };
      }
    } catch {
      // A missing ledger is normal before the first extraction.
    }
    if (!request.consent) {
      return { ...base, status: "consent-required", code: "CONSENT_REQUIRED", message: "Explicit authorization consent is required before upload." };
    }
    if (!this.rateLimiter.allow(request.clientId, this.now().getTime())) {
      return { ...base, status: "rate-limited", code: "CLIENT_RATE_LIMITED", message: "Too many extraction requests. Try again later." };
    }
    if (this.apiKey === undefined || this.apiKey.trim() === "") {
      return {
        ...base,
        status: "key-missing",
        code: "GEMINI_API_KEY_MISSING",
        message: "GEMINI_API_KEY is not configured on the server; extraction is unavailable, everything else runs offline.",
      };
    }
    if (this.budget.remaining() <= 0) {
      return {
        ...base,
        status: "budget-exhausted",
        code: "GENERATION_BUDGET_EXHAUSTED",
        message: "The Gemini generation request budget is exhausted; no request was made.",
      };
    }
    const transport = this.transport ?? createGeminiTransport(this.apiKey);
    const result = await extractBehavioralModel(
      {
        neutralLabel: request.neutralLabel,
        recordings: request.recordings,
        model: modelSelection.model,
        ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
      },
      {
        transport,
        budget: this.budget,
        concurrency: this.concurrency,
        usage: this.usage,
        now: this.now,
        maxRetries: this.maxRetries,
        maxRepairs: this.maxRepairs,
        redactSecrets: [this.apiKey],
        ...(this.diagnostics === undefined ? {} : { diagnostics: this.diagnostics }),
      },
    );
    const responseBase: ServerExtractionResponse = {
      status: result.status,
      requestId: result.requestId,
      ...(result.geminiModel === undefined ? {} : { geminiModel: result.geminiModel }),
      diagnostics: result.diagnostics,
      attempts: result.attempts,
      usage: result.usage,
      budget: this.budgetSnapshot(),
    };
    if (result.status === "ok") {
      return {
        ...responseBase,
        model: result.model,
        compiledDigest: result.compileDigest,
        normalization: result.normalization,
        repaired: result.repaired,
      };
    }
    return { ...responseBase, code: result.code, message: result.message };
  }
}

let sharedService: ExtractionService | null = null;

/** Process-wide default service used by the Next.js route handlers. */
export function getSharedExtractionService(): ExtractionService {
  sharedService ??= new ExtractionService();
  return sharedService;
}

/** Test seam: replace the shared service. */
export function setSharedExtractionService(service: ExtractionService | null): void {
  sharedService = service;
}
