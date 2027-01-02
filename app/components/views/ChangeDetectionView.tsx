import { useEffect, useState } from "react";
import type { LibraryResponse, MutationReport } from "../../lib/types";
import { downloadJson, pct } from "../../lib/client";
import { mutationReportSummary } from "../../lib/evidence";
import { Badge, Button, Card, EmptyState, ErrorState, EvidenceCaveatNote, LoadingState, MetricCard, SectionHead, SourceBadge, WarningNote } from "../ui";

export function ChangeDetectionView({ library }: { library: LibraryResponse | null }) {
  const entries = library?.reports.mutations ?? [];
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [fresh, setFresh] = useState<MutationReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  useEffect(() => {
    if (source === "" && entries.length > 0) setSource(entries[0]?.source ?? "");
  }, [entries, source]);

  const entry = entries.find((item) => item.source === source) ?? entries[0];
  const report: MutationReport | null = entry === undefined ? null : entry.runnable && fresh !== null ? fresh : entry.report;

  useEffect(() => {
    if (entry?.runnable === true) {
      setSelected(entry.report.results.map((result) => result.id));
    } else {
      setSelected([]);
    }
    setFresh(null);
    setDetailId(null);
    setError(null);
  }, [entry]);

  async function runSelected(): Promise<void> {
    setRunning(true);
    setError(null);
    setFresh(null);
    try {
      const response = await fetch("/api/mutations/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: selected }),
      });
      const payload = (await response.json()) as { ok: boolean; report?: MutationReport; error?: string; stderr?: string };
      if (payload.ok && payload.report !== undefined) setFresh(payload.report);
      else setError(payload.stderr ?? payload.error ?? "Mutation run failed");
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Mutation run failed");
    } finally {
      setRunning(false);
    }
  }

  if (library === null) {
    return <LoadingState label="Reading committed mutation reports." title="Loading change detection" />;
  }
  if (entries.length === 0 || entry === undefined || report === null) {
    return (
      <EmptyState title="No mutation report available" icon="swap">
        Mutation reports appear here after the laboratory runs one-line application mutants against a model.
      </EmptyState>
    );
  }

  const detail = report.results.find((result) => result.id === detailId) ?? null;
  const freshMutations = library.currentEvidence?.freshMutations ?? [];
  const anyRunnable = entries.some((item) => item.runnable);

  return (
    <div className="stack">
      {freshMutations.length > 0 && (
        <Card accent="teal">
          <SectionHead
            title="Fresh mutation evidence — current candidate"
            subtitle="EL-QA-04 re-runs displayed separately from the historical reports selector below. Missed mutations are never presented as detected."
          />
          <div className="stack-tight">
            {freshMutations.map((item) => {
              const summary = mutationReportSummary(item.report);
              return (
                <div key={item.source} className="report-row">
                  <div className="report-head">
                    <strong>
                      {summary.detected} / {summary.mutations} detected ({summary.score})
                    </strong>
                    <SourceBadge extracted={item.extracted} kind={item.kind} />
                    <Badge tone="info" icon="check">
                      Fresh evidence — not the historical report
                    </Badge>
                    <span className="note">
                      missed {summary.missed} · inconclusive {summary.inconclusive} · invalid {summary.invalid}
                    </span>
                  </div>
                  <p className="usage-line">
                    {item.label} · <code>{item.source}</code> · report digest <code>{item.report.reportDigest}</code>
                  </p>
                  <div className="overall-chips">
                    {summary.results.map((result) => (
                      <Badge
                        key={result.id}
                        tone={result.detected ? "ok" : result.status === "missed" ? "err" : result.status === "inconclusive" ? "warn" : "neutral"}
                      >
                        {result.id} {result.status}
                      </Badge>
                    ))}
                  </div>
                  {summary.missedIds.length > 0 && (
                    <p className="note">Missed (not detected): {summary.missedIds.join(", ")}.</p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      <Card accent="violet">
        <div className="control-row spread">
          <div className="control-row tight">
            <label htmlFor="mutation-report-select" className="field">
              Mutation report
            </label>
            <select id="mutation-report-select" value={entry.source} onChange={(event) => setSource(event.target.value)}>
              {entries.map((item) => (
                <option key={item.source} value={item.source}>
                  {item.report.totals.detected}/{item.report.totals.mutations} detected — {item.label}
                </option>
              ))}
            </select>
            <SourceBadge extracted={entry.extracted} kind={entry.kind} />
          </div>
          {entry.runnable ? (
            <Badge tone="info" icon="play">
              Executable verification — runnable in this session
            </Badge>
          ) : (
            <Badge tone="warn" icon="info">
              Historical evidence — committed report, read only
            </Badge>
          )}
        </div>
        <p className="note">
          {entry.label}. Each mutant is a one-line change applied to a temporary copy of a live demo application, served
          and driven through Playwright. A mutant counts as detected only when the model agrees with the original app and
          disagrees with the mutated app.
        </p>
        <WarningNote title="Historical evidence vs executable verification">
          {entry.runnable
            ? `The committed ${entry.report.totals.detected}/${entry.report.totals.mutations} result is historical evidence. Clicking Run selected executes the mutants now and replaces the table with a fresh run from this session.`
            : anyRunnable
              ? "This report is committed historical evidence recorded when the laboratory ran; it cannot be re-executed here. Select the synthetic reference suite to execute mutants in this session, or compare a model against the frozen oracle in Simulator."
              : "Mutation execution is disabled in public mode. Committed mutation reports remain available as read-only historical evidence."}
        </WarningNote>
        <EvidenceCaveatNote caveat={entry.evidenceCaveat} />
        <div className="card-grid">
          <MetricCard
            accent="teal"
            icon="check"
            value={`${report.totals.detected} / ${report.totals.mutations}`}
            label="Mutants detected"
            note={`missed ${report.totals.missed} · inconclusive ${report.totals.inconclusive} · invalid ${report.totals.invalid ?? 0}`}
          />
          <MetricCard
            accent="blue"
            icon="pulse"
            value={pct(report.totals.detected, report.totals.mutations)}
            label="Detection rate"
            note={`denominator: ${report.totals.mutations} mutants (all mutations; missed, inconclusive and invalid count as not detected)`}
          />
          <MetricCard
            accent="amber"
            icon="swap"
            value={report.results.length}
            label="Results in this report"
            note={entry.runnable && fresh !== null ? "Fresh run — executable verification in this session" : "Historical evidence — committed report on disk"}
          />
        </div>
        <p className="usage-line">
          Report digest <code>{report.reportDigest}</code> · generated by <code>{report.generatedBy ?? "—"}</code>
        </p>
        {entry.runnable ? (
          <>
            <p className="note">
              Executable verification: running the selected mutants copies the demo apps, applies the mutations and
              compares live traces against the synthetic reference model.
            </p>
            <div className="button-row">
              <Button variant="secondary" onClick={() => setSelected(entry.report.results.map((result) => result.id))}>
                Select all
              </Button>
              <Button variant="secondary" onClick={() => setSelected([])}>
                Clear selection
              </Button>
              <Button variant="primary" icon="play" onClick={() => void runSelected()} disabled={running || selected.length === 0}>
                {running ? `Running ${selected.length} mutant${selected.length === 1 ? "" : "s"}…` : `Run selected (${selected.length})`}
              </Button>
              {fresh !== null && (
                <Button variant="secondary" icon="download" onClick={() => downloadJson("mutations-run.json", fresh)}>
                  Export run report
                </Button>
              )}
            </div>
            {running && (
              <p className="progress-line" role="status">
                <span className="spinner" aria-hidden="true" /> Copying the demo apps, applying mutations and comparing live
                traces against the model. This can take up to a minute.
              </p>
            )}
            {error !== null && <ErrorState title="Mutation run failed" message={error} />}
          </>
        ) : (
          <p className="note">
            {anyRunnable
              ? "Read-only historical evidence: fresh mutant runs in this session apply to the synthetic reference demo suite. Select it above to execute mutants, or use Simulator to compare a model with the frozen oracle."
              : "Mutation execution is disabled in this mode. Committed reports remain read-only historical evidence."}
          </p>
        )}
      </Card>

      <Card accent="blue">
        <SectionHead title={`Mutants (${report.results.length})`} subtitle="Inspect every mutant to see its probes and model agreement." />
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                {entry.runnable && <th>Run</th>}
                <th>Id</th>
                <th>App</th>
                <th>Category</th>
                <th>Mutation</th>
                <th>Status</th>
                <th>Model agreement</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {report.results.map((result) => (
                <tr key={result.id}>
                  {entry.runnable && (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${result.id}`}
                        checked={selected.includes(result.id)}
                        onChange={(event) =>
                          setSelected((previous) =>
                            event.target.checked ? [...previous, result.id] : previous.filter((id) => id !== result.id),
                          )
                        }
                      />
                    </td>
                  )}
                  <td>
                    <code>{result.id}</code>
                  </td>
                  <td>{result.app}</td>
                  <td>{result.category}</td>
                  <td>{result.title}</td>
                  <td>
                    <Badge tone={result.detected ? "ok" : result.status === "inconclusive" ? "warn" : "err"}>{result.status}</Badge>
                  </td>
                  <td>
                    {result.modelAgreement.agrees ? "agrees" : "disagrees"} · aligned {String(result.modelAgreement.aligned)} · step-perfect{" "}
                    {String(result.modelAgreement.stepPerfect)} · refutations {result.modelAgreement.refutations}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setDetailId(detailId === result.id ? null : result.id)}
                    >
                      {detailId === result.id ? "hide" : "inspect"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {detail !== null && (
          <div className="detail-card">
            <h3>
              {detail.id} — {detail.title}
            </h3>
            <p className="note">
              File <code>{detail.file}</code> · probes {detail.probes.join(", ")} · live mutant failures {detail.liveMutantFailures}
            </p>
            <p className="usage-line">
              original digest <code>{detail.originalDigest}</code> · mutation digest <code>{detail.mutationDigest}</code> ·
              single-occurrence {String(detail.singleOccurrenceCheck)} · observable on probes{" "}
              {String(detail.mutantObservableOnProbes)}
            </p>
            <pre className="json small">{JSON.stringify(detail.modelAgreement, null, 2)}</pre>
          </div>
        )}
      </Card>
    </div>
  );
}
