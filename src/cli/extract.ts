import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { EXTRACTION_LIMITS } from "../extract/limits.js";
import { ExtractionService } from "../server/extract-service.js";

const EXTRACT_USAGE = `EchoLogic EL-03 — live Gemini extraction CLI

Usage:
  node dist/cli/main.js extract --video <path> --label <neutral-label> --duration-ms <ms> [options]

Options:
  --recording-id <id>   neutral recording id stored in the model source (default: recording-1)
  --model-id <id>       model id stored in the model source (default: extraction-<label>)
  --out <path>          write the extracted BehavioralModel JSON to this file when extraction succeeds
  --json                print the full structured result (never contains the API key)

The live call requires GEMINI_API_KEY in the environment. Only the recording bytes and the
neutral label/identifier are sent to Gemini. Temporary recordings and uploaded Gemini files are
deleted after the request, including failure paths.`;

class ExtractCliError extends Error {}

function valueOf(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(`--${flag}`);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new ExtractCliError(`option --${flag} needs a value`);
  return value;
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
    const videoPath = valueOf(argv, "video");
    const label = valueOf(argv, "label");
    const durationText = valueOf(argv, "duration-ms");
    if (videoPath === undefined || label === undefined || durationText === undefined) {
      throw new ExtractCliError("extract needs --video <path>, --label <neutral-label> and --duration-ms <ms>");
    }
    const durationMs = Number.parseInt(durationText, 10);
    if (!Number.isInteger(durationMs) || durationMs < 1) throw new ExtractCliError("--duration-ms must be a positive integer");
    const bytes = new Uint8Array(readFileSync(resolve(videoPath)));
    const recordingId = valueOf(argv, "recording-id") ?? "recording-1";
    const modelId = valueOf(argv, "model-id");
    const service = new ExtractionService();
    const result = await service.run({
      neutralLabel: label,
      recordings: [{ recordingId, neutralLabel: label, bytes, durationMs }],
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
