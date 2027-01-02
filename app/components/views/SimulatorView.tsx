import { useEffect, useState } from "react";
import type { ComparisonResponse, LibraryResponse, SimulationResponse } from "../../lib/types";
import { provenanceSentence } from "../../lib/provenance";
import { ModelSelect } from "../ModelSelect";
import { Badge, Button, Card, EmptyState, ErrorState, EvidenceCaveatNote, LoadingState, SectionHead, SourceBadge, UnsupportedState } from "../ui";

function parseValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric) && /^-?\d+(\.\d+)?$/.test(trimmed)) return numeric;
  return trimmed;
}

export function SimulatorView({ library }: { library: LibraryResponse | null }) {
  const models = library?.models ?? [];
  const [modelId, setModelId] = useState("");
  const [steps, setSteps] = useState<Array<{ actionId: string; value?: string | number | boolean }>>([]);
  const [pendingValue, setPendingValue] = useState("");
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [scenarioApp, setScenarioApp] = useState("shopping");
  const [scenarioTier, setScenarioTier] = useState("recording");
  const [scenarioId, setScenarioId] = useState("");
  const [comparison, setComparison] = useState<ComparisonResponse | null>(null);
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    if (models.length > 0 && !models.some((entry) => entry.id === modelId)) setModelId(models[0]?.id ?? "");
  }, [models, modelId]);
  const model = models.find((entry) => entry.id === modelId);
  const scenarioIds = library?.scenarios[scenarioApp]?.[scenarioTier] ?? [];
  useEffect(() => {
    if (scenarioIds.length > 0 && !scenarioIds.includes(scenarioId)) setScenarioId(scenarioIds[0] ?? "");
  }, [scenarioIds, scenarioId]);

  function resetModelState(nextModelId: string): void {
    setModelId(nextModelId);
    setSteps([]);
    setPendingValue("");
    setSimulation(null);
    setRunError(null);
    setComparison(null);
    setComparing(false);
  }

  async function runSimulation(): Promise<void> {
    if (running) return;
    setRunning(true);
    setRunError(null);
    setSimulation(null);
    try {
      const response = await fetch("/api/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ modelId, steps }),
      });
      const payload = (await response.json()) as SimulationResponse;
      setSimulation(payload);
      if (!payload.ok) setRunError(payload.message ?? payload.error ?? "Simulation failed");
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Simulation request failed");
    } finally {
      setRunning(false);
    }
  }

  async function runComparison(): Promise<void> {
    if (comparing) return;
    setComparing(true);
    setComparison(null);
    try {
      const response = await fetch("/api/scenario", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ modelId, tier: scenarioTier, scenarioId }),
      });
      setComparison((await response.json()) as ComparisonResponse);
    } catch (error) {
      setComparison({ ok: false, message: error instanceof Error ? error.message : "Comparison request failed" });
    } finally {
      setComparing(false);
    }
  }

  const scenarioAvailable = model !== undefined && (model.app === "shopping" || model.app === "booking");

  if (library === null) {
    return <LoadingState label="Reading models and the frozen scenario catalog." title="Loading simulator" />;
  }

  return (
    <div className="stack">
      <Card accent="teal">
        <SectionHead title="Execute &amp; simulate" subtitle="Deterministic, offline execution of a compiled behavioral model." />
        <div className="control-row">
          <ModelSelect
            models={models}
            value={modelId}
            onChange={(value) => resetModelState(value)}
            id="sim-model-select"
          />
        </div>
        <EvidenceCaveatNote caveat={model?.evidenceCaveat} />
        {model === undefined ? (
          <EmptyState title="No model selected" icon="play">
            Pick a behavioral model to build an action script.
          </EmptyState>
        ) : !model.compiles ? (
          <ErrorState title="This model did not compile." message={model.diagnostics.map((diagnostic) => `${diagnostic.path}: ${diagnostic.message}`).join(" · ")} />
        ) : (
          <div className="grid">
            <div>
              <h3>Action palette</h3>
              <div className="row">
                <label className="field" htmlFor="pending-value">
                  Value for the next action (optional; text, number or boolean)
                </label>
                <input
                  id="pending-value"
                  type="text"
                  value={pendingValue}
                  onChange={(event) => setPendingValue(event.target.value)}
                  placeholder="e.g. 3 or hugo@example.com"
                />
              </div>
              <div className="palette">
                {model.model.actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className="action-btn"
                    title={`${action.id} on ${action.screenId}`}
                    onClick={() => {
                      const value = pendingValue.trim() === "" ? undefined : parseValue(pendingValue);
                      setSteps((previous) => [...previous, { actionId: action.id, ...(value === undefined ? {} : { value }) }]);
                      setPendingValue("");
                    }}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <h3>Action script ({steps.length} step{steps.length === 1 ? "" : "s"})</h3>
              {steps.length === 0 && <p className="note">No steps yet. Click an action to append it.</p>}
              {steps.length > 0 && (
                <ol className="script-list">
                  {steps.map((step, index) => (
                    <li key={index}>
                      <span>
                        {model.model.actions.find((action) => action.id === step.actionId)?.label ?? step.actionId}
                        {step.value !== undefined && (
                          <>
                            {" "}
                            = <code>{String(step.value)}</code>
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setSteps((previous) => previous.filter((_, stepIndex) => stepIndex !== index))}
                      >
                        remove
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="button-row">
                <Button variant="primary" icon="play" onClick={() => void runSimulation()} disabled={running || steps.length === 0}>
                  {running ? "Simulating…" : "Run simulation"}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSteps([]);
                    setSimulation(null);
                    setRunError(null);
                  }}
                >
                  Clear script
                </Button>
              </div>
              {running && (
                <p className="progress-line" role="status">
                  <span className="spinner" aria-hidden="true" /> Executing the compiled model offline.
                </p>
              )}
              {runError !== null && <ErrorState title="Simulation failed" message={runError} />}
            </div>
          </div>
        )}
      </Card>

      {simulation !== null && simulation.ok && simulation.result !== undefined && model !== undefined && (
        <Card accent="violet">
          <SectionHead title="Predicted trace" subtitle="Every step is reproduced from the compiled model with no network." />
          <p className="usage-line">
            outcome <code>{simulation.result.outcome}</code> · model digest <code>{simulation.result.compiledDigest}</code> · script digest{" "}
            <code>{simulation.result.scriptDigest}</code> · trace digest <code>{simulation.result.traceDigest}</code>
          </p>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Action</th>
                  <th>Outcome</th>
                  <th>Screen</th>
                  <th>Message</th>
                  <th>Derived values</th>
                </tr>
              </thead>
              <tbody>
                {simulation.result.steps.map((step) => (
                  <tr key={step.index}>
                    <td>{step.index}</td>
                    <td>{model.model.actions.find((action) => action.id === step.actionId)?.label ?? step.actionId}</td>
                    <td>
                      <Badge tone={step.outcome === "ok" ? "ok" : "warn"}>{step.outcome}</Badge>
                    </td>
                    <td>
                      {model.model.screens.find((screen) => screen.id === step.fromScreen)?.title ?? step.fromScreen} →{" "}
                      {model.model.screens.find((screen) => screen.id === step.toScreen)?.title ?? step.toScreen}
                    </td>
                    <td>{step.message ?? <span className="note">no message</span>}</td>
                    <td>
                      {Object.keys(step.derived).length === 0 ? (
                        "—"
                      ) : (
                        <code className="derived-code">
                          {Object.entries(step.derived)
                            .filter(([, value]) => typeof value === "number" || typeof value === "string" || typeof value === "boolean")
                            .slice(0, 6)
                            .map(([name, value]) => `${name}=${String(value)}`)
                            .join(" · ")}
                        </code>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Final state</h3>
          <p className="usage-line">
            screen <code>{simulation.result.finalState.screen}</code> · persisted message{" "}
            <code>{simulation.result.finalState.message ?? "none"}</code>
          </p>
          <pre className="json">{JSON.stringify(simulation.result.finalState, null, 2)}</pre>
        </Card>
      )}

      <Card accent="amber">
        <SectionHead
          title="Side-by-side predicted vs observed"
          subtitle="The simulator predicts; the frozen oracle observes."
        />
        {!scenarioAvailable && model !== undefined && (
          <UnsupportedState title="Unsupported verification — no independent scenario evidence for this model">
            Frozen scenarios exist only for the two EL-02 lab applications (shopping and booking). This model has no
            oracle scenarios or imported scenario evidence yet; its trace can still be simulated and inspected above.
          </UnsupportedState>
        )}
        {scenarioAvailable && model !== undefined && (
          <>
            <p className="note">
              Run the chosen frozen scenario against the selected model. The simulator provides the prediction and the
              frozen oracle (captured from the real demo app) provides the observation. {provenanceSentence(model.sourceKind)}
            </p>
            <div className="control-row">
              <label htmlFor="scenario-app" className="field">
                Demonstration app
              </label>
              <select
                id="scenario-app"
                value={scenarioApp}
                onChange={(event) => {
                  setScenarioApp(event.target.value);
                  setComparison(null);
                }}
              >
                <option value="shopping">shopping</option>
                <option value="booking">booking</option>
              </select>
              <label htmlFor="scenario-tier" className="field">
                Tier
              </label>
              <select
                id="scenario-tier"
                value={scenarioTier}
                onChange={(event) => {
                  setScenarioTier(event.target.value);
                  setComparison(null);
                }}
              >
                {["recording", "heldout", "unseen", "boundary"].map((tier) => (
                  <option key={tier} value={tier}>
                    {tier}
                  </option>
                ))}
              </select>
              <label htmlFor="scenario-id" className="field">
                Scenario
              </label>
              <select
                id="scenario-id"
                value={scenarioId}
                onChange={(event) => {
                  setScenarioId(event.target.value);
                  setComparison(null);
                }}
              >
                {scenarioIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
              <Button variant="primary" icon="swap" onClick={() => void runComparison()} disabled={comparing || scenarioId === ""}>
                {comparing ? "Comparing…" : "Compare with frozen oracle"}
              </Button>
            </div>
            {comparing && <LoadingState label="Simulating the model and aligning it with the frozen oracle observation." title="Comparing" />}
            {comparison !== null && !comparison.ok && (
              <ErrorState title="Comparison failed" message={comparison.message ?? comparison.error ?? "Unknown error"} />
            )}
            {comparison !== null && comparison.ok && comparison.comparison !== undefined && (
              <>
                <p className="usage-line">
                  Scenario <code>{comparison.comparison.scenarioId}</code> · compiled digest <code>{comparison.comparison.compiledDigest}</code> · aligned actions{" "}
                  {comparison.comparison.alignment.resolved} · missing {comparison.comparison.alignment.missing.length} · ambiguous{" "}
                  {comparison.comparison.alignment.ambiguous.length}
                </p>
                <div className="table-scroll">
                  <table className="data compare-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Scenario step</th>
                        <th>Predicted (simulator)</th>
                        <th>Observed (frozen oracle)</th>
                        <th>Match</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.comparison.steps.map((step) => (
                        <tr key={step.index}>
                          <td>{step.index}</td>
                          <td>{step.stepKey ?? "—"}</td>
                          <td>
                            <div>
                              <span className="col-label">screen</span> {step.predictedScreen ?? "—"}
                            </div>
                            <div>
                              <span className="col-label">message</span> {step.predictedMessage ?? <span className="note">none</span>}
                            </div>
                            {Object.keys(step.predictedDerived).length > 0 && (
                              <div className="note">
                                <code className="derived-code">
                                  {Object.entries(step.predictedDerived)
                                    .filter(([, value]) => typeof value === "number" || typeof value === "string" || typeof value === "boolean")
                                    .slice(0, 4)
                                    .map(([name, value]) => `${name}=${String(value)}`)
                                    .join(" · ")}
                                </code>
                              </div>
                            )}
                          </td>
                          <td>
                            {step.observedStep === null ? (
                              <span className="note">not recorded</span>
                            ) : (
                              <>
                                <div>
                                  <span className="col-label">screen</span> {step.observedStep.screen ?? step.observedStep.step ?? "—"}
                                </div>
                                <div>
                                  <span className="col-label">message</span> {step.observedStep.message?.text ?? <span className="note">none</span>}
                                </div>
                                {step.observedStep.summary !== undefined && (
                                  <div className="note">
                                    summary <code>{JSON.stringify(step.observedStep.summary)}</code>
                                  </div>
                                )}
                              </>
                            )}
                          </td>
                          <td>
                            <Badge
                              tone={
                                step.screenMatched === true && step.messageMatched === true
                                  ? "ok"
                                  : step.screenMatched === null && step.messageMatched === null
                                    ? "neutral"
                                    : "err"
                              }
                            >
                              {step.screenMatched === null && step.messageMatched === null
                                ? "not compared"
                                : step.screenMatched === true && step.messageMatched === true
                                  ? "match"
                                  : `screen ${step.screenMatched === true ? "✓" : step.screenMatched === null ? "–" : "✗"} · message ${step.messageMatched === true ? "✓" : step.messageMatched === null ? "–" : "✗"}`}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
        {model !== undefined && (
          <p className="note">
            <SourceBadge extracted={model.extracted} kind={model.sourceKind} />
          </p>
        )}
      </Card>
    </div>
  );
}
