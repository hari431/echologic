/** Usage records for extraction calls. They never contain credentials or video content. */
export type ExtractionUsageEntry = {
  requestId: string;
  purpose: "extract" | "repair";
  model: string;
  startedAt: string;
  latencyMs: number;
  attempt: number;
  ok: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  errorCode?: string;
  httpStatus?: number;
  finishReason?: string;
};

export type UsageSink = (entry: ExtractionUsageEntry) => void;

export type UsageRecorder = {
  record(entry: ExtractionUsageEntry): void;
  entries(): ExtractionUsageEntry[];
};

export function createUsageRecorder(sink?: UsageSink): UsageRecorder {
  const recorded: ExtractionUsageEntry[] = [];
  return {
    record(entry) {
      recorded.push(entry);
      if (sink !== undefined) {
        try {
          sink(entry);
        } catch {
          // A logging failure never changes the extraction outcome.
        }
      }
    },
    entries() {
      return [...recorded];
    },
  };
}
