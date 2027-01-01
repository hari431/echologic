/**
 * Offline recovery of a preserved raw Gemini response through the deterministic adapter,
 * strict Zod schema and compiler. Performs no network call and reads no API key.
 *
 * Usage:
 *   node tools/extract/recover-model.mjs --raw <raw.json> --meta <meta.json> [--out model.json] [--report report.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { wrapAndValidate } from "../../dist/extract/pipeline.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
function valueOf(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}
const rawPath = valueOf("raw");
const metaPath = valueOf("meta");
if (rawPath === undefined || metaPath === undefined) {
  console.error("usage: node tools/extract/recover-model.mjs --raw <raw.json> --meta <meta.json> [--out model.json] [--report report.json]");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(resolve(ROOT, rawPath), "utf8"));
const meta = JSON.parse(readFileSync(resolve(ROOT, metaPath), "utf8"));
const result = wrapAndValidate(raw, {
  neutralLabel: meta.neutralLabel,
  modelId: meta.modelId,
  recordings: meta.recordings,
  extractedAt: new Date(meta.extractedAt),
  model: meta.geminiModel,
  ...(typeof meta.promptVersion === "string" ? { promptVersion: meta.promptVersion } : {}),
});
const outPath = valueOf("out");
const reportPath = valueOf("report");
const report = {
  schemaVersion: 1,
  generatedBy: "tools/extract/recover-model.mjs",
  rawPath,
  metaPath,
  provenance: meta.provenance ?? null,
  requestId: meta.requestId ?? null,
  valid: result.ok,
  compiledDigest: result.ok ? result.digest : null,
  normalization: result.ok ? result.notes : result.notes,
  diagnostics: result.ok ? result.diagnostics : result.diagnostics,
};
if (result.ok && outPath !== undefined) {
  writeFileSync(resolve(ROOT, outPath), `${JSON.stringify(result.model, null, 2)}\n`, "utf8");
  report.modelPath = outPath;
}
if (reportPath !== undefined) writeFileSync(resolve(ROOT, reportPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
if (result.ok) {
  console.log(`recovered model valid; compiled digest ${result.digest}`);
  for (const note of result.notes) console.log(`  ${note.code} ${note.path}: ${note.message}`);
  process.exit(0);
}
console.error("raw response did not validate:");
for (const diagnostic of result.diagnostics) console.error(`  ${diagnostic.code ?? ""} ${diagnostic.path}: ${diagnostic.message}`);
process.exit(1);
