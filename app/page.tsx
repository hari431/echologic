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

export default function HomePage() {
  const [neutralLabel, setNeutralLabel] = useState("application-a-recording");
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [status, setStatus] = useState<BudgetResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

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
  }, [refreshStatus]);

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

  const statusTone = result === null ? "" : result.status === "ok" ? "ok" : result.status === "key-missing" || result.status === "budget-exhausted" || result.status === "consent-required" || result.status === "rate-limited" ? "warn" : "err";

  return (
    <main>
      <header className="page-head">
        <h1>EchoLogic — Testing Laboratory</h1>
        <span className="note">EL-03 live extraction · EL-04 deterministic compile</span>
      </header>
      <p className="subtitle">
        Upload an authorized screen recording of a small application. Only the video and its neutral label are sent to
        Gemini; the returned behavioral model is validated against the Zod contract, compiled deterministically and
        inspected here. The demo applications below are isolated and deterministic.
      </p>

      <div className="grid">
        <section className="panel">
          <h2>1. Upload a recording</h2>
          <form onSubmit={submit}>
            <div className="row">
              <label className="field" htmlFor="label">
                Neutral label (no customer or product names)
              </label>
              <input
                id="label"
                type="text"
                value={neutralLabel}
                onChange={(event) => setNeutralLabel(event.target.value)}
                required
                maxLength={60}
              />
            </div>
            <div className="row">
              <label className="field" htmlFor="files">
                Recording (webm or mp4, up to 3 files, 100 MB each)
              </label>
              <input
                id="files"
                ref={fileInput}
                type="file"
                accept="video/webm,video/mp4"
                multiple
                onChange={(event) => setFiles(Array.from(event.target.files ?? []).slice(0, 3))}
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
          </form>

          <h2 style={{ marginTop: 24 }}>Budget and usage</h2>
          <p className="usage-line">
            Generation request budget: {status?.budget.used ?? "?"} / {status?.budget.limit ?? "?"} used
            {status !== null && ` (${status.budget.remaining} remaining)`}. Key configured on server:{" "}
            {status === null ? "…" : status.geminiKeyConfigured ? "yes" : "no"}.
          </p>
          <p className="note">
            Only a live Gemini call produces a model. No cached extraction is ever returned by this endpoint.
          </p>

          <h2 style={{ marginTop: 24 }}>Isolated demo applications</h2>
          <p className="note">Recordings made from these two apps are the evidence for EL-02 and EL-03.</p>
          <div className="lab-links">
            <a href="/lab/shopping/" target="_blank" rel="noreferrer">
              Shopper&apos;s Corner checkout
            </a>
            <a href="/lab/booking/" target="_blank" rel="noreferrer">
              Willow &amp; Stone booking wizard
            </a>
          </div>
        </section>

        <section className="panel">
          <h2>2. Extraction and compile inspection</h2>
          {result === null && <p className="note">No extraction yet. The response, diagnostics and compiled digest appear here.</p>}
          {result !== null && (
            <>
              <p>
                <span className={`badge ${statusTone}`}>{STATUS_LABELS[result.status] ?? result.status}</span>{" "}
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

              <h2 style={{ marginTop: 18 }}>Diagnostics</h2>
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

              <h2 style={{ marginTop: 18 }}>Usage</h2>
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

              <h2 style={{ marginTop: 18 }}>Returned behavioral model</h2>
              {result.model === undefined ? (
                <p className="note">No model was returned.</p>
              ) : (
                <pre className="json">{JSON.stringify(result.model, null, 2)}</pre>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
