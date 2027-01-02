import { useEffect, useRef, useState } from "react";
import type { ImportResponse, LibraryResponse, ModelShape, RegistryState } from "../../lib/types";
import { downloadJson } from "../../lib/client";
import { provenanceSentence } from "../../lib/provenance";
import { GraphView } from "../GraphView";
import { Icon } from "../Icon";
import { ModelSelect } from "../ModelSelect";
import { Badge, Button, Card, EmptyState, EvidenceCaveatNote, LoadingState, SectionHead, SourceBadge, UnsupportedState } from "../ui";

const VIEWS: Array<[string, string]> = [
  ["graph", "Graph"],
  ["screens", "Screens"],
  ["actions", "Actions"],
  ["variables", "Variables & calculations"],
  ["transitions", "Transitions & evidence"],
  ["json", "Raw JSON"],
];

function isModelShape(value: unknown): value is ModelShape {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record["screens"]) &&
    Array.isArray(record["actions"]) &&
    Array.isArray(record["variables"]) &&
    Array.isArray(record["derived"]) &&
    Array.isArray(record["transitions"]) &&
    Array.isArray(record["unsupported"]) &&
    typeof record["initialScreen"] === "string" &&
    typeof record["source"] === "object" &&
    record["source"] !== null &&
    typeof record["meta"] === "object" &&
    record["meta"] !== null
  );
}

function ModelImportPanel({
  registry,
  onImported,
  onRefreshLibrary,
}: {
  registry?: RegistryState;
  onImported: (id: string) => void;
  onRefreshLibrary?: () => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ tone: "ok" | "warn" | "err"; message: string; diagnostics: Array<{ path: string; message: string }> } | null>(null);

  async function submit(): Promise<void> {
    if (file === null) {
      setOutcome({ tone: "err", message: "Choose a behavioral model JSON file first.", diagnostics: [] });
      return;
    }
    setBusy(true);
    setOutcome(null);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch (error) {
        setOutcome({ tone: "err", message: `The file is not valid JSON: ${error instanceof Error ? error.message : "parse error"}`, diagnostics: [] });
        return;
      }
      const response = await fetch("/api/models/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: parsed, importedFrom: file.name }),
      });
      const payload = (await response.json()) as ImportResponse;
      if (payload.ok && payload.status === "registered") {
        setOutcome({ tone: "ok", message: `Registered as ${payload.id ?? "new model"}. It is available now in Behavior Explorer and Simulator.`, diagnostics: [] });
        if (payload.id !== undefined) onImported(payload.id);
        await onRefreshLibrary?.();
      } else if (payload.ok && payload.status === "duplicate") {
        setOutcome({ tone: "warn", message: `Already registered as ${payload.existingId ?? payload.id ?? "an existing model"}; no duplicate was created.`, diagnostics: [] });
        await onRefreshLibrary?.();
      } else if (payload.status === "invalid-model") {
        setOutcome({ tone: "err", message: payload.message ?? "The model failed validation and was not registered.", diagnostics: payload.diagnostics ?? [] });
      } else {
        setOutcome({ tone: "err", message: payload.message ?? `Import failed (${payload.status}).`, diagnostics: [] });
      }
    } catch (error) {
      setOutcome({ tone: "err", message: error instanceof Error ? error.message : "Import request failed", diagnostics: [] });
    } finally {
      setBusy(false);
    }
  }

  const invalidEntries = registry?.invalid ?? [];
  return (
    <Card accent="blue">
      <SectionHead
        title="Import a behavioral model (offline)"
        subtitle="Register a valid BehavioralModel JSON file without changing application code."
      />
      <p className="note">
        Imported models are labelled as offline imports — not Gemini extraction results — and stored in the gitignored
        runtime store{registry !== undefined ? <> (<code>{registry.storeDir}</code>)</> : null}. They appear immediately
        in Behavior Explorer and Simulator. The import is rejected with diagnostics if the model fails validation or
        compilation, and an identical compiled model is never registered twice.
      </p>
      <div className="control-row">
        <input
          ref={input}
          id="model-import-file"
          type="file"
          accept=".json,application/json"
          aria-label="Behavioral model JSON file"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setOutcome(null);
          }}
        />
        <Button variant="primary" icon="upload" onClick={() => void submit()} disabled={busy}>
          {busy ? "Importing…" : "Import model JSON"}
        </Button>
      </div>
      {busy && <LoadingState label="Validating, compiling and storing the imported model." title="Importing model" />}
      {outcome !== null && (
        <div className={outcome.tone === "err" ? "state-panel error" : outcome.tone === "warn" ? "state-panel warn" : "state-panel empty"} role={outcome.tone === "err" ? "alert" : "status"}>
          <span className="state-icon" aria-hidden="true">
            <Icon name={outcome.tone === "ok" ? "check" : "alert"} size={20} />
          </span>
          <div>
            <strong>{outcome.tone === "ok" ? "Model registered" : outcome.tone === "warn" ? "Duplicate registration" : "Import rejected"}</strong>
            <p className="note">{outcome.message}</p>
            {outcome.diagnostics.length > 0 && (
              <ul className="diagnostics">
                {outcome.diagnostics.map((diagnostic, index) => (
                  <li key={index}>
                    <code>{diagnostic.path}</code>: {diagnostic.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {(invalidEntries.length > 0 || (registry?.manifestError ?? null) !== null) && (
        <div className="state-panel warn" role="note">
          <span className="state-icon" aria-hidden="true">
            <Icon name="alert" size={20} />
          </span>
          <div>
            <strong>Invalid registry entries</strong>
            {registry?.manifestError != null && <p className="note">{registry.manifestError}</p>}
            {invalidEntries.length > 0 && (
              <ul className="diagnostics">
                {invalidEntries.map((entry) => (
                  <li key={`${entry.origin}-${entry.id}`}>
                    <code>{entry.id}</code> ({entry.name}): {entry.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export function ExplorerView({
  library,
  onRefreshLibrary,
}: {
  library: LibraryResponse | null;
  onRefreshLibrary?: () => void | Promise<void>;
}) {
  const models = library?.models ?? [];
  const [modelId, setModelId] = useState("");
  const [view, setView] = useState("graph");
  const [selectedScreen, setSelectedScreen] = useState<string | null>(null);
  const [transitionFilter, setTransitionFilter] = useState("");

  useEffect(() => {
    if (modelId === "" && models.length > 0) setModelId(models[0]?.id ?? "");
  }, [models, modelId]);

  if (library === null) {
    return <LoadingState label="Reading models, digests and compile diagnostics." title="Loading model library" />;
  }
  const importPanel = (
    <ModelImportPanel registry={library.registry} onImported={setModelId} onRefreshLibrary={onRefreshLibrary} />
  );
  if (models.length === 0) {
    return (
      <div className="stack">
        {importPanel}
        <EmptyState title="No behavioral models in the library" icon="graph">
          Committed and imported models appear here once they are registered on disk.
        </EmptyState>
      </div>
    );
  }

  const model = models.find((entry) => entry.id === modelId);
  if (model === undefined) {
    return (
      <div className="stack">
        {importPanel}
        <EmptyState title="Select a model to inspect" icon="search" />
      </div>
    );
  }
  const shape = model.model;
  if (!model.compiles || !isModelShape(shape)) {
    return (
      <div className="stack">
        {importPanel}
        <Card accent="blue">
          <ModelSelect models={models} value={modelId} id="model-select" onChange={(value) => { setModelId(value); setSelectedScreen(null); }} />
          <UnsupportedState title="This model did not compile and cannot be explored or simulated">
            <ul className="diagnostics">
              {model.diagnostics.map((diagnostic, index) => (
                <li key={index}>
                  <code>{diagnostic.path}</code>: {diagnostic.message}
                </li>
              ))}
            </ul>
          </UnsupportedState>
        </Card>
      </div>
    );
  }
  const filteredTransitions = shape.transitions.filter((transition) => {
    if (selectedScreen !== null && transition.from !== selectedScreen && transition.to !== selectedScreen) return false;
    if (transitionFilter.trim() !== "") {
      const needle = transitionFilter.trim().toLowerCase();
      const haystack = `${transition.id} ${transition.actionId} ${transition.message?.text ?? ""} ${transition.guards.join(" ")}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  return (
    <div className="stack">
      {importPanel}
      <Card accent="blue">
        <div className="control-row spread">
          <ModelSelect
            models={models}
            value={modelId}
            id="model-select"
            onChange={(value) => {
              setModelId(value);
              setSelectedScreen(null);
            }}
          />
          <Button variant="secondary" icon="download" onClick={() => downloadJson(`${model.id}.model.json`, shape)}>
            Export model JSON
          </Button>
        </div>
        {!model.compiles ? (
          <UnsupportedState title="This model did not compile and cannot be simulated">
            <ul className="diagnostics">
              {model.diagnostics.map((diagnostic, index) => (
                <li key={index}>
                  <code>{diagnostic.path}</code>: {diagnostic.message}
                </li>
              ))}
            </ul>
          </UnsupportedState>
        ) : (
          <p className="usage-line">
            {model.label} · model id <code>{model.modelId ?? "—"}</code> · compiled digest{" "}
            <code>{model.compiledDigest ?? "—"}</code> · source recordings{" "}
            {shape.source.recordings.map((recording) => `${recording.recordingId} (${(recording.durationMs / 1000).toFixed(1)}s)`).join(", ") || "none"}
          </p>
        )}
        <p className="note">
          Extracted at {shape.meta.extractedAt} · Gemini model <code>{shape.meta.geminiModel}</code> · prompt version{" "}
          <code>{shape.meta.promptVersion}</code>. {provenanceSentence(model.sourceKind)}
        </p>
        <EvidenceCaveatNote caveat={model.evidenceCaveat} />
        <div className="subtabs" role="tablist" aria-label="Model inspection views">
          {VIEWS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? "subtab active" : "subtab"}
              onClick={() => setView(id ?? "")}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>

      {view === "graph" && (
        <Card accent="violet">
          <SectionHead title="Interactive state-transition graph" subtitle="Screens, transitions and evidence at a glance." />
          <GraphView model={shape} selected={selectedScreen} onSelect={setSelectedScreen} />
        </Card>
      )}

      {view === "screens" && (
        <Card>
          <SectionHead title={`Screens (${shape.screens.length})`} />
          <div className="card-grid">
            {shape.screens.map((screen) => (
              <div key={screen.id} className={screen.id === shape.initialScreen ? "mini-card initial" : "mini-card"}>
                <strong>{screen.title}</strong> <Badge tone="neutral">{screen.kind}</Badge>
                {screen.id === shape.initialScreen && (
                  <Badge tone="ok" icon="check">
                    initial
                  </Badge>
                )}
                <p className="note">
                  id <code>{screen.id}</code> · elements {screen.elements.length}
                </p>
                {screen.elements.length > 0 && <pre className="json small">{JSON.stringify(screen.elements, null, 2)}</pre>}
              </div>
            ))}
          </div>
        </Card>
      )}

      {view === "actions" && (
        <Card>
          <SectionHead title={`Actions (${shape.actions.length})`} />
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Kind</th>
                  <th>Screen</th>
                  <th>Id</th>
                </tr>
              </thead>
              <tbody>
                {shape.actions.map((action) => (
                  <tr key={action.id}>
                    <td>{action.label}</td>
                    <td>{action.kind}</td>
                    <td>{shape.screens.find((screen) => screen.id === action.screenId)?.title ?? action.screenId}</td>
                    <td>
                      <code>{action.id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {view === "variables" && (
        <Card>
          <SectionHead title="Variables and derived calculations" />
          <div className="grid">
            <div>
              <h3>Variables ({shape.variables.length})</h3>
              <div className="table-scroll">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Initial</th>
                      <th>Domain</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shape.variables.map((variable) => (
                      <tr key={variable.name}>
                        <td>
                          <code>{variable.name}</code>
                        </td>
                        <td>{variable.type}</td>
                        <td>{String(variable.initial)}</td>
                        <td>
                          <code>{variable.domain === undefined ? "—" : JSON.stringify(variable.domain)}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <h3>Derived calculations ({shape.derived.length})</h3>
              <div className="table-scroll">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Expression</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shape.derived.map((derived) => (
                      <tr key={derived.name}>
                        <td>
                          <code>{derived.name}</code>
                        </td>
                        <td>
                          <code>{derived.expr}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          {shape.unsupported.length > 0 ? (
            <>
              <h3>Unsupported behaviour ({shape.unsupported.length})</h3>
              <UnsupportedState title="Behaviour reported as unsupported by the extraction">
                <pre className="json small">{JSON.stringify(shape.unsupported, null, 2)}</pre>
              </UnsupportedState>
            </>
          ) : (
            <p className="note">No unsupported behaviour was recorded for this model.</p>
          )}
        </Card>
      )}

      {view === "transitions" && (
        <Card>
          <SectionHead
            title={`Transitions (${filteredTransitions.length} of ${shape.transitions.length})`}
            subtitle="Every transition keeps its guards, effects, message and evidence timestamp."
          />
          <div className="control-row">
            <input
              type="text"
              placeholder="Filter by id, action, guard or message…"
              value={transitionFilter}
              onChange={(event) => setTransitionFilter(event.target.value)}
              aria-label="Filter transitions"
            />
            {selectedScreen !== null && (
              <Button variant="secondary" onClick={() => setSelectedScreen(null)}>
                Clear screen filter
              </Button>
            )}
          </div>
          {filteredTransitions.length === 0 ? (
            <EmptyState title="No transitions match the current filter" icon="search">
              Adjust or clear the filter to see the recorded transitions.
            </EmptyState>
          ) : (
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>Transition</th>
                    <th>From → To</th>
                    <th>Action</th>
                    <th>Guards</th>
                    <th>Effects</th>
                    <th>Message</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransitions.map((transition) => (
                    <tr key={transition.id}>
                      <td>
                        <code>{transition.id}</code>
                      </td>
                      <td>
                        {shape.screens.find((screen) => screen.id === transition.from)?.title ?? transition.from} →{" "}
                        {shape.screens.find((screen) => screen.id === transition.to)?.title ?? transition.to}
                      </td>
                      <td>{shape.actions.find((action) => action.id === transition.actionId)?.label ?? transition.actionId}</td>
                      <td>
                        {transition.guards.length === 0 ? "—" : transition.guards.map((guard, index) => <code key={index}>{guard}</code>)}
                      </td>
                      <td>{transition.effects.length === 0 ? "—" : <code>{JSON.stringify(transition.effects)}</code>}</td>
                      <td>{transition.message === null ? "—" : `${transition.message.kind}: ${transition.message.text}`}</td>
                      <td>
                        {transition.evidence === undefined || transition.evidence === null ? (
                          "—"
                        ) : (
                          <span className="note">
                            {transition.evidence.recordingId} @ {(transition.evidence.tStartMs / 1000).toFixed(2)}s–
                            {(transition.evidence.tEndMs / 1000).toFixed(2)}s
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {view === "json" && (
        <Card>
          <SectionHead title="Raw behavioral model" />
          <pre className="json">{JSON.stringify(shape, null, 2)}</pre>
        </Card>
      )}

      <p className="note">
        <SourceBadge extracted={model.extracted} kind={model.sourceKind} /> — evidence label for the selected model.
      </p>
    </div>
  );
}
