import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { EXTRACTION_LIMITS } from "../extract/limits.js";
import { ExtractionService } from "../server/extract-service.js";

const EXTRACT_USAGE = `EchoLogic EL-03 — live Gemini extraction CLI

Usage:
  node dist/cli/main.js extract --label <neutral-label> \\
      (--manifest fixtures/lab/recordings.manifest.json --app <shopping|booking> \\
       | --video <path> [--video <path> ...] --duration-ms <ms> [--duration-ms <ms> ...] \\
         [--recording-id <id> ...]) \\
      [--model-id <id>] [--out <path>] [--json]

Options:
  --manifest <path> --app <shopping|booking>
                        load every planned recording for that application from the manifest
  --video <path>        a recording file (repeat for multiple recordings in one request)
  --duration-ms <ms>    duration of the matching recording (repeat in the same order)
  --recording-id <id>   neutral recording id stored in the model source (default: recording-N)
  --model-id <id>       model id stored in the model source (default: extraction-<label>)
  --out <path>          write the extracted BehavioralModel JSON to this file when extraction succeeds
  --json                print the full structured result (never contains the API key)

The live call requires GEMINI_API_KEY in the environment. Only the recording bytes and the
neutral label/identifier are sent to Gemini. Temporary recordings and uploaded Gemini files are
deleted after the request, including failure paths.`;

class ExtractCliError extends Error {}

function valuesOf(argv: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== `--${flag}`) continue;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new ExtractCliError(`option --${flag} needs a value`);
    values.push(value);
    index += 1;
  }
  return values;
}

function valueOf(argv: string[], flag: string): string | undefined {
  const values = valuesOf(argv, flag);
  return values[values.length - 1];
}

type RecordingInput = { file: string; recordingId: string; durationMs: number };

function recordingsFromManifest(manifestPath: string, app: string): RecordingInput[] {
  const parsed = JSON.parse(readFileSync(resolve(manifestPath), "utf8")) as {
    recordings: Array<{ recordingId: string; file: string; durationMs: number; app?: string }>;
  };
  const selected = parsed.recordings.filter((recording) => recording.app === app);
  if (selected.length === 0) throw new ExtractCliError(`manifest has no recordings for app "${app}"`);
  return selected.map((recording) => ({
    file: resolve(dirname(resolve(manifestPath)), "..", recording.file),
    recordingId: recording.recordingId,
    durationMs: recording.durationMs,
  }));
}

function recordingsFromFlags(argv: string[]): RecordingInput[] {
  const videos = valuesOf(argv, "video");
  const durations = valuesOf(argv, "duration-ms");
  const ids = valuesOf(argv, "recording-id");
  if (videos.length === 0) throw new ExtractCliError("provide --video or --manifest with --app");
  if (durations.length !== videos.length) {
    throw new ExtractCliError(`provide one --duration-ms per --video (${videos.length} videos, ${durations.length} durations)`);
  }
  if (ids.length > 0 && ids.length !== videos.length) {
    throw new ExtractCliError(`provide one --recording-id per --video (${ids.length} ids for ${videos.length} videos)`);
  }
  return videos.map((file, index) => {
    const duration = Number.parseInt(durations[index] as string, 10);
    if (!Number.isInteger(duration) || duration < 1) throw new ExtractCliError("--duration-ms must be a positive integer");
    return { file, recordingId: ids[index] ?? `recording-${index + 1}`, durationMs: duration };
  });
}

function formatResult(result: Awaited<ReturnType<ExtractionService["run"]>>): string[] {
  const lines: string[] = [];
  lines.push(`status: ${result.status}`);
  if (result.code !== undefined) lines.push(`code: ${result.code}`);
  if (result.message !== undefined) lines.push(`message: ${result.message}`);
  lines.push(`request: ${result.requestId}`);
  lines.push(`attempts: ${result.attempts}, repaired: ${String(result.repaired ?? false)}`);
  if (result.compiledDigest !== undefined) lines.push(`compiled digest: ${result.compiledDigest}`);
  lines.push(`budget: ${result.budget.used}/${result.budget.limit} used (${result.budget.remaining} remaining)`);
  if (result.usage.length > 0) {
    lines.push("usage:");
    for (const entry of result.usage) {
      lines.push(
        `  ${entry.purpose} attempt=${entry.attempt} ok=${entry.ok} latencyMs=${entry.latencyMs} ` +
          `tokens=${entry.totalTokens ?? "?"}${entry.errorCode === undefined ? "" : ` error=${entry.errorCode}`}`,
      );
    }
  }
  if (result.diagnostics.length > 0) {
    lines.push("diagnostics:");
    for (const diagnostic of result.diagnostics) {
      const severity = "severity" in diagnostic ? diagnostic.severity : "error";
      lines.push(`  ${severity.toUpperCase()} ${diagnostic.code ?? "DIAGNOSTIC"} at ${diagnostic.path}: ${diagnostic.message}`);
    }
  }
  return lines;
}

export async function runExtract(argv: string[]): Promise<number> {
  try {
    if (argv.includes("--help")) {
      console.log(EXTRACT_USAGE);
      return 0;
    }
    const label = valueOf(argv, "label");
    if (label === undefined) throw new ExtractCliError("extract needs --label <neutral-label>");
    const manifestPath = valueOf(argv, "manifest");
    const app = valueOf(argv, "app");
    let recordings: RecordingInput[];
    if (manifestPath !== undefined || app !== undefined) {
      if (manifestPath === undefined || app === undefined) throw new ExtractCliError("--manifest and --app must be provided together");
      recordings = recordingsFromManifest(manifestPath, app);
    } else {
      recordings = recordingsFromFlags(argv);
    }
    const inputs = recordings.map((recording) => ({
      recordingId: recording.recordingId,
      neutralLabel: label,
      bytes: new Uint8Array(readFileSync(resolve(recording.file))),
      durationMs: recording.durationMs,
    }));
    const modelId = valueOf(argv, "model-id");
    const service = new ExtractionService();
    const result = await service.run({
      neutralLabel: label,
      recordings: inputs,
      ...(modelId === undefined ? {} : { modelId }),
      consent: true,
      clientId: "cli",
    });
    for (const line of formatResult(result)) console.log(line);
    if (argv.includes("--json")) console.log(JSON.stringify(result, null, 2));
    const outPath = valueOf(argv, "out");
    if (outPath !== undefined && result.status === "ok" && result.model !== undefined) {
      writeFileSync(resolve(outPath), `${JSON.stringify(result.model, null, 2)}\n`, "utf8");
      console.log(`model written to ${outPath}`);
    }
    if (result.status !== "ok") {
      if (result.status === "key-missing") console.error(`error: GEMINI_API_KEY is not set; live extraction requires ${EXTRACTION_LIMITS.model} on the free tier`);
      return result.status === "invalid-input" || result.status === "consent-required" ? 2 : 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof ExtractCliError) {
      console.error(`error: ${error.message}`);
      return 2;
    }
    throw error;
  }
}
