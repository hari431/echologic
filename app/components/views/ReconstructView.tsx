import { useEffect, useMemo, useRef, useState } from "react";
import type { BudgetResponse, ExtractResponse, ModelCatalogEntry, ModelCatalogResponse, RegistrationSummary } from "../../lib/types";
import type { SectionId } from "../../lib/navigation";
import { downloadJson, normalizeExtractResponse, probeDurationMs, STATUS_LABELS } from "../../lib/client";
import { SHARED_EXTRACTION_LIMITS } from "../../../src/extract/shared-limits.js";
import { Badge, Button, Card, EmptyState, LoadingState, SectionHead, WarningNote } from "../ui";
import { Icon } from "../Icon";

const MAX_RECORDINGS = SHARED_EXTRACTION_LIMITS.maxRecordings;
const MAX_RECORDING_MB = SHARED_EXTRACTION_LIMITS.maxRecordingBytes / (1024 * 1024);

type Tone = "ok" | "warn" | "err";

const MODEL_PREFERENCE_KEY = "echologic.extractionModel";

function classificationLabel(entry: ModelCatalogEntry): string {
  switch (entry.classification) {
    case "experimentally-validated":
      return "Experimentally validated";
    case "compatible":
      return "Compatible — not yet live-validated";
    case "unsupported":
      return "Unsupported for extraction";
    default:
      return "Discovered only";
  }
}

function classificationTone(entry: ModelCatalogEntry): Tone {
  if (entry.classification === "experimentally-validated") return "ok";
  return entry.classification === "compatible" ? "warn" : "err";
}

function registrationLine(registration: RegistrationSummary): string {
  switch (registration.status) {
    case "registered":
      return `Registered in the local model registry as ${registration.id}. It is available now in Behavior Explorer and Simulator.`;
    case "duplicate":
      return registration.message;
    case "invalid-model":
      return `${registration.message} ${registration.diagnostics.length} diagnostic${registration.diagnostics.length === 1 ? "" : "s"} recorded.`;
    default:
      return registration.message;
  }
}

function resultTone(status: string): Tone {
  if (status === "ok") return "ok";
  if (["key-missing", "budget-exhausted", "consent-required", "rate-limited"].includes(status)) return "warn";
  return "err";
}

export function ReconstructView({
  status,
  result,
  onResult,
  onNavigate,
}: {
  status: BudgetResponse | null;
  result: ExtractResponse | null;
  onResult: (result: ExtractResponse | null) => void;
  onNavigate: (section: SectionId) => void;
}) {
  const [neutralLabel, setNeutralLabel] = useState("application-a-recording");
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogResponse | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const totalBytes = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files]);

  useEffect(() => {
    let cancelled = false;
    async function loadCatalog(): Promise<void> {
      try {
        const response = await fetch("/api/extract/models", { cache: "no-store" });
        if (!response.ok) throw new Error(`model catalog request failed (${response.status})`);
        const payload = (await response.json()) as ModelCatalogResponse;
        if (cancelled) return;
        setCatalog(payload);
        setCatalogError(null);
        const selectable = payload.models.filter((model) => model.selectable);
        let stored: string | null = null;
        try {
          stored = window.localStorage.getItem(MODEL_PREFERENCE_KEY);
        } catch {
          stored = null;
        }
        const preferred = stored !== null && selectable.some((model) => model.id === stored) ? stored : null;
        setSelectedModel(preferred ?? (selectable.some((model) => model.id === payload.defaultModel) ? payload.defaultModel : (selectable[0]?.id ?? "")));
      } catch (error) {
        if (cancelled) return;
        setCatalogError(error instanceof Error ? error.message : "Could not load the Gemini model catalog");
      }
    }
    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectableModels = catalog?.models.filter((model) => model.selectable) ?? [];
  const selectedModelInfo = selectableModels.find((model) => model.id === selectedModel);

  function chooseModel(id: string): void {
    setSelectedModel(id);
    try {
      window.localStorage.setItem(MODEL_PREFERENCE_KEY, id);
    } catch {
      // Preference persistence is best-effort; extraction still uses the in-memory selection.
    }
  }

  function chooseFiles(list: FileList | null): void {
    const chosen = Array.from(list ?? []);
    const accepted: File[] = [];
    const problems: string[] = [];
    for (const file of chosen) {
      const extensionOk = /\.(webm|mp4)$/i.test(file.name);
      const typeOk = file.type === "" ? extensionOk : file.type === "video/webm" || file.type === "video/mp4" || extensionOk;
      if (!typeOk) {
        problems.push(`${file.name} is not a webm or mp4 recording`);
        continue;
      }
      if (file.size > MAX_RECORDING_MB * 1024 * 1024) {
        problems.push(`${file.name} exceeds the ${MAX_RECORDING_MB} MB limit`);
        continue;
      }
      accepted.push(file);
    }
    let kept = accepted;
    if (accepted.length > MAX_RECORDINGS) {
      kept = accepted.slice(0, MAX_RECORDINGS);
      problems.push(`Only the first ${MAX_RECORDINGS} recordings are kept (the upload limit is ${MAX_RECORDINGS} files).`);
    }
    setFiles(kept);
    setFileNotice(problems.length > 0 ? problems.join(" · ") : null);
    setRequestError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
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
    onResult(null);
    try {
      const durations = await Promise.all(files.map((file) => probeDurationMs(file)));
      const form = new FormData();
      form.set("neutralLabel", neutralLabel);
      form.set("consent", "true");
      form.set("durations", JSON.stringify(durations));
      if (selectedModel !== "") form.set("model", selectedModel);
      for (const file of files) form.append("recordings", file, file.name);
      const response = await fetch("/api/extract", { method: "POST", body: form });
      let raw: unknown;
      try {
        raw = await response.json();
      } catch {
        throw new Error(`The server returned an unreadable response (HTTP ${response.status}).`);
      }
      const payload = normalizeExtractResponse(raw);
      if (payload === null) {
        throw new Error(`The server returned an unexpected response (HTTP ${response.status}).`);
      }
      onResult(payload);
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  const keyMissing = status !== null && !status.geminiKeyConfigured;
  const budgetExhausted = status !== null && status.budget.remaining <= 0;
  const diagnostics = result?.diagnostics ?? [];

  return (
    <div className="grid">
      <div className="stack">
        <Card accent="violet">
          <SectionHead title="Record or upload a recording" subtitle="One live Gemini extraction per authorized upload." />
          <p className="note">
            One or more authorized recordings (webm or mp4, up to {MAX_RECORDINGS} files, {MAX_RECORDING_MB} MB each) of the same small application.
            Only the videos and the neutral label are sent to Gemini. Cached output is never returned.
          </p>
          {keyMissing && (
            <WarningNote title="Gemini key missing">
              The server has no <code>GEMINI_API_KEY</code> configured. Uploads are rejected with <code>key-missing</code>{" "}
              until a key is set in the server environment.
            </WarningNote>
          )}
          {budgetExhausted && (
            <WarningNote title="Generation budget exhausted">
              {status?.budget.used} of {status?.budget.limit} generation requests are already used. A new live extraction
              cannot run until the server budget is raised.
            </WarningNote>
          )}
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
                disabled={busy}
              />
            </div>
            <div className="row">
              <label className="field" htmlFor="files">
                Recordings (webm or mp4, up to {MAX_RECORDINGS} files, {MAX_RECORDING_MB} MB each)
              </label>
              <input
                id="files"
                ref={fileInput}
                type="file"
                accept="video/webm,video/mp4"
                multiple
                disabled={busy}
                onChange={(event) => chooseFiles(event.target.files)}
              />
              {files.length > 0 && (
                <p className="note">
                  {files.length} file{files.length === 1 ? "" : "s"}, {(totalBytes / (1024 * 1024)).toFixed(1)} MB total
                </p>
              )}
              {fileNotice !== null && (
                <WarningNote title="Recording selection problem">
                  {fileNotice}
                </WarningNote>
              )}
            </div>
            <div className="row">
              <label className="field" htmlFor="model">
                Gemini model (server-side approved allowlist)
              </label>
              <select
                id="model"
                value={selectedModel}
                onChange={(event) => chooseModel(event.target.value)}
                disabled={busy || selectableModels.length === 0}
              >
                {selectableModels.length === 0 && <option value="">No approved model available</option>}
                {selectableModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label} ({model.id}) — {classificationLabel(model)}
                  </option>
                ))}
              </select>
              {selectedModelInfo !== undefined && (
                <p className="note">
                  <Badge tone={classificationTone(selectedModelInfo)}>{classificationLabel(selectedModelInfo)}</Badge>{" "}
                  {selectedModelInfo.summary} Video: {selectedModelInfo.videoInput.verdict}; structured JSON:{" "}
                  {selectedModelInfo.structuredJson.verdict}.
                  {selectedModelInfo.discovered ? " Discovered via the Gemini SDK." : " Not currently returned by model discovery."}
                </p>
              )}
              {catalog?.discovery.status === "unavailable" && (
                <p className="note">
                  Model discovery unavailable: {catalog.discovery.message ?? "no details reported"}. Approved models remain
                  selectable.
                </p>
              )}
              {catalogError !== null && <p className="note">Model catalog unavailable: {catalogError}. Extraction uses the server default.</p>}
              {catalog?.quota.known === true && (
                <p className="note">
                  Verified quota configuration ({catalog.quota.source}):{" "}
                  {catalog.quota.limits
                    .map((limit) => `${limit.model ?? "all models"} ${limit.requestsPerDay}/${limit.window}`)
                    .join(", ")}
                  .
                </p>
              )}
            </div>
            <div className="row checkline">
              <input
                id="consent"
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                disabled={busy}
              />
              <label htmlFor="consent">
                I am authorized to record this application, and the recording contains no personal or confidential data. I
                understand the free Gemini tier may use prompts to improve Google products.
              </label>
            </div>
            <div className="button-row">
              <Button type="submit" variant="primary" icon="upload" disabled={busy} aria-busy={busy}>
                {busy ? "Extracting with Gemini…" : "Upload and extract"}
              </Button>
              {status !== null && !budgetExhausted && (
                <span className="note">
                  {status.budget.remaining} of {status.budget.limit} generation requests remaining.
                </span>
              )}
            </div>
            {requestError !== null && (
              <p className="badge err" role="alert">
                {requestError}
              </p>
            )}
            {busy && (
              <p className="progress-line" role="status">
                <span className="spinner" aria-hidden="true" /> Sending recording(s) to Gemini and validating the returned
                model. This can take up to 90 seconds.
              </p>
            )}
          </form>
        </Card>
        <Card accent="blue">
          <SectionHead title="How reconstruction works" />
          <ol className="process-list">
            <li>
              <strong>Record</strong> an authorized application flow.
            </li>
            <li>
              <strong>Extract</strong> a typed behavioral model from the video with live Gemini.
            </li>
            <li>
              <strong>Compile</strong> deterministic checks and a stable digest.
            </li>
            <li>
              <strong>Explore &amp; simulate</strong> the model in Behavior Explorer and Simulator.
            </li>
          </ol>
        </Card>
      </div>

      <div className="stack">
        <Card accent="teal">
          <SectionHead title="Extraction result" subtitle="Response summary for this session." />
          {busy && <LoadingState label="Waiting for Gemini and validating the returned model." title="Extraction in progress" />}
          {!busy && result === null && requestError === null && (
            <EmptyState title="No extraction in this session" icon="record">
              Upload a recording to see the extraction status, compile digest and model export here. Detailed diagnostics
              and usage statements are kept in Testing Laboratory.
            </EmptyState>
          )}
          {!busy && requestError !== null && (
            <div className="state-panel error" role="alert">
              <span className="state-icon" aria-hidden="true">
                <Icon name="alert" size={20} />
              </span>
              <div>
                <strong>Upload failed</strong>
                <p className="note">{requestError}</p>
              </div>
            </div>
          )}
          {!busy && result !== null && (
            <div className="stack-tight">
              <p className="result-head">
                <Badge tone={resultTone(result.status)}>{STATUS_LABELS[result.status] ?? result.status}</Badge>
                {result.code !== undefined && <code>{result.code}</code>}
              </p>
              {result.message !== undefined && <p className="note">{result.message}</p>}
              <p className="usage-line">
                Request {result.requestId !== "" ? <code>{result.requestId.slice(0, 8)}</code> : <span className="note">not issued</span>}
                {result.geminiModel !== undefined && (
                  <>
                    {" "}
                    · model <code>{result.geminiModel}</code>
                  </>
                )}{" "}
                · attempts {result.attempts} · repaired {String(result.repaired ?? false)}
                {result.compiledDigest !== undefined && (
                  <>
                    {" "}
                    · compiled digest <code>{result.compiledDigest}</code>
                  </>
                )}
              </p>
              {result.registration !== undefined && (
                <p className="note" role="status">
                  {registrationLine(result.registration)}
                </p>
              )}
              {diagnostics.length > 0 && (
                <WarningNote title={`${diagnostics.length} extraction diagnostic${diagnostics.length === 1 ? "" : "s"} recorded`}>
                  Technical diagnostics are kept in Testing Laboratory → Diagnostics &amp; budget.{" "}
                  <button type="button" className="link-btn" onClick={() => onNavigate("laboratory")}>
                    Open diagnostics
                  </button>
                </WarningNote>
              )}
              <div className="button-row">
                {result.model !== undefined && (
                  <Button variant="secondary" icon="download" onClick={() => downloadJson("echologic-extracted-model.json", result.model)}>
                    Export model JSON
                  </Button>
                )}
                <Button variant="ghost" icon="graph" onClick={() => onNavigate("explorer")}>
                  Open Behavior Explorer
                </Button>
              </div>
              {result.model === undefined && (
                <EmptyState title="No model was returned" icon="alert">
                  The upstream failure is reported above; no cached or synthetic model is substituted.
                </EmptyState>
              )}
            </div>
          )}
        </Card>
        <Card accent="amber">
          <SectionHead title="States this panel reports" />
          <ul className="state-list">
            <li>
              <Badge tone="neutral">Empty</Badge> no extraction in this session yet.
            </li>
            <li>
              <Badge tone="info">Loading</Badge> upload progress while Gemini extracts and validates.
            </li>
            <li>
              <Badge tone="err">Error</Badge> the exact upstream error code and message.
            </li>
            <li>
              <Badge tone="warn">Blocked</Badge> quota or budget exhaustion is reported as a blocker, never simulated.
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
