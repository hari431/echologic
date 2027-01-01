import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  VERIFICATION_TIERS,
  type AppAlignment,
  type ExpectedScenarioLike,
  type ScenarioLike,
  type VerificationTier,
} from "./harness.js";

export const REPO_ROOT = process.cwd();

export function loadAlignment(app: "shopping" | "booking"): AppAlignment {
  const path = resolve(REPO_ROOT, "fixtures/verify/alignment.json");
  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    apps: Record<string, AppAlignment>;
  };
  const alignment = parsed.apps[app];
  if (alignment === undefined) throw new Error(`no alignment profile for app ${app}`);
  return alignment;
}

export function loadLabScenarios(app: "shopping" | "booking"): Record<VerificationTier, ScenarioLike[]> {
  const out = {} as Record<VerificationTier, ScenarioLike[]>;
  for (const tier of VERIFICATION_TIERS) {
    const path = resolve(REPO_ROOT, `fixtures/lab/scenarios/${app}.${tier}.json`);
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { scenarios: Array<{ id: string; steps: ScenarioLike["steps"] }> };
    out[tier] = parsed.scenarios.map((scenario) => ({ id: scenario.id, tier, steps: scenario.steps }));
  }
  return out;
}

export function loadLabExpected(app: "shopping" | "booking"): Record<VerificationTier, ExpectedScenarioLike[]> {
  const out = {} as Record<VerificationTier, ExpectedScenarioLike[]>;
  for (const tier of VERIFICATION_TIERS) {
    const path = resolve(REPO_ROOT, `fixtures/lab/expected/${app}.${tier}.expected.json`);
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { scenarios: ExpectedScenarioLike[] };
    out[tier] = parsed.scenarios;
  }
  return out;
}

export function loadFrozenManifest(): unknown {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/lab/frozen.json"), "utf8")) as unknown;
}
