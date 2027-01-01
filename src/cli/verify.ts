import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadAlignment, loadLabExpected, loadLabScenarios } from "../verify/lab-fixtures.js";
import { VerificationError, verifyModel, type VerificationReport } from "../verify/harness.js";

const VERIFY_USAGE = `EchoLogic EL-05 — offline verification harness CLI

Usage:
  node dist/cli/main.js verify --model <behavioral-model.json> --app <shopping|booking> [--out <report.json>] [--json]

Runs the compiled model against the frozen EL-02 ground truth for the named application, separated
into recorded replay, held-out generalization, unseen and boundary tiers, and prints the
conformance ledger. No Gemini call is made and no API key is read.`;

class VerifyCliError extends Error {}

function valueOf(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(`--${flag}`);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new VerifyCliError(`option --${flag} needs a value`);
  return value;
}

function summaryLines(report: VerificationReport): string[] {
  const lines: string[] = [];
  lines.push(`app: ${report.app} (${report.modelId})`);
  lines.push(`compiled digest: ${report.compiledDigest}`);
  lines.push(`report digest:   ${report.reportDigest}`);
  for (const tier of ["recording", "heldout", "unseen", "boundary"] as const) {
    const m = report.tiers[tier];
    lines.push(
      `  ${tier.padEnd(9)} scenarios=${m.scenarios} steps=${m.steps} compared=${m.comparedSteps} ` +
        `screen=${m.screenMatched} message=${m.messageMatched}/${m.messageCompared} ` +
        `value=${m.valuesMatched}/${m.valuesChecked} stepPerfect=${m.stepPerfect} ` +
        `flowsPerfect=${m.stepPerfectScenarios}`,
    );
  }
  lines.push(`ledger: confirmed=${report.ledger.confirmed.length} refuted=${report.ledger.refuted.length} ` +
    `unexplored=${report.ledger.unexplored.length} unsupported=${report.ledger.unsupported.length}`);
  lines.push(`alignment: resolved=${report.alignment.resolved} ambiguous=${report.alignment.ambiguous.length} ` +
    `missing=${report.alignment.missing.length} screenMissing=${report.alignment.screenMappingMissing.length} ` +
    `valueMissing=${report.alignment.valueMappingMissing} valueAmbiguous=${report.alignment.valueMappingAmbiguous}`);
  if (report.refutations.length > 0) lines.push(`refutations: ${report.refutations.length}`);
  return lines;
}

export function runVerify(argv: string[]): number {
  try {
    if (argv.includes("--help")) {
      console.log(VERIFY_USAGE);
      return 0;
    }
    const modelPath = valueOf(argv, "model");
    const app = valueOf(argv, "app");
    if (modelPath === undefined || (app !== "shopping" && app !== "booking")) {
      throw new VerifyCliError("verify needs --model <path> and --app <shopping|booking>");
    }
    const model = JSON.parse(readFileSync(resolve(modelPath), "utf8")) as unknown;
    const report = verifyModel({
      app,
      model,
      scenarios: loadLabScenarios(app),
      expected: loadLabExpected(app),
      alignment: loadAlignment(app),
    });
    for (const line of summaryLines(report)) console.log(line);
    const outPath = valueOf(argv, "out");
    if (outPath !== undefined) {
      writeFileSync(resolve(outPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`report written to ${outPath}`);
    }
    if (argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    if (error instanceof VerifyCliError || error instanceof VerificationError) {
      console.error(`error: ${error.message}`);
      if (error instanceof VerificationError) console.error(JSON.stringify(error.diagnostics, null, 2));
      return 2;
    }
    throw error;
  }
}
