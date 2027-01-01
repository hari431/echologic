"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type UsageEntry = {
  requestId: string;
  purpose: string;
  model: string;
  startedAt: string;
  latencyMs: number;
  attempt: number;
  ok: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  errorCode?: string;
};

type Diagnostic = { severity?: string; code?: string; path: string; message: string; transitionId?: string };

type ExtractResponse = {
  status: string;
  requestId: string;
  code?: string;
  message?: string;
  model?: unknown;
  compiledDigest?: string;
  diagnostics: Diagnostic[];
  repaired?: boolean;
  attempts: number;
  usage: UsageEntry[];
  budget: { limit: number; used: number; remaining: number };
};

type BudgetResponse = {
  budget: { limit: number; used: number; remaining: number };
  usage: UsageEntry[];
  geminiKeyConfigured: boolean;
  model: string;
};

type ModelEntry = {
  id: string;
  name: string;
  app: string | null;
  sourceKind: string;
  extracted: boolean;
  label: string;
  path: string;
  modelId: string | null;
  compiledDigest: string | null;
  compiles: boolean;
  diagnostics: Diagnostic[];
  model: ModelShape;
};

type ModelShape = {
  source: { neutralLabel: string; modelId: string; recordings: Array<{ recordingId: string; durationMs: number }> };
  initialScreen: string;
  screens: Array<{ id: string; title: string; kind: string; elements: unknown[] }>;
  actions: Array<{ id: string; screenId: string; kind: string; label: string }>;
  variables: Array<{ name: string; type: string; initial: unknown; domain?: unknown }>;
  derived: Array<{ name: string; expr: string; unit?: string }>;
  transitions: Array<{
    id: string;
    from: string;
    actionId: string;
    guards: string[];
    to: string;
    effects: unknown[];
    message: { kind: string; text: string } | null;
    messagePersists?: boolean;
    evidence?: { recordingId: string; tStartMs: number; tEndMs: number };
    status?: string;
  }>;
  unsupported: unknown[];
  branchHypotheses: unknown[];
  meta: { extractedAt: string; geminiModel: string; promptVersion: string };
};

type ConformanceReport = {
  app: string;
  modelId: string;
  compiledDigest: string;
  sourceModelDigest: string;
  promptVersion: string;
  tiers: Record<string, TierMetrics>;
  overall: TierMetrics;
  ledger: { confirmed: string[]; refuted: string[]; unexplored: string[]; unsupported: string[] };
  alignment: { resolved: number; ambiguous: unknown[]; missing: unknown[] };
  refutations: Array<{ scenarioId: string; stepIndex: number; transitionId: string | null; field: string; expected: unknown; actual: unknown }>;
  reportDigest: string;
};

type TierMetrics = {
  scenarios: number;
  steps: number;
  comparedSteps: number;
  screenMatched: number;
  messageCompared: number;
  messageMatched: number;
  valuesChecked: number;
  valuesMatched: number;
  stepPerfect: number;
  stepPerfectScenarios: number;
  nonAnswers: Record<string, number>;
};

type LibraryResponse = {
  models: ModelEntry[];
  reports: {
    conformance: Array<{ source: string; kind: string; extracted: boolean; label: string; report: ConformanceReport }>;
    mutations: { source: string; extracted: boolean; label: string; report: MutationReport } | null;
  };
  demoApps: Array<{ id: string; name: string; href: string; note: string }>;
  scenarios: Record<string, Record<string, string[]>>;
};

type MutationResult = {
  id: string;
  app: string;
  category: string;
  title: string;
  file: string;
  probes: string[];
  mutationDigest: string;
  originalDigest: string;
  singleOccurrenceCheck: boolean;
  modelAgreement: { agrees: boolean; aligned: boolean; stepPerfect: boolean; comparedSteps: number; totalSteps: number; refutations: number };
  liveMutantFailures: number;
  mutantObservableOnProbes: boolean;
  detected: boolean;
  status: string;
};

type MutationReport = {
  generatedBy: string;
  methodology: string;
  totals: { mutations: number; detected: number; missed: number; inconclusive: number };
  detectionRate: number;
  results: MutationResult[];
  reportDigest: string;
};

type TraceStep = {
  index: number;
  actionId: string;
  outcome: string;
  transitionId: string | null;
  fromScreen: string;
  toScreen: string;
  message: string | null;
  state: { screen: string; message: string | null };
  values: Record<string, unknown>;
  derived: Record<string, unknown>;
};

type SimulationResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  result?: {
    modelId: string;
    compiledDigest: string;
    scriptDigest: string;
    outcome: string;
    steps: TraceStep[];
    traceDigest: string;
    finalState: { screen: string; message: string | null; values: Record<string, unknown>; derived: Record<string, unknown> };
  };
};

type ComparisonStep = {
  index: number;
  stepKey: string | null;
  actionId: string | null;
  transitionId: string | null;
  outcome: string | null;
  predictedScreen: string | null;
  predictedMessage: string | null;
  predictedDerived: Record<string, unknown>;
  observedStep: { screen?: string; step?: string; message: { text: string } | null; summary?: Record<string, unknown> } | null;
  screenMatched: boolean | null;
  messageMatched: boolean | null;
};

type ComparisonResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  tier?: string;
  comparison?: {
    scenarioId: string;
    compiledDigest: string;
    alignment: { resolved: number; missing: unknown[]; ambiguous: unknown[] };
    steps: ComparisonStep[];
    observed: unknown[];
  };
};

type TabId = "overview" | "record" | "model" | "simulate" | "conformance" | "mutations" | "benchmark" | "demos";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "record", label: "Record & Upload" },
  { id: "model", label: "Reconstructed Model" },
  { id: "simulate", label: "Execute & Simulate" },
  { id: "conformance", label: "Conformance" },
  { id: "mutations", label: "Mutation Laboratory" },
  { id: "benchmark", label: "Benchmark Results" },
  { id: "demos", label: "Demo Applications" },
];

const STATUS_LABELS: Record<string, string> = {
  ok: "Extraction complete",
  "invalid-input": "Upload rejected",
  "budget-exhausted": "Generation budget exhausted",
  "quota-exhausted": "Gemini quota exhausted",
  timeout: "Extraction timed out",
  "invalid-model": "Model failed validation",
  "extraction-failed": "Extraction failed",
  "consent-required": "Consent is required",
  "rate-limited": "Rate limited",
  "key-missing": "Gemini key missing",
};

function sourceBadge(extracted: boolean): { text: string; tone: string } {
  return extracted
    ? { text: "Live Gemini extraction", tone: "live" }
    : { text: "Synthetic reference — not Gemini", tone: "synthetic" };
}

function downloadJson(name: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function probeDurationMs(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const done = (value: number): void => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.onloadedmetadata = () => {
      const seconds = Number.isFinite(video.duration) ? video.duration : 0;
      done(Math.max(1, Math.round(seconds * 1000)));
    };
    video.onerror = () => done(1000);
    video.src = url;
  });
}

function pct(numerator: number, denominator: number): string {
  if (denominator <= 0) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function ModelSelect({
  models,
  value,
  onChange,
  id,
}: {
  models: ModelEntry[];
  value: string;
  onChange: (value: string) => void;
  id: string;
}) {
  return (
    <div className="control-row">
      <label htmlFor={id} className="field">
        Behavioral model
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </select>
      {models.filter((model) => model.id === value).map((model) => {
        const badge = sourceBadge(model.extracted);
        return (
          <span key={model.id} className={`badge ${badge.tone}`}>
            {badge.text}
          </span>
        );
      })}
    </div>
  );
}

function OverviewTab({
  library,
  status,
  onNavigate,
}: {
  library: LibraryResponse | null;
  status: BudgetResponse | null;
  onNavigate: (tab: TabId) => void;
}) {
  const models = library?.models ?? [];
  const conformance = library?.reports.conformance ?? [];
  const mutations = library?.reports.mutations?.report;
  const liveModels = models.filter((model) => model.extracted).length;
  const syntheticModels = models.filter((model) => !model.extracted).length;
  return (
    <div className="stack">
      <section className="hero">
        <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true" className="logo-mark">
          <circle cx="27" cy="27" r="24" fill="none" stroke="currentColor" strokeWidth="2.5" />
          <path d="M14 29c4-10 8-10 12 0s8 10 14 0" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          <circle cx="27" cy="27" r="4" fill="currentColor" />
        </svg>
        <div>
          <h1>EchoLogic</h1>
          <p className="tagline">See how software behaves — reconstructed from a recording, simulated deterministically, verified against the truth.</p>
        </div>
      </section>

      <div className="steps-flow" aria-label="EchoLogic workflow">
        {[
          ["1", "Record", "Authorized recordings of a small app"],
          ["2", "Extract", "Live Gemini produces a global model once"],
          ["3", "Compile", "Deterministic checks, stable digest"],
          ["4", "Simulate", "Interactive trace under action scripts"],
          ["5", "Verify", "Predicted vs observed, tiered ledger"],
          ["6", "Stress", "Mutation laboratory and third-party app"],
        ].map(([step, title, text]) => (
          <div key={step} className="flow-step" onClick={() => onNavigate(step === "1" ? "record" : step === "2" || step === "3" ? "model" : step === "4" ? "simulate" : step === "5" ? "conformance" : "mutations")}>
            <span className="flow-num">{step}</span>
            <strong>{title}</strong>
            <span className="note">{text}</span>
          </div>
        ))}
      </div>

      <div className="card-grid">
        <div className="metric-card">
          <span className="metric-value">{models.length}</span>
          <span className="metric-label">Behavioral models in the library</span>
          <span className="note">{syntheticModels} synthetic reference · {liveModels} live extracted</span>
        </div>
        <div className="metric-card">
          <span className="metric-value">{conformance.reduce((sum, entry) => sum + entry.report.overall.scenarios, 0)}</span>
          <span className="metric-label">Frozen scenarios scored across reports</span>
          <span className="note">Reference models only — labelled offline conformance</span>
        </div>
        <div className="metric-card">
          <span className="metric-value">
            {mutations === undefined ? "—" : `${mutations.totals.detected}/${mutations.totals.mutations}`}
          </span>
          <span className="metric-label">Mutants detected by the synthetic model</span>
          <span className="note">Not a live-Gemini accuracy claim</span>
        </div>
        <div className="metric-card">
          <span className="metric-value">
            {status === null ? "—" : `${status.budget.used}/${status.budget.limit}`}
          </span>
          <span className="metric-label">Live Gemini generation requests used</span>
          <span className="note">
            {status === null
              ? "Reading budget…"
              : `${status.budget.remaining} remaining · key ${status.geminiKeyConfigured ? "configured" : "missing"}`}
          </span>
        </div>
      </div>

      <div className="grid">
        <section className="panel">
          <h2>What this laboratory proves</h2>
          <ul className="check-list">
            <li>One <strong>live Gemini extraction</strong> produces a typed behavioral model — not a scripted mock.</li>
            <li>The compiler enforces strict contracts, expression safety and stable digests.</li>
            <li>The simulator executes action scripts deterministically with no browser and no network.</li>
            <li>The verification harness scores predicted behaviour against frozen ground truth in four tiers.</li>
            <li>The mutation lab confirms the harness catches real regressions in the live demo apps.</li>
          </ul>
        </section>
        <section className="panel">
          <h2>Evidence labels</h2>
          <div className="label-legend">
            <span className="badge live">Live Gemini extraction</span>
            <span className="note">Model came from a real Gemini generation call; accuracy claims apply only to these.</span>
            <span className="badge synthetic">Synthetic reference — not Gemini</span>
            <span className="note">Hand-built offline reference model used to validate the harness and mutation lab.</span>
            <span className="badge warn">Blocked / partial</span>
            <span className="note">Reported when the external API was unavailable; never silently replaced.</span>
          </div>
        </section>
      </div>
    </div>
  );
}

function RecordTab({
  status,
  refreshStatus,
}: {
  status: BudgetResponse | null;
  refreshStatus: () => Promise<void>;
}) {
  const [neutralLabel, setNeutralLabel] = useState("application-a-recording");
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const totalBytes = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files]);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (files.length === 0) {
      setRequestError("Choose at least one webm or mp4 recording.");
      return;
    }
    if (!consent) {
      setRequestError("Confirm you are authorized to record and upload this application.");
      return;
    }
    setBusy(true);
    setRequestError(null);
    setResult(null);
    try {
      const durations = await Promise.all(files.map((file) => probeDurationMs(file)));
      const form = new FormData();
      form.set("neutralLabel", neutralLabel);
      form.set("consent", "true");
      form.set("durations", JSON.stringify(durations));
      for (const file of files) form.append("recordings", file, file.name);
      const response = await fetch("/api/extract", { method: "POST", body: form });
      const payload = (await response.json()) as ExtractResponse;
      setResult(payload);
      void refreshStatus();
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  const tone = result === null ? "" : result.status === "ok" ? "ok" : ["key-missing", "budget-exhausted", "consent-required", "rate-limited"].includes(result.status) ? "warn" : "err";

  return (
    <div className="grid">
      <section className="panel">
        <h2>Record or upload a recording</h2>
        <p className="note">
          One or more authorized recordings (webm or mp4, up to 6 files) of the same small application. Only the videos
          and the neutral label are sent to Gemini. Live extraction is the only source of a Gemini model — cached
          output is never returned.
        </p>
        <form onSubmit={submit}>
          <div className="row">
            <label className="field" htmlFor="label">
              Neutral label (no customer or product names)
            </label>
            <input id="label" type="text" value={neutralLabel} onChange={(event) => setNeutralLabel(event.target.value)} required maxLength={60} />
          </div>
          <div className="row">
            <label className="field" htmlFor="files">
              Recordings (webm or mp4, up to 6 files, 100 MB each)
            </label>
            <input
              id="files"
              ref={fileInput}
              type="file"
              accept="video/webm,video/mp4"
              multiple
              onChange={(event) => setFiles(Array.from(event.target.files ?? []).slice(0, 6))}
            />
            {files.length > 0 && (
              <p className="note">
                {files.length} file{files.length === 1 ? "" : "s"}, {(totalBytes / (1024 * 1024)).toFixed(1)} MB total
              </p>
            )}
          </div>
          <div className="row checkline">
            <input id="consent" type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <label htmlFor="consent">
              I am authorized to record this application, and the recording contains no personal or confidential data. I
              understand the free Gemini tier may use prompts to improve Google products.
            </label>
          </div>
          <button className="primary" type="submit" disabled={busy}>
            {busy ? "Extracting with Gemini…" : "Upload and extract"}
          </button>
          {requestError !== null && <p className="badge err">{requestError}</p>}
          {busy && (
            <p className="progress-line" role="status">
              <span className="spinner" aria-hidden="true" /> Sending recording(s) to Gemini and validating the returned
              model. This can take up to 90 seconds.
            </p>
          )}
        </form>

        <h2 className="section-gap">Budget and usage</h2>
        <p className="usage-line">
          Generation request budget: {status?.budget.used ?? "?"} / {status?.budget.limit ?? "?"} used
          {status !== null && ` (${status.budget.remaining} remaining)`}. Gemini key configured on server:{" "}
          {status === null ? "…" : status.geminiKeyConfigured ? "yes" : "no"}.
        </p>
        <p className="note">
          Empty state: no extraction yet. Loading state: upload shows progress. Failure state: the exact upstream error
          code and diagnostics are shown below. Quota exhaustion is reported as a blocker, never simulated.
        </p>
      </section>

      <section className="panel">
        <h2>Extraction and compile inspection</h2>
        {result === null && (
          <div className="empty-state">
            <p className="note">No extraction in this tab yet. The response, diagnostics, usage and compiled digest appear here.</p>
          </div>
        )}
        {result !== null && (
          <>
            <p>
              <span className={`badge ${tone}`}>{STATUS_LABELS[result.status] ?? result.status}</span>{" "}
              {result.code !== undefined && <code>{result.code}</code>}
            </p>
            {result.message !== undefined && <p className="note">{result.message}</p>}
            <p className="usage-line">
              Request {result.requestId.slice(0, 8)} · attempts {result.attempts} · repaired {String(result.repaired ?? false)}
              {result.compiledDigest !== undefined && (
                <>
                  {" "}
                  · compiled digest <code>{result.compiledDigest}</code>
                </>
              )}
            </p>
            <h3>Diagnostics</h3>
            {result.diagnostics.length === 0 ? (
              <p className="note">No diagnostics.</p>
            ) : (
              <ul className="diagnostics">
                {result.diagnostics.map((diagnostic, index) => (
                  <li key={index}>
                    <strong>{diagnostic.severity ?? "error"}</strong> <code>{diagnostic.code ?? "DIAGNOSTIC"}</code> at{" "}
                    <code>{diagnostic.path}</code>: {diagnostic.message}
                  </li>
                ))}
              </ul>
            )}
            <h3>Usage</h3>
            {(result.usage.length > 0 ? result.usage : status?.usage ?? []).length === 0 ? (
              <p className="note">No generation requests recorded.</p>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>Purpose</th>
                    <th>Attempt</th>
                    <th>Latency</th>
                    <th>Tokens</th>
                    <th>OK</th>
                  </tr>
                </thead>
                <tbody>
                  {(result.usage.length > 0 ? result.usage : status?.usage ?? []).map((entry, index) => (
                    <tr key={index}>
                      <td>{entry.purpose}</td>
                      <td>{entry.attempt}</td>
                      <td>{(entry.latencyMs / 1000).toFixed(1)} s</td>
                      <td>{entry.totalTokens ?? "—"}</td>
                      <td>{entry.ok ? "yes" : entry.errorCode ?? "no"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h3>Returned behavioral model</h3>
            {result.model === undefined ? (
              <p className="note">No model was returned. The upstream failure is reported above.</p>
            ) : (
              <>
                <button className="secondary" type="button" onClick={() => downloadJson("echologic-extracted-model.json", result.model)}>
                  Export model JSON
                </button>
                <pre className="json">{JSON.stringify(result.model, null, 2)}</pre>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function GraphView({ model, selected, onSelect }: { model: ModelShape; selected: string | null; onSelect: (id: string | null) => void }) {
  const width = 760;
  const height = 380;
  const cx = width / 2;
  const cy = height / 2 + 28;
  const radiusX = Math.max(140, Math.min(260, 90 + model.screens.length * 22));
  const radiusY = 112;
  const positions = new Map<string, { x: number; y: number }>();
  model.screens.forEach((screen, index) => {
    const angle = (2 * Math.PI * index) / Math.max(1, model.screens.length) - Math.PI / 2;
    positions.set(screen.id, { x: cx + radiusX * Math.cos(angle), y: cy + radiusY * Math.sin(angle) });
  });
  const edgeGroups = new Map<string, { from: string; to: string; count: number; labels: string[]; transitions: ModelShape["transitions"] }>();
  for (const transition of model.transitions) {
    const key = `${transition.from}->${transition.to}`;
    const existing = edgeGroups.get(key);
    if (existing === undefined) {
      edgeGroups.set(key, { from: transition.from, to: transition.to, count: 1, labels: [transition.id], transitions: [transition] });
    } else {
      existing.count += 1;
      existing.labels.push(transition.id);
      existing.transitions.push(transition);
    }
  }
  const edges = Array.from(edgeGroups.values());
  return (
    <div className="graph-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Interactive state-transition graph" className="graph">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
          </marker>
          <marker id="arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#1d4ed8" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const from = positions.get(edge.from);
          const to = positions.get(edge.to);
          if (from === undefined || to === undefined) return null;
          const active = selected === null || selected === edge.from || selected === edge.to;
          if (edge.from === edge.to) {
            return (
              <g key={`${edge.from}->${edge.to}`} className={active ? "edge active" : "edge"}>
                <path
                  d={`M ${from.x - 10} ${from.y - 22} C ${from.x - 60} ${from.y - 90}, ${from.x + 60} ${from.y - 90}, ${from.x + 10} ${from.y - 22}`}
                  fill="none"
                  stroke={active ? "#1d4ed8" : "#94a3b8"}
                  strokeWidth={active ? 2 : 1.2}
                  markerEnd={active ? "url(#arrow-active)" : "url(#arrow)"}
                  onClick={() => onSelect(edge.from)}
                />
                <text x={from.x} y={from.y - 76} textAnchor="middle" className="edge-label">
                  {edge.count} transition{edge.count === 1 ? "" : "s"}
                </text>
              </g>
            );
          }
          const midX = (from.x + to.x) / 2;
          const midY = (from.y + to.y) / 2;
          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const curve = 26;
          const nx = -dy * (curve / Math.max(1, Math.hypot(dx, dy)));
          const ny = dx * (curve / Math.max(1, Math.hypot(dx, dy)));
          const path = `M ${from.x} ${from.y} Q ${midX + nx} ${midY + ny} ${to.x} ${to.y}`;
          return (
            <g key={`${edge.from}->${edge.to}`} className={active ? "edge active" : "edge"}>
              <path
                d={path}
                fill="none"
                stroke={active ? "#1d4ed8" : "#94a3b8"}
                strokeOpacity={active ? 0.9 : 0.25}
                strokeWidth={active ? 1.8 : 1.1}
                markerEnd={active ? "url(#arrow-active)" : "url(#arrow)"}
                onClick={() => onSelect(edge.from)}
              />
              <text x={midX + nx * 1.3} y={midY + ny * 1.3} textAnchor="middle" className="edge-label" opacity={active ? 1 : 0.3}>
                {edge.count}
              </text>
            </g>
          );
        })}
        {model.screens.map((screen) => {
          const position = positions.get(screen.id);
          if (position === undefined) return null;
          const isSelected = selected === screen.id;
          return (
            <g
              key={screen.id}
              transform={`translate(${position.x}, ${position.y})`}
              className={`node ${isSelected ? "selected" : ""}`}
              onClick={() => onSelect(isSelected ? null : screen.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") onSelect(isSelected ? null : screen.id);
              }}
            >
              <rect x={-72} y={-24} width={144} height={48} rx={12} fill={isSelected ? "#1d4ed8" : "#ffffff"} stroke={isSelected ? "#1d4ed8" : "#cbd5e1"} strokeWidth={1.5} />
              <text textAnchor="middle" y={-2} className="node-title" fill={isSelected ? "#ffffff" : "#17202a"}>
                {screen.title.length > 20 ? `${screen.title.slice(0, 19)}…` : screen.title}
              </text>
              <text textAnchor="middle" y={13} className="node-kind" fill={isSelected ? "#dbeafe" : "#64748b"}>
                {screen.kind}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="note">
        Click a screen node to highlight its transitions{selected === null ? "." : ` and filter transitions from or into “${model.screens.find((screen) => screen.id === selected)?.title ?? selected}”.`}{" "}
        Edge labels count transitions between two screens.
      </p>
    </div>
  );
}

function ModelTab({ library }: { library: LibraryResponse | null }) {
  const models = library?.models ?? [];
  const [modelId, setModelId] = useState("");
  const [view, setView] = useState("graph");
  const [selectedScreen, setSelectedScreen] = useState<string | null>(null);
  const [transitionFilter, setTransitionFilter] = useState("");
  useEffect(() => {
    if (modelId === "" && models.length > 0) setModelId(models[0]?.id ?? "");
  }, [models, modelId]);
  const model = models.find((entry) => entry.id === modelId);
  if (models.length === 0) return <div className="empty-state">Loading model library…</div>;
  if (model === undefined) return <div className="empty-state">Select a model to inspect.</div>;
  const shape = model.model;
  const badge = sourceBadge(model.extracted);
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
      <section className="panel">
        <div className="control-row">
          <ModelSelect models={models} value={modelId} onChange={(value) => {
            setModelId(value);
            setSelectedScreen(null);
          }} id="model-select" />
          <button className="secondary" type="button" onClick={() => downloadJson(`${model.id}.model.json`, shape)}>
            Export model JSON
          </button>
        </div>
        <p className="usage-line">
          {model.label} · model id <code>{model.modelId ?? "—"}</code> · compiled digest{" "}
          <code>{model.compiledDigest ?? "did not compile"}</code> · source recordings{" "}
          {shape.source.recordings.map((recording) => `${recording.recordingId} (${(recording.durationMs / 1000).toFixed(1)}s)`).join(", ") || "none"}
        </p>
        <p className="note">
          Extracted at {shape.meta.extractedAt} · Gemini model <code>{shape.meta.geminiModel}</code> · prompt version{" "}
          <code>{shape.meta.promptVersion}</code>.{" "}
          {model.extracted ? "This model came from a live Gemini call." : "This is a hand-built offline reference used to validate tooling — no Gemini accuracy claim is made for it."}
        </p>
        <div className="subtabs" role="tablist" aria-label="Model inspection views">
          {[
            ["graph", "Graph"],
            ["screens", "Screens"],
            ["actions", "Actions"],
            ["variables", "Variables & calculations"],
            ["transitions", "Transitions & evidence"],
            ["json", "Raw JSON"],
          ].map(([id, label]) => (
            <button key={id} type="button" className={view === id ? "subtab active" : "subtab"} onClick={() => setView(id ?? "")}>
              {label}
            </button>
          ))}
        </div>
      </section>

      {view === "graph" && (
        <section className="panel">
          <h2>Interactive state-transition graph</h2>
          <GraphView model={shape} selected={selectedScreen} onSelect={setSelectedScreen} />
        </section>
      )}

      {view === "screens" && (
        <section className="panel">
          <h2>Screens ({shape.screens.length})</h2>
          <div className="card-grid">
            {shape.screens.map((screen) => (
              <div key={screen.id} className={screen.id === shape.initialScreen ? "mini-card initial" : "mini-card"}>
                <strong>{screen.title}</strong>{" "}
                <span className="badge">{screen.kind}</span>
                {screen.id === shape.initialScreen && <span className="badge ok"> initial</span>}
                <p className="note">
                  id <code>{screen.id}</code> · elements {screen.elements.length}
                </p>
                {screen.elements.length > 0 && <pre className="json small">{JSON.stringify(screen.elements, null, 2)}</pre>}
              </div>
            ))}
          </div>
        </section>
      )}

      {view === "actions" && (
        <section className="panel">
          <h2>Actions ({shape.actions.length})</h2>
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
        </section>
      )}

      {view === "variables" && (
        <section className="panel">
          <h2>Variables ({shape.variables.length}) and derived calculations ({shape.derived.length})</h2>
          <div className="grid">
            <div>
              <h3>Variables</h3>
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
            <div>
              <h3>Derived calculations</h3>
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
          {shape.unsupported.length > 0 && (
            <>
              <h3>Unsupported behaviour</h3>
              <pre className="json small">{JSON.stringify(shape.unsupported, null, 2)}</pre>
            </>
          )}
        </section>
      )}

      {view === "transitions" && (
        <section className="panel">
          <h2>Transitions ({filteredTransitions.length} of {shape.transitions.length})</h2>
          <div className="control-row">
            <input
              type="text"
              placeholder="Filter by id, action, guard or message…"
              value={transitionFilter}
              onChange={(event) => setTransitionFilter(event.target.value)}
              aria-label="Filter transitions"
            />
            {selectedScreen !== null && (
              <button className="secondary" type="button" onClick={() => setSelectedScreen(null)}>
                Clear screen filter
              </button>
            )}
          </div>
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
                      {transition.evidence === undefined ? (
                        "—"
                      ) : (
                        <span className="note">
                          {transition.evidence.recordingId} @ {(transition.evidence.tStartMs / 1000).toFixed(2)}s–{(transition.evidence.tEndMs / 1000).toFixed(2)}s
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {view === "json" && (
        <section className="panel">
          <h2>Raw behavioral model</h2>
          <pre className="json">{JSON.stringify(shape, null, 2)}</pre>
        </section>
      )}
      <span className={`badge ${badge.tone}`}>{badge.text}</span>
    </div>
  );
}

function SimulateTab({ library }: { library: LibraryResponse | null }) {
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
    if (modelId === "" && models.length > 0) setModelId(models[0]?.id ?? "");
  }, [models, modelId]);
  const model = models.find((entry) => entry.id === modelId);
  const scenarioIds = library?.scenarios[scenarioApp]?.[scenarioTier] ?? [];
  useEffect(() => {
    if (scenarioIds.length > 0 && !scenarioIds.includes(scenarioId)) setScenarioId(scenarioIds[0] ?? "");
  }, [scenarioIds, scenarioId]);

  function parseValue(raw: string): string | number | boolean {
    const trimmed = raw.trim();
    if (trimmed === "") return "";
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    const numeric = Number(trimmed);
    if (!Number.isNaN(numeric) && /^-?\d+(\.\d+)?$/.test(trimmed)) return numeric;
    return trimmed;
  }

  async function runSimulation(): Promise<void> {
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

  return (
    <div className="stack">
      <section className="panel">
        <h2>Execute &amp; simulate</h2>
        <div className="control-row">
          <ModelSelect models={models} value={modelId} onChange={(value) => {
            setModelId(value);
            setSteps([]);
            setSimulation(null);
          }} id="sim-model-select" />
        </div>
        {model === undefined ? (
          <p className="note">Loading model library…</p>
        ) : !model.compiles ? (
          <div className="empty-state error-state">
            <strong>This model did not compile.</strong>
            <ul className="diagnostics">
              {model.diagnostics.map((diagnostic, index) => (
                <li key={index}>
                  <code>{diagnostic.path}</code>: {diagnostic.message}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="grid">
            <div>
              <h3>Action palette</h3>
              <div className="row">
                <label className="field" htmlFor="pending-value">
                  Value for the next action (optional; text, number or boolean)
                </label>
                <input id="pending-value" type="text" value={pendingValue} onChange={(event) => setPendingValue(event.target.value)} placeholder="e.g. 3 or hugo@example.com" />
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
                      <button type="button" className="link-btn" onClick={() => setSteps((previous) => previous.filter((_, stepIndex) => stepIndex !== index))}>
                        remove
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="button-row">
                <button className="primary" type="button" onClick={() => void runSimulation()} disabled={running || steps.length === 0}>
                  {running ? "Simulating…" : "Run simulation"}
                </button>
                <button className="secondary" type="button" onClick={() => { setSteps([]); setSimulation(null); setRunError(null); }}>
                  Clear script
                </button>
              </div>
              {runError !== null && <p className="badge err">{runError}</p>}
            </div>
          </div>
        )}
      </section>

      {simulation !== null && simulation.ok && simulation.result !== undefined && model !== undefined && (
        <section className="panel">
          <h2>Predicted trace</h2>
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
                      <span className={step.outcome === "ok" ? "badge ok" : "badge warn"}>{step.outcome}</span>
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
        </section>
      )}

      <section className="panel">
        <h2>Side-by-side predicted vs observed</h2>
        {!scenarioAvailable && model !== undefined && (
          <p className="note">
            Frozen scenarios exist only for the two EL-02 lab apps (shopping and booking). This model has no oracle
            scenarios; its trace can still be inspected above.
          </p>
        )}
        {scenarioAvailable && (
          <>
            <p className="note">
              Run the chosen frozen scenario against the selected model. The simulator provides the prediction and the
              frozen oracle (captured from the real demo app) provides the observation. {model?.extracted ? "Live extracted model." : "Synthetic reference model — this is a tooling test, not Gemini accuracy."}
            </p>
            <div className="control-row">
              <label htmlFor="scenario-app" className="field">Demonstration app</label>
              <select id="scenario-app" value={scenarioApp} onChange={(event) => setScenarioApp(event.target.value)}>
                <option value="shopping">shopping</option>
                <option value="booking">booking</option>
              </select>
              <label htmlFor="scenario-tier" className="field">Tier</label>
              <select id="scenario-tier" value={scenarioTier} onChange={(event) => setScenarioTier(event.target.value)}>
                {["recording", "heldout", "unseen", "boundary"].map((tier) => (
                  <option key={tier} value={tier}>{tier}</option>
                ))}
              </select>
              <label htmlFor="scenario-id" className="field">Scenario</label>
              <select id="scenario-id" value={scenarioId} onChange={(event) => setScenarioId(event.target.value)}>
                {scenarioIds.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
              <button className="primary" type="button" onClick={() => void runComparison()} disabled={comparing || scenarioId === ""}>
                {comparing ? "Comparing…" : "Compare with frozen oracle"}
              </button>
            </div>
            {comparison !== null && !comparison.ok && <p className="badge err">{comparison.message ?? comparison.error}</p>}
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
                            <span className={step.screenMatched === true && step.messageMatched === true ? "badge ok" : step.screenMatched === null && step.messageMatched === null ? "badge" : "badge err"}>
                              {step.screenMatched === null && step.messageMatched === null
                                ? "not compared"
                                : step.screenMatched === true && step.messageMatched === true
                                  ? "match"
                                  : `screen ${step.screenMatched === true ? "✓" : step.screenMatched === null ? "–" : "✗"} · message ${step.messageMatched === true ? "✓" : step.messageMatched === null ? "–" : "✗"}`}
                            </span>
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
      </section>
    </div>
  );
}

function ConformanceTab({ library }: { library: LibraryResponse | null }) {
  const reports = library?.reports.conformance ?? [];
  const [source, setSource] = useState("");
  useEffect(() => {
    if (source === "" && reports.length > 0) setSource(reports[0]?.source ?? "");
  }, [reports, source]);
  const entry = reports.find((report) => report.source === source);
  return (
    <div className="stack">
      <section className="panel">
        <h2>Conformance reports</h2>
        {reports.length === 0 && <p className="note">No conformance reports available. Loading or not yet generated.</p>}
        {reports.length > 0 && (
          <div className="control-row">
            <label htmlFor="report-select" className="field">Report</label>
            <select id="report-select" value={source} onChange={(event) => setSource(event.target.value)}>
              {reports.map((report) => (
                <option key={report.source} value={report.source}>{report.source}</option>
              ))}
            </select>
            {entry !== undefined && <span className={`badge ${entry.kind === "live-gemini" ? "live" : "synthetic"}`}>{entry.kind === "live-gemini" ? "Live Gemini extraction" : "Synthetic reference — not Gemini"}</span>}
            {entry !== undefined && (
              <button className="secondary" type="button" onClick={() => downloadJson(entry.source.split("/").pop() ?? "conformance.json", entry.report)}>
                Export report
              </button>
            )}
          </div>
        )}
        {entry !== undefined && (
          <p className="note">
            {entry.label}. Report digest <code>{entry.report.reportDigest}</code> · compiled digest{" "}
            <code>{entry.report.compiledDigest}</code> · source model digest <code>{entry.report.sourceModelDigest}</code>.
          </p>
        )}
      </section>

      {entry !== undefined && (
        <>
          <section className="panel">
            <h2>Metrics by tier ({entry.report.app})</h2>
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
                  {["recording", "heldout", "unseen", "boundary"].map((tier) => {
                    const metrics = entry.report.tiers[tier];
                    if (metrics === undefined) return null;
                    return (
                      <tr key={tier}>
                        <td><strong>{tier}</strong></td>
                        <td>{metrics.scenarios}</td>
                        <td>{metrics.steps}</td>
                        <td>{metrics.screenMatched} / {metrics.comparedSteps} ({pct(metrics.screenMatched, metrics.comparedSteps)})</td>
                        <td>{metrics.messageMatched} / {metrics.messageCompared} ({pct(metrics.messageMatched, metrics.messageCompared)})</td>
                        <td>{metrics.valuesMatched} / {metrics.valuesChecked} ({pct(metrics.valuesMatched, metrics.valuesChecked)})</td>
                        <td>{metrics.stepPerfect} / {metrics.comparedSteps} ({pct(metrics.stepPerfect, metrics.comparedSteps)})</td>
                        <td>{metrics.stepPerfectScenarios} / {metrics.scenarios} ({pct(metrics.stepPerfectScenarios, metrics.scenarios)})</td>
                      </tr>
                    );
                  })}
                  <tr className="total-row">
                    <td><strong>Overall</strong></td>
                    <td>{entry.report.overall.scenarios}</td>
                    <td>{entry.report.overall.steps}</td>
                    <td>{entry.report.overall.screenMatched} / {entry.report.overall.comparedSteps} ({pct(entry.report.overall.screenMatched, entry.report.overall.comparedSteps)})</td>
                    <td>{entry.report.overall.messageMatched} / {entry.report.overall.messageCompared} ({pct(entry.report.overall.messageMatched, entry.report.overall.messageCompared)})</td>
                    <td>{entry.report.overall.valuesMatched} / {entry.report.overall.valuesChecked} ({pct(entry.report.overall.valuesMatched, entry.report.overall.valuesChecked)})</td>
                    <td>{entry.report.overall.stepPerfect} / {entry.report.overall.comparedSteps} ({pct(entry.report.overall.stepPerfect, entry.report.overall.comparedSteps)})</td>
                    <td>{entry.report.overall.stepPerfectScenarios} / {entry.report.overall.scenarios} ({pct(entry.report.overall.stepPerfectScenarios, entry.report.overall.scenarios)})</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <h3>Ledger</h3>
            <div className="ledger-grid">
              <div>
                <strong>Confirmed ({entry.report.ledger.confirmed.length})</strong>
                <ul>{entry.report.ledger.confirmed.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
              </div>
              <div>
                <strong>Refuted ({entry.report.ledger.refuted.length})</strong>
                <ul>{entry.report.ledger.refuted.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
              </div>
              <div>
                <strong>Unexplored ({entry.report.ledger.unexplored.length})</strong>
                <ul>{entry.report.ledger.unexplored.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
              </div>
              <div>
                <strong>Unsupported ({entry.report.ledger.unsupported.length})</strong>
                <ul>{entry.report.ledger.unsupported.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
              </div>
            </div>
          </section>

          <section className="panel">
            <h2>Refutations ({entry.report.refutations.length})</h2>
            {entry.report.refutations.length === 0 ? (
              <p className="note">No refutations recorded for this model.</p>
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
                    {entry.report.refutations.map((refutation, index) => (
                      <tr key={index}>
                        <td><code>{refutation.scenarioId}</code></td>
                        <td>{refutation.stepIndex}</td>
                        <td>{refutation.field}</td>
                        <td><code>{JSON.stringify(refutation.expected)}</code></td>
                        <td><code>{JSON.stringify(refutation.actual)}</code></td>
                        <td>{refutation.transitionId === null ? "—" : <code>{refutation.transitionId}</code>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function MutationsTab({ library }: { library: LibraryResponse | null }) {
  const stored = library?.reports.mutations ?? null;
  const [selected, setSelected] = useState<string[]>([]);
  const [fresh, setFresh] = useState<MutationReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const report = fresh ?? stored?.report ?? null;

  useEffect(() => {
    if (selected.length === 0 && stored !== null) {
      setSelected(stored.report.results.map((result) => result.id));
    }
  }, [stored, selected]);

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

  if (stored === null && fresh === null) return <div className="empty-state">No mutation report available.</div>;
  const detail = report?.results.find((result) => result.id === detailId) ?? null;
  return (
    <div className="stack">
      <section className="panel">
        <h2>Mutation laboratory</h2>
        <p className="note">
          {stored?.label ?? "Mutation lab"}. Each mutant is a one-line change applied to a temporary copy of a live demo
          application, served and driven through Playwright. A mutant counts as detected only when the model agrees with
          the original app and disagrees with the mutated app.
        </p>
        {report !== null && (
          <div className="card-grid">
            <div className="metric-card">
              <span className="metric-value">{report.totals.detected} / {report.totals.mutations}</span>
              <span className="metric-label">Mutants detected</span>
              <span className="note">missed {report.totals.missed} · inconclusive {report.totals.inconclusive}</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{pct(report.totals.detected, report.totals.mutations)}</span>
              <span className="metric-label">Detection rate</span>
              <span className="note">denominator: {report.totals.mutations} mutants</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{report.results.length}</span>
              <span className="metric-label">Results in this report</span>
              <span className="note">{fresh !== null ? "Fresh run from this session" : "Committed report on disk"}</span>
            </div>
          </div>
        )}
        <p className="usage-line">
          Report digest <code>{report?.reportDigest ?? "—"}</code> · generated by <code>{report?.generatedBy ?? "—"}</code>
        </p>
        <div className="button-row">
          <button type="button" className="secondary" onClick={() => {
            if (stored !== null) setSelected(stored.report.results.map((result) => result.id));
          }}>
            Select all
          </button>
          <button type="button" className="secondary" onClick={() => setSelected([])}>
            Clear selection
          </button>
          <button type="button" className="primary" onClick={() => void runSelected()} disabled={running || selected.length === 0}>
            {running ? `Running ${selected.length} mutant${selected.length === 1 ? "" : "s"}…` : `Run selected (${selected.length})`}
          </button>
          {fresh !== null && (
            <button type="button" className="secondary" onClick={() => downloadJson("mutations-run.json", fresh)}>
              Export run report
            </button>
          )}
        </div>
        {running && (
          <p className="progress-line" role="status">
            <span className="spinner" aria-hidden="true" /> Copying the demo apps, applying mutations and comparing live
            traces against the model. This can take up to a minute.
          </p>
        )}
        {error !== null && <p className="badge err">{error}</p>}
      </section>

      {report !== null && (
        <section className="panel">
          <h2>Mutants</h2>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Run</th>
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
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${result.id}`}
                        checked={selected.includes(result.id)}
                        onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, result.id] : previous.filter((id) => id !== result.id))}
                      />
                    </td>
                    <td><code>{result.id}</code></td>
                    <td>{result.app}</td>
                    <td>{result.category}</td>
                    <td>{result.title}</td>
                    <td>
                      <span className={result.detected ? "badge ok" : "badge err"}>{result.status}</span>
                    </td>
                    <td>
                      {result.modelAgreement.agrees ? "agrees" : "disagrees"} · aligned {String(result.modelAgreement.aligned)} · step-perfect{" "}
                      {String(result.modelAgreement.stepPerfect)} · refutations {result.modelAgreement.refutations}
                    </td>
                    <td>
                      <button type="button" className="link-btn" onClick={() => setDetailId(detailId === result.id ? null : result.id)}>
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
              <h3>{detail.id} — {detail.title}</h3>
              <p className="note">File <code>{detail.file}</code> · probes {detail.probes.join(", ")} · live mutant failures {detail.liveMutantFailures}</p>
              <p className="usage-line">
                original digest <code>{detail.originalDigest}</code> · mutation digest <code>{detail.mutationDigest}</code> · single-occurrence{" "}
                {String(detail.singleOccurrenceCheck)} · observable on probes {String(detail.mutantObservableOnProbes)}
              </p>
              <pre className="json small">{JSON.stringify(detail.modelAgreement, null, 2)}</pre>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function BenchmarkTab({ library, status }: { library: LibraryResponse | null; status: BudgetResponse | null }) {
  const conformance = library?.reports.conformance ?? [];
  const mutations = library?.reports.mutations ?? null;
  const liveConformance = conformance.filter((entry) => entry.extracted);
  const syntheticConformance = conformance.filter((entry) => !entry.extracted);
  return (
    <div className="stack">
      <section className="panel">
        <h2>Benchmark results</h2>
        <p className="note">
          Every number below carries its denominator and its evidence label. Synthetic reference models validate the
          harness and mutation lab; they are never reported as Gemini extraction accuracy.
        </p>
        <div className="card-grid">
          <div className="metric-card">
            <span className="metric-value">{syntheticConformance.length}</span>
            <span className="metric-label">Synthetic reference conformance reports</span>
            <span className="note">Offline models, frozen scenarios</span>
          </div>
          <div className="metric-card">
            <span className="metric-value">{liveConformance.length}</span>
            <span className="metric-label">Live extraction conformance reports</span>
            <span className="note">{liveConformance.length === 0 ? "Blocked: Gemini returned 503 / budget exhausted" : "Gemini extracted model"}</span>
          </div>
          <div className="metric-card">
            <span className="metric-value">{mutations === null ? "—" : `${mutations.report.totals.detected}/${mutations.report.totals.mutations}`}</span>
            <span className="metric-label">Mutation detection (synthetic model)</span>
            <span className="note">{mutations === null ? "No report" : "Not a live-Gemini accuracy claim"}</span>
          </div>
          <div className="metric-card">
            <span className="metric-value">{status === null ? "—" : `${status.budget.used}/${status.budget.limit}`}</span>
            <span className="metric-label">Gemini generation requests used</span>
            <span className="note">{status === null ? "Reading budget…" : `${status.budget.remaining} remaining`}</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Conformance summary</h2>
        {conformance.length === 0 && <p className="note">No conformance reports.</p>}
        {conformance.length > 0 && (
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
                      <td><code>{entry.source}</code></td>
                      <td><span className={`badge ${entry.extracted ? "live" : "synthetic"}`}>{entry.extracted ? "Live Gemini" : "Synthetic reference"}</span></td>
                      <td>{overall.scenarios}</td>
                      <td>{overall.stepPerfect} / {overall.comparedSteps} ({pct(overall.stepPerfect, overall.comparedSteps)})</td>
                      <td>{overall.screenMatched} / {overall.comparedSteps}</td>
                      <td>{overall.messageMatched} / {overall.messageCompared}</td>
                      <td>{overall.valuesMatched} / {overall.valuesChecked}</td>
                      <td>{entry.report.refutations.length}</td>
                      <td><code>{entry.report.reportDigest.slice(0, 12)}…</code></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Mutation laboratory summary</h2>
        {mutations === null ? (
          <p className="note">No mutation report.</p>
        ) : (
          <>
            <p className="usage-line">
              {mutations.label} · detected {mutations.report.totals.detected} / {mutations.report.totals.mutations} · missed{" "}
              {mutations.report.totals.missed} · inconclusive {mutations.report.totals.inconclusive} · report digest{" "}
              <code>{mutations.report.reportDigest.slice(0, 12)}…</code>
            </p>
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
                {mutations.report.results.map((result) => (
                  <tr key={result.id}>
                    <td><code>{result.id}</code></td>
                    <td>{result.app}</td>
                    <td>{result.category}</td>
                    <td><span className={result.detected ? "badge ok" : "badge err"}>{result.status}</span></td>
                    <td>{result.probes.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="panel">
        <h2>Third-party validation status</h2>
        <p className="note">
          The MIT-licensed <a href="https://github.com/Hasalawa/tip-calculator" target="_blank" rel="noreferrer">Hasalawa/tip-calculator</a>{" "}
          application is vendored under <code>thirdparty/tip-calculator</code> with three recordings and frozen ground
          truth. The live Gemini extraction step is <strong>partial / blocked</strong> in the committed ledger: repeated
          upstream 503 responses consumed the allowed generation requests. Offline recording, scenario and oracle assets
          are complete and reproducible; no extracted model is claimed.
        </p>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            downloadJson("echologic-benchmark.json", {
              generatedAt: new Date().toISOString(),
              evidenceLabels: {
                synthetic: "Synthetic reference models validate tooling only; not Gemini accuracy.",
                live: "Live Gemini extraction models.",
              },
              conformance: conformance.map((entry) => ({ source: entry.source, kind: entry.kind, extracted: entry.extracted, report: entry.report })),
              mutations: mutations?.report ?? null,
              budget: status?.budget ?? null,
            })
          }
        >
          Export combined benchmark JSON
        </button>
      </section>
    </div>
  );
}

function DemosTab({ library }: { library: LibraryResponse | null }) {
  const apps = library?.demoApps ?? [];
  const [active, setActive] = useState("shopping");
  const current = apps.find((app) => app.id === active) ?? apps[0];
  return (
    <div className="stack">
      <section className="panel">
        <h2>Demo applications</h2>
        <p className="note">
          These frozen, deterministic applications are served from the same origin. They are the live apps used to record
          evidence and to generate the frozen oracle used by the verification harness.
        </p>
        <div className="subtabs" role="tablist" aria-label="Demo applications">
          {apps.map((app) => (
            <button key={app.id} type="button" className={active === app.id ? "subtab active" : "subtab"} onClick={() => setActive(app.id)}>
              {app.name}
            </button>
          ))}
          {current !== undefined && (
            <a className="subtab" href={current.href} target="_blank" rel="noreferrer">
              Open in new tab ↗
            </a>
          )}
        </div>
        {current !== undefined && <p className="note">{current.note} · <code>{current.href}</code></p>}
      </section>
      {current !== undefined && (
        <section className="panel">
          <iframe key={current.id} className="lab-frame tall" title={current.name} src={current.href} />
        </section>
      )}
    </div>
  );
}

export default function HomePage() {
  const [tab, setTab] = useState<TabId>("overview");
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [status, setStatus] = useState<BudgetResponse | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (response.ok) setStatus((await response.json()) as BudgetResponse);
    } catch {
      // status is informational only
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    fetch("/api/library", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`library request failed (${response.status})`);
        setLibrary((await response.json()) as LibraryResponse);
      })
      .catch((error) => setLibraryError(error instanceof Error ? error.message : "Could not load the laboratory library"));
  }, [refreshStatus]);

  return (
    <main>
      <header className="topbar">
        <div className="brand">
          <svg width="34" height="34" viewBox="0 0 54 54" aria-hidden="true" className="logo-mark">
            <circle cx="27" cy="27" r="24" fill="none" stroke="currentColor" strokeWidth="3" />
            <path d="M14 29c4-10 8-10 12 0s8 10 14 0" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
          </svg>
          <div>
            <strong>EchoLogic</strong>
            <span className="brand-tag">Testing Laboratory</span>
          </div>
        </div>
        <nav className="tabs" aria-label="EchoLogic laboratory sections">
          {TABS.map((entry) => (
            <button key={entry.id} type="button" className={tab === entry.id ? "tab active" : "tab"} onClick={() => setTab(entry.id)} aria-current={tab === entry.id ? "page" : undefined}>
              {entry.label}
            </button>
          ))}
        </nav>
      </header>

      <p className="subtitle">
        Upload an authorized screen recording of a small application. Only the video and its neutral label are sent to
        Gemini; the returned global behavioral model is validated, compiled deterministically, simulated and compared
        against observed truth. Demo applications are isolated and deterministic.
      </p>
      {libraryError !== null && <p className="badge err">{libraryError}</p>}

      {tab === "overview" && <OverviewTab library={library} status={status} onNavigate={setTab} />}
      {tab === "record" && <RecordTab status={status} refreshStatus={refreshStatus} />}
      {tab === "model" && <ModelTab library={library} />}
      {tab === "simulate" && <SimulateTab library={library} />}
      {tab === "conformance" && <ConformanceTab library={library} />}
      {tab === "mutations" && <MutationsTab library={library} />}
      {tab === "benchmark" && <BenchmarkTab library={library} status={status} />}
      {tab === "demos" && <DemosTab library={library} />}

      <footer className="footer">
        <span>EchoLogic · deterministic behavioural models from recordings · generated evidence is labelled live, synthetic or partial.</span>
      </footer>
    </main>
  );
}
