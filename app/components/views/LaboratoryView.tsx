import type { BudgetResponse, ExtractResponse, LibraryResponse } from "../../lib/types";
import { budgetAriaLabel, budgetBlockDetail, budgetBlockHead, budgetMetricValue, budgetState, budgetStateBadge, budgetStateNote } from "../../lib/budget";
import { downloadJson, pct } from "../../lib/client";
import { acceptedBenchmarkSummary, mutationReportSummary } from "../../lib/evidence";
import { accuracyLine, conformanceSummary } from "../../lib/metrics";
import { provenanceCounts } from "../../lib/provenance";
import { Badge, Button, Card, EmptyState, EvidenceCaveatNote, LoadingState, MetricCard, ProgressBar, SectionHead, SourceBadge, WarningNote } from "../ui";

export function LaboratoryView({
  library,
  status,
  lastResult,
  refreshStatus,
  statusError = false,
}: {
  library: LibraryResponse | null;
  status: BudgetResponse | null;
  lastResult: ExtractResponse | null;
  refreshStatus: () => Promise<void>;
  statusError?: boolean;
}) {
  const budget = status?.budget ?? null;
  const budgetDisplay = budgetState(budget, { error: statusError });
  const budgetBadge = budgetStateBadge(budgetDisplay);
  const conformance = library?.reports.conformance ?? [];
  const mutations = library?.reports.mutations ?? [];
  const conformanceCounts = provenanceCounts(conformance);
  const mutationCounts = provenanceCounts(mutations);
  const usage = lastResult !== null && lastResult.usage.length > 0 ? lastResult.usage : status?.usage ?? [];
  const diagnostics = lastResult?.diagnostics ?? [];
  const accepted = library?.currentEvidence?.acceptedVerification ?? null;
  const freshMutations = library?.currentEvidence?.freshMutations ?? [];
  const acceptedSummary =
    accepted !== null && accepted.report !== undefined && accepted.report !== null
      ? acceptedBenchmarkSummary(accepted.report, accepted.evaluation)
      : null;

  if (library === null) {
    return <LoadingState label="Reading committed reports, summaries and digests." title="Loading laboratory" />;
  }

  return (
    <div className="stack">
      <div className="card-grid">
        <MetricCard
          accent="violet"
          icon="beaker"
          value={conformanceCounts["synthetic-reference"]}
          label="Synthetic reference conformance reports"
          note="Offline models, frozen scenarios — not Gemini accuracy"
        />
        <MetricCard
          accent="teal"
          icon="spark"
          value={conformanceCounts["live-gemini"]}
          label="Live Gemini conformance reports"
          note={conformanceCounts["live-gemini"] === 0 ? "No live report on disk" : "Live generation output, verified offline"}
        />
        <MetricCard
          accent="blue"
          icon="reset"
          value={conformanceCounts["recovered-gemini"]}
          label="Recovered Gemini conformance reports"
          note="Preserved Gemini response normalized deterministically"
        />
        <MetricCard
          accent="amber"
          icon="swap"
          value={mutations.length}
          label="Historical mutation reports on disk"
          note={`${mutationCounts["live-gemini"]} live · ${mutationCounts["recovered-gemini"]} recovered · ${mutationCounts["synthetic-reference"]} synthetic`}
        />
        <MetricCard
          accent="violet"
          icon="pulse"
          value={budget === null ? "—" : budgetMetricValue(budget)}
          label="Gemini generation requests used"
          note={budgetStateNote(budget, { error: statusError })}
        />
      </div>

      <Card accent="violet">
        <SectionHead
          title="Conformance summary"
          subtitle="Full-scenario accuracy, all-authored-step accuracy, compared-step accuracy and comparison coverage are reported separately for every report."
        />
        {conformance.length === 0 ? (
          <EmptyState title="No conformance reports" icon="check" />
        ) : (
          <div className="table-scroll">
            <table className="data metric-table">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Evidence</th>
                  <th>Scenarios</th>
                  <th>Coverage</th>
                  <th>All-authored-step accuracy</th>
                  <th>Compared-step accuracy</th>
                  <th>Full-scenario accuracy</th>
                  <th>Screen</th>
                  <th>Message</th>
                  <th>Values</th>
                  <th>Refutations</th>
                  <th>Report digest</th>
                </tr>
              </thead>
              <tbody>
                {conformance.map((entry) => {
                  const overall = entry.report.overall;
                  const summary = conformanceSummary(overall);
                  return (
                    <tr key={entry.source}>
                      <td>
                        <code>{entry.source}</code>
                      </td>
                      <td>
                        <SourceBadge extracted={entry.extracted} kind={entry.kind} />
                      </td>
                      <td>{overall.scenarios}</td>
                      <td>{accuracyLine(summary.comparisonCoverage)}</td>
                      <td>{accuracyLine(summary.allAuthoredStepAccuracy)}</td>
                      <td>{accuracyLine(summary.comparedStepAccuracy)}</td>
                      <td>{accuracyLine(summary.fullScenarioAccuracy)}</td>
                      <td>
                        {overall.screenMatched} / {overall.comparedSteps}
                      </td>
                      <td>
                        {overall.messageMatched} / {overall.messageCompared}
                      </td>
                      <td>
                        {overall.valuesMatched} / {overall.valuesChecked}
                      </td>
                      <td>{entry.report.refutations.length}</td>
                      <td>
                        <code>{entry.report.reportDigest.slice(0, 12)}…</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="note">
          Comparison coverage = compared steps ÷ total steps · compared-step accuracy = step-perfect steps ÷ compared
          steps · all-authored-step accuracy = step-perfect steps ÷ all authored steps · full-scenario accuracy =
          scenarios with every compared step correct ÷ scenarios.
        </p>
        {acceptedSummary !== null && (
          <p className="note">
            Current accepted benchmark (EL-03-R09 — not the historical R08 report):{" "}
            <strong>
              {acceptedSummary.stepPerfectScenarios} / {acceptedSummary.scenarios} scenarios
            </strong>{" "}
            · {acceptedSummary.stepPerfect} / {acceptedSummary.steps} authored steps · {acceptedSummary.valuesMatched} /{" "}
            {acceptedSummary.valuesChecked} declared comparisons · {acceptedSummary.confirmedIds.length} confirmed ·{" "}
            {acceptedSummary.unexploredIds.length} unexplored (not confirmed). Declared comparisons are not proof of
            complete application equivalence; see Verification.
          </p>
        )}
        {conformance.map((entry) => (
          <div key={`caveat-${entry.source}`}>
            <EvidenceCaveatNote caveat={entry.evidenceCaveat} />
          </div>
        ))}
      </Card>

      <Card accent="blue">
        <SectionHead
          title="Mutation laboratory summary"
          subtitle="Historical mutation evidence, reported separately per provenance and never conflated with Gemini accuracy."
        />
        <WarningNote title="Historical evidence vs executable verification">
          {library.mode === "public"
            ? "These mutation reports are committed evidence captured by earlier laboratory runs — they are recorded results. Mutation execution is disabled in public mode; committed reports remain available as read-only historical evidence."
            : "These mutation reports are committed evidence captured by earlier laboratory runs — they are recorded results, not a live verification of the current code. Executable verification in this session comes from running the synthetic mutant suite in Change Detection and from simulator predictions compared against the frozen oracle."}
        </WarningNote>
        {freshMutations.length > 0 && (
          <div className="stack-tight">
            <h3>Fresh mutation evidence (EL-QA-04 — not historical)</h3>
            {freshMutations.map((item) => {
              const summary = mutationReportSummary(item.report);
              return (
                <p key={item.source} className="note">
                  <strong>
                    {summary.detected} / {summary.mutations} detected ({summary.score})
                  </strong>{" "}
                  · missed {summary.missed}
                  {summary.missedIds.length > 0 ? ` (${summary.missedIds.join(", ")})` : ""} · inconclusive{" "}
                  {summary.inconclusive} · invalid {summary.invalid} · <code>{item.source}</code>
                </p>
              );
            })}
          </div>
        )}
        {mutations.length === 0 ? (
          <EmptyState title="No mutation reports" icon="swap" />
        ) : (
          <div className="stack-tight">
            {mutations.map((entry) => (
              <div key={entry.source} className="report-row">
                <div className="report-head">
                  <strong>
                    {entry.report.totals.detected} / {entry.report.totals.mutations} detected ({pct(entry.report.totals.detected, entry.report.totals.mutations)})
                  </strong>
                  <SourceBadge extracted={entry.extracted} kind={entry.kind} />
                  <Badge tone="warn" icon="info">
                    Historical evidence — committed report
                  </Badge>
                  <span className="note">
                    missed {entry.report.totals.missed} · inconclusive {entry.report.totals.inconclusive} · invalid{" "}
                    {entry.report.totals.invalid ?? 0}
                  </span>
                </div>
                <p className="usage-line">
                  {entry.label} · <code>{entry.source}</code> · report digest{" "}
                  <code>{entry.report.reportDigest.slice(0, 12)}…</code>
                </p>
                <EvidenceCaveatNote caveat={entry.evidenceCaveat} />
                <details className="disclosure">
                  <summary>Mutant rows ({entry.report.results.length})</summary>
                  <div className="table-scroll">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Id</th>
                          <th>App</th>
                          <th>Category</th>
                          <th>Status</th>
                          <th>Probes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entry.report.results.map((result) => (
                          <tr key={result.id}>
                            <td>
                              <code>{result.id}</code>
                            </td>
                            <td>{result.app}</td>
                            <td>{result.category}</td>
                            <td>
                              <Badge tone={result.detected ? "ok" : result.status === "inconclusive" ? "warn" : "err"}>{result.status}</Badge>
                            </td>
                            <td>{result.probes.join(", ")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="lower-grid">
        <Card accent="amber">
          <SectionHead title="Third-party validation status" subtitle="MIT Hasalawa/tip-calculator — vendored, recorded and verified." />
          <p className="note">
            The MIT-licensed <a href="https://github.com/Hasalawa/tip-calculator" target="_blank" rel="noreferrer">Hasalawa/tip-calculator</a>{" "}
            application is vendored under <code>thirdparty/tip-calculator</code> with three recordings and frozen ground
            truth. Live Gemini extraction succeeded and compiled; its conformance and mutation results are listed above
            with their own denominators. The EL-03-R04 revised-recording extraction attempt was rejected by the provider
            with HTTP 503 and no revised model is claimed.
          </p>
          <p className="note">
            The recovered shopping model is a deterministically recovered Gemini extraction: the preserved request #12
            response was normalized offline by the allowed alias and escape rules with no new generation call. Its
            conformance and mutation results are reported under the recovered-Gemini provenance, separate from live
            Gemini extractions and synthetic references.
          </p>
        </Card>

        <Card accent="teal">
          <SectionHead
            title="Diagnostics & budget"
            subtitle="Technical extraction diagnostics and generation usage details."
            actions={
              <Button variant="secondary" icon="reset" onClick={() => void refreshStatus()}>
                Refresh status
              </Button>
            }
          />
          {status === null || status.budget.limit <= 0 ? (
            <div className="budget-block">
              <div className="budget-head">
                <span>{budgetBadge.label}</span>
              </div>
            </div>
          ) : (
            <div className="budget-block">
              <div className="budget-head">
                <span>
                  <strong>{budgetBlockHead(status.budget)}</strong> {budgetBlockDetail(status.budget)}
                </span>
                <span className="chip-row">
                  <Badge tone={budgetBadge.tone}>{budgetBadge.label}</Badge>
                  <Badge tone={status.geminiKeyConfigured ? "live" : "warn"} icon={status.geminiKeyConfigured ? "spark" : "alert"}>
                    {status.geminiKeyConfigured ? "Gemini key configured" : "Gemini key missing"}
                  </Badge>
                </span>
              </div>
              <ProgressBar
                numerator={status.budget.used}
                denominator={status.budget.limit}
                label={budgetAriaLabel(status.budget)}
              />
            </div>
          )}
          <p className="usage-line">
            Extraction model <code>{status?.model ?? "—"}</code> · prompt version{" "}
            <code>{status?.promptVersion ?? "—"}</code>
          </p>

          <h3>Latest extraction diagnostics</h3>
          {lastResult === null ? (
            <EmptyState title="No extraction in this session" icon="info">
              Upload a recording in Reconstruct to see request-level diagnostics here.
            </EmptyState>
          ) : diagnostics.length === 0 ? (
            <EmptyState title="No diagnostics in the latest extraction" icon="check" />
          ) : (
            <ul className="diagnostics">
              {diagnostics.map((diagnostic, index) => (
                <li key={index}>
                  <strong>{diagnostic.severity ?? "error"}</strong> <code>{diagnostic.code ?? "DIAGNOSTIC"}</code> at{" "}
                  <code>{diagnostic.path}</code>: {diagnostic.message}
                </li>
              ))}
            </ul>
          )}

          <h3>Generation usage</h3>
          {usage.length === 0 ? (
            <EmptyState title="No generation requests recorded" icon="pulse" />
          ) : (
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>Purpose</th>
                    <th>Model</th>
                    <th>Attempt</th>
                    <th>Latency</th>
                    <th>Tokens</th>
                    <th>OK</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.map((entry, index) => (
                    <tr key={index}>
                      <td>{entry.purpose}</td>
                      <td>
                        <code>{entry.model}</code>
                      </td>
                      <td>{entry.attempt}</td>
                      <td>{(entry.latencyMs / 1000).toFixed(1)} s</td>
                      <td>{entry.totalTokens ?? "—"}</td>
                      <td>{entry.ok ? "yes" : entry.errorCode ?? "no"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <SectionHead title="Benchmark export" subtitle="One reproducible JSON with every evidence label attached." />
        <WarningNote title="Evidence boundary">
          Synthetic reference models validate the harness and mutation lab only; they are never reported as Gemini
          extraction accuracy.
        </WarningNote>
        <div className="button-row">
          <Button
            variant="secondary"
            icon="download"
            onClick={() =>
              downloadJson("echologic-benchmark.json", {
                generatedAt: new Date().toISOString(),
                evidenceLabels: {
                  synthetic: "Synthetic reference models validate tooling only; not Gemini accuracy.",
                  live: "Live Gemini extraction models.",
                  recovered:
                    "Deterministically recovered Gemini models — preserved response normalized offline, no new generation call.",
                  fresh:
                    "Fresh current-candidate re-runs (EL-QA-04) kept separate from historical committed evidence.",
                },
                caveatSource: "fixtures/provenance/historical-evidence-caveats.json",
                conformance: conformance.map((entry) => ({
                  source: entry.source,
                  kind: entry.kind,
                  extracted: entry.extracted,
                  evidenceCaveat: entry.evidenceCaveat ?? null,
                  report: entry.report,
                })),
                mutations: mutations.map((entry) => ({
                  source: entry.source,
                  kind: entry.kind,
                  extracted: entry.extracted,
                  label: entry.label,
                  evidenceCaveat: entry.evidenceCaveat ?? null,
                  report: entry.report,
                })),
                budget: status?.budget ?? null,
                currentEvidence: library.currentEvidence ?? null,
              })
            }
          >
            Export combined benchmark JSON
          </Button>
        </div>
      </Card>
    </div>
  );
}
