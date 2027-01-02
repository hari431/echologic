import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ScenarioContractError, verificationProfileSchema, type VerificationProfile } from "./contracts.js";

const PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function profilePath(profileId: string, rootDir: string = process.cwd()): string {
  if (!PROFILE_ID_PATTERN.test(profileId)) throw new ScenarioContractError(`invalid profile id "${profileId}"`);
  return resolve(rootDir, "fixtures/verify/profiles", `${profileId}.json`);
}

/** Loads a declarative alignment profile from `fixtures/verify/profiles/<profileId>.json`. */
export function loadProfile(profileId: string, rootDir: string = process.cwd()): VerificationProfile {
  const path = profilePath(profileId, rootDir);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new ScenarioContractError(`profile "${profileId}" could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = verificationProfileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
    throw new ScenarioContractError(`profile "${profileId}" is invalid: ${issues}`);
  }
  return parsed.data;
}
