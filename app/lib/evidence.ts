import type { ConformanceReport, MutationReport } from "./types";

export type RepresentativeRun = {
  name: string;
  scenarioId: string;
  tier?: string;
  stepIndex?: number;
  outcome?: string;
  checks?: Array<{ field: string; comparable?: boolean; matched?: boolean | null; status?: string }>;
};

export type AcceptedEvaluation = {
  model?: { compiledDigest?: string; geminiModel?: string; modelId?: string };
  provenance?: { r09ReportDigest?: string; r09MutationReportDigest?: string; historicalReportsUnchanged?: boolean; note?: string };
  afterR09?: { verificationVersion?: string; reportDigest?: string; overall?: ConformanceReport["overall"] };
  ledger?: { confirmed?: string[]; refuted?: string[]; unexplored?: string[]; unsupported?: string[] };
  heldout?: { scenarios?: number; steps?: number; stepPerfect?: number; valuesMatched?: number; valuesChecked?: number };
  representativeDerivedRuns?: RepresentativeRun[];
  mutationDetection?: { mutations?: number; detected?: number; missed?: number; inconclusive?: number; rateIncludingInconclusive?: number };
};

export type RepresentativeMatch = { name: string; scenarioId: string; matched: boolean; comparableChecks: number };
export type RepresentativeSummary = { matched: number; total: number; runs: RepresentativeMatch[] };

export function representativeSummary(runs: RepresentativeRun[] | undefined): RepresentativeSummary {
  const list = Array.isArray(runs) ? runs : [];
  const evaluated = list.map((run) => {
    const checks = Array.isArray(run.checks) ? run.checks : [];
    const comparable = checks.filter((check) => check.comparable !== false);
    const matched = comparable.length > 0 && comparable.every((check) => check.matched === true);
    return { name: run.name, scenarioId: run.scenarioId, matched, comparableChecks: comparable.length };
  });
  return { matched: evaluated.filter((run) => run.matched).length, total: evaluated.length, runs: evaluated };
}

export type AcceptedBenchmarkSummary = {
  scenarios: number;
  stepPerfectScenarios: number;
  steps: number;
  stepPerfect: number;
  comparedSteps: number;
  valuesChecked: number;
  valuesMatched: number;
  confirmedIds: string[];
  refutedIds: string[];
  unexploredIds: string[];
  unsupportedIds: string[];
  representative: RepresentativeSummary;
  heldout: { scenarios: number; steps: number; stepPerfect: number; valuesMatched: number; valuesChecked: number } | null;
  historicalMutation: { mutations: number; detected: number; missed: number; inconclusive: number; score: string } | null;
  verificationVersion: string | null;
  reportDigest: string | null;
};

export function acceptedBenchmarkSummary(report: ConformanceReport, evaluation?: AcceptedEvaluation | null): AcceptedBenchmarkSummary {
  const overall = evaluation?.afterR09?.overall ?? report.overall;
  const ledger = evaluation?.ledger ?? report.ledger;
  const representative = representativeSummary(evaluation?.representativeDerivedRuns);
  const heldoutRaw = evaluation?.heldout;
  const heldout =
    heldoutRaw !== undefined &&
    typeof heldoutRaw.scenarios === "number" &&
    typeof heldoutRaw.steps === "number" &&
    typeof heldoutRaw.stepPerfect === "number" &&
    typeof heldoutRaw.valuesMatched === "number" &&
    typeof heldoutRaw.valuesChecked === "number"
      ? {
          scenarios: heldoutRaw.scenarios,
          steps: heldoutRaw.steps,
          stepPerfect: heldoutRaw.stepPerfect,
          valuesMatched: heldoutRaw.valuesMatched,
          valuesChecked: heldoutRaw.valuesChecked,
        }
      : null;
  const history = evaluation?.mutationDetection;
  const historicalMutation =
    history !== undefined &&
    typeof history.mutations === "number" &&
    typeof history.detected === "number" &&
    typeof history.missed === "number" &&
    typeof history.inconclusive === "number"
      ? {
          mutations: history.mutations,
          detected: history.detected,
          missed: history.missed,
          inconclusive: history.inconclusive,
          score:
            typeof history.rateIncludingInconclusive === "number"
              ? `${(history.rateIncludingInconclusive * 100).toFixed(2)}%`
              : `${((history.detected / Math.max(1, history.mutations)) * 100).toFixed(2)}%`,
        }
      : null;
  return {
    scenarios: overall.scenarios,
    stepPerfectScenarios: overall.stepPerfectScenarios,
    steps: overall.steps,
    stepPerfect: overall.stepPerfect,
    comparedSteps: overall.comparedSteps,
    valuesChecked: overall.valuesChecked,
    valuesMatched: overall.valuesMatched,
    confirmedIds: ledger.confirmed ?? [],
    refutedIds: ledger.refuted ?? [],
    unexploredIds: ledger.unexplored ?? [],
    unsupportedIds: ledger.unsupported ?? [],
    representative,
    heldout,
    historicalMutation,
    verificationVersion: evaluation?.afterR09?.verificationVersion ?? null,
    reportDigest: evaluation?.afterR09?.reportDigest ?? report.reportDigest ?? null,
  };
}

export type MutationReportSummary = {
  mutations: number;
  detected: number;
  missed: number;
  inconclusive: number;
  invalid: number;
  score: string;
  missedIds: string[];
  inconclusiveIds: string[];
  invalidIds: string[];
  results: MutationReport["results"];
};

export function mutationReportSummary(report: MutationReport): MutationReportSummary {
  const totals = report.totals;
  const invalid = typeof totals.invalid === "number" ? totals.invalid : 0;
  const rate =
    typeof report.detectionRate === "number" && Number.isFinite(report.detectionRate)
      ? report.detectionRate
      : totals.mutations > 0
        ? totals.detected / totals.mutations
        : null;
  const score = rate === null ? "—" : `${(rate * 100).toFixed(2)}%`;
  const results = Array.isArray(report.results) ? report.results : [];
  return {
    mutations: totals.mutations,
    detected: totals.detected,
    missed: totals.missed,
    inconclusive: totals.inconclusive,
    invalid,
    score,
    missedIds: results.filter((result) => result.status === "missed").map((result) => result.id),
    inconclusiveIds: results.filter((result) => result.status === "inconclusive").map((result) => result.id),
    invalidIds: results.filter((result) => result.status === "invalid").map((result) => result.id),
    results,
  };
}
