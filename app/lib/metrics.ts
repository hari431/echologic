export type TierMetricsLike = {
  scenarios: number;
  steps: number;
  comparedSteps: number;
  stepPerfect: number;
  stepPerfectScenarios: number;
};

export type AccuracyMetric = {
  numerator: number;
  denominator: number;
  pct: string;
  label: string;
  definition: string;
};

export type ConformanceSummary = {
  fullScenarioAccuracy: AccuracyMetric;
  allAuthoredStepAccuracy: AccuracyMetric;
  comparedStepAccuracy: AccuracyMetric;
  comparisonCoverage: AccuracyMetric;
};

function pct(numerator: number, denominator: number): string {
  if (denominator <= 0) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

export function conformanceSummary(overall: TierMetricsLike): ConformanceSummary {
  return {
    fullScenarioAccuracy: {
      numerator: overall.stepPerfectScenarios,
      denominator: overall.scenarios,
      pct: pct(overall.stepPerfectScenarios, overall.scenarios),
      label: "Full-scenario accuracy",
      definition: "Scenarios whose compared steps are all step-perfect ÷ scenarios in the report",
    },
    allAuthoredStepAccuracy: {
      numerator: overall.stepPerfect,
      denominator: overall.steps,
      pct: pct(overall.stepPerfect, overall.steps),
      label: "All-authored-step accuracy",
      definition: "Step-perfect steps ÷ all authored steps in the report (not-compared steps remain failures)",
    },
    comparedStepAccuracy: {
      numerator: overall.stepPerfect,
      denominator: overall.comparedSteps,
      pct: pct(overall.stepPerfect, overall.comparedSteps),
      label: "Compared-step accuracy",
      definition: "Step-perfect steps ÷ compared steps",
    },
    comparisonCoverage: {
      numerator: overall.comparedSteps,
      denominator: overall.steps,
      pct: pct(overall.comparedSteps, overall.steps),
      label: "Comparison coverage",
      definition: "Compared steps ÷ total steps in the report",
    },
  };
}

export function accuracyLine(metric: AccuracyMetric): string {
  return `${metric.numerator} / ${metric.denominator} (${metric.pct})`;
}
