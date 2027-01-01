import { useEffect, useState } from "react";
import type { LibraryResponse } from "../../lib/types";
import { downloadJson, pct } from "../../lib/client";
import { Badge, Button, Card, EmptyState, LoadingState, ProgressBar, SectionHead, SourceBadge } from "../ui";

const TIERS = ["recording", "heldout", "unseen", "boundary"];

export function VerificationView({ library }: { library: LibraryResponse | null }) {
  const reports = library?.reports.conformance ?? [];
  const [source, setSource] = useState("");

  useEffect(() => {
    if (source === "" && reports.length > 0) setSource(reports[0]?.source ?? "");
  }, [reports, source]);

  if (library === null) {
    return <LoadingState label="Reading committed conformance reports." title="Loading verification reports" />;
  }
  if (reports.length === 0) {
    return (
      <EmptyState title="No conformance reports available" icon="check">
        Verification reports appear here once a model has been scored against frozen scenarios.
      </EmptyState>
    );
  }

  const entry = reports.find((report) => report.source === source) ?? reports[0];
  const report = entry?.report;

  return (
    <div className="stack">
      <Card accent="amber">
        <div className="control-row spread">
          <div className="control-row tight">
            <label htmlFor="report-select" className="field">
              Report
            </label>
            <select id="report-select" value={entry?.source ?? ""} onChange={(event) => setSource(event.target.value)}>
              {reports.map((item) => (
                <option key={item.source} value={item.source}>
                  {item.source}
                </option>
              ))}
            </select>
            {entry !== undefined && <SourceBadge extracted={entry.extracted} />}
          </div>
          {entry !== undefined && (
            <Button
              variant="secondary"
              icon="download"
              onClick={() => downloadJson(entry.source.split("/").pop() ?? "conformance.json", entry.report)}
            >
              Export report
            </Button>
          )}
        </div>
        {entry !== undefined && (
          <p className="note">
            {entry.label}. Report digest <code>{entry.report.reportDigest}</code> · compiled digest{" "}
            <code>{entry.report.compiledDigest}</code> · source model digest <code>{entry.report.sourceModelDigest}</code>.
          </p>
        )}
      </Card>

      {entry !== undefined && report !== undefined && (
        <>
          <Card accent="teal">
            <SectionHead
              title={`Metrics by tier (${report.app})`}
              subtitle="Numerators and denominators are explicit; no metric is shown without its evidence label."
            />
            <div className="overall-strip">
              <div>
                <span className="eyebrow">Overall step-perfect</span>
                <strong>
                  {report.overall.stepPerfect} / {report.overall.comparedSteps} ({pct(report.overall.stepPerfect, report.overall.comparedSteps)})
                </strong>
              </div>
              <ProgressBar
                numerator={report.overall.stepPerfect}
                denominator={report.overall.comparedSteps}
                label={`${pct(report.overall.stepPerfect, report.overall.comparedSteps)} of compared steps are step-perfect`}
              />
              <div className="overall-chips">
                <Badge tone="info">{report.overall.scenarios} scenarios</Badge>
                <Badge tone="neutral">{report.overall.steps} steps</Badge>
                <Badge tone="accent">{report.overall.comparedSteps} compared</Badge>
              </div>
            </div>
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>Tier</th>
                    <th>Scenarios</th>
                    <th>Steps</th>
                    <th>Screen matched</th>
                    <th>Message matched</th>
                    <th>Values matched</th>
                    <th>Step-perfect</th>
                    <th>Step-perfect scenarios</th>
                  </tr>
                </thead>
                <tbody>
                  {TIERS.map((tier) => {
                    const metrics = report.tiers[tier];
                    if (metrics === undefined) return null;
                    return (
                      <tr key={tier}>
                        <td>
                          <strong>{tier}</strong>
                        </td>
                        <td>{metrics.scenarios}</td>
                        <td>{metrics.steps}</td>
                        <td>
                          {metrics.screenMatched} / {metrics.comparedSteps} ({pct(metrics.screenMatched, metrics.comparedSteps)})
                        </td>
                        <td>
                          {metrics.messageMatched} / {metrics.messageCompared} ({pct(metrics.messageMatched, metrics.messageCompared)})
                        </td>
                        <td>
                          {metrics.valuesMatched} / {metrics.valuesChecked} ({pct(metrics.valuesMatched, metrics.valuesChecked)})
                        </td>
                        <td>
                          {metrics.stepPerfect} / {metrics.comparedSteps} ({pct(metrics.stepPerfect, metrics.comparedSteps)})
                        </td>
                        <td>
                          {metrics.stepPerfectScenarios} / {metrics.scenarios} ({pct(metrics.stepPerfectScenarios, metrics.scenarios)})
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="total-row">
                    <td>
                      <strong>Overall</strong>
                    </td>
                    <td>{report.overall.scenarios}</td>
                    <td>{report.overall.steps}</td>
                    <td>
                      {report.overall.screenMatched} / {report.overall.comparedSteps} ({pct(report.overall.screenMatched, report.overall.comparedSteps)})
                    </td>
                    <td>
                      {report.overall.messageMatched} / {report.overall.messageCompared} ({pct(report.overall.messageMatched, report.overall.messageCompared)})
                    </td>
                    <td>
                      {report.overall.valuesMatched} / {report.overall.valuesChecked} ({pct(report.overall.valuesMatched, report.overall.valuesChecked)})
                    </td>
                    <td>
                      {report.overall.stepPerfect} / {report.overall.comparedSteps} ({pct(report.overall.stepPerfect, report.overall.comparedSteps)})
                    </td>
                    <td>
                      {report.overall.stepPerfectScenarios} / {report.overall.scenarios} ({pct(report.overall.stepPerfectScenarios, report.overall.scenarios)})
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <h3>Ledger</h3>
            <div className="ledger-grid">
              <div className="ledger-col confirmed">
                <strong>Confirmed ({report.ledger.confirmed.length})</strong>
                <ul>
                  {report.ledger.confirmed.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="ledger-col refuted">
                <strong>Refuted ({report.ledger.refuted.length})</strong>
                <ul>
                  {report.ledger.refuted.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="ledger-col unexplored">
                <strong>Unexplored ({report.ledger.unexplored.length})</strong>
                <ul>
                  {report.ledger.unexplored.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="ledger-col unsupported">
                <strong>Unsupported ({report.ledger.unsupported.length})</strong>
                <ul>
                  {report.ledger.unsupported.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Card>

          <Card accent="blue">
            <SectionHead
              title={`Refutations (${report.refutations.length})`}
              subtitle="Every disagreement between prediction and observation is kept."
            />
            {report.refutations.length === 0 ? (
              <EmptyState title="No refutations recorded for this model" icon="check">
                The ledger still reports unexplored and unsupported behaviour.
              </EmptyState>
            ) : (
              <div className="table-scroll">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th>Step</th>
                      <th>Field</th>
                      <th>Expected (observed)</th>
                      <th>Actual (predicted)</th>
                      <th>Transition</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.refutations.map((refutation, index) => (
                      <tr key={index}>
                        <td>
                          <code>{refutation.scenarioId}</code>
                        </td>
                        <td>{refutation.stepIndex}</td>
                        <td>{refutation.field}</td>
                        <td>
                          <code>{JSON.stringify(refutation.expected)}</code>
                        </td>
                        <td>
                          <code>{JSON.stringify(refutation.actual)}</code>
                        </td>
                        <td>{refutation.transitionId === null ? "—" : <code>{refutation.transitionId}</code>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
