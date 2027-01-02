import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";
import { listDemoApps, listModels, listScenarios, loadCurrentEvidence, loadReports } from "../src/server/lab-library.js";
import { acceptedBenchmarkSummary, mutationReportSummary, representativeSummary } from "../app/lib/evidence.js";
import { normalizeExtractResponse } from "../app/lib/client.js";
import { VerificationView } from "../app/components/views/VerificationView.js";
import { ChangeDetectionView } from "../app/components/views/ChangeDetectionView.js";
import { LaboratoryView } from "../app/components/views/LaboratoryView.js";
import { ReconstructView } from "../app/components/views/ReconstructView.js";
import type { BudgetResponse, ConformanceReport, LibraryResponse, MutationReport } from "../app/lib/types.js";

const isolatedModelStore = mkdtempSync(join(tmpdir(), "echologic-ui-qa05-store-"));
process.env["ECHOLOGIC_MODEL_STORE"] = isolatedModelStore;
afterAll(() => rmSync(isolatedModelStore, { recursive: true, force: true }));

const library = {
  models: listModels(),
  reports: loadReports(),
  demoApps: listDemoApps(),
  scenarios: listScenarios(),
  currentEvidence: loadCurrentEvidence(REPO_ROOT),
} as unknown as LibraryResponse;

const status: BudgetResponse = {
  budget: { limit: 14, used: 14, remaining: 0 },
  usage: [],
  geminiKeyConfigured: false,
  model: "gemini-3.8-flash",
  promptVersion: "el03-extract-v4",
};

function html(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

describe("EL-QA-05 evidence presentation integrity", () => {
  it("loads the independently accepted R09 benchmark and distinguishes it from historical reports", () => {
    const current = loadCurrentEvidence(REPO_ROOT);
    const accepted = current.acceptedVerification;
    expect(accepted).not.toBeNull();
    expect(accepted?.source).toBe("reports/el-03-r09/application-c-compact.verify.json");
    expect(accepted?.freshMatchesAccepted).toBe(true);
    expect(accepted?.label.toLowerCase()).toContain("not the historical");

    const report = accepted?.report as ConformanceReport;
    expect(report.reportDigest).toBe("fbfa31236350cc78fe13f4b60408e82ac7d7a01adfd6b41c603d250954ab9fdf");
    expect(report.overall.scenarios).toBe(10);
    expect(report.overall.stepPerfectScenarios).toBe(10);
    expect(report.overall.steps).toBe(34);
    expect(report.overall.stepPerfect).toBe(34);
    expect(report.overall.valuesChecked).toBe(136);
    expect(report.overall.valuesMatched).toBe(136);
    expect(report.ledger.confirmed).toHaveLength(9);
    expect(report.ledger.unexplored).toHaveLength(3);
    expect(report.ledger.refuted).toHaveLength(0);

    const summary = acceptedBenchmarkSummary(report, accepted?.evaluation ?? null);
    expect(summary.stepPerfectScenarios).toBe(10);
    expect(summary.stepPerfect).toBe(34);
    expect(summary.valuesMatched).toBe(136);
    expect(summary.representative.matched).toBe(4);
    expect(summary.representative.total).toBe(4);
    expect(summary.confirmedIds).toHaveLength(9);
    expect(summary.unexploredIds).toEqual(["trans_preset_20", "trans_people_minus", "trans_people_minus_guarded"]);

    const history = loadReports();
    expect(history.conformance.map((entry) => entry.source)).not.toContain(accepted?.source);
  });

  it("reports fresh mutation evidence honestly, with TP-06 missed and not detected", () => {
    const current = loadCurrentEvidence(REPO_ROOT);
    const tip = current.freshMutations.find((entry) => entry.source === "reports/el-qa-04/tip-calculator.compact.mutations.json");
    const lab = current.freshMutations.find((entry) => entry.source === "reports/el-qa-04/mutations.verify.json");
    expect(tip).toBeDefined();
    expect(lab).toBeDefined();
    const tipSummary = mutationReportSummary(tip?.report as MutationReport);
    expect(tipSummary.detected).toBe(5);
    expect(tipSummary.mutations).toBe(6);
    expect(tipSummary.missed).toBe(1);
    expect(tipSummary.inconclusive).toBe(0);
    expect(tipSummary.invalid).toBe(0);
    expect(tipSummary.missedIds).toEqual(["TP-06"]);
    expect(tipSummary.score).toBe("83.33%");
    const tp06 = tipSummary.results.find((result) => result.id === "TP-06");
    expect(tp06?.detected).toBe(false);
    expect(tp06?.status).toBe("missed");

    const labSummary = mutationReportSummary(lab?.report as MutationReport);
    expect(labSummary.detected).toBe(16);
    expect(labSummary.mutations).toBe(16);
    expect(labSummary.missed).toBe(0);
    expect(labSummary.inconclusive).toBe(0);
    expect(labSummary.invalid).toBe(0);
    expect(labSummary.score).toBe("100.00%");
  });

  it("counts invalid mutations in the denominator without hiding them", () => {
    const report = {
      generatedBy: "test",
      methodology: "test",
      totals: { mutations: 4, detected: 1, missed: 1, inconclusive: 0, invalid: 2 },
      detectionRate: 0.25,
      results: [
        { id: "X-01", status: "detected", detected: true },
        { id: "X-02", status: "missed", detected: false },
        { id: "X-03", status: "invalid", detected: false },
        { id: "X-04", status: "invalid", detected: false },
      ],
      reportDigest: "digest",
    } as unknown as MutationReport;
    const summary = mutationReportSummary(report);
    expect(summary.invalid).toBe(2);
    expect(summary.invalidIds).toEqual(["X-03", "X-04"]);
    expect(summary.missedIds).toEqual(["X-02"]);
    expect(summary.score).toBe("25.00%");
  });

  it("derives representative matches only from comparable checks", () => {
    const summary = representativeSummary([
      {
        name: "a",
        scenarioId: "s-1",
        checks: [
          { field: "x", comparable: true, matched: true },
          { field: "y", comparable: false, matched: null },
        ],
      },
      { name: "b", scenarioId: "s-2", checks: [{ field: "x", comparable: true, matched: false }] },
    ]);
    expect(summary.matched).toBe(1);
    expect(summary.total).toBe(2);
    expect(summary.runs.map((run) => run.matched)).toEqual([true, false]);
  });

  it("returns empty evidence instead of throwing when evidence files are missing", () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), "echologic-ui-qa05-empty-"));
    try {
      const current = loadCurrentEvidence(emptyRoot);
      expect(current.acceptedVerification).toBeNull();
      expect(current.freshMutations).toEqual([]);
    } finally {
      rmSync(emptyRoot, { recursive: true, force: true });
    }
  });

  it("renders the accepted benchmark with clear metrics, provenance and unexplored caveats", () => {
    const markup = html(<VerificationView library={library} />);
    expect(markup).toContain("Accepted benchmark — tip-calculator");
    expect(markup).toContain("Current accepted evidence — R09");
    expect(markup).toContain("10 / 10 scenarios");
    expect(markup).toContain("34 / 34 authored steps");
    expect(markup).toContain("136 / 136 comparisons");
    expect(markup).toContain("4 / 4 matches");
    expect(markup).toContain("9 confirmed transitions");
    expect(markup).toContain("3 unexplored — not confirmed");
    expect(markup).toContain("trans_preset_20");
    expect(markup).toContain("trans_people_minus_guarded");
    expect(markup).toContain("not proof of complete application equivalence");
    expect(markup).toContain("not mixed with the accepted benchmark");
    expect(markup).toContain("Historical evidence — committed report on disk");
    expect(markup).toContain("Committed conformance report available");
  });

  it("renders fresh mutation evidence separately and keeps missed mutants out of detected", () => {
    const markup = html(<ChangeDetectionView library={library} />);
    expect(markup).toContain("Fresh mutation evidence — current candidate");
    expect(markup).toContain("5 / 6 detected (83.33%)");
    expect(markup).toContain("16 / 16 detected (100.00%)");
    expect(markup).toContain("missed 1 · inconclusive 0 · invalid 0");
    expect(markup).toContain("TP-06 missed");
    expect(markup).toContain('<span class="badge err">TP-06 missed</span>');
    expect(markup).toContain("Missed (not detected): TP-06");
    expect(markup).toContain("Fresh evidence — not the historical report");
    expect(markup).toContain("16/16 detected");
    expect(markup).toContain("3/6 detected");
    expect(markup).toContain("0/8 detected");
    expect(markup).toContain("invalid 0");
  });

  it("surfaces current evidence and fresh mutation results in the laboratory summary", () => {
    const markup = html(
      <LaboratoryView library={library} status={status} lastResult={null} refreshStatus={async () => undefined} />,
    );
    expect(markup).toContain("Current accepted benchmark (EL-03-R09");
    expect(markup).toContain("10 / 10 scenarios");
    expect(markup).toContain("34 / 34 authored steps");
    expect(markup).toContain("136 / 136 declared comparisons");
    expect(markup).toContain("9 confirmed");
    expect(markup).toContain("3 unexplored (not confirmed)");
    expect(markup).toContain("Fresh mutation evidence (EL-QA-04 — not historical)");
    expect(markup).toContain("5 / 6 detected (83.33%)");
    expect(markup).toContain("missed 1 (TP-06)");
    expect(markup).toContain("16 / 16 detected (100.00%)");
    expect(markup).toContain("invalid 0");
  });

  it("keeps existing views working when current evidence is not supplied", () => {
    const legacy = { ...library, currentEvidence: undefined } as unknown as LibraryResponse;
    const verification = html(<VerificationView library={legacy} />);
    expect(verification).not.toContain("Accepted benchmark — tip-calculator");
    expect(verification).toContain("Historical evidence — committed report on disk");
    const changes = html(<ChangeDetectionView library={legacy} />);
    expect(changes).not.toContain("Fresh mutation evidence — current candidate");
    expect(changes).toContain("Historical evidence — committed report on disk");
  });
});

describe("EL-QA-05 extraction response robustness", () => {
  it("normalizes guard-style API errors into a renderable failure without throwing", () => {
    const normalized = normalizeExtractResponse({
      ok: false,
      error: "rate-limited",
      status: "rate-limited",
      message: "Too many extraction requests. Try again shortly.",
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.status).toBe("rate-limited");
    expect(normalized?.code).toBe("rate-limited");
    expect(normalized?.message).toBe("Too many extraction requests. Try again shortly.");
    expect(normalized?.requestId).toBe("");
    expect(normalized?.diagnostics).toEqual([]);
    expect(normalized?.attempts).toBe(0);
    expect(normalized?.budget).toEqual({ limit: 0, used: 0, remaining: 0 });

    const markup = html(
      <ReconstructView
        status={status}
        result={normalized}
        onResult={() => undefined}
        onNavigate={() => undefined}
      />,
    );
    expect(markup).toContain("Rate limited");
    expect(markup).toContain("Too many extraction requests");
    expect(markup).toContain("not issued");
    expect(markup).toContain("No model was returned");
    expect(markup).not.toContain("Extraction complete");
  });

  it("rejects malformed extraction payloads instead of fabricating a response", () => {
    expect(normalizeExtractResponse(null)).toBeNull();
    expect(normalizeExtractResponse("ok")).toBeNull();
    expect(normalizeExtractResponse([])).toBeNull();
    expect(normalizeExtractResponse({})).toBeNull();
    expect(normalizeExtractResponse({ message: "no status" })).toBeNull();
  });

  it("preserves a valid extraction response including optional fields", () => {
    const normalized = normalizeExtractResponse({
      status: "ok",
      requestId: "abcdef1234567890",
      compiledDigest: "digest-1",
      diagnostics: [{ path: "transitions[0]", message: "normalized", severity: "warning" }],
      attempts: 2,
      repaired: true,
      usage: [],
      budget: { limit: 17, used: 17, remaining: 0 },
      model: { screens: [] },
      registration: { status: "registered", id: "model-id" },
    });
    expect(normalized?.status).toBe("ok");
    expect(normalized?.requestId).toBe("abcdef1234567890");
    expect(normalized?.compiledDigest).toBe("digest-1");
    expect(normalized?.repaired).toBe(true);
    expect(normalized?.registration).toEqual({ status: "registered", id: "model-id" });
    expect(normalized?.model).toEqual({ screens: [] });
  });
});
