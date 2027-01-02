import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compileModel } from "../src/compiler/compile.js";
import { ModelRegistry } from "../src/registry/model-registry.js";
import {
  normalizeScenarioStep,
  normalizeTieredScenarios,
  parseScenarioEvidenceBundle,
  type ScenarioInput,
  type VerificationProfile,
} from "../src/verify/contracts.js";
import {
  defaultEvidenceDir,
  listEvidenceSummaries,
  loadEvidence,
  saveEvidence,
} from "../src/verify/evidence-store.js";
import { resolveAction, verifyWithProfile, type VerificationReport } from "../src/verify/generic.js";
import { loadLabExpected, loadLabScenarios } from "../src/verify/lab-fixtures.js";
import { loadProfile } from "../src/verify/profiles.js";
import { REPO_ROOT, buildModel } from "./helpers.js";

const tempDirs: string[] = [];

function tempDir(prefix = "echologic-evidence-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

function readJson(path: string): any {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8"));
}

function runFrozenLab(app: "shopping" | "booking"): VerificationReport {
  const model = readJson(`fixtures/reference/${app}.model.json`);
  const legacy = loadLabScenarios(app);
  const scenarios = normalizeTieredScenarios({
    recording: legacy.recording.map((scenario) => ({ id: scenario.id, steps: scenario.steps })) as unknown as ScenarioInput[],
    heldout: legacy.heldout.map((scenario) => ({ id: scenario.id, steps: scenario.steps })) as unknown as ScenarioInput[],
    unseen: legacy.unseen.map((scenario) => ({ id: scenario.id, steps: scenario.steps })) as unknown as ScenarioInput[],
    boundary: legacy.boundary.map((scenario) => ({ id: scenario.id, steps: scenario.steps })) as unknown as ScenarioInput[],
  });
  return verifyWithProfile({ model, profile: loadProfile(app), scenarios, expected: loadLabExpected(app), appLabel: app });
}

function runTip(): VerificationReport {
  const model = readJson("fixtures/thirdparty/tip-calculator/extracted.model.json");
  const scenarioFile = readJson("fixtures/thirdparty/tip-calculator/scenarios.json");
  const expectedFile = readJson("fixtures/thirdparty/tip-calculator/expected.json");
  const tiers = ["recording", "heldout", "unseen", "boundary"] as const;
  const tieredInput = Object.fromEntries(tiers.map((tier) => [tier, scenarioFile.tiers[tier] ?? []])) as Record<(typeof tiers)[number], ScenarioInput[]>;
  const expected = Object.fromEntries(
    tiers.map((tier) => [tier, tieredInput[tier].map((scenario) => ({ id: scenario.id, steps: expectedFile.scenarios[scenario.id]?.steps ?? [] }))]),
  ) as Parameters<typeof verifyWithProfile>[0]["expected"];
  const compiled = compileModel(model);
  if (!compiled.ok) throw new Error("tip model must compile");
  const modelActions = compiled.compiled.actions.map((action) => ({ id: action.id, label: action.label, kind: action.kind }));
  return verifyWithProfile({
    model,
    profile: loadProfile("tip-calculator"),
    scenarios: normalizeTieredScenarios(tieredInput),
    expected,
    appLabel: "tip-calculator",
    reportExtras: { modelActions },
  });
}

describe("EL-AUDIT-R03 generic verification contracts", () => {
  it("validates a scenario evidence bundle and normalizes arbitrary typed parameter maps", () => {
    const raw = readJson("fixtures/import-samples/parcel-postage.scenarios.json");
    const parsed = parseScenarioEvidenceBundle(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings).toEqual([]);
    expect(parsed.bundle.profile.profileId).toBe("parcel-postage");
    expect(parsed.bundle.scenarios.recording).toHaveLength(2);
    expect(parsed.bundle.scenarios.heldout).toHaveLength(1);
    expect(parsed.bundle.scenarios.boundary).toHaveLength(1);
    const heldout = parsed.bundle.scenarios.heldout[0];
    expect(heldout?.tier).toBe("heldout");
    expect(heldout?.steps[0]).toEqual({ action: "weight", params: { value: 6 }, value: 6 });

    const step = normalizeScenarioStep({ action: "setField", field: "email", value: "a@b.c", params: { limit: 3, flag: true } });
    expect(step.params).toEqual({ field: "email", limit: 3, flag: true });
    expect(step.value).toBe("a@b.c");
  });

  it("rejects malformed bundles, duplicate scenario ids and invalid typed parameters", () => {
    const raw = readJson("fixtures/import-samples/parcel-postage.scenarios.json");
    expect(parseScenarioEvidenceBundle({ ...raw, schemaVersion: 2 }).ok).toBe(false);

    const duplicate = structuredClone(raw);
    duplicate.scenarios.recording.push(duplicate.scenarios.recording[0]);
    const dupResult = parseScenarioEvidenceBundle(duplicate);
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) expect(dupResult.issues[0]?.message).toMatch(/duplicate scenario id/);

    const badParam = structuredClone(raw);
    badParam.scenarios.recording[0].steps[0].params = { nested: { not: "scalar" } };
    expect(parseScenarioEvidenceBundle(badParam).ok).toBe(false);

    const empty = structuredClone(raw);
    empty.scenarios = { recording: [], heldout: [], unseen: [], boundary: [] };
    empty.expected = { recording: [], heldout: [], unseen: [], boundary: [] };
    const emptyResult = parseScenarioEvidenceBundle(empty);
    expect(emptyResult.ok).toBe(false);
    if (!emptyResult.ok) expect(emptyResult.issues[0]?.message).toMatch(/at least one scenario/);
  });
});

describe("EL-AUDIT-R03 generic verification engine", () => {
  it("reproduces the frozen shopping verification report digest through the generic engine", () => {
    const report = runFrozenLab("shopping");
    const committed = readJson("reports/reference-shopping.verify.json");
    expect(report.reportDigest).toBe(committed.reportDigest);
    expect(report.overall).toEqual(committed.overall);
    expect(report.alignment).toEqual(committed.alignment);
    expect(report.refutations).toEqual(committed.refutations);
  });

  it("reproduces the frozen booking verification metrics through the generic engine", () => {
    const report = runFrozenLab("booking");
    expect(report.overall).toMatchObject({
      scenarios: 19,
      steps: 223,
      comparedSteps: 223,
      screenMatched: 221,
      messageMatched: 217,
      valuesChecked: 221,
      valuesMatched: 199,
      stepPerfect: 198,
      stepPerfectScenarios: 14,
    });
    expect(report.overall.nonAnswers).toEqual({ unmodelled: 2 });
    expect(report.app).toBe("booking");
  });

  it("reproduces the committed tip-calculator verification report through the generic engine", () => {
    const report = runTip();
    const committed = readJson("reports/tip-calculator.verify.json");
    expect(report.reportDigest).toBe(committed.reportDigest);
    expect(report.overall).toEqual(committed.overall);
    expect(report.alignment).toEqual(committed.alignment);
  });

  it("verifies an unfamiliar synthetic application from declarative scenario data alone", () => {
    const model = readJson("fixtures/import-samples/parcel-postage.model.json");
    const parsed = parseScenarioEvidenceBundle(readJson("fixtures/import-samples/parcel-postage.scenarios.json"));
    if (!parsed.ok) throw new Error("sample bundle must validate");
    const report = verifyWithProfile({
      model,
      profile: parsed.bundle.profile,
      scenarios: parsed.bundle.scenarios,
      expected: parsed.bundle.expected,
      appLabel: parsed.bundle.profile.app ?? parsed.bundle.profile.profileId,
    });
    expect(report.app).toBe("parcel-postage");
    expect(report.overall).toMatchObject({
      scenarios: 4,
      steps: 9,
      comparedSteps: 9,
      screenMatched: 9,
      messageCompared: 9,
      messageMatched: 9,
      stepPerfect: 9,
      stepPerfectScenarios: 4,
    });
    expect(report.overall.valuesChecked).toBe(9);
    expect(report.overall.valuesMatched).toBe(report.overall.valuesChecked);
    expect(report.refutations).toEqual([]);
    expect(report.alignment.missing).toEqual([]);
    expect(report.alignment.ambiguous).toEqual([]);
    expect(report.alignment.valueMappingMissing).toBe(0);
  });

  it("contains no application-specific branches in the generic engine", () => {
    const source = readFileSync(resolve(REPO_ROOT, "src/verify/generic.ts"), "utf8");
    expect(source).not.toMatch(/shopping|booking|tip-calculator|parcel/i);
    const contracts = readFileSync(resolve(REPO_ROOT, "src/verify/contracts.ts"), "utf8");
    expect(contracts).not.toMatch(/shopping|booking|tip-calculator|parcel/i);
  });

  it("supports action identifiers, visible labels and typed parameter maps, and reports ambiguity without guessing", () => {
    const profile: VerificationProfile = { schemaVersion: 1, profileId: "inline-test", screenTitles: { a: ["Screen A"], b: ["Screen B"] } };
    const model = buildModel();
    const scenario = {
      id: "inline-01",
      tier: "recording" as const,
      steps: [
        normalizeScenarioStep({ action: "by-label", label: "Set x", value: 5 }),
        normalizeScenarioStep({ action: "by-id", actionId: "act-go" }),
      ],
    };
    const report = verifyWithProfile({
      model,
      profile,
      scenarios: { recording: [scenario], heldout: [], unseen: [], boundary: [] },
      expected: {
        recording: [
          {
            id: "inline-01",
            steps: [
              { screen: "a", message: null, variables: { x: 5 }, derived: { doubled: 10 } },
              { screen: "b", message: { kind: "info", text: "Went." }, variables: { x: 5 } },
            ],
          },
        ],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(report.alignment.resolved).toBe(2);
    expect(report.alignment.missing).toEqual([]);
    expect(report.overall.stepPerfect).toBe(2);
    expect(report.overall.valuesChecked).toBe(3);
    expect(report.overall.valuesMatched).toBe(3);

    const ambiguousModel = buildModel((candidate) => {
      candidate.actions.push({ id: "act-go-duplicate", screenId: "scr-a", kind: "click", label: "Go" });
    });
    const ambiguous = verifyWithProfile({
      model: ambiguousModel,
      profile,
      scenarios: {
        recording: [{ id: "amb-01", tier: "recording", steps: [normalizeScenarioStep({ action: "go", label: "Go" })] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
      expected: { recording: [], heldout: [], unseen: [], boundary: [] },
    });
    expect(ambiguous.alignment.ambiguous[0]?.candidates).toEqual(expect.arrayContaining(["act-go", "act-go-duplicate"]));
    expect(ambiguous.overall.comparedSteps).toBe(0);
  });

  it("resolves normalized identifiers and visible labels, including snake_case and percentage abbreviations", () => {
    const normalizedModel = {
      schemaVersion: 1,
      source: { neutralLabel: "normalized-test", modelId: "normalized-test", recordings: [{ recordingId: "rec-1", durationMs: 10000 }] },
      initialScreen: "scr-a",
      screens: [
        {
          id: "scr-a",
          title: "Screen A",
          kind: "form",
          elements: [
            { id: "el-bill", label: "Bill Amount", kind: "number", variable: "bill_amount" },
            { id: "el-tip", label: "Tip Percentage", kind: "number", variable: "tip_pct" },
          ],
        },
      ],
      actions: [
        { id: "act-bill", screenId: "scr-a", kind: "input", label: "Bill Amount", variable: "bill_amount", inputType: "number" },
        { id: "act-tip", screenId: "scr-a", kind: "input", label: "Tip Percentage", variable: "tip_pct", inputType: "number" },
      ],
      variables: [
        { name: "bill_amount", type: "number", initial: 0 },
        { name: "tip_pct", type: "number", initial: 15 },
      ],
      derived: [{ name: "tip_cents", expr: "roundHalfUp(cents(bill_amount) * tip_pct, 100)" }],
      transitions: [
        { id: "tr-bill", from: "scr-a", actionId: "act-bill", guards: [], to: "scr-a", effects: [], message: null, messagePersists: false, evidence: { recordingId: "rec-1", tStartMs: 100, tEndMs: 200 }, status: "observed" },
        { id: "tr-tip", from: "scr-a", actionId: "act-tip", guards: [], to: "scr-a", effects: [], message: null, messagePersists: false, evidence: { recordingId: "rec-1", tStartMs: 300, tEndMs: 400 }, status: "observed" },
      ],
      unsupported: [],
      branchHypotheses: [],
      meta: { extractedAt: "2027-01-02T00:00:00.000Z", geminiModel: "test", promptVersion: "el03-extract-v4" },
    };
    const profile: VerificationProfile = {
      schemaVersion: 1,
      profileId: "inline-normalized",
      actionAliases: { setBill: ["bill amount"], setTip: ["tip percentage"] },
      screenTitles: { a: ["Screen A"] },
      comparisons: [
        { id: "tipCents", expectedPath: "summary.tipCents", modelSource: "derived", modelName: "tipCents", compareAs: "cents" },
        { id: "tipPercent", expectedPath: "summary.tipPercent", modelSource: "values", modelName: "tipPercent", compareAs: "cents" },
      ],
    };
    const report = verifyWithProfile({
      model: normalizedModel,
      profile,
      scenarios: {
        recording: [
          {
            id: "norm-01",
            tier: "recording",
            steps: [normalizeScenarioStep({ action: "setBill", value: 90 }), normalizeScenarioStep({ action: "setTip", value: 12.5 })],
          },
        ],
        heldout: [],
        unseen: [],
        boundary: [],
      },
      expected: {
        recording: [
          {
            id: "norm-01",
            steps: [
              { screen: "a", summary: { tipCents: 1350, tipPercent: 15 } },
              { screen: "a", summary: { tipCents: 1125, tipPercent: 12.5 } },
            ],
          },
        ],
        heldout: [],
        unseen: [],
        boundary: [],
      },
    });
    expect(report.overall.valuesChecked).toBe(4);
    expect(report.overall.valuesMatched).toBe(4);
    expect(report.overall.stepPerfect).toBe(2);
    expect(report.alignment.valueMappingMissing).toBe(0);
    expect(report.alignment.valueMappingAmbiguous).toBe(0);
  });

  it("rejects ambiguous normalized value bindings and never counts unchecked required values as perfect", () => {
    const ambiguousModel = {
      schemaVersion: 1,
      source: { neutralLabel: "ambiguous-test", modelId: "ambiguous-test", recordings: [{ recordingId: "rec-1", durationMs: 10000 }] },
      initialScreen: "scr-a",
      screens: [{ id: "scr-a", title: "Screen A", kind: "form", elements: [{ id: "el-x", label: "Set X", kind: "number", variable: "x" }] }],
      actions: [{ id: "act-set-x", screenId: "scr-a", kind: "input", label: "Set X", variable: "x", inputType: "number" }],
      variables: [{ name: "x", type: "number", initial: 0 }],
      derived: [
        { name: "tip_cents", expr: "cents(x)" },
        { name: "Tip_Cents", expr: "cents(x) + 1" },
      ],
      transitions: [
        { id: "tr-set-x", from: "scr-a", actionId: "act-set-x", guards: [], to: "scr-a", effects: [], message: null, messagePersists: false, evidence: { recordingId: "rec-1", tStartMs: 100, tEndMs: 200 }, status: "observed" },
      ],
      unsupported: [],
      branchHypotheses: [],
      meta: { extractedAt: "2027-01-02T00:00:00.000Z", geminiModel: "test", promptVersion: "el03-extract-v4" },
    };
    const profile: VerificationProfile = {
      schemaVersion: 1,
      profileId: "inline-ambiguous",
      actionAliases: { setX: ["set x"] },
      screenTitles: { a: ["Screen A"] },
      comparisons: [{ id: "tipCents", expectedPath: "summary.tipCents", modelSource: "derived", modelName: "tipCents", compareAs: "cents" }],
    };
    const ambiguous = verifyWithProfile({
      model: ambiguousModel,
      profile,
      scenarios: { recording: [{ id: "amb-01", tier: "recording", steps: [normalizeScenarioStep({ action: "setX", value: 10 })] }], heldout: [], unseen: [], boundary: [] },
      expected: { recording: [{ id: "amb-01", steps: [{ screen: "a", summary: { tipCents: 1000 } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(ambiguous.alignment.valueMappingAmbiguous).toBe(1);
    expect(ambiguous.overall.valuesChecked).toBe(0);
    expect(ambiguous.overall.stepPerfect).toBe(0);

    const missingProfile: VerificationProfile = {
      schemaVersion: 1,
      profileId: "inline-missing-value",
      actionAliases: { setX: ["set x"] },
      screenTitles: { a: ["Screen A"] },
      comparisons: [{ id: "tipCents", expectedPath: "summary.tipCents", modelSource: "derived", modelName: "unknownValue", compareAs: "cents" }],
    };
    const missing = verifyWithProfile({
      model: ambiguousModel,
      profile: missingProfile,
      scenarios: { recording: [{ id: "mis-01", tier: "recording", steps: [normalizeScenarioStep({ action: "setX", value: 10 })] }], heldout: [], unseen: [], boundary: [] },
      expected: { recording: [{ id: "mis-01", steps: [{ screen: "a", summary: { tipCents: 1000 } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(missing.alignment.valueMappingMissing).toBe(1);
    expect(missing.overall.valuesChecked).toBe(0);
    expect(missing.overall.stepPerfect).toBe(0);
  });

  it("applies explicit expectedNullAs mappings without globally treating null as zero", () => {
    const model = {
      schemaVersion: 1,
      source: { neutralLabel: "null-sentinel-test", modelId: "null-sentinel-test", recordings: [{ recordingId: "rec-1", durationMs: 10000 }] },
      initialScreen: "scr-a",
      screens: [{ id: "scr-a", title: "Screen A", kind: "form", elements: [{ id: "el-x", label: "X", kind: "number", variable: "x" }] }],
      actions: [{ id: "act-set-x", screenId: "scr-a", kind: "input", label: "Set X", variable: "x", inputType: "number" }],
      variables: [
        { name: "x", type: "number", initial: 0 },
        { name: "is_split", type: "boolean", initial: false },
      ],
      derived: [{ name: "per_person_cents", expr: "is_split ? x : 0" }],
      transitions: [
        { id: "tr-set-x", from: "scr-a", actionId: "act-set-x", guards: [], to: "scr-a", effects: [], message: null, messagePersists: false, evidence: { recordingId: "rec-1", tStartMs: 100, tEndMs: 200 }, status: "observed" },
      ],
      unsupported: [],
      branchHypotheses: [],
      meta: { extractedAt: "2027-01-02T00:00:00.000Z", geminiModel: "test", promptVersion: "el03-extract-v4" },
    };
    const scenarios = { recording: [{ id: "n-01", tier: "recording" as const, steps: [normalizeScenarioStep({ action: "setX", value: 10 })] }], heldout: [], unseen: [], boundary: [] };
    const expected = { recording: [{ id: "n-01", steps: [{ screen: "a", summary: { perPersonCents: null } }] }], heldout: [], unseen: [], boundary: [] };

    const mapped: VerificationProfile = {
      schemaVersion: 1,
      profileId: "inline-null-mapped",
      actionAliases: { setX: ["set x"] },
      screenTitles: { a: ["Screen A"] },
      comparisons: [{ id: "perPersonCents", expectedPath: "summary.perPersonCents", modelSource: "derived", modelName: "perPersonCents", compareAs: "cents", expectedNullAs: 0 }],
    };
    const mappedReport = verifyWithProfile({ model, profile: mapped, scenarios, expected });
    expect(mappedReport.overall.valuesChecked).toBe(1);
    expect(mappedReport.overall.valuesMatched).toBe(1);
    expect(mappedReport.overall.stepPerfect).toBe(1);

    const unmapped: VerificationProfile = { ...mapped, profileId: "inline-null-unmapped", comparisons: [{ id: "perPersonCents", expectedPath: "summary.perPersonCents", modelSource: "derived", modelName: "perPersonCents", compareAs: "cents" }] };
    const unmappedReport = verifyWithProfile({ model, profile: unmapped, scenarios, expected });
    expect(unmappedReport.overall.valuesChecked).toBe(0);
    expect(unmappedReport.overall.valuesMatched).toBe(0);
    expect(unmappedReport.overall.stepPerfect).toBe(1);

    const wrongSentinel: VerificationProfile = { ...mapped, profileId: "inline-null-wrong", comparisons: [{ id: "perPersonCents", expectedPath: "summary.perPersonCents", modelSource: "derived", modelName: "perPersonCents", compareAs: "cents", expectedNullAs: 999 }] };
    const wrongReport = verifyWithProfile({ model, profile: wrongSentinel, scenarios, expected });
    expect(wrongReport.overall.valuesChecked).toBe(1);
    expect(wrongReport.overall.valuesMatched).toBe(0);
    expect(wrongReport.overall.stepPerfect).toBe(0);
  });

  it("does not let empty-normalized symbol labels create ambiguous action matches", () => {
    const symbolModel = buildModel((m) => {
      m.actions.push(
        { id: "act-split", screenId: "scr-a", kind: "click", label: "Split the bill" },
        { id: "act-minus", screenId: "scr-a", kind: "click", label: "- " },
        { id: "act-plus", screenId: "scr-a", kind: "click", label: "+\n" },
      );
    });
    const compiled = compileModel(symbolModel);
    if (!compiled.ok) throw new Error("symbol model must compile");
    const profile: VerificationProfile = { schemaVersion: 1, profileId: "inline-actions", actionAliases: { clickSplit: ["split"], clickPeoplePlus: ["+"], clickPeopleMinus: ["-"] } };
    expect(resolveAction(compiled.compiled, profile, normalizeScenarioStep({ action: "clickSplit" }))).toEqual({ kind: "resolved", actionId: "act-split" });
    expect(resolveAction(compiled.compiled, profile, normalizeScenarioStep({ action: "clickPeoplePlus" }))).toEqual({ kind: "resolved", actionId: "act-plus" });
    expect(resolveAction(compiled.compiled, profile, normalizeScenarioStep({ action: "clickPeopleMinus" }))).toEqual({ kind: "resolved", actionId: "act-minus" });
  });

  it("preserves explicit unmodelled outcomes and unreferenced transitions in the ledger", () => {
    const model = buildModel((candidate) => {
      candidate.transitions[1].guards = ["lower(x) == 'a'"];
    });
    const profile: VerificationProfile = { schemaVersion: 1, profileId: "unsupported-guard-test", screenTitles: { a: ["Screen A"], b: ["Screen B"] } };
    const report = verifyWithProfile({
      model,
      profile,
      scenarios: {
        recording: [{ id: "s-1", tier: "recording", steps: [normalizeScenarioStep({ action: "go", actionId: "act-go" })] }],
        heldout: [],
        unseen: [],
        boundary: [],
      },
      expected: { recording: [{ id: "s-1", steps: [{ screen: "b", message: { kind: "info", text: "Went." } }] }], heldout: [], unseen: [], boundary: [] },
    });
    expect(report.ledger.unsupported).toContain("tr-go");
    expect(report.tiers.recording.nonAnswers["unsupported-guard"]).toBeGreaterThan(0);
    expect(report.ledger.confirmed).not.toContain("tr-go");
  });
});

describe("EL-AUDIT-R03 scenario evidence store and registry integration", () => {
  it("persists, reloads and lists validated scenario evidence for a registered model", () => {
    const dir = tempDir();
    const modelId = "import-synthetic-parcel-postage-v1-7030b0cbc7f8";
    const bundle = readJson("fixtures/import-samples/parcel-postage.scenarios.json");
    const saved = saveEvidence(modelId, bundle, { dir });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.summary.scenarioCount).toBe(4);
    expect(saved.summary.profileId).toBe("parcel-postage");
    expect(existsSync(resolve(dir, `${modelId}.json`))).toBe(true);

    const loaded = loadEvidence(modelId, { dir });
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.stored.bundle.profile.profileId).toBe("parcel-postage");
    expect(listEvidenceSummaries([modelId], { dir }).map((entry) => entry.modelId)).toEqual([modelId]);
  });

  it("rejects invalid evidence, unsafe model ids and reports corrupt evidence without crashing", () => {
    const dir = tempDir();
    const invalid = saveEvidence("import-valid-model-id", { schemaVersion: 1, profile: {}, scenarios: {}, expected: {} }, { dir });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.issues.length).toBeGreaterThan(0);

    const unsafe = saveEvidence("../../escape", readJson("fixtures/import-samples/parcel-postage.scenarios.json"), { dir });
    expect(unsafe.ok).toBe(false);
    expect(existsSync(resolve(dir, "..", "escape.json"))).toBe(false);

    writeFileSync(resolve(dir, "import-corrupt-evidence.json"), "{ broken", "utf8");
    const corrupt = loadEvidence("import-corrupt-evidence", { dir });
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) expect(corrupt.reason).toBe("corrupt");
    expect(listEvidenceSummaries([], { dir })).toEqual([]);
  });

  it("keeps evidence storage gitignored and separate from committed fixtures", () => {
    const previous = process.env["ECHOLOGIC_EVIDENCE_STORE"];
    delete process.env["ECHOLOGIC_EVIDENCE_STORE"];
    try {
      const dir = defaultEvidenceDir(REPO_ROOT);
      expect(dir.startsWith(resolve(REPO_ROOT, "data"))).toBe(true);
      expect(dir).not.toContain("fixtures");
    } finally {
      if (previous !== undefined) process.env["ECHOLOGIC_EVIDENCE_STORE"] = previous;
    }
  });

  it("verifies a freshly imported synthetic model against independently imported scenario evidence", () => {
    const storeDir = tempDir("echologic-registry-");
    const evidenceDir = tempDir("echologic-evidence-");
    const model = readJson("fixtures/import-samples/parcel-postage.model.json");
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir });
    const registered = registry.register({ model, provenance: "offline-import", importedFrom: "parcel-postage.model.json" });
    expect(registered.status).toBe("registered");
    if (registered.status !== "registered") return;
    const saved = saveEvidence(registered.id, readJson("fixtures/import-samples/parcel-postage.scenarios.json"), { dir: evidenceDir });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const entry = registry.find(registered.id);
    expect(entry).not.toBeNull();
    const report = verifyWithProfile({
      model: entry?.model,
      profile: saved.stored.bundle.profile,
      scenarios: saved.stored.bundle.scenarios,
      expected: saved.stored.bundle.expected,
      appLabel: saved.stored.bundle.profile.app ?? registered.id,
    });
    expect(report.compiledDigest).toBe(entry?.compiledDigest);
    expect(report.overall.stepPerfectScenarios).toBe(4);
    expect(report.refutations).toEqual([]);
  });
});
