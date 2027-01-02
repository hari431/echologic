import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ModelRegistry,
  defaultModelRegistry,
  defaultStoreDir,
  isSafeModelId,
  sanitizeImportedFrom,
  slugify,
} from "../src/registry/model-registry.js";
import { findModel, listModels, loadRegistryState } from "../src/server/lab-library.js";
import { registerExtractedModel } from "../src/server/extraction-registration.js";
import { buildModel, REPO_ROOT } from "./helpers.js";
import { compileModel } from "../src/compiler/compile.js";

const SAMPLE_MODEL_PATH = resolve(REPO_ROOT, "fixtures/import-samples/parcel-postage.model.json");
const tempDirs: string[] = [];

function tempDir(prefix = "echologic-registry-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function tempRegistry(): { registry: ModelRegistry; storeDir: string } {
  const storeDir = tempDir();
  return { registry: new ModelRegistry({ rootDir: REPO_ROOT, storeDir }), storeDir };
}

function sampleModel(): Record<string, unknown> {
  return JSON.parse(readFileSync(SAMPLE_MODEL_PATH, "utf8")) as Record<string, unknown>;
}

function variantModel(suffix: string): Record<string, unknown> {
  const model = sampleModel();
  const source = model["source"] as Record<string, unknown>;
  source["modelId"] = `synthetic-parcel-postage-${suffix}`;
  source["neutralLabel"] = `parcel-postage-${suffix}`;
  return model;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("EL-AUDIT-R02 manifest-backed model registry", () => {
  it("lists the four committed reference models from the catalog manifest with provenance intact", () => {
    const previous = process.env["ECHOLOGIC_MODEL_STORE"];
    process.env["ECHOLOGIC_MODEL_STORE"] = tempDir();
    try {
      const models = listModels();
      expect(models.map((model) => model.id)).toEqual([
        "reference-shopping",
        "reference-booking",
        "live-shopping-recovered",
        "tip-calculator-extracted",
      ]);
      expect(models.every((model) => model.origin === "builtin")).toBe(true);
      expect(models.every((model) => model.compiles)).toBe(true);
      const recovered = models.find((model) => model.id === "live-shopping-recovered");
      expect(recovered?.compiledDigest).toBe("93fabcf0c7f12322fa386c4ee387d6edc106d89c508eec52472affcc96768ef7");
      expect(recovered?.sourceKind).toBe("recovered-gemini");
      const catalog = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/models/catalog.json"), "utf8")) as { models: Array<{ id: string }> };
      expect(catalog.models.map((entry) => entry.id)).toEqual(models.map((model) => model.id));
    } finally {
      if (previous !== undefined) process.env["ECHOLOGIC_MODEL_STORE"] = previous;
      else delete process.env["ECHOLOGIC_MODEL_STORE"];
    }
  });

  it("registers a valid offline import with a stable id, digest and provenance, and survives a restart", () => {
    const { registry, storeDir } = tempRegistry();
    const model = sampleModel();
    const compiled = compileModel(model);
    if (!compiled.ok) throw new Error("sample model must compile");
    const first = registry.register({ model, provenance: "offline-import", importedFrom: "C:\\Users\\someone\\parcel-postage.model.json" });
    expect(first.status).toBe("registered");
    if (first.status !== "registered") return;
    expect(isSafeModelId(first.id)).toBe(true);
    expect(first.id.startsWith("import-synthetic-parcel-postage-v1-")).toBe(true);
    expect(first.entry.sourceKind).toBe("offline-import");
    expect(first.entry.extracted).toBe(false);
    expect(first.entry.label.toLowerCase()).toContain("not a gemini extraction result");
    expect(first.entry.compiledDigest).toBe(compiled.digest);
    expect(first.entry.sourceModelDigest).toBe(compiled.compiled.compiledFrom.sourceModelDigest);
    expect(first.entry.registration?.importedFrom).toBe("parcel-postage.model.json");
    expect(first.entry.origin).toBe("user");

    const restarted = new ModelRegistry({ rootDir: REPO_ROOT, storeDir });
    const reloaded = restarted.find(first.id);
    expect(reloaded?.compiledDigest).toBe(compiled.digest);
    expect(reloaded?.sourceKind).toBe("offline-import");
    expect(reloaded?.registration?.sourceKind).toBe("offline-import");
    expect(reloaded?.model).toEqual(model);
    expect(restarted.list().userCount).toBe(1);
    expect(restarted.list().models).toHaveLength(5);

    const manifest = JSON.parse(readFileSync(resolve(storeDir, "index.json"), "utf8")) as { models: Array<{ id: string; file: string }> };
    expect(manifest.models).toHaveLength(1);
    expect(manifest.models[0]?.file).toBe(`models/${first.id}.json`);

    const elsewhere = tempRegistry().registry.register({ model, provenance: "offline-import" });
    expect(elsewhere.status).toBe("registered");
    if (elsewhere.status === "registered") expect(elsewhere.id).toBe(first.id);
  });

  it("prevents duplicate registrations of the same compiled model", () => {
    const { registry } = tempRegistry();
    const model = sampleModel();
    const first = registry.register({ model, provenance: "offline-import" });
    expect(first.status).toBe("registered");
    const second = registry.register({ model, provenance: "offline-import", name: "Renamed copy" });
    expect(second.status).toBe("duplicate");
    if (first.status === "registered" && second.status === "duplicate") {
      expect(second.existingId).toBe(first.id);
    }
    expect(registry.list().userCount).toBe(1);

    const referenceModel = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/reference/booking.model.json"), "utf8")) as unknown;
    const duplicateOfBuiltin = registry.register({ model: referenceModel, provenance: "offline-import" });
    expect(duplicateOfBuiltin.status).toBe("duplicate");
    if (duplicateOfBuiltin.status === "duplicate") expect(duplicateOfBuiltin.existingId).toBe("reference-booking");
    expect(registry.list().userCount).toBe(1);
  });

  it("rejects invalid and non-compiling models without writing artifacts", () => {
    const { registry, storeDir } = tempRegistry();
    const invalidShape = registry.register({ model: { hello: "world" }, provenance: "offline-import" });
    expect(invalidShape.status).toBe("invalid-model");
    if (invalidShape.status === "invalid-model") {
      expect(invalidShape.diagnostics.length).toBeGreaterThan(0);
      expect(invalidShape.diagnostics.some((diagnostic) => diagnostic.code === "MODEL_SCHEMA")).toBe(true);
    }
    const nonCompiling = buildModel((model) => {
      model.transitions[1].to = "scr-does-not-exist";
    });
    const broken = registry.register({ model: nonCompiling, provenance: "offline-import" });
    expect(broken.status).toBe("invalid-model");
    if (broken.status === "invalid-model") {
      expect(broken.diagnostics.some((diagnostic) => diagnostic.code === "MODEL_UNKNOWN_TRANSITION_SCREEN")).toBe(true);
    }
    expect(existsSync(resolve(storeDir, "index.json"))).toBe(false);
    expect(existsSync(resolve(storeDir, "models"))).toBe(false);
    expect(registry.list().userCount).toBe(0);
  });

  it("registers only successfully validated and compiled Gemini extraction results", () => {
    const { storeDir } = tempRegistry();
    const failed = registerExtractedModel({ status: "invalid-model", requestId: "req-1" }, "demo", { rootDir: REPO_ROOT, storeDir });
    expect(failed).toBeNull();
    expect(existsSync(resolve(storeDir, "index.json"))).toBe(false);

    const model = buildModel((candidate) => {
      candidate.source.modelId = "extraction-live-demo-v1";
      candidate.source.neutralLabel = "live-demo";
    });
    const ok = registerExtractedModel({ status: "ok", requestId: "req-2", model }, "live-demo", { rootDir: REPO_ROOT, storeDir });
    expect(ok?.status).toBe("registered");
    if (ok?.status !== "registered") return;
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir });
    const entry = registry.find(ok.id);
    expect(entry?.sourceKind).toBe("live-gemini");
    expect(entry?.extracted).toBe(true);
    expect(entry?.registration?.extraction?.requestId).toBe("req-2");
    expect(entry?.compiledDigest).toBe(compileModel(model).ok ? (compileModel(model) as { digest: string }).digest : null);
    expect(entry?.label.toLowerCase()).toContain("live gemini extraction");
  });

  it("generates safe identifiers and never trusts imported filenames", () => {
    expect(isSafeModelId("import-demo-abc123")).toBe(true);
    expect(isSafeModelId("../../evil")).toBe(false);
    expect(isSafeModelId("Import-Upper")).toBe(false);
    expect(isSafeModelId("a")).toBe(false);
    expect(slugify("../../Sneaky Model!!")).toBe("sneaky-model");
    expect(slugify("")).toBe("model");
    expect(sanitizeImportedFrom("C:\\Users\\evil\\..\\parcel.json")).toBe("parcel.json");
    expect(sanitizeImportedFrom("../../etc/passwd")).toBe("passwd");
    expect(sanitizeImportedFrom("evil\0name.json")).toBe("evil_name.json");

    const { registry, storeDir } = tempRegistry();
    const result = registry.register({ model: variantModel("safe"), provenance: "offline-import", importedFrom: "../../../outside/model.json" });
    expect(result.status).toBe("registered");
    if (result.status !== "registered") return;
    expect(isSafeModelId(result.id)).toBe(true);
    expect(result.id).not.toContain("..");
    expect(result.id).not.toContain("/");
    expect(result.entry.registration?.importedFrom).toBe("model.json");
    const storedFile = resolve(storeDir, `models/${result.id}.json`);
    expect(existsSync(storedFile)).toBe(true);
    expect(resolve(storeDir, "models", result.id).startsWith(resolve(storeDir))).toBe(true);
  });

  it("ignores registry entries that point outside the store or duplicate an id", () => {
    const { registry, storeDir } = tempRegistry();
    const outside = tempDir("echologic-outside-");
    writeFileSync(resolve(outside, "escaped.json"), JSON.stringify(variantModel("escaped")), "utf8");
    mkdirSync(resolve(storeDir, "models"), { recursive: true });
    writeFileSync(
      resolve(storeDir, "index.json"),
      JSON.stringify({
        schemaVersion: 1,
        models: [
          {
            id: "import-escape-attempt",
            name: "Escape attempt",
            sourceKind: "offline-import",
            extracted: false,
            label: "Offline import",
            file: "../outside/escaped.json",
            app: null,
            storedAt: "2027-01-02T00:00:00.000Z",
            modelId: "synthetic-parcel-postage-escaped",
            compiledDigest: "x",
            sourceModelDigest: "y",
          },
        ],
      }),
      "utf8",
    );
    const listing = registry.list();
    expect(listing.models.some((model) => model.id === "import-escape-attempt")).toBe(false);
    expect(listing.invalid.some((entry) => entry.id === "import-escape-attempt")).toBe(true);
    expect(registry.find("import-escape-attempt")).toBeNull();
    expect(findModel("../../fixtures/reference/booking.model.json")).toBeNull();
  });

  it("reports corrupted artifacts and a corrupted index instead of crashing", () => {
    const { registry, storeDir } = tempRegistry();
    mkdirSync(resolve(storeDir, "models"), { recursive: true });
    writeFileSync(resolve(storeDir, "models/import-corrupt.json"), "{ not json", "utf8");
    writeFileSync(
      resolve(storeDir, "index.json"),
      JSON.stringify({
        schemaVersion: 1,
        models: [
          {
            id: "import-corrupt",
            name: "Corrupted artifact",
            sourceKind: "offline-import",
            extracted: false,
            label: "Offline import",
            file: "models/import-corrupt.json",
            app: null,
            storedAt: "2027-01-02T00:00:00.000Z",
            modelId: "synthetic-parcel-postage-v1",
            compiledDigest: "x",
            sourceModelDigest: "y",
          },
        ],
      }),
      "utf8",
    );
    const listing = registry.list();
    expect(listing.models.map((model) => model.id)).toContain("reference-shopping");
    expect(listing.models.some((model) => model.id === "import-corrupt")).toBe(false);
    expect(listing.invalid.find((entry) => entry.id === "import-corrupt")?.message).toMatch(/could not be read/i);

    writeFileSync(resolve(storeDir, "index.json"), "corrupted", "utf8");
    const corruptIndex = registry.list();
    expect(corruptIndex.manifestError).toMatch(/unreadable/i);
    expect(corruptIndex.models).toHaveLength(4);
    const refused = registry.register({ model: sampleModel(), provenance: "offline-import" });
    expect(refused.status).toBe("store-corrupt");
    expect(readFileSync(resolve(storeDir, "index.json"), "utf8")).toBe("corrupted");
  });

  it("serialises concurrent registrations from independent processes without losing entries", async () => {
    const storeDir = tempDir("echologic-concurrent-");
    const workDir = tempDir("echologic-concurrent-models-");
    const worker = resolve(REPO_ROOT, "tests/helpers/registry-worker.mts");
    const files = ["alpha", "beta"].map((suffix) => {
      const path = resolve(workDir, `parcel-${suffix}.json`);
      writeFileSync(path, JSON.stringify(variantModel(suffix)), "utf8");
      return path;
    });
    const runWorker = (modelPath: string): Promise<{ code: number | null; stdout: string; stderr: string }> =>
      new Promise((resolvePromise) => {
        const child = spawn(process.execPath, ["--import", "tsx", worker, storeDir, modelPath], { cwd: REPO_ROOT, windowsHide: true });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
        child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
        child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
        child.on("error", (error) => resolvePromise({ code: 1, stdout, stderr: error.message }));
      });
    const results = await Promise.all(files.map(runWorker));
    for (const result of results) {
      expect(result.code, result.stderr).toBe(0);
      const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).pop() ?? "{}") as { status?: string };
      expect(parsed.status).toBe("registered");
    }
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir });
    expect(registry.list().userCount).toBe(2);
    expect(existsSync(resolve(storeDir, "registry.lock"))).toBe(false);
  }, 30_000);

  it("refuses to overwrite the index while another writer holds the lock", () => {
    const { registry, storeDir } = tempRegistry();
    writeFileSync(resolve(storeDir, "registry.lock"), JSON.stringify({ pid: process.pid, hostname: hostname(), acquiredAt: new Date().toISOString() }), "utf8");
    const contested = new ModelRegistry({ rootDir: REPO_ROOT, storeDir, lockTimeoutMs: 80, lockStaleMs: 60_000 });
    const result = contested.register({ model: sampleModel(), provenance: "offline-import" });
    expect(result.status).toBe("conflict");
    expect(existsSync(resolve(storeDir, "index.json"))).toBe(false);
    rmSync(resolve(storeDir, "registry.lock"));
    expect(registry.register({ model: sampleModel(), provenance: "offline-import" }).status).toBe("registered");
  });

  it("keeps runtime storage gitignored and isolated from committed fixtures", () => {
    const previous = process.env["ECHOLOGIC_MODEL_STORE"];
    delete process.env["ECHOLOGIC_MODEL_STORE"];
    try {
      const store = defaultStoreDir(REPO_ROOT);
      expect(store.startsWith(resolve(REPO_ROOT, "data"))).toBe(true);
      expect(store).not.toContain("fixtures");
      const gitignore = readFileSync(resolve(REPO_ROOT, ".gitignore"), "utf8");
      expect(gitignore.split(/\r?\n/)).toContain("data/");
      const state = loadRegistryState();
      expect(state.storeDir.replace(/\\/g, "/")).toBe("data/model-registry");
      expect(state.builtinCount).toBe(4);
      expect(defaultModelRegistry().list().models.map((model) => model.id)).toEqual(listModels().map((model) => model.id));
    } finally {
      if (previous !== undefined) process.env["ECHOLOGIC_MODEL_STORE"] = previous;
    }
  });
});
