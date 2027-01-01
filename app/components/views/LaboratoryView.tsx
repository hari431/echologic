import type { BudgetResponse, ExtractResponse, LibraryResponse } from "../../lib/types";
import { downloadJson, pct } from "../../lib/client";
import { Badge, Button, Card, EmptyState, LoadingState, MetricCard, ProgressBar, SectionHead, SourceBadge, WarningNote } from "../ui";

export function LaboratoryView({
  library,
  status,
  lastResult,
  refreshStatus,
}: {
  library: LibraryResponse | null;
  status: BudgetResponse | null;
  lastResult: ExtractResponse | null;
  refreshStatus: () => Promise<void>;
}) {
  const conformance = library?.reports.conformance ?? [];
  const mutations = library?.reports.mutations ?? [];
  const liveConformance = conformance.filter((entry) => entry.extracted);
  const syntheticConformance = conformance.filter((entry) => !entry.extracted);
  const usage = lastResult !== null && lastResult.usage.length > 0 ? lastResult.usage : status?.usage ?? [];
  const diagnostics = lastResult?.diagnostics ?? [];

  if (library === null) {
    return <LoadingState label="Reading committed reports, summaries and digests." title="Loading laboratory" />;
  }

  return (
    <div className="stack">
      <div className="card-grid">
        <MetricCard
          accent="violet"
          icon="beaker"
          value={syntheticConformance.length}
          label="Synthetic reference conformance reports"
          note="Offline models, frozen scenarios"
        />
        <MetricCard
          accent="blue"
          icon="spark"
          value={liveConformance.length}
          label="Live extraction conformance reports"
          note={liveConformance.length === 0 ? "No live report on disk" : "Gemini extracted models"}
        />
        <MetricCard
          accent="teal"
          icon="swap"
          value={mutations.length}
          label="Mutation reports on disk"
          note={`${mutations.filter((entry) => entry.extracted).length} live · ${mutations.filter((entry) => !entry.extracted).length} synthetic`}
        />
        <MetricCard
          accent="amber"
          icon="pulse"
          value={status === null ? "—" : `${status.budget.used}/${status.budget.limit}`}
          label="Gemini generation requests used"
          note={status === null ? "Reading budget…" : `${status.budget.remaining} remaining`}
        />
      </div>

      <Card accent="violet">
        <SectionHead
          title="Conformance summary"
          subtitle="Every report keeps its evidence label, denominators and digest."
        />
        {conformance.length === 0 ? (
          <EmptyState title="No conformance reports" icon="check" />
        ) : (
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Evidence</th>
                  <th>Scenarios</th>
                  <th>Step-perfect</th>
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
                  return (
                    <tr key={entry.source}>
                      <td>
                        <code>{entry.source}</code>
                      </td>
                      <td>
                        <SourceBadge extracted={entry.extracted} />
                      </td>
                      <td>{overall.scenarios}</td>
                      <td>
                        {overall.stepPerfect} / {overall.comparedSteps} ({pct(overall.stepPerfect, overall.comparedSteps)})
                      </td>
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
      </Card>

      <Card accent="blue">
        <SectionHead
          title="Mutation laboratory summary"
          subtitle="Synthetic reference detection and live-model detection are reported separately and never conflated."
        />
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
                  <SourceBadge extracted={entry.extracted} />
                  <span className="note">
                    missed {entry.report.totals.missed} · inconclusive {entry.report.totals.inconclusive}
                  </span>
                </div>
                <p className="usage-line">
                  {entry.label} · <code>{entry.source}</code> · report digest{" "}
                  <code>{entry.report.reportDigest.slice(0, 12)}…</code>
                </p>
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
            The recovered shopping model is a live Gemini extraction preserved offline from request #12; its conformance
            and mutation results are reported alongside the synthetic reference reports.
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
          {status !== null && status.budget.limit > 0 && (
            <div className="budget-block">
              <div className="budget-head">
                <span>
                  <strong>
                    {status.budget.used} / {status.budget.limit}
                  </strong>{" "}
                  generation requests used · {status.budget.remaining} remaining
                </span>
                <Badge tone={status.geminiKeyConfigured ? "live" : "warn"} icon={status.geminiKeyConfigured ? "spark" : "alert"}>
                  {status.geminiKeyConfigured ? "Gemini key configured" : "Gemini key missing"}
                </Badge>
              </div>
              <ProgressBar
                numerator={status.budget.used}
                denominator={status.budget.limit}
                label={`${status.budget.used} of ${status.budget.limit} generation requests used`}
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
                },
                conformance: conformance.map((entry) => ({
                  source: entry.source,
                  kind: entry.kind,
                  extracted: entry.extracted,
                  report: entry.report,
                })),
                mutations: mutations.map((entry) => ({
                  source: entry.source,
                  kind: entry.kind,
                  extracted: entry.extracted,
                  label: entry.label,
                  report: entry.report,
                })),
                budget: status?.budget ?? null,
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
