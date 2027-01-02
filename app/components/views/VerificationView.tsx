import { useEffect, useState } from "react";
import type { CurrentVerificationEvidence, FreshVerificationResponse, LibraryResponse, ModelEntry } from "../../lib/types";
import { downloadJson, pct } from "../../lib/client";
import { acceptedBenchmarkSummary } from "../../lib/evidence";
import { accuracyLine, conformanceSummary } from "../../lib/metrics";
import { Badge, Button, Card, EmptyState, EvidenceCaveatNote, LoadingState, ProgressBar, SectionHead, SourceBadge, UnsupportedState } from "../ui";
import { Icon } from "../Icon";

const TIERS = ["recording", "heldout", "unseen", "boundary"];

function VerificationAvailability({ library }: { library: LibraryResponse }) {
  const models = library.models;
  if (models.length === 0) return null;
  const reportApps = new Set(library.reports.conformance.map((entry) => entry.report.app));
  return (
    <Card accent="blue">
      <SectionHead
        title="Model verification availability"
        subtitle="Ad-hoc simulator comparison against frozen lab oracle scenarios is available for the two EL-02 lab applications. Models with a committed conformance report show that evidence; other models remain unsupported until independent scenario evidence is provided."
      />
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th>Model</th>
              <th>Provenance</th>
              <th>Verification</th>
            </tr>
          </thead>
          <tbody>
            {models.map((model) => {
              const supported = model.app === "shopping" || model.app === "booking";
              const hasReport = model.app !== null && reportApps.has(model.app);
              return (
                <tr key={model.id}>
                  <td>{model.name}</td>
                  <td>
                    <SourceBadge extracted={model.extracted} kind={model.sourceKind} />
                  </td>
                  <td>
                    {supported ? (
                      <Badge tone="ok">Frozen oracle scenarios available</Badge>
                    ) : hasReport ? (
                      <Badge tone="ok">Committed conformance report available — see the evidence below</Badge>
                    ) : (
                      <Badge tone="warn">Unsupported verification — no scenario evidence</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function AcceptedBenchmarkCard({ accepted }: { accepted: CurrentVerificationEvidence }) {
  const report = accepted.report;
  if (report === undefined || report === null || typeof report !== "object") return null;
  const summary = acceptedBenchmarkSummary(report, accepted.evaluation);
  return (
    <Card accent="teal">
      <SectionHead
        title="Accepted benchmark — tip-calculator"
        subtitle="EL-03-R09 verification of the unchanged R08 Gemini model. Current accepted evidence, kept separate from the historical reports selector below."
      />
      <p className="result-head">
        <Badge tone="ok" icon="check">
          Current accepted evidence — R09
        </Badge>
        <span className="note">
          {accepted.freshMatchesAccepted === true
            ? `Fresh offline EL-QA-04 re-run reproduces the accepted report digest (${accepted.freshSource ?? "fresh re-run"}).`
            : accepted.freshMatchesAccepted === false
              ? "Warning: the fresh EL-QA-04 re-run digest differs from the accepted report digest."
              : "A fresh offline re-run record is not present next to the accepted report."}
        </span>
      </p>
      <div className="accuracy-grid">
        <div className="accuracy-card accent-violet">
          <span className="eyebrow">Scenarios</span>
          <strong>
            {summary.stepPerfectScenarios} / {summary.scenarios} scenarios
          </strong>
          <span className="note">Scenarios whose compared steps are all step-perfect</span>
        </div>
        <div className="accuracy-card accent-amber">
          <span className="eyebrow">Authored steps</span>
          <strong>
            {summary.stepPerfect} / {summary.steps} authored steps
          </strong>
          <span className="note">Step-perfect steps ÷ all authored steps</span>
        </div>
        <div className="accuracy-card accent-teal">
          <span className="eyebrow">Declared value comparisons</span>
          <strong>
            {summary.valuesMatched} / {summary.valuesChecked} comparisons
          </strong>
          <span className="note">Only the comparison fields declared in the frozen scenarios</span>
        </div>
        <div className="accuracy-card accent-blue">
          <span className="eyebrow">Representative derived examples</span>
          <strong>
            {summary.representative.matched} / {summary.representative.total} matches
          </strong>
          <span className="note">Against frozen scenario states; not-applicable nulls are skipped</span>
        </div>
      </div>
      <div className="overall-chips">
        <Badge tone="ok">{summary.confirmedIds.length} confirmed transitions</Badge>
        <Badge tone="err">{summary.refutedIds.length} refuted</Badge>
        <Badge tone="warn">{summary.unexploredIds.length} unexplored — not confirmed</Badge>
        <Badge tone="neutral">{summary.unsupportedIds.length} unsupported</Badge>
      </div>
      {summary.unexploredIds.length > 0 && (
        <p className="note">
          Unexplored behaviour (not confirmed):{" "}
          {summary.unexploredIds.map((id, index) => (
            <span key={id}>
              {index > 0 ? " · " : ""}
              <code>{id}</code>
            </span>
          ))}
        </p>
      )}
      <p className="note">
        Declared comparisons cover only the fields declared by the frozen scenarios; they are not proof of complete
        application equivalence. Verification version <code>{summary.verificationVersion ?? "—"}</code> · report digest{" "}
        <code>{summary.reportDigest ?? "—"}</code>.
      </p>
    </Card>
  );
}


function GenericVerificationPanel({ library }: { library: LibraryResponse }) {
  const models = library.models;
  const evidenceSummaries = library.verificationEvidence ?? [];
  const [modelId, setModelId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FreshVerificationResponse | null>(null);
  const [failure, setFailure] = useState<{ message: string; issues: Array<{ path: string; message: string }> } | null>(null);

  useEffect(() => {
    if (modelId !== "") return;
    const preferred =
      models.find((model) => evidenceSummaries.some((entry) => entry.modelId === model.id)) ??
      models.find((model) => model.app !== "shopping" && model.app !== "booking") ??
      models[0];
    if (preferred !== undefined) setModelId(preferred.id);
  }, [models, evidenceSummaries, modelId]);

  const model: ModelEntry | undefined = models.find((entry) => entry.id === modelId);
  const storedEvidence = evidenceSummaries.find((entry) => entry.modelId === modelId);

  async function runVerification(body: Record<string, unknown>): Promise<void> {
    setBusy(true);
    setFailure(null);
    setResult(null);
    try {
      const response = await fetch("/api/verify/scenarios", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as FreshVerificationResponse;
      if (payload.ok) setResult(payload);
      else setFailure({ message: payload.message ?? payload.error, issues: payload.issues ?? [] });
    } catch (error) {
      setFailure({ message: error instanceof Error ? error.message : "Verification request failed", issues: [] });
    } finally {
      setBusy(false);
    }
  }

  async function importAndVerify(): Promise<void> {
    if (file === null) {
      setFailure({ message: "Choose a scenario evidence JSON bundle first.", issues: [] });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch (error) {
      setFailure({ message: `The evidence file is not valid JSON: ${error instanceof Error ? error.message : "parse error"}`, issues: [] });
      return;
    }
    await runVerification({ modelId, bundle: parsed });
  }

  const unsupportedModel = model !== undefined && !model.compiles;

  return (
    <Card accent="violet">
      <SectionHead
        title="Generic scenario verification"
        subtitle="Verify any registered model with independently supplied, declarative scenario evidence."
      />
      <p className="note">
        Scenario evidence bundles declare a profile (action aliases or identifiers, screen states, value comparisons),
        validated scenario steps and expected states. Verification runs fresh in this session from the registered model
        and its compiled digest; it is separate from the committed historical reports above and no application-specific
        runtime code is involved.
      </p>
      <div className="control-row">
        <label htmlFor="verify-model-select" className="field">
          Model to verify
        </label>
        <select
          id="verify-model-select"
          value={modelId}
          onChange={(event) => {
            setModelId(event.target.value);
            setResult(null);
            setFailure(null);
          }}
        >
          {models.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        {model !== undefined && <SourceBadge extracted={model.extracted} kind={model.sourceKind} />}
      </div>
      {unsupportedModel && model !== undefined && (
        <UnsupportedState title="Unsupported verification — this model does not compile">
          <ul className="diagnostics">
            {model.diagnostics.map((diagnostic, index) => (
              <li key={index}>
                <code>{diagnostic.path}</code>: {diagnostic.message}
              </li>
            ))}
          </ul>
        </UnsupportedState>
      )}
      {!unsupportedModel && storedEvidence !== undefined && (
        <div className="stack-tight">
          <p className="note">
            Stored scenario evidence: {storedEvidence.scenarioCount} scenario{storedEvidence.scenarioCount === 1 ? "" : "s"} · profile{" "}
            <code>{storedEvidence.profileId}</code> · imported {storedEvidence.savedAt}
          </p>
          <div className="button-row">
            <Button variant="primary" icon="check" onClick={() => void runVerification({ modelId, useStoredEvidence: true })} disabled={busy}>
              {busy ? "Verifying…" : "Run fresh verification"}
            </Button>
          </div>
        </div>
      )}
      {!unsupportedModel && (
        <div className="control-row">
          <label htmlFor="verify-evidence-file" className="field">
            Scenario evidence bundle (JSON)
          </label>
          <input
            id="verify-evidence-file"
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setFailure(null);
            }}
          />
          <Button variant="secondary" icon="upload" onClick={() => void importAndVerify()} disabled={busy}>
            {busy ? "Verifying…" : "Import scenario evidence and verify"}
          </Button>
        </div>
      )}
      {busy && <LoadingState label="Validating the evidence bundle, persisting it in the gitignored evidence store and running the generic engine." title="Running fresh verification" />}
      {failure !== null && (
        <div className="state-panel error" role="alert">
          <span className="state-icon" aria-hidden="true">
            <Icon name="alert" size={20} />
          </span>
          <div>
            <strong>Verification rejected</strong>
            <p className="note">{failure.message}</p>
            {failure.issues.length > 0 && (
              <ul className="diagnostics">
                {failure.issues.map((issue, index) => (
                  <li key={index}>
                    <code>{issue.path}</code>: {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {result === null && failure === null && !busy && storedEvidence === undefined && !unsupportedModel && (
        <EmptyState title="No scenario evidence for this model yet" icon="info">
          Import a declarative evidence bundle (profile, scenarios and expected states) to run a fresh executable
          verification. Nothing is inferred or substituted from other applications.
        </EmptyState>
      )}
      {result !== null && result.ok && (
        <div className="stack-tight">
          <p className="result-head">
            <Badge tone="live" icon="check">
              Fresh executable verification
            </Badge>
            <span className="note">Executed {result.executedAt} — not a committed historical report.</span>
          </p>
          <p className="note">
            Model <code>{result.modelId}</code> · provenance: <SourceBadge extracted={result.model.extracted} kind={result.model.sourceKind} /> · compiled digest{" "}
            <code>{result.model.compiledDigest ?? "—"}</code> · evidence profile <code>{result.evidence.profileId}</code> · evidence digest{" "}
            <code>{result.evidence.bundleDigest}</code>
          </p>
          {(() => {
            const summary = conformanceSummary(result.report.overall);
            return (
              <div className="accuracy-grid">
                <div className="accuracy-card accent-violet">
                  <span className="eyebrow">{summary.fullScenarioAccuracy.label}</span>
                  <strong>{accuracyLine(summary.fullScenarioAccuracy)}</strong>
                  <ProgressBar numerator={summary.fullScenarioAccuracy.numerator} denominator={summary.fullScenarioAccuracy.denominator} label={`Full-scenario accuracy ${accuracyLine(summary.fullScenarioAccuracy)}`} />
                  <span className="note">{summary.fullScenarioAccuracy.definition}</span>
                </div>
                <div className="accuracy-card accent-amber">
                  <span className="eyebrow">{summary.allAuthoredStepAccuracy.label}</span>
                  <strong>{accuracyLine(summary.allAuthoredStepAccuracy)}</strong>
                  <ProgressBar numerator={summary.allAuthoredStepAccuracy.numerator} denominator={summary.allAuthoredStepAccuracy.denominator} label={`All-authored-step accuracy ${accuracyLine(summary.allAuthoredStepAccuracy)}`} />
                  <span className="note">{summary.allAuthoredStepAccuracy.definition}</span>
                </div>
                <div className="accuracy-card accent-teal">
                  <span className="eyebrow">{summary.comparedStepAccuracy.label}</span>
                  <strong>{accuracyLine(summary.comparedStepAccuracy)}</strong>
                  <ProgressBar numerator={summary.comparedStepAccuracy.numerator} denominator={summary.comparedStepAccuracy.denominator} label={`Compared-step accuracy ${accuracyLine(summary.comparedStepAccuracy)}`} />
                  <span className="note">{summary.comparedStepAccuracy.definition}</span>
                </div>
                <div className="accuracy-card accent-blue">
                  <span className="eyebrow">{summary.comparisonCoverage.label}</span>
                  <strong>{accuracyLine(summary.comparisonCoverage)}</strong>
                  <ProgressBar numerator={summary.comparisonCoverage.numerator} denominator={summary.comparisonCoverage.denominator} label={`Comparison coverage ${accuracyLine(summary.comparisonCoverage)}`} />
                  <span className="note">{summary.comparisonCoverage.definition}</span>
                </div>
              </div>
            );
          })()}
          <div className="overall-chips">
            <Badge tone="info">{result.report.overall.scenarios} scenarios</Badge>
            <Badge tone="neutral">{result.report.overall.steps} steps</Badge>
            <Badge tone="accent">{result.report.overall.comparedSteps} compared</Badge>
            <Badge tone="warn">{result.report.overall.steps - result.report.overall.comparedSteps} not compared</Badge>
            <Badge tone="ok">{result.report.ledger.confirmed.length} confirmed</Badge>
            <Badge tone="err">{result.report.ledger.refuted.length} refuted</Badge>
            <Badge tone="neutral">{result.report.ledger.unexplored.length} unexplored</Badge>
            <Badge tone="warn">{result.report.ledger.unsupported.length} unsupported</Badge>
          </div>
          <div className="table-scroll metric-table">
            <table className="data">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Scenarios</th>
                  <th>Steps</th>
                  <th>Compared</th>
                  <th>Step perfect</th>
                  <th>Screen matched</th>
                  <th>Message matched</th>
                  <th>Values matched</th>
                  <th>Non-answers</th>
                </tr>
              </thead>
              <tbody>
                {TIERS.map((tier) => {
                  const metrics = result.report.tiers[tier];
                  if (metrics === undefined) return null;
                  return (
                    <tr key={tier}>
                      <td><strong>{tier}</strong></td>
                      <td>{metrics.scenarios}</td>
                      <td>{metrics.steps}</td>
                      <td>{metrics.comparedSteps}</td>
                      <td>{metrics.stepPerfect}</td>
                      <td>{metrics.screenMatched} / {metrics.comparedSteps}</td>
                      <td>{metrics.messageMatched} / {metrics.messageCompared}</td>
                      <td>{metrics.valuesMatched} / {metrics.valuesChecked}</td>
                      <td>{Object.keys(metrics.nonAnswers).length === 0 ? "—" : Object.entries(metrics.nonAnswers).map(([outcome, count]) => `${outcome}: ${count}`).join(", ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="usage-line">
            Report digest <code>{result.report.reportDigest}</code> · alignment resolved {result.report.alignment.resolved} · missing{" "}
            {result.report.alignment.missing.length} · ambiguous {result.report.alignment.ambiguous.length} · refutations{" "}
            {result.report.refutations.length}
          </p>
          <div className="button-row">
            <Button variant="secondary" icon="download" onClick={() => downloadJson(`${result.modelId}.fresh-verification.json`, result)}>
              Export fresh verification
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function VerificationView({ library }: { library: LibraryResponse | null }) {
  const reports = library?.reports.conformance ?? [];
  const [source, setSource] = useState("");

  useEffect(() => {
    if (source === "" && reports.length > 0) setSource(reports[0]?.source ?? "");
  }, [reports, source]);

  if (library === null) {
    return <LoadingState label="Reading committed conformance reports." title="Loading verification reports" />;
  }
  const accepted = library.currentEvidence?.acceptedVerification ?? null;
  if (reports.length === 0) {
    return (
      <div className="stack">
        {accepted !== null && <AcceptedBenchmarkCard accepted={accepted} />}
        <EmptyState title="No conformance reports available" icon="check">
          Verification reports appear here once a model has been scored against frozen scenarios.
        </EmptyState>
        <VerificationAvailability library={library} />
        <GenericVerificationPanel library={library} />
      </div>
    );
  }

  const entry = reports.find((report) => report.source === source) ?? reports[0];
  const report = entry?.report;

  return (
    <div className="stack">
      {accepted !== null && <AcceptedBenchmarkCard accepted={accepted} />}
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
            {entry !== undefined && <SourceBadge extracted={entry.extracted} kind={entry.kind} />}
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
          <p className="result-head">
            <Badge tone="warn" icon="alert">
              Historical evidence — committed report on disk
            </Badge>
            <span className="note">
              Preserved artifact; not re-executed in this session and not mixed with the accepted benchmark above.
            </span>
          </p>
        )}
        {entry !== undefined && (
          <p className="note">
            {entry.label}. Report digest <code>{entry.report.reportDigest}</code> · compiled digest{" "}
            <code>{entry.report.compiledDigest}</code> · source model digest <code>{entry.report.sourceModelDigest}</code>.
          </p>
        )}
        <EvidenceCaveatNote caveat={entry?.evidenceCaveat} />
      </Card>

      {entry !== undefined && report !== undefined && (
        <>
          <Card accent="teal">
            <SectionHead
              title={`Metrics by tier (${report.app})`}
              subtitle="Full-scenario accuracy, all-authored-step accuracy, compared-step accuracy and comparison coverage are reported separately with their own denominators."
            />
            <div className="accuracy-grid">
              {(() => {
                const summary = conformanceSummary(report.overall);
                return (
                  <>
                    <div className="accuracy-card accent-violet">
                      <span className="eyebrow">{summary.fullScenarioAccuracy.label}</span>
                      <strong>{accuracyLine(summary.fullScenarioAccuracy)}</strong>
                      <ProgressBar
                        numerator={summary.fullScenarioAccuracy.numerator}
                        denominator={summary.fullScenarioAccuracy.denominator}
                        label={`Full-scenario accuracy ${accuracyLine(summary.fullScenarioAccuracy)}`}
                      />
                      <span className="note">{summary.fullScenarioAccuracy.definition}</span>
                    </div>
                    <div className="accuracy-card accent-amber">
                      <span className="eyebrow">{summary.allAuthoredStepAccuracy.label}</span>
                      <strong>{accuracyLine(summary.allAuthoredStepAccuracy)}</strong>
                      <ProgressBar
                        numerator={summary.allAuthoredStepAccuracy.numerator}
                        denominator={summary.allAuthoredStepAccuracy.denominator}
                        label={`All-authored-step accuracy ${accuracyLine(summary.allAuthoredStepAccuracy)}`}
                      />
                      <span className="note">{summary.allAuthoredStepAccuracy.definition}</span>
                    </div>
                    <div className="accuracy-card accent-teal">
                      <span className="eyebrow">{summary.comparedStepAccuracy.label}</span>
                      <strong>{accuracyLine(summary.comparedStepAccuracy)}</strong>
                      <ProgressBar
                        numerator={summary.comparedStepAccuracy.numerator}
                        denominator={summary.comparedStepAccuracy.denominator}
                        label={`Compared-step accuracy ${accuracyLine(summary.comparedStepAccuracy)}`}
                      />
                      <span className="note">{summary.comparedStepAccuracy.definition}</span>
                    </div>
                    <div className="accuracy-card accent-blue">
                      <span className="eyebrow">{summary.comparisonCoverage.label}</span>
                      <strong>{accuracyLine(summary.comparisonCoverage)}</strong>
                      <ProgressBar
                        numerator={summary.comparisonCoverage.numerator}
                        denominator={summary.comparisonCoverage.denominator}
                        label={`Comparison coverage ${accuracyLine(summary.comparisonCoverage)}`}
                      />
                      <span className="note">{summary.comparisonCoverage.definition}</span>
                    </div>
                  </>
                );
              })()}
            </div>
            <div className="overall-chips">
              <Badge tone="info">{report.overall.scenarios} scenarios</Badge>
              <Badge tone="neutral">{report.overall.steps} steps</Badge>
              <Badge tone="accent">{report.overall.comparedSteps} compared</Badge>
              <Badge tone="warn">{report.overall.steps - report.overall.comparedSteps} not compared</Badge>
            </div>
            <div className="table-scroll metric-table">
              <table className="data">
                <thead>
                  <tr>
                    <th>Tier</th>
                    <th>Scenarios</th>
                    <th>Steps</th>
                    <th>Coverage</th>
                    <th>All-authored-step accuracy</th>
                    <th>Compared-step accuracy</th>
                    <th>Full-scenario accuracy</th>
                    <th>Screen matched</th>
                    <th>Message matched</th>
                    <th>Values matched</th>
                  </tr>
                </thead>
                <tbody>
                  {TIERS.map((tier) => {
                    const metrics = report.tiers[tier];
                    if (metrics === undefined) return null;
                    const tierSummary = conformanceSummary(metrics);
                    return (
                      <tr key={tier}>
                        <td>
                          <strong>{tier}</strong>
                        </td>
                        <td>{metrics.scenarios}</td>
                        <td>{metrics.steps}</td>
                        <td>{accuracyLine(tierSummary.comparisonCoverage)}</td>
                        <td>{accuracyLine(tierSummary.allAuthoredStepAccuracy)}</td>
                        <td>{accuracyLine(tierSummary.comparedStepAccuracy)}</td>
                        <td>{accuracyLine(tierSummary.fullScenarioAccuracy)}</td>
                        <td>
                          {metrics.screenMatched} / {metrics.comparedSteps} ({pct(metrics.screenMatched, metrics.comparedSteps)})
                        </td>
                        <td>
                          {metrics.messageMatched} / {metrics.messageCompared} ({pct(metrics.messageMatched, metrics.messageCompared)})
                        </td>
                        <td>
                          {metrics.valuesMatched} / {metrics.valuesChecked} ({pct(metrics.valuesMatched, metrics.valuesChecked)})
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
                    <td>{accuracyLine(conformanceSummary(report.overall).comparisonCoverage)}</td>
                    <td>{accuracyLine(conformanceSummary(report.overall).allAuthoredStepAccuracy)}</td>
                    <td>{accuracyLine(conformanceSummary(report.overall).comparedStepAccuracy)}</td>
                    <td>{accuracyLine(conformanceSummary(report.overall).fullScenarioAccuracy)}</td>
                    <td>
                      {report.overall.screenMatched} / {report.overall.comparedSteps} ({pct(report.overall.screenMatched, report.overall.comparedSteps)})
                    </td>
                    <td>
                      {report.overall.messageMatched} / {report.overall.messageCompared} ({pct(report.overall.messageMatched, report.overall.messageCompared)})
                    </td>
                    <td>
                      {report.overall.valuesMatched} / {report.overall.valuesChecked} ({pct(report.overall.valuesMatched, report.overall.valuesChecked)})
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
      <VerificationAvailability library={library} />
      <GenericVerificationPanel library={library} />
    </div>
  );
}
