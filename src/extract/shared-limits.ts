/**
 * Extraction limits shared by the server runtime and the browser UI.
 * Keep this module free of Node or environment access so both bundles can import it.
 */
export const SHARED_EXTRACTION_LIMITS = {
  maxRecordings: 8,
  maxRecordingBytes: 100 * 1024 * 1024,
  maxDurationMs: 3 * 60 * 1000,
} as const;
