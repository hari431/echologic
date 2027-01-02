import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ModelSourceKind } from "../registry/model-registry.js";

export type EvidenceCaveat = {
  artifactPath: string;
  artifactKind: string;
  provenance: ModelSourceKind;
  recordingsListed: number;
  recordingsAttached: number;
  caveat: string;
};

export type EvidenceDefect = {
  id: string;
  summary: string;
  fixedIn: string;
  resolution: string;
};

export type EvidenceCaveatRegistry = {
  schemaVersion: number;
  generatedBy?: string;
  defect: EvidenceDefect;
  records: EvidenceCaveat[];
};

const REGISTRY_PATH = resolve(process.cwd(), "fixtures/provenance/historical-evidence-caveats.json");

function normalizePath(path: string): string {
  return resolve(path).replace(/\\/g, "/");
}

export function loadEvidenceCaveatRegistry(): EvidenceCaveatRegistry | null {
  if (!existsSync(REGISTRY_PATH)) return null;
  try {
    const parsed = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as EvidenceCaveatRegistry;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.records) || typeof parsed.defect !== "object" || parsed.defect === null) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function evidenceCaveatFor(path: string): EvidenceCaveat | null {
  const registry = loadEvidenceCaveatRegistry();
  if (registry === null) return null;
  const wanted = normalizePath(path);
  return registry.records.find((record) => normalizePath(record.artifactPath) === wanted) ?? null;
}
