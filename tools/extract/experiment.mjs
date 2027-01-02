/**
 * EL-03-R06 — reproducible experiment harness for the reduced-workload multi-recording extraction.
 *
 * Phases:
 *   --phase preflight   hashes all six revised tip recordings, reports API-key presence (never the
 *                       value), effective model/prompt/fps/retry/repair/cap config and durable budget.
 *   --phase offline     drives the real ExtractionService + real payload builder through a fake
 *                       @google/genai module and captures the exact SDK request payload
 *                       (attachment order, per-part fps, prompt version). No network call.
 *   --phase live        performs exactly ONE authorized Gemini generation request with the six
 *                       revised recordings, zero retries and zero repairs, and preserves raw
 *                       response, request metadata, diagnostics and usage evidence.
 *
 * Run from the repository root. Nothing in this tool writes to .env.local; the experiment-only
 * overrides (GEMINI_VIDEO_FPS=1, GEMINI_MAX_GENERATION_REQUESTS=16, GEMINI_MAX_RETRIES=0,
 * GEMINI_MAX_REPAIRS=0) are supplied through the process environment.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const args = process.argv.slice(2);
function flag(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}
const phase = flag("phase", "preflight");
const reportDir = resolve(ROOT, flag("report-dir", "reports/el-03-r06"));
const label = flag("label", "application-c-revised-r06");
const modelId = flag("model-id", "extraction-application-c-revised-r06");
const modelOverride = flag("model", null);
const manifestPath = flag("manifest", "fixtures/thirdparty/recordings.revised.manifest.json");
const summaryName = flag("summary-name", "tip-calculator.revised.live.json");
const modelOutPath = flag("model-out", null);
const budgetStatePath = "data/generation-budget.json";
const usageLogPath = "data/extraction-usage.jsonl";
const diagnosticsDir = "data/extraction-diagnostics";

function dist(relative) {
  return import(new URL(`../../dist/${relative}`, import.meta.url).href);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function writeReport(name, value) {
  mkdirSync(reportDir, { recursive: true });
  const path = resolve(reportDir, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return path;
}

function readJson(relative) {
  return JSON.parse(readFileSync(resolve(ROOT, relative), "utf8"));
}

function loadRecordings() {
  const manifest = readJson(manifestPath);
  const entries = manifest.recordings.filter((entry) => entry.app === "tip-calculator");
  return entries.map((entry) => {
    const bytes = readFileSync(resolve(ROOT, entry.file));
    return {
      entry,
      bytes,
      sha256: sha256(bytes),
      sha256Match: sha256(bytes) === entry.sha256,
      bytesMatch: bytes.length === entry.bytes,
    };
  });
}

function budgetSnapshot(countLedgerGenerations) {
  const state = existsSync(resolve(ROOT, budgetStatePath)) ? readJson(budgetStatePath) : null;
  const ledgerLines = existsSync(resolve(ROOT, usageLogPath))
    ? readFileSync(resolve(ROOT, usageLogPath), "utf8").split("\n").filter((line) => line.trim() !== "").length
    : 0;
  const ledgerGenerations = countLedgerGenerations(resolve(ROOT, usageLogPath));
  const used = Math.max(state === null ? 0 : state.baselineUsed + state.reserved, ledgerGenerations);
  return { ledgerLines, ledgerGenerations, budgetState: state, used };
}

function configOf(limits) {
  return {
    model: limits.model,
    promptVersion: limits.promptVersion,
    videoFps: limits.videoFps,
    generateTimeoutMs: limits.generateTimeoutMs,
  };
}

async function preflight() {
  const { loadLocalEnv } = await dist("extract/env.js");
  const loadedFiles = loadLocalEnv({ root: ROOT });
  const { EXTRACTION_LIMITS } = await dist("extract/limits.js");
  const { countLedgerGenerations } = await dist("extract/durable-budget.js");
  const { quotaInfoFromConfig, resolveExtractionModel } = await dist("extract/model-catalog.js");

  const loaded = loadRecordings();
  const requestedModel = modelOverride ?? EXTRACTION_LIMITS.model;
  const modelSelection = resolveExtractionModel(requestedModel);
  const key = process.env["GEMINI_API_KEY"];
  const budget = budgetSnapshot(countLedgerGenerations);
  const cap = Number.parseInt(process.env["GEMINI_MAX_GENERATION_REQUESTS"] ?? "", 10);
  const report = {
    phase: "preflight",
    generatedAt: new Date().toISOString(),
    loadedFiles,
    keyPresent: typeof key === "string" && key.trim() !== "",
    config: {
      ...configOf(EXTRACTION_LIMITS),
      requestedModel,
      modelSelection,
      generationCapEnv: Number.isInteger(cap) ? cap : null,
      maxRetriesEnv: process.env["GEMINI_MAX_RETRIES"] ?? null,
      maxRepairsEnv: process.env["GEMINI_MAX_REPAIRS"] ?? null,
      videoFpsEnv: process.env["GEMINI_VIDEO_FPS"] ?? null,
    },
    recordings: loaded.map(({ entry, bytes, sha256: hash, sha256Match, bytesMatch }) => ({
      recordingId: entry.recordingId,
      neutralLabel: entry.neutralLabel,
      flowId: entry.flowId,
      file: entry.file,
      durationMs: entry.durationMs,
      bytes: bytes.length,
      manifestBytes: entry.bytes,
      sha256: hash,
      manifestSha256: entry.sha256,
      sha256Match,
      bytesMatch,
    })),
    recordingsAllMatch: loaded.every((item) => item.sha256Match && item.bytesMatch),
    quota: quotaInfoFromConfig(),
    budget: {
      ...budget,
      cap: Number.isInteger(cap) ? cap : EXTRACTION_LIMITS.defaultGenerationBudget,
      remaining: (Number.isInteger(cap) ? cap : EXTRACTION_LIMITS.defaultGenerationBudget) - budget.used,
    },
  };
  writeReport("preflight.json", report);
  console.log(JSON.stringify({ keyPresent: report.keyPresent, config: report.config, recordingsAllMatch: report.recordingsAllMatch, budget: { used: budget.used, ledgerLines: budget.ledgerLines } }, null, 2));
  return report;
}

async function offline() {
  const { loadLocalEnv } = await dist("extract/env.js");
  const loadedFiles = loadLocalEnv({ root: ROOT });
  const { EXTRACTION_LIMITS } = await dist("extract/limits.js");
  const { createGeminiTransport } = await dist("extract/transport.js");
  const { ExtractionService } = await dist("server/extract-service.js");

  const loaded = loadRecordings();
  const captured = { uploads: [], generateParams: null };
  let uploadCounter = 0;
  const fakeSdk = async () => ({
    GoogleGenAI: class {
      constructor() {
        this.files = {
          upload: async ({ config }) => {
            uploadCounter += 1;
            const name = `files/offline-fake-${uploadCounter}`;
            captured.uploads.push({ name, displayName: config?.displayName ?? null, mimeType: config?.mimeType ?? null });
            return { name, uri: `https://generativelanguage.googleapis.com/v1beta/${name}`, mimeType: config?.mimeType ?? "video/webm", state: "ACTIVE" };
          },
          get: async ({ name }) => ({ name, uri: `https://generativelanguage.googleapis.com/v1beta/${name}`, mimeType: "video/webm", state: "ACTIVE" }),
          delete: async () => undefined,
        };
        this.models = {
          generateContent: async (params) => {
            captured.generateParams = params;
            return { text: "{}", candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } };
          },
        };
      }
    },
  });

  const transport = createGeminiTransport("offline-fake-key", { importSdk: fakeSdk });
  const service = new ExtractionService({ apiKey: "offline-fake-key", transport, budgetLimit: 1, maxRetries: 0, maxRepairs: 0 });
  const requestedModel = modelOverride ?? EXTRACTION_LIMITS.model;
  const result = await service.run({
    neutralLabel: label,
    modelId,
    ...(modelOverride === null ? {} : { model: modelOverride }),
    consent: true,
    clientId: "offline-proof",
    recordings: loaded.map(({ entry, bytes }) => ({
      recordingId: entry.recordingId,
      neutralLabel: entry.neutralLabel,
      bytes: new Uint8Array(bytes),
      durationMs: entry.durationMs,
    })),
  });

  const params = captured.generateParams ?? {};
  const parts = params.contents?.[0]?.parts ?? [];
  const fileParts = parts.filter((part) => part.fileData !== undefined);
  const textParts = parts.filter((part) => typeof part.text === "string");
  const userPrompt = textParts.at(-1)?.text ?? "";
  const expectedIds = loaded.map(({ entry }) => entry.recordingId);
  const promptOrderPositions = expectedIds.map((id) => userPrompt.indexOf(id));
  const promptInOrder = promptOrderPositions.every((position, index) => position >= 0 && (index === 0 || position > promptOrderPositions[index - 1]));
  const forbiddenAppTerms = /tip calculator|tip-calculator|shopping|booking|checkout/i;
  const promptText = `${params.systemInstruction?.parts?.map((part) => part.text ?? "").join("") ?? params.systemInstruction ?? ""}\n${userPrompt}`;
  const fileOrderMatches =
    fileParts.length === loaded.length &&
    fileParts.every((part, index) => part.fileData.fileUri.endsWith(`offline-fake-${index + 1}`));

  const report = {
    phase: "offline",
    generatedAt: new Date().toISOString(),
    ok: false,
    loadedFiles,
    keyPresent: true,
    model: requestedModel,
    promptVersion: EXTRACTION_LIMITS.promptVersion,
    videoFps: EXTRACTION_LIMITS.videoFps,
    maxRetriesEnv: process.env["GEMINI_MAX_RETRIES"] ?? null,
    maxRepairsEnv: process.env["GEMINI_MAX_REPAIRS"] ?? null,
    budgetCapEnv: process.env["GEMINI_MAX_GENERATION_REQUESTS"] ?? null,
    recordingCount: loaded.length,
    recordings: loaded.map(({ entry, bytes, sha256: hash, sha256Match }) => ({
      recordingId: entry.recordingId,
      neutralLabel: entry.neutralLabel,
      durationMs: entry.durationMs,
      bytes: bytes.length,
      sha256: hash,
      manifestSha256: entry.sha256,
      sha256Match,
    })),
    uploadOrder: captured.uploads.map((upload) => upload.displayName),
    uploadOrderMatches: captured.uploads.length === loaded.length && captured.uploads.every((upload, index) => upload.displayName === expectedIds[index]),
    opaqueUploadLabels: captured.uploads.every((upload) => upload.displayName === null || expectedIds.includes(upload.displayName)),
    uploadLabelsEqualRecordingIds: captured.uploads.every((upload, index) => upload.displayName === expectedIds[index]),
    promptContainsAllRecordingIdsInOrder: promptInOrder,
    promptContainsNoAppNames: !forbiddenAppTerms.test(promptText),
    userPromptContainsNoOracleContent: !/(fixtures\/|expected\.json|scenarios\.json|\boracle\b|thirdparty|\$103\.50|\$74\.18|\$13\.50)/i.test(userPrompt),
    userPromptContainsNoApplicationName: !forbiddenAppTerms.test(userPrompt),
    payloadTextPartCount: textParts.length,
    promptLength: userPrompt.length,
    extractionResultStatus: result.status,
    extractionResultCode: result.code ?? null,
    usageEntryCount: result.usage.length,
    sdkPayload: {
      role: params.contents?.[0]?.role ?? null,
      partCount: parts.length,
      fileParts: fileParts.map((part) => ({
        fileUri: part.fileData.fileUri,
        mimeType: part.fileData.mimeType,
        fps: part.videoMetadata?.fps ?? null,
      })),
      hasTextPart: textParts.length > 0,
      textPartLast: parts.length > 0 && parts.at(-1)?.text !== undefined,
      responseMimeType: params.config?.responseMimeType ?? null,
      temperature: params.config?.temperature ?? null,
      hasSchema: params.config?.responseJsonSchema !== undefined,
      model: params.model ?? null,
    },
    sdkPayloadFileOrderMatches: fileOrderMatches,
    sdkPayloadAllFpsRequested: fileParts.every((part) => part.videoMetadata?.fps === EXTRACTION_LIMITS.videoFps),
    sdkPayloadHasExpectedFileParts: fileParts.length === loaded.length,
    sdkPayloadModelMatches: (params.model ?? null) === requestedModel,
  };
  report.ok =
    report.recordings.every((recording) => recording.sha256Match) &&
    report.uploadOrderMatches &&
    report.promptContainsAllRecordingIdsInOrder &&
    report.promptContainsNoAppNames &&
    report.userPromptContainsNoOracleContent &&
    report.userPromptContainsNoApplicationName &&
    report.payloadTextPartCount === 1 &&
    report.promptVersion === "el03-extract-v4" &&
    report.sdkPayloadFileOrderMatches &&
    report.sdkPayloadAllFpsRequested &&
    report.sdkPayloadHasExpectedFileParts &&
    report.sdkPayloadModelMatches &&
    report.opaqueUploadLabels &&
    report.extractionResultStatus !== "ok";
  writeReport("offline-sdk-proof.json", report);
  console.log(JSON.stringify({ ok: report.ok, videoFps: report.videoFps, promptVersion: report.promptVersion, fileParts: report.sdkPayload.fileParts.length, allFps: report.sdkPayloadAllFpsRequested, order: report.sdkPayloadFileOrderMatches, promptInOrder: report.promptContainsAllRecordingIdsInOrder, promptNeutral: report.promptContainsNoAppNames }, null, 2));
  return report;
}

async function live() {
  const { loadLocalEnv } = await dist("extract/env.js");
  const loadedFiles = loadLocalEnv({ root: ROOT });
  const { EXTRACTION_LIMITS } = await dist("extract/limits.js");
  const { countLedgerGenerations } = await dist("extract/durable-budget.js");
  const { ExtractionService } = await dist("server/extract-service.js");
  const { registerExtractedModel } = await dist("server/extraction-registration.js");

  const loaded = loadRecordings();
  const before = budgetSnapshot(countLedgerGenerations);
  const cap = Number.parseInt(process.env["GEMINI_MAX_GENERATION_REQUESTS"] ?? "", 10);
  const startedAt = new Date().toISOString();
  const service = new ExtractionService();
  const result = await service.run({
    neutralLabel: label,
    modelId,
    ...(modelOverride === null ? {} : { model: modelOverride }),
    consent: true,
    clientId: "cli",
    recordings: loaded.map(({ entry, bytes }) => ({
      recordingId: entry.recordingId,
      neutralLabel: entry.neutralLabel,
      bytes: new Uint8Array(bytes),
      durationMs: entry.durationMs,
    })),
  });
  const finishedAt = new Date().toISOString();
  const after = budgetSnapshot(countLedgerGenerations);

  const summary = {
    startedAt,
    finishedAt,
    config: {
      ...configOf(EXTRACTION_LIMITS),
      maxRetries: Number.parseInt(process.env["GEMINI_MAX_RETRIES"] ?? "", 10),
      maxRepairs: Number.parseInt(process.env["GEMINI_MAX_REPAIRS"] ?? "", 10),
      budgetCap: Number.isInteger(cap) ? cap : null,
    },
    request: {
      neutralLabel: label,
      modelId,
      requestedModel: modelOverride ?? EXTRACTION_LIMITS.model,
      recordingIds: loaded.map(({ entry }) => entry.recordingId),
      recordingCount: loaded.length,
    },
    result: {
      status: result.status,
      ...(result.code === undefined ? {} : { code: result.code }),
      ...(result.message === undefined ? {} : { message: result.message }),
      requestId: result.requestId,
      attempts: result.attempts,
      ...(result.repaired === undefined ? {} : { repaired: result.repaired }),
      ...(result.compiledDigest === undefined ? {} : { compiledDigest: result.compiledDigest }),
      diagnostics: result.diagnostics,
      usage: result.usage,
      budget: result.budget,
    },
    before,
    after,
  };
  writeReport("live-run-summary.json", summary);
  writeReport(summaryName, {
    startedAt,
    finishedAt,
    config: summary.config,
    request: summary.request,
    result: summary.result,
  });

  const ledgerTail = existsSync(resolve(ROOT, usageLogPath))
    ? readFileSync(resolve(ROOT, usageLogPath), "utf8").trim().split("\n").slice(-3).map((line) => JSON.parse(line))
    : [];
  writeReport("usage-ledger-tail.json", ledgerTail);
  writeReport("generation-budget-after.json", readJson(budgetStatePath));

  const diagnosticSource = resolve(ROOT, diagnosticsDir, result.requestId);
  const copiedDiagnostics = [];
  if (existsSync(diagnosticSource)) {
    const target = resolve(reportDir, "diagnostics", result.requestId);
    mkdirSync(target, { recursive: true });
    cpSync(diagnosticSource, target, { recursive: true });
    copiedDiagnostics.push(...readdirSafe(diagnosticSource));
  }

  let registration = null;
  let modelPath = null;
  if (result.status === "ok" && result.model !== undefined) {
    modelPath = modelOutPath ?? "reports/el-03-r06/tip-calculator.revised.model.json";
    writeFileSync(resolve(ROOT, modelPath), `${JSON.stringify(result.model, null, 2)}\n`, "utf8");
    registration = registerExtractedModel({ status: result.status, requestId: result.requestId, model: result.model }, label);
  }
  const summaryPath = writeReport("live-run-summary.json", { ...summary, copiedDiagnostics: [...new Set(copiedDiagnostics)], modelPath, registration });
  console.log(JSON.stringify({ status: result.status, code: result.code ?? null, requestId: result.requestId, attempts: result.attempts, modelPath, registration, summaryPath }, null, 2));
  return summary;
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

async function discover() {
  const { loadLocalEnv } = await dist("extract/env.js");
  const loadedFiles = loadLocalEnv({ root: ROOT });
  const { discoverGeminiModels } = await dist("extract/model-discovery.js");
  const { resolveExtractionModel, quotaInfoFromConfig } = await dist("extract/model-catalog.js");
  const key = process.env["GEMINI_API_KEY"];
  const discovery = await discoverGeminiModels(key ?? "");
  const requestedModel = modelOverride ?? "gemini-3.6-flash";
  const report = {
    phase: "discover",
    generatedAt: new Date().toISOString(),
    loadedFiles,
    keyPresent: typeof key === "string" && key.trim() !== "",
    requestedModel,
    modelSelection: resolveExtractionModel(requestedModel),
    discovery: discovery.ok
      ? { status: "ok", fetchedAt: discovery.fetchedAt, count: discovery.models.length, requestedModelListed: discovery.models.some((model) => model.id === requestedModel), ids: discovery.models.map((model) => model.id) }
      : { status: "unavailable", fetchedAt: discovery.fetchedAt, code: discovery.code, message: discovery.message },
    quota: quotaInfoFromConfig(),
  };
  writeReport("model-catalog.json", report);
  console.log(JSON.stringify({ status: report.discovery.status, count: report.discovery.count ?? null, listed: report.discovery.requestedModelListed ?? null, selectable: report.modelSelection.ok, quotaKnown: report.quota.known }, null, 2));
  return report;
}

async function readiness() {
  const { defaultModelRegistry } = await dist("registry/model-registry.js");
  const { registerExtractedModel } = await dist("server/extraction-registration.js");
  const { verifyWithProfile } = await dist("verify/generic.js");
  const { loadProfile } = await dist("verify/profiles.js");
  const { normalizeTieredScenarios } = await dist("verify/contracts.js");
  const { compileModel } = await dist("compiler/compile.js");

  const storeDir = resolve(reportDir, ".readiness-model-store");
  const neutralLabel = "readiness-probe";
  const model = readJson("fixtures/thirdparty/tip-calculator/extracted.model.json");
  const freshModel = readJson("fixtures/import-samples/parcel-postage.model.json");
  const freshRegistration = registerExtractedModel(
    { status: "ok", requestId: "readiness-fresh-request", model: freshModel },
    "readiness-fresh-label",
    { storeDir },
  );
  const skipped = registerExtractedModel({ status: "extraction-failed", requestId: "readiness-failed" }, neutralLabel, { storeDir });
  const registration = registerExtractedModel(
    { status: "ok", requestId: "readiness-request", model },
    neutralLabel,
    { storeDir },
  );
  const registry = defaultModelRegistry({ storeDir });
  const listing = registry.list();
  const registered = listing.models.find((entry) => entry.id === registration?.id) ?? null;
  const duplicate = registerExtractedModel(
    { status: "ok", requestId: "readiness-request-2", model },
    neutralLabel,
    { storeDir },
  );

  const tiers = ["recording", "heldout", "unseen", "boundary"];
  const scenarioFile = readJson("fixtures/thirdparty/tip-calculator/scenarios.json");
  const expectedFile = readJson("fixtures/thirdparty/tip-calculator/expected.json");
  const tieredInput = {};
  for (const tier of tiers) {
    tieredInput[tier] = (scenarioFile.tiers[tier] ?? []).map((scenario) => ({
      id: scenario.id,
      ...(typeof scenario.title === "string" ? { title: scenario.title } : {}),
      steps: scenario.steps,
    }));
  }
  const expected = {};
  for (const tier of tiers) {
    expected[tier] = tieredInput[tier].map((scenario) => ({
      id: scenario.id,
      steps: expectedFile.scenarios[scenario.id]?.steps ?? [],
    }));
  }
  const compiled = compileModel(model);
  const modelActions = compiled.ok ? compiled.compiled.actions.map((action) => ({ id: action.id, label: action.label, kind: action.kind })) : [];
  const report = verifyWithProfile({
    model,
    profile: loadProfile("tip-calculator", ROOT),
    scenarios: normalizeTieredScenarios(tieredInput),
    expected,
    appLabel: "tip-calculator",
    reportExtras: { modelActions },
  });
  const committed = readJson("reports/tip-calculator.verify.json");

  const result = {
    phase: "readiness",
    generatedAt: new Date().toISOString(),
    registration: {
      failedExtractionReturnsNull: skipped === null,
      status: registration?.status ?? null,
      id: registration?.id ?? null,
      duplicateStatus: duplicate?.status ?? null,
      freshModelStatus: freshRegistration?.status ?? null,
      freshModelId: freshRegistration?.id ?? null,
      freshRegisteredCompiles: registry.list().models.find((entry) => entry.id === freshRegistration?.id)?.compiles ?? null,
      freshRegisteredProvenance: registry.list().models.find((entry) => entry.id === freshRegistration?.id)?.sourceKind ?? null,
      provenance: registered?.sourceKind ?? null,
      extracted: registered?.extracted ?? null,
      compiles: registered?.compiles ?? null,
      compiledDigest: registered?.compiledDigest ?? null,
      extractionRequestId: registered?.registration?.extraction?.requestId ?? null,
    },
    genericVerification: {
      reportDigest: report.reportDigest,
      committedReportDigest: committed.reportDigest,
      reproducesCommittedDigest: report.reportDigest === committed.reportDigest,
      overall: report.overall,
      ledgerCounts: {
        confirmed: report.ledger.confirmed.length,
        refuted: report.ledger.refuted.length,
        unexplored: report.ledger.unexplored.length,
        unsupported: report.ledger.unsupported.length,
      },
    },
    routes: {
      extractRouteRegistersModel: readFileSync(resolve(ROOT, "app/api/extract/route.ts"), "utf8").includes("registerExtractedModel(result, neutralLabel)"),
      verifyScenariosRoute: existsSync(resolve(ROOT, "app/api/verify/scenarios/route.ts")),
      evidenceStoreModule: existsSync(resolve(ROOT, "dist/verify/evidence-store.js")),
    },
  };
  rmSync(storeDir, { recursive: true, force: true });
  writeReport("integration-readiness.json", result);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

function analyzeR05() {
  const outcome = readJson("data/extraction-diagnostics/cfce0b04-e1fa-4203-9ed0-b8f5c8c4d981/outcome.json");
  const ledger = readFileSync(resolve(ROOT, usageLogPath), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const entry = ledger.find((item) => item.requestId === outcome.requestId) ?? null;
  const startedMs = Date.parse(outcome.usage[0].startedAt);
  const finishedMs = startedMs + outcome.usage[0].latencyMs;
  return {
    phase: "analyze-r05",
    generatedAt: new Date().toISOString(),
    requestId: outcome.requestId,
    recordedStatus: outcome.status,
    recordedCode: outcome.code,
    providerMessage: outcome.message,
    usage: outcome.usage,
    ledgerEntry: entry,
    timing: {
      startedAt: outcome.usage[0].startedAt,
      startedMs,
      finishedAt: new Date(finishedMs).toISOString(),
      latencyMs: outcome.usage[0].latencyMs,
      localGenerateTimeoutMs: 300000,
      finishedBeforeLocalTimeout: outcome.usage[0].latencyMs < 300000,
      marginMs: 300000 - outcome.usage[0].latencyMs,
    },
    classification: {
      observedCode: outcome.code,
      localClientTimeoutCode: "EXTRACTION_TIMEOUT",
      providerHttpStatus: outcome.usage[0].httpStatus,
      providerStatus: "DEADLINE_EXCEEDED",
      verdict:
        "Provider-side deadline: the error is a provider HTTP 504 JSON body (DEADLINE_EXCEEDED) surfaced before the 300000 ms local generate timeout and classified as GEMINI_ERROR, not as EXTRACTION_TIMEOUT, which is what our own TimeoutError and the SDK's client-side timeout (APIConnectionTimeoutError) both produce.",
    },
  };
}

const handlers = { preflight, offline, live, discover, readiness, "analyze-r05": analyzeR05 };
if (!(phase in handlers)) {
  console.error(`unknown phase ${phase}; expected preflight|offline|live|discover|readiness|analyze-r05`);
  process.exit(2);
}
const result = await handlers[phase]();
if (phase === "analyze-r05") {
  writeReport("r05-504-analysis.json", result);
  console.log(JSON.stringify(result, null, 2));
}
if (phase === "offline" && result && result.ok !== true) process.exitCode = 1;
