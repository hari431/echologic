import { describe, expect, it } from "vitest";
import { behavioralModelSchema } from "../src/model/schema.js";
import { buildModel, tinyModel } from "./helpers.js";

function issuePaths(mutate: (model: any) => void): string[][] {
  const result = behavioralModelSchema.safeParse(buildModel(mutate));
  expect(result.success).toBe(false);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.map(String));
}

describe("BehavioralModel schema", () => {
  it("accepts the minimal model", () => {
    expect(behavioralModelSchema.safeParse(tinyModel()).success).toBe(true);
  });

  it("requires schemaVersion 1", () => {
    expect(issuePaths((m) => (m.schemaVersion = 2))).toContainEqual(["schemaVersion"]);
    expect(issuePaths((m) => delete m.schemaVersion)).toContainEqual(["schemaVersion"]);
  });

  it("rejects unknown properties instead of ignoring them", () => {
    expect(issuePaths((m) => (m.extra = true))).toContainEqual([]);
    expect(issuePaths((m) => (m.transitions[0].extra = 1))).toContainEqual(["transitions", "0"]);
  });

  it("validates identifiers and timestamps", () => {
    expect(issuePaths((m) => (m.screens[0].id = "screen a"))).toContainEqual(["screens", "0", "id"]);
    expect(issuePaths((m) => (m.variables[0].name = "1x"))).toContainEqual(["variables", "0", "name"]);
    expect(issuePaths((m) => (m.meta.extractedAt = "2027-01-01"))).toContainEqual(["meta", "extractedAt"]);
  });

  it("validates action kinds and their required fields", () => {
    expect(issuePaths((m) => delete m.actions[0].variable)).toContainEqual(["actions", "0", "variable"]);
    expect(issuePaths((m) => (m.actions[1].kind = "hover"))).toContainEqual(["actions", "1", "kind"]);
    expect(issuePaths((m) => (m.actions[1].variable = "x"))).toContainEqual(["actions", "1"]);
  });

  it("requires explicit message persistence on every transition", () => {
    expect(issuePaths((m) => delete m.transitions[0].messagePersists)).toContainEqual(["transitions", "0", "messagePersists"]);
    expect(issuePaths((m) => delete m.transitions[0].message)).toContainEqual(["transitions", "0", "message"]);
    expect(issuePaths((m) => (m.transitions[0].messagePersists = "yes"))).toContainEqual(["transitions", "0", "messagePersists"]);
  });

  it("rejects non-finite numbers and oversized recordings", () => {
    expect(issuePaths((m) => (m.variables[0].initial = Number.NaN))).toContainEqual(["variables", "0", "initial"]);
    expect(issuePaths((m) => (m.source.recordings[0].durationMs = 10_000_000))).toContainEqual(["source", "recordings", "0", "durationMs"]);
  });

  it("bounds collection sizes", () => {
    expect(
      issuePaths((m) => {
        m.transitions[0].guards = Array.from({ length: 17 }, () => "x > 0");
      }),
    ).toContainEqual(["transitions", "0", "guards"]);
  });
});
