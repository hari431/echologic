import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { GET as libraryGet } from "../app/api/library/route.js";
import { Sidebar } from "../app/components/Sidebar.js";
import { budgetAriaLabel, budgetBlockDetail, budgetBlockHead, budgetMetricNote, budgetMetricValue, budgetUsedLabel } from "../app/lib/budget.js";
import { compileModel } from "../src/compiler/compile.js";
import { createFsDiagnosticsStore } from "../src/extract/diagnostics-store.js";
import { BudgetStateError, DurableGenerationBudget, countLedgerGenerations } from "../src/extract/durable-budget.js";
import { ModelRegistry, slugify } from "../src/registry/model-registry.js";
import { registerExtractedModel } from "../src/server/extraction-registration.js";
import { resetSessionState, resolveSession, sessionPaths, createSessionToken, verifySessionToken } from "../src/server/sessions.js";
import { resetRouteGuards } from "../src/server/route-guards.js";
import { ExtractionService, setSharedExtractionService } from "../src/server/extract-service.js";
import type { OperatingConfig } from "../src/server/operating-mode.js";
import { loadEvidence, saveEvidence, listEvidenceSummaries } from "../src/verify/evidence-store.js";
import { REPO_ROOT } from "./helpers.js";

const SAMPLE_MODEL = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/import-samples/parcel-postage.model.json"), "utf8")) as Record<string, unknown>;
const SAMPLE_BUNDLE = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/import-samples/parcel-postage.scenarios.json"), "utf8")) as Record<string, unknown>;
const tempDirs: string[] = [];

function tempDir(prefix = "echologic-qa06-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sampleModel(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(SAMPLE_MODEL)) as Record<string, unknown>;
}

function variantModel(suffix: string): Record<string, unknown> {
  const model = sampleModel();
  const source = model["source"] as Record<string, unknown>;
  source["modelId"] = `synthetic-parcel-postage-${suffix}`;
  source["neutralLabel"] = `parcel-postage-${suffix}`;
  return model;
}

function tempRegistry(): { registry: ModelRegistry; storeDir: string } {
  const storeDir = tempDir("echologic-qa06-store-");
  return { registry: new ModelRegistry({ rootDir: REPO_ROOT, storeDir }), storeDir };
}

function usageLine(index: number): string {
  return JSON.stringify({ requestId: `r-${index}`, purpose: index % 3 === 0 ? "repair" : "extract", ok: true });
}

const ORIGINAL_ENV = { ...process.env };
const ENV_KEYS = [
  "ECHOLOGIC_MODE",
  "ECHOLOGIC_SESSION_SECRET",
  "ECHOLOGIC_PUBLIC_ORIGIN",
  "ECHOLOGIC_DATA_DIR",
  "ECHOLOGIC_MODEL_STORE",
  "ECHOLOGIC_EVIDENCE_STORE",
  "GEMINI_API_KEY",
  "EXTRACTION_DIAGNOSTICS",
];

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv();
  resetRouteGuards();
  resetSessionState();
  setSharedExtractionService(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("EL-QA-06 model registry persistence and recovery", () => {
  it("keeps unrelated valid models accessible when one stored artifact is corrupt and reference models stay intact", () => {
    const { registry, storeDir } = tempRegistry();
    const first = registry.register({ model: sampleModel(), provenance: "offline-import" });
    const second = registry.register({ model: variantModel("broken"), provenance: "offline-import" });
    expect(first.status).toBe("registered");
    expect(second.status).toBe("registered");
    if (first.status !== "registered" || second.status !== "registered") return;

    writeFileSync(resolve(storeDir, "models", `${second.id}.json`), "{ not valid json", "utf8");
    const listing = registry.list();
    expect(listing.builtinCount).toBe(4);
    expect(listing.models.map((model) => model.id)).toContain("reference-shopping");
    expect(listing.models.find((model) => model.id === first.id)?.state).toBe("valid");
    expect(listing.models.some((model) => model.id === second.id)).toBe(false);
    expect(listing.invalid.find((entry) => entry.id === second.id)?.message).toMatch(/could not be read/i);
  });

  it("flags a compiled artifact whose contents no longer match its registered metadata", () => {
    const { registry, storeDir } = tempRegistry();
    const registered = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(registered.status).toBe("registered");
    if (registered.status !== "registered") return;

    writeFileSync(resolve(storeDir, "models", `${registered.id}.json`), `${JSON.stringify(variantModel("swapped"), null, 2)}\n`, "utf8");
    const listing = registry.list();
    expect(listing.models.some((model) => model.id === registered.id)).toBe(false);
    expect(registry.find(registered.id)).toBeNull();
    expect(listing.invalid.find((entry) => entry.id === registered.id)?.message).toMatch(/does not match/i);
  });

  it("repairs a missing artifact on re-registration without accumulating duplicate manifest entries", () => {
    const { registry, storeDir } = tempRegistry();
    const first = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(first.status).toBe("registered");
    if (first.status !== "registered") return;
    rmSync(resolve(storeDir, "models", `${first.id}.json`));
    expect(registry.find(first.id)).toBeNull();

    const again = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(again.status).toBe("registered");
    const manifest = JSON.parse(readFileSync(resolve(storeDir, "index.json"), "utf8")) as { models: unknown[] };
    expect(manifest.models).toHaveLength(1);
    const listing = registry.list();
    expect(listing.invalid).toEqual([]);
    expect(listing.models.find((model) => model.id === first.id)?.state).toBe("valid");
  });

  it("reports unavailable storage as a structured failure without touching built-in models", () => {
    const base = tempDir();
    const storeDir = join(base, "store-is-a-file");
    writeFileSync(storeDir, "blocking file", "utf8");
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir });
    let result: ReturnType<ModelRegistry["register"]> | undefined;
    expect(() => {
      result = registry.register({ model: sampleModel(), provenance: "offline-import" });
    }).not.toThrow();
    expect(result?.status).toBe("store-corrupt");
    if (result?.status === "store-corrupt") expect(result.message).toMatch(/unavailable/i);
    const listing = registry.list();
    expect(listing.builtinCount).toBe(4);
    expect(listing.models.every((model) => model.origin === "builtin")).toBe(true);
  });

  it("cleans up partial writes and leaves no lock or index behind when the store cannot be written", () => {
    const { registry, storeDir } = tempRegistry();
    writeFileSync(resolve(storeDir, "models"), "file blocking the models directory", "utf8");
    const blocked = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(blocked.status).toBe("store-corrupt");
    expect(existsSync(resolve(storeDir, "index.json"))).toBe(false);
    expect(existsSync(resolve(storeDir, "registry.lock"))).toBe(false);

    const compiled = compileModel(sampleModel());
    if (!compiled.ok) throw new Error("sample model must compile");
    const expectedId = `import-${slugify(compiled.compiled.compiledFrom.modelId, 40)}-${compiled.digest.slice(0, 12)}`;
    const renameStore = tempDir("echologic-qa06-rename-");
    mkdirSync(resolve(renameStore, "models", `${expectedId}.json`), { recursive: true });
    const renameRegistry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir: renameStore });
    const failedRename = renameRegistry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(failedRename.status).toBe("store-corrupt");
    expect(existsSync(resolve(renameStore, "index.json"))).toBe(false);
    expect(existsSync(resolve(renameStore, "registry.lock"))).toBe(false);
    const modelEntries = readdirSync(resolve(renameStore, "models"));
    expect(modelEntries.filter((name) => name.includes(".tmp-"))).toEqual([]);
    expect(modelEntries).toContain(`${expectedId}.json`);
  });

  it("ignores orphaned artifacts, temporary files and interrupted locks in the listing", () => {
    const { registry, storeDir } = tempRegistry();
    mkdirSync(resolve(storeDir, "models"), { recursive: true });
    writeFileSync(resolve(storeDir, "models", "import-orphan-artifact.json"), JSON.stringify(sampleModel()), "utf8");
    writeFileSync(resolve(storeDir, "models", "import-orphan-artifact.json.tmp-1-1"), "{ partial", "utf8");
    writeFileSync(resolve(storeDir, "registry.lock"), JSON.stringify({ pid: 999_999, hostname: "dead-host", acquiredAt: "2020-01-01T00:00:00.000Z" }), "utf8");
    const listing = registry.list();
    expect(listing.userCount).toBe(0);
    expect(listing.builtinCount).toBe(4);
    expect(listing.invalid).toEqual([]);
    expect(registry.find("import-orphan-artifact")).toBeNull();

    const registered = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(registered.status).toBe("registered");
    expect(existsSync(resolve(storeDir, "registry.lock"))).toBe(false);
  });

  it("refuses to register into a corrupted index while leaving unrelated reference models usable", () => {
    const { registry, storeDir } = tempRegistry();
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(resolve(storeDir, "index.json"), "{ broken", "utf8");
    const refused = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(refused.status).toBe("store-corrupt");
    expect(readFileSync(resolve(storeDir, "index.json"), "utf8")).toBe("{ broken");
    const listing = registry.list();
    expect(listing.manifestError).toMatch(/unreadable/i);
    expect(listing.builtinCount).toBe(4);
  });
});

describe("EL-QA-06 verification evidence persistence", () => {
  it("persists validated evidence across a reload and rejects malformed bundles without writing files", () => {
    const dir = tempDir("echologic-qa06-evidence-");
    const saved = saveEvidence("import-model-qa06", SAMPLE_BUNDLE, { dir });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const reloaded = loadEvidence("import-model-qa06", { dir });
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) {
      expect(reloaded.stored.modelId).toBe("import-model-qa06");
      expect(reloaded.stored.bundleDigest).toBe(saved.stored.bundleDigest);
      expect(reloaded.summary.profileId).toBe("parcel-postage");
    }
    expect(listEvidenceSummaries(["import-model-qa06"], { dir }).map((entry) => entry.modelId)).toEqual(["import-model-qa06"]);

    const invalid = saveEvidence("import-model-qa06-invalid", { schemaVersion: 1, profile: {}, scenarios: {}, expected: {} }, { dir });
    expect(invalid.ok).toBe(false);
    expect(existsSync(resolve(dir, "import-model-qa06-invalid.json"))).toBe(false);
  });

  it("rejects evidence whose model association or bundle digest was tampered with", () => {
    const dir = tempDir("echologic-qa06-evidence-");
    const saved = saveEvidence("import-association-a", SAMPLE_BUNDLE, { dir });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const original = readFileSync(resolve(dir, "import-association-a.json"), "utf8");

    writeFileSync(resolve(dir, "import-association-b.json"), original, "utf8");
    const crossModel = loadEvidence("import-association-b", { dir });
    expect(crossModel.ok).toBe(false);
    if (!crossModel.ok) expect(crossModel.reason).toBe("corrupt");

    const wrongModelId = JSON.parse(original) as Record<string, unknown>;
    wrongModelId["modelId"] = "import-someone-else";
    writeFileSync(resolve(dir, "import-association-a.json"), JSON.stringify(wrongModelId), "utf8");
    const mismatched = loadEvidence("import-association-a", { dir });
    expect(mismatched.ok).toBe(false);

    const tamperedBundle = JSON.parse(original) as { bundle: { title?: string } };
    tamperedBundle.bundle.title = "stale evidence from another model";
    writeFileSync(resolve(dir, "import-association-a.json"), JSON.stringify(tamperedBundle), "utf8");
    const tampered = loadEvidence("import-association-a", { dir });
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) expect(tampered.message).toMatch(/failed validation/i);
    expect(listEvidenceSummaries([], { dir })).toEqual([]);
  });

  it("handles missing and damaged evidence files without throwing and keeps model associations separate", () => {
    const dir = tempDir("echologic-qa06-evidence-");
    expect(loadEvidence("import-never-saved", { dir })).toMatchObject({ ok: false, reason: "missing" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "import-truncated.json"), "{ \"schemaVersion\": 1,", "utf8");
    const truncated = loadEvidence("import-truncated", { dir });
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.reason).toBe("corrupt");

    const saved = saveEvidence("import-model-one", SAMPLE_BUNDLE, { dir });
    expect(saved.ok).toBe(true);
    expect(loadEvidence("import-model-two", { dir }).ok).toBe(false);
    expect(listEvidenceSummaries(["import-model-one", "import-model-two"], { dir }).map((entry) => entry.modelId)).toEqual(["import-model-one"]);
  });

  it("leaves no temporary file behind when an evidence write fails", () => {
    const dir = tempDir("echologic-qa06-evidence-");
    mkdirSync(resolve(dir, "import-blocked-write.json"), { recursive: true });
    expect(() => saveEvidence("import-blocked-write", SAMPLE_BUNDLE, { dir })).toThrow();
    const leftovers = readdirSync(dir).filter((name) => name.includes(".tmp-"));
    expect(leftovers).toEqual([]);
  });
});

describe("EL-QA-06 interrupted operation recovery", () => {
  it("never registers a failed extraction and reports a storage failure after a successful extraction honestly", () => {
    const storeDir = tempDir("echologic-qa06-extract-");
    const failed = registerExtractedModel({ status: "extraction-failed", requestId: "req-failed" }, "demo", { rootDir: REPO_ROOT, storeDir });
    expect(failed).toBeNull();
    expect(existsSync(resolve(storeDir, "index.json"))).toBe(false);

    const blockedStore = join(tempDir("echologic-qa06-extract-"), "blocked-store");
    writeFileSync(blockedStore, "file blocking store", "utf8");
    const summary = registerExtractedModel(
      { status: "ok", requestId: "req-ok", model: variantModel("extracted") as never },
      "demo",
      { rootDir: REPO_ROOT, storeDir: blockedStore },
    );
    expect(summary?.status).toBe("store-corrupt");
    if (summary?.status === "store-corrupt") expect(summary.message).toMatch(/unavailable/i);
  });

  it("keeps diagnostics best-effort when storage is unavailable and tolerates an incomplete interrupted run", () => {
    const blockedDir = join(tempDir("echologic-qa06-diag-"), "diagnostics-file");
    writeFileSync(blockedDir, "not a directory", "utf8");
    const blocked = createFsDiagnosticsStore({ dir: blockedDir });
    expect(() =>
      blocked.recordRawResponse({
        requestId: "req-1",
        purpose: "extract",
        attempt: 0,
        model: "gemini-3.8-flash",
        receivedAt: "2027-01-02T00:00:00.000Z",
        text: "partial response",
        truncated: false,
      }),
    ).not.toThrow();
    expect(() =>
      blocked.recordOutcome({
        requestId: "req-1",
        model: "gemini-3.8-flash",
        recordedAt: "2027-01-02T00:00:00.000Z",
        status: "extraction-failed",
        attempts: 1,
        repaired: false,
        diagnostics: [],
        normalization: [],
        usage: [],
      }),
    ).not.toThrow();

    const dir = tempDir("echologic-qa06-diag-");
    const store = createFsDiagnosticsStore({ dir });
    store.recordRawResponse({
      requestId: "req-interrupted",
      purpose: "extract",
      attempt: 0,
      model: "gemini-3.8-flash",
      receivedAt: "2027-01-02T00:00:00.000Z",
      text: "raw response without an outcome",
      truncated: false,
    });
    const requestDir = resolve(dir, "req-interrupted");
    expect(existsSync(resolve(requestDir, "raw-extract-0.txt"))).toBe(true);
    expect(existsSync(resolve(requestDir, "outcome.json"))).toBe(false);
  });
});

describe("EL-QA-06 budget and ledger integrity", () => {
  it("keeps consumed usage and refuses requests when the configured limit is below the persisted ledger", async () => {
    const dir = tempDir("echologic-qa06-budget-");
    const usageLog = join(dir, "extraction-usage.jsonl");
    const statePath = join(dir, "generation-budget.json");
    writeFileSync(usageLog, `${Array.from({ length: 17 }, (_, index) => usageLine(index)).join("\n")}\n`, "utf8");
    const budget = new DurableGenerationBudget({ limit: 14, usageLogPath: usageLog, statePath });
    expect(budget.usedCount()).toBe(17);
    expect(budget.remaining()).toBe(0);
    expect(budget.verifyState()).toEqual({ ok: true, used: 17 });
    expect(await budget.tryReserve()).toBe(false);
    expect(existsSync(statePath)).toBe(false);
    expect(readFileSync(usageLog, "utf8").trim().split("\n")).toHaveLength(17);

    const service = new ExtractionService({ apiKey: "test-key", usageLogPath: usageLog, budgetStatePath: statePath, budgetLimit: 14 });
    expect(service.budgetSnapshot()).toEqual({ limit: 14, used: 17, remaining: 0 });
  });

  it("fails closed when budget storage is unavailable or the state is malformed without resetting usage", async () => {
    const dir = tempDir("echologic-qa06-budget-");
    const usageLog = join(dir, "extraction-usage.jsonl");
    writeFileSync(usageLog, `${Array.from({ length: 2 }, (_, index) => usageLine(index)).join("\n")}\n`, "utf8");

    const blocked = join(dir, "blocked-path");
    writeFileSync(blocked, "not a directory", "utf8");
    const unavailable = new DurableGenerationBudget({
      limit: 5,
      usageLogPath: usageLog,
      statePath: join(blocked, "state.json"),
      lockPath: join(blocked, "state.lock"),
    });
    expect(unavailable.usedCount()).toBe(2);
    await expect(unavailable.tryReserve()).rejects.toBeInstanceOf(BudgetStateError);
    expect(unavailable.usedCount()).toBe(2);

    const statePath = join(dir, "malformed-state.json");
    writeFileSync(statePath, "{ not json", "utf8");
    const malformed = new DurableGenerationBudget({ limit: 5, usageLogPath: usageLog, statePath });
    expect(malformed.verifyState().ok).toBe(false);
    await expect(malformed.tryReserve()).rejects.toBeInstanceOf(BudgetStateError);
    expect(readFileSync(statePath, "utf8")).toBe("{ not json");
  });

  it("counts a reservation left by an interrupted request and ignores malformed ledger lines", async () => {
    const dir = tempDir("echologic-qa06-budget-");
    const usageLog = join(dir, "extraction-usage.jsonl");
    writeFileSync(usageLog, `${usageLine(1)}\n{ partially written\n`, "utf8");
    const statePath = join(dir, "state.json");
    writeFileSync(statePath, JSON.stringify({ schemaVersion: 1, baselineUsed: 1, reserved: 1, updatedAt: "2027-01-02T00:00:00.000Z" }), "utf8");
    expect(countLedgerGenerations(usageLog)).toBe(1);
    const budget = new DurableGenerationBudget({ limit: 2, usageLogPath: usageLog, statePath });
    expect(budget.usedCount()).toBe(2);
    expect(budget.remaining()).toBe(0);
    expect(await budget.tryReserve()).toBe(false);
    const resumed = new DurableGenerationBudget({ limit: 2, usageLogPath: usageLog, statePath });
    expect(resumed.usedCount()).toBe(2);
  });

  it("distinguishes configured limits from consumed usage in the local budget display", () => {
    const over = { limit: 14, used: 17, remaining: 0 };
    expect(budgetUsedLabel(over)).toBe("17 used · configured limit 14");
    expect(budgetMetricValue(over)).toBe("17");
    expect(budgetMetricNote(over)).toContain("configured limit 14");
    expect(budgetBlockHead(over)).toBe("17");
    expect(budgetBlockDetail(over)).toContain("configured limit 14");
    expect(budgetAriaLabel(over)).toContain("configured limit of 14");

    const normal = { limit: 14, used: 14, remaining: 0 };
    expect(budgetUsedLabel(normal)).toBe("14/14 used");
    expect(budgetMetricValue(normal)).toBe("14/14");
    expect(budgetBlockHead(normal)).toBe("14 / 14");

    const markup = renderToStaticMarkup(
      <Sidebar
        active="laboratory"
        open={false}
        status={{ budget: over, usage: [], geminiKeyConfigured: false }}
        onNavigate={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(markup).toContain("17 used · configured limit 14");
    expect(markup).not.toContain("17/14 used");
  });
});

describe("EL-QA-06 public session persistence", () => {
  const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

  function publicConfig(dataDir: string): OperatingConfig {
    return {
      mode: "public",
      dataDir,
      sessionSecret: SECRET,
      publicOrigin: "https://example.org",
      publicReady: true,
      configIssues: [],
      secureCookies: true,
    };
  }

  it("refreshes session activity so an active session survives retention pruning", () => {
    const dir = tempDir("echologic-qa06-session-");
    const config = publicConfig(dir);
    const token = createSessionToken("a".repeat(32), SECRET);
    const request = new Request("https://example.org/api/library", { headers: { cookie: `echologic_session=${token}` } });
    const first = resolveSession(request, config, new Date());
    expect(first.created).toBe(false);
    expect(first.sessionId).toBe("a".repeat(32));
    const paths = sessionPaths(dir, "a".repeat(32));
    mkdirSync(paths.registryDir, { recursive: true });
    writeFileSync(join(paths.registryDir, "index.json"), JSON.stringify({ schemaVersion: 1, models: [{ id: "persisted" }] }), "utf8");
    const longAgo = new Date(Date.now() - 30 * 60 * 60 * 1000);
    utimesSync(paths.metaPath, longAgo, longAgo);
    utimesSync(paths.dir, longAgo, longAgo);

    resetSessionState();
    const resumed = resolveSession(request, config, new Date());
    expect(resumed.created).toBe(false);
    expect(resumed.sessionId).toBe("a".repeat(32));
    expect(existsSync(paths.dir)).toBe(true);
    expect(existsSync(join(paths.registryDir, "index.json"))).toBe(true);
    expect(verifySessionToken(token, SECRET)).toBe("a".repeat(32));
  });

  it("reports unavailable session storage without issuing a session or partial state", async () => {
    const base = tempDir("echologic-qa06-session-");
    const blockedDataDir = join(base, "data-is-a-file");
    writeFileSync(blockedDataDir, "blocking file", "utf8");
    process.env.ECHOLOGIC_MODE = "public";
    process.env.ECHOLOGIC_SESSION_SECRET = SECRET;
    delete process.env.ECHOLOGIC_PUBLIC_ORIGIN;
    process.env.ECHOLOGIC_DATA_DIR = blockedDataDir;
    resetSessionState();
    resetRouteGuards();
    setSharedExtractionService(new ExtractionService({ usageLogPath: join(base, "usage.jsonl"), budgetStatePath: join(base, "budget.json") }));

    const response = await libraryGet(new Request("http://localhost/api/library"));
    expect(response.status).toBe(503);
    expect(response.headers.get("set-cookie")).toBeNull();
    const payload = (await response.json()) as { error?: string };
    expect(payload.error).toBe("session-storage-unavailable");
    expect(existsSync(blockedDataDir)).toBe(true);
  });
});
