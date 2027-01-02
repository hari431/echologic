import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, relative, resolve, sep } from "node:path";
import { compileModel, type CompileDiagnostic } from "../compiler/compile.js";
import type { BehavioralModel } from "../model/schema.js";
import { evidenceCaveatFor, type EvidenceCaveat } from "../server/evidence-caveats.js";

export type ModelSourceKind = "synthetic-reference" | "live-gemini" | "recovered-gemini" | "offline-import";

/** Provenance kinds that originate from the user store rather than the committed reference catalog. */
export type RegistrableSourceKind = "live-gemini" | "offline-import";

export type ModelOrigin = "builtin" | "user";

export type RegistryDiagnostic = {
  severity?: string;
  code?: string;
  path: string;
  message: string;
};

export type StoredExtractionMeta = {
  requestId?: string;
  neutralLabel?: string;
  recordings?: Array<{ recordingId: string; durationMs: number }>;
};

export type ModelRegistrationMeta = {
  sourceKind: RegistrableSourceKind;
  importedFrom?: string;
  registeredAt: string;
  extraction?: StoredExtractionMeta;
};

export type LabModelSummary = {
  id: string;
  name: string;
  app: string | null;
  sourceKind: ModelSourceKind;
  extracted: boolean;
  label: string;
  path: string;
  modelId: string | null;
  compiledDigest: string | null;
  sourceModelDigest: string | null;
  compiles: boolean;
  diagnostics: RegistryDiagnostic[];
  model: unknown;
  evidenceCaveat: EvidenceCaveat | null;
  origin: ModelOrigin;
  state: "valid" | "invalid";
  storedAt: string | null;
  registration: ModelRegistrationMeta | null;
};

export type RegistryInvalidEntry = {
  id: string;
  name: string;
  message: string;
  origin: ModelOrigin;
};

export type RegistryListing = {
  models: LabModelSummary[];
  invalid: RegistryInvalidEntry[];
  manifestError: string | null;
  builtinCount: number;
  userCount: number;
  storeDir: string;
};

export type RegisterModelInput = {
  model: unknown;
  provenance: RegistrableSourceKind;
  name?: string;
  label?: string;
  app?: string | null;
  importedFrom?: string;
  extraction?: StoredExtractionMeta;
};

export type RegisterModelResult =
  | { status: "registered"; id: string; entry: LabModelSummary }
  | { status: "duplicate"; id: string; existingId: string; entry: LabModelSummary }
  | { status: "invalid-model"; diagnostics: CompileDiagnostic[] }
  | { status: "conflict"; message: string }
  | { status: "store-corrupt"; message: string };

export type RegistrationSummary =
  | { status: "registered"; id: string }
  | { status: "duplicate"; id: string; existingId: string; message: string }
  | { status: "invalid-model"; message: string; diagnostics: Array<{ severity?: string; code?: string; path: string; message: string }> }
  | { status: "conflict" | "store-corrupt"; message: string };

export function summarizeRegistration(result: RegisterModelResult): RegistrationSummary {
  switch (result.status) {
    case "registered":
      return { status: "registered", id: result.id };
    case "duplicate":
      return {
        status: "duplicate",
        id: result.id,
        existingId: result.existingId,
        message: `An identical compiled model is already registered as ${result.existingId}.`,
      };
    case "invalid-model":
      return { status: "invalid-model", message: "The model failed validation or compilation and was not registered.", diagnostics: result.diagnostics };
    default:
      return { status: result.status, message: result.message };
  }
}

export type ModelRegistryOptions = {
  /** Repository root. Committed catalog paths resolve against it. */
  rootDir?: string;
  /** Runtime store directory. Defaults to `<root>/data/model-registry` or `ECHOLOGIC_MODEL_STORE`. */
  storeDir?: string;
  catalogPath?: string;
  now?: () => Date;
  lockTimeoutMs?: number;
  lockStaleMs?: number;
};

const MODEL_ID_PATTERN = /^[a-z][a-z0-9-]{2,80}$/;
const STORE_FILE_PATTERN = /^models\/[a-z0-9][a-z0-9._-]{0,90}\.json$/;
const DEFAULT_STORE_RELATIVE = "data/model-registry";
const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_LOCK_STALE_MS = 30_000;
const LOCK_POLL_MS = 15;

type StoredModelRecord = {
  id: string;
  name: string;
  sourceKind: RegistrableSourceKind;
  extracted: boolean;
  label: string;
  file: string;
  app: string | null;
  storedAt: string;
  modelId: string;
  compiledDigest: string;
  sourceModelDigest: string;
  importedFrom?: string;
  extraction?: StoredExtractionMeta;
};

type StoreManifest = {
  schemaVersion: 1;
  models: StoredModelRecord[];
};

type CatalogEntry = {
  id: string;
  name: string;
  app: string | null;
  sourceKind: ModelSourceKind;
  extracted: boolean;
  label: string;
  path: string;
};

type CatalogManifest = {
  schemaVersion: 1;
  models: CatalogEntry[];
};

type LockRecord = { pid: number; hostname: string; acquiredAt: string };

const MODEL_SOURCE_KINDS: readonly ModelSourceKind[] = ["synthetic-reference", "live-gemini", "recovered-gemini", "offline-import"];
const REGISTRABLE_SOURCE_KINDS: readonly RegistrableSourceKind[] = ["live-gemini", "offline-import"];

let tmpCounter = 0;

function nowIso(now: () => Date): string {
  return now().toISOString();
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function isSafeModelId(id: string): boolean {
  return MODEL_ID_PATTERN.test(id);
}

/** Deterministic, filesystem-safe slug used only inside generated identifiers. */
export function slugify(value: string, maxLength = 40): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug === "" ? "model" : slug;
}

/** A display-only filename: never used as a storage path. */
export function sanitizeImportedFrom(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const base = value.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._ -]/g, "_").trim().slice(0, 120);
  return cleaned === "" ? undefined : cleaned;
}

function readJsonFile(path: string): { ok: true; value: unknown } | { ok: false; message: string } {
  if (!existsSync(path)) return { ok: false, message: "file does not exist" };
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) as unknown };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "file is not valid JSON" };
  }
}

function atomicWrite(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  tmpCounter += 1;
  const tmp = `${path}.tmp-${process.pid}-${tmpCounter}`;
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, path);
  } catch (error) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // Best effort cleanup; the caller reports the failed write.
    }
    throw error;
  }
}

function acquireStoreLock(
  storeDir: string,
  timeoutMs: number,
  staleMs: number,
): { ok: true; release: () => void } | { ok: false; message: string; unavailable?: boolean } {
  try {
    mkdirSync(storeDir, { recursive: true });
  } catch (error) {
    return {
      ok: false,
      message: `model store is unavailable: ${error instanceof Error ? error.message : "directory could not be created"}`,
      unavailable: true,
    };
  }
  const lockPath = resolve(storeDir, "registry.lock");
  const started = Date.now();
  for (;;) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        const record: LockRecord = { pid: process.pid, hostname: hostname(), acquiredAt: new Date().toISOString() };
        writeSync(fd, JSON.stringify(record));
      } finally {
        closeSync(fd);
      }
      return {
        ok: true,
        release: () => {
          try {
            unlinkSync(lockPath);
          } catch {
            // Another waiter may already have reclaimed a stale lock; nothing else to do.
          }
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        return {
          ok: false,
          message: `model store is unavailable: ${error instanceof Error ? error.message : "could not create the registry lock"}`,
          unavailable: true,
        };
      }
    }
    let stale = false;
    try {
      const record = JSON.parse(readFileSync(lockPath, "utf8")) as Partial<LockRecord>;
      const acquiredAt = typeof record.acquiredAt === "string" ? Date.parse(record.acquiredAt) : Number.NaN;
      if (!Number.isFinite(acquiredAt) || Date.now() - acquiredAt > staleMs) stale = true;
      else if (record.hostname === hostname() && typeof record.pid === "number" && !isProcessAlive(record.pid)) stale = true;
    } catch {
      try {
        const age = Date.now() - statSync(lockPath).mtimeMs;
        stale = age > staleMs;
      } catch {
        stale = true;
      }
    }
    if (stale) {
      try {
        unlinkSync(lockPath);
      } catch {
        // Raced with another process reclaiming the lock; retry.
      }
      continue;
    }
    if (Date.now() - started >= timeoutMs) {
      return { ok: false, message: "another model registration is in progress; try again" };
    }
    sleepSync(LOCK_POLL_MS);
  }
}

function summarize(params: {
  id: string;
  name: string;
  app: string | null;
  sourceKind: ModelSourceKind;
  extracted: boolean;
  label: string;
  path: string;
  model: unknown;
  origin: ModelOrigin;
  storedAt: string | null;
  registration: ModelRegistrationMeta | null;
}): LabModelSummary {
  if (params.model === null || params.model === undefined) {
    return {
      id: params.id,
      name: params.name,
      app: params.app,
      sourceKind: params.sourceKind,
      extracted: params.extracted,
      label: params.label,
      path: params.path,
      modelId: null,
      compiledDigest: null,
      sourceModelDigest: null,
      compiles: false,
      diagnostics: [{ severity: "error", code: "MODEL_ARTIFACT_UNREADABLE", path: "", message: "model artifact is missing or not valid JSON" }],
      model: params.model,
      evidenceCaveat: null,
      origin: params.origin,
      state: "invalid",
      storedAt: params.storedAt,
      registration: params.registration,
    };
  }
  const compiled = compileModel(params.model);
  let modelId: string | null = null;
  let sourceModelDigest: string | null = null;
  if (compiled.ok) {
    modelId = compiled.compiled.compiledFrom.modelId;
    sourceModelDigest = compiled.compiled.compiledFrom.sourceModelDigest;
  } else {
    const record = params.model as Record<string, unknown>;
    const source = record["source"];
    if (typeof source === "object" && source !== null) {
      const candidate = (source as Record<string, unknown>)["modelId"];
      if (typeof candidate === "string") modelId = candidate;
    }
  }
  return {
    id: params.id,
    name: params.name,
    app: params.app,
    sourceKind: params.sourceKind,
    extracted: params.extracted,
    label: params.label,
    path: params.path,
    modelId,
    compiledDigest: compiled.ok ? compiled.digest : null,
    sourceModelDigest,
    compiles: compiled.ok,
    diagnostics: compiled.diagnostics,
    model: params.model,
    evidenceCaveat: evidenceCaveatFor(params.path),
    origin: params.origin,
    state: compiled.ok ? "valid" : "invalid",
    storedAt: params.storedAt,
    registration: params.registration,
  };
}

function validateCatalogEntry(value: unknown): CatalogEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const id = record["id"];
  const name = record["name"];
  const label = record["label"];
  const path = record["path"];
  const sourceKind = record["sourceKind"];
  const extracted = record["extracted"];
  const app = record["app"];
  if (typeof id !== "string" || !isSafeModelId(id)) return null;
  if (typeof name !== "string" || name.trim() === "") return null;
  if (typeof label !== "string" || label.trim() === "") return null;
  if (typeof path !== "string" || path === "" || path.startsWith("/") || /(^|[\\/])\.\.([\\/]|$)/.test(path)) return null;
  if (typeof sourceKind !== "string" || !(MODEL_SOURCE_KINDS as readonly string[]).includes(sourceKind)) return null;
  if (typeof extracted !== "boolean") return null;
  if (app !== null && typeof app !== "string") return null;
  return { id, name, app: app as string | null, sourceKind: sourceKind as ModelSourceKind, extracted, label, path };
}

function validateStoredRecord(value: unknown): StoredModelRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const id = record["id"];
  const name = record["name"];
  const label = record["label"];
  const file = record["file"];
  const sourceKind = record["sourceKind"];
  const extracted = record["extracted"];
  const app = record["app"];
  const storedAt = record["storedAt"];
  if (typeof id !== "string" || !isSafeModelId(id)) return null;
  if (typeof name !== "string" || name.trim() === "") return null;
  if (typeof label !== "string" || label.trim() === "") return null;
  if (typeof file !== "string" || !STORE_FILE_PATTERN.test(file)) return null;
  if (typeof sourceKind !== "string" || !(REGISTRABLE_SOURCE_KINDS as readonly string[]).includes(sourceKind)) return null;
  if (typeof extracted !== "boolean") return null;
  if (app !== null && typeof app !== "string") return null;
  if (typeof storedAt !== "string") return null;
  const importedFrom = record["importedFrom"];
  const extraction = record["extraction"];
  const optional: Partial<StoredModelRecord> = {};
  if (typeof importedFrom === "string") optional.importedFrom = importedFrom;
  if (typeof extraction === "object" && extraction !== null) {
    const meta = extraction as Record<string, unknown>;
    const candidate: StoredExtractionMeta = {};
    if (typeof meta["requestId"] === "string") candidate.requestId = meta["requestId"];
    if (typeof meta["neutralLabel"] === "string") candidate.neutralLabel = meta["neutralLabel"];
    if (Array.isArray(meta["recordings"])) {
      candidate.recordings = meta["recordings"]
        .filter((item): item is { recordingId: string; durationMs: number } => {
          if (typeof item !== "object" || item === null) return false;
          const rec = item as Record<string, unknown>;
          return typeof rec["recordingId"] === "string" && typeof rec["durationMs"] === "number";
        })
        .map((item) => ({ recordingId: item.recordingId, durationMs: item.durationMs }));
    }
    optional.extraction = candidate;
  }
  return {
    id,
    name,
    sourceKind: sourceKind as RegistrableSourceKind,
    extracted,
    label,
    file,
    app: app as string | null,
    storedAt,
    modelId: typeof record["modelId"] === "string" ? record["modelId"] : "",
    compiledDigest: typeof record["compiledDigest"] === "string" ? record["compiledDigest"] : "",
    sourceModelDigest: typeof record["sourceModelDigest"] === "string" ? record["sourceModelDigest"] : "",
    ...optional,
  };
}

function registrationFromRecord(record: StoredModelRecord): ModelRegistrationMeta {
  return {
    sourceKind: record.sourceKind,
    registeredAt: record.storedAt,
    ...(record.importedFrom === undefined ? {} : { importedFrom: record.importedFrom }),
    ...(record.extraction === undefined ? {} : { extraction: record.extraction }),
  };
}

export function defaultStoreDir(rootDir: string): string {
  const configured = process.env["ECHOLOGIC_MODEL_STORE"];
  if (typeof configured === "string" && configured.trim() !== "") return resolve(configured);
  return resolve(rootDir, DEFAULT_STORE_RELATIVE);
}

/**
 * Manifest-backed model registry. Committed reference models are declared in
 * `fixtures/models/catalog.json`; user-generated models (live extractions and offline imports) are
 * written to a runtime store (`data/model-registry` by default, gitignored) with an atomic index
 * and an exclusive lock so concurrent writers cannot corrupt or lose entries.
 */
export class ModelRegistry {
  readonly rootDir: string;
  readonly storeDir: string;
  readonly catalogPath: string;
  private readonly now: () => Date;
  private readonly lockTimeoutMs: number;
  private readonly lockStaleMs: number;

  constructor(options: ModelRegistryOptions = {}) {
    this.rootDir = resolve(options.rootDir ?? process.cwd());
    this.storeDir = resolve(options.storeDir ?? defaultStoreDir(this.rootDir));
    this.catalogPath = resolve(options.catalogPath ?? resolve(this.rootDir, "fixtures/models/catalog.json"));
    this.now = options.now ?? (() => new Date());
    this.lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    this.lockStaleMs = options.lockStaleMs ?? DEFAULT_LOCK_STALE_MS;
  }

  private loadCatalog(): { entries: CatalogEntry[]; invalid: RegistryInvalidEntry[] } {
    const parsed = readJsonFile(this.catalogPath);
    if (!parsed.ok) {
      return { entries: [], invalid: [{ id: "catalog", name: "Reference catalog", message: `reference catalog could not be read: ${parsed.message}`, origin: "builtin" }] };
    }
    const value = parsed.value as Partial<CatalogManifest> | null;
    if (value === null || typeof value !== "object" || value.schemaVersion !== 1 || !Array.isArray(value.models)) {
      return { entries: [], invalid: [{ id: "catalog", name: "Reference catalog", message: "reference catalog has an unsupported manifest shape", origin: "builtin" }] };
    }
    const entries: CatalogEntry[] = [];
    const invalid: RegistryInvalidEntry[] = [];
    for (const raw of value.models) {
      const entry = validateCatalogEntry(raw);
      if (entry === null) {
        const record = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
        invalid.push({
          id: typeof record["id"] === "string" ? record["id"] : "unknown",
          name: typeof record["name"] === "string" ? record["name"] : "Unknown catalog entry",
          message: "catalog entry failed validation and was skipped",
          origin: "builtin",
        });
        continue;
      }
      entries.push(entry);
    }
    return { entries, invalid };
  }

  private builtinSummaries(): { models: LabModelSummary[]; invalid: RegistryInvalidEntry[] } {
    const catalog = this.loadCatalog();
    const models: LabModelSummary[] = [];
    const invalid = [...catalog.invalid];
    for (const entry of catalog.entries) {
      const path = resolve(this.rootDir, entry.path);
      if (path !== this.rootDir && !path.startsWith(this.rootDir + sep)) {
        invalid.push({ id: entry.id, name: entry.name, message: "catalog path escapes the repository root", origin: "builtin" });
        continue;
      }
      const parsed = readJsonFile(path);
      if (!parsed.ok) {
        models.push(
          summarize({ ...entry, path, model: null, origin: "builtin", storedAt: null, registration: null }),
        );
        continue;
      }
      models.push(summarize({ ...entry, path, model: parsed.value, origin: "builtin", storedAt: null, registration: null }));
    }
    return { models, invalid };
  }

  private readStoreManifest(): { manifest: StoreManifest; error: string | null } {
    const manifestPath = resolve(this.storeDir, "index.json");
    if (!existsSync(manifestPath)) return { manifest: { schemaVersion: 1, models: [] }, error: null };
    const parsed = readJsonFile(manifestPath);
    if (!parsed.ok) return { manifest: { schemaVersion: 1, models: [] }, error: `registry index is unreadable: ${parsed.message}` };
    const value = parsed.value as Partial<StoreManifest> | null;
    if (value === null || typeof value !== "object" || value.schemaVersion !== 1 || !Array.isArray(value.models)) {
      return { manifest: { schemaVersion: 1, models: [] }, error: "registry index has an unsupported manifest shape" };
    }
    return { manifest: { schemaVersion: 1, models: value.models.filter((item): item is StoredModelRecord => typeof item === "object" && item !== null) }, error: null };
  }

  private resolveStoreFile(file: string): string | null {
    if (!STORE_FILE_PATTERN.test(file)) return null;
    const target = resolve(this.storeDir, file);
    if (!target.startsWith(resolve(this.storeDir) + sep)) return null;
    return target;
  }

  private userSummaries(): { models: LabModelSummary[]; invalid: RegistryInvalidEntry[]; manifestError: string | null } {
    const { manifest, error } = this.readStoreManifest();
    const models: LabModelSummary[] = [];
    const invalid: RegistryInvalidEntry[] = [];
    if (error !== null) {
      return { models, invalid, manifestError: error };
    }
    const seen = new Set<string>();
    for (const raw of manifest.models) {
      const record = validateStoredRecord(raw);
      if (record === null) {
        const candidate = raw as Record<string, unknown>;
        invalid.push({
          id: typeof candidate["id"] === "string" ? candidate["id"] : "unknown",
          name: typeof candidate["name"] === "string" ? candidate["name"] : "Unknown registry entry",
          message: "registry entry failed validation and was ignored",
          origin: "user",
        });
        continue;
      }
      if (seen.has(record.id)) {
        invalid.push({ id: record.id, name: record.name, message: "duplicate registry entry was ignored", origin: "user" });
        continue;
      }
      seen.add(record.id);
      const filePath = this.resolveStoreFile(record.file);
      if (filePath === null) {
        invalid.push({ id: record.id, name: record.name, message: "registry entry points outside the model store", origin: "user" });
        continue;
      }
      const parsed = readJsonFile(filePath);
      if (!parsed.ok) {
        invalid.push({ id: record.id, name: record.name, message: `stored artifact could not be read: ${parsed.message}`, origin: "user" });
        continue;
      }
      const summary = summarize({
        id: record.id,
        name: record.name,
        app: record.app,
        sourceKind: record.sourceKind,
        extracted: record.extracted,
        label: record.label,
        path: filePath,
        model: parsed.value,
        origin: "user",
        storedAt: record.storedAt,
        registration: registrationFromRecord(record),
      });
      if (
        summary.compiles &&
        (summary.compiledDigest !== record.compiledDigest ||
          summary.modelId !== record.modelId ||
          summary.sourceModelDigest !== record.sourceModelDigest)
      ) {
        invalid.push({
          id: record.id,
          name: record.name,
          message: "stored artifact does not match the registered compiled metadata",
          origin: "user",
        });
        continue;
      }
      models.push(summary);
    }
    return { models, invalid, manifestError: null };
  }

  list(): RegistryListing {
    const builtin = this.builtinSummaries();
    const user = this.userSummaries();
    const storeRelative = relative(this.rootDir, this.storeDir).replace(/\\/g, "/");
    return {
      models: [...builtin.models, ...user.models],
      invalid: [...builtin.invalid, ...user.invalid],
      manifestError: user.manifestError,
      builtinCount: builtin.models.length,
      userCount: user.models.length,
      storeDir: storeRelative.startsWith("..") ? this.storeDir : storeRelative,
    };
  }

  find(id: string): LabModelSummary | null {
    if (!isSafeModelId(id)) return null;
    return this.list().models.find((entry) => entry.id === id) ?? null;
  }

  register(input: RegisterModelInput): RegisterModelResult {
    if (!REGISTRABLE_SOURCE_KINDS.includes(input.provenance)) {
      return { status: "conflict", message: "unsupported provenance for a user-registered model" };
    }
    const compiled = compileModel(input.model);
    if (!compiled.ok) return { status: "invalid-model", diagnostics: compiled.diagnostics };
    const model = input.model as BehavioralModel;
    const digest = compiled.digest;
    const prefix = input.provenance === "live-gemini" ? "extraction" : "import";
    const base = slugify(compiled.compiled.compiledFrom.modelId || model.source.neutralLabel, 40);
    const id = `${prefix}-${base}-${digest.slice(0, 12)}`;
    if (!isSafeModelId(id)) return { status: "conflict", message: "generated model identifier is not safe" };

    const lock = acquireStoreLock(this.storeDir, this.lockTimeoutMs, this.lockStaleMs);
    if (!lock.ok) {
      return lock.unavailable === true
        ? { status: "store-corrupt", message: lock.message }
        : { status: "conflict", message: lock.message };
    }
    try {
      const { manifest, error } = this.readStoreManifest();
      if (error !== null) return { status: "store-corrupt", message: `${error}; refusing to overwrite the registry index` };

      const existingBuiltin = this.builtinSummaries().models.find((entry) => entry.compiledDigest === digest);
      if (existingBuiltin !== undefined) {
        return { status: "duplicate", id, existingId: existingBuiltin.id, entry: existingBuiltin };
      }
      let repairedIndex = -1;
      for (let index = 0; index < manifest.models.length; index += 1) {
        const record = validateStoredRecord(manifest.models[index]);
        if (record === null) continue;
        if (record.id === id || record.compiledDigest === digest) {
          const entry = this.find(record.id);
          if (entry !== null) return { status: "duplicate", id, existingId: record.id, entry };
          if (repairedIndex === -1) repairedIndex = index;
        }
      }

      const neutralLabel = model.source.neutralLabel;
      const requestedName = (input.name ?? "").trim();
      const requestedLabel = (input.label ?? "").trim();
      const displayName =
        requestedName !== ""
          ? requestedName
          : input.provenance === "live-gemini"
            ? `${neutralLabel} — live Gemini extraction`
            : `${neutralLabel} — imported model`;
      const label =
        requestedLabel !== ""
          ? requestedLabel
          : input.provenance === "live-gemini"
            ? "Live Gemini extraction — validated, compiled and registered from an authorized upload"
            : "Offline import — user-supplied behavioral model JSON; not a Gemini extraction result";
      const storedAt = nowIso(this.now);
      const record: StoredModelRecord = {
        id,
        name: displayName,
        sourceKind: input.provenance,
        extracted: input.provenance === "live-gemini",
        label,
        file: `models/${id}.json`,
        app: input.app ?? null,
        storedAt,
        modelId: compiled.compiled.compiledFrom.modelId,
        compiledDigest: digest,
        sourceModelDigest: compiled.compiled.compiledFrom.sourceModelDigest,
        ...(sanitizeImportedFrom(input.importedFrom) === undefined ? {} : { importedFrom: sanitizeImportedFrom(input.importedFrom) }),
        ...(input.extraction === undefined ? {} : { extraction: input.extraction }),
      };
      const filePath = this.resolveStoreFile(record.file);
      if (filePath === null) return { status: "conflict", message: "generated store path is not safe" };
      atomicWrite(filePath, `${JSON.stringify(model, null, 2)}\n`);
      if (repairedIndex >= 0) manifest.models[repairedIndex] = record;
      else manifest.models.push(record);
      atomicWrite(resolve(this.storeDir, "index.json"), `${JSON.stringify(manifest, null, 2)}\n`);
      const entry = summarize({
        id: record.id,
        name: record.name,
        app: record.app,
        sourceKind: record.sourceKind,
        extracted: record.extracted,
        label: record.label,
        path: filePath,
        model,
        origin: "user",
        storedAt,
        registration: registrationFromRecord(record),
      });
      return { status: "registered", id, entry };
    } catch (error) {
      return {
        status: "store-corrupt",
        message: `the model store could not be updated: ${error instanceof Error ? error.message : "write failed"}`,
      };
    } finally {
      lock.release();
    }
  }
}

export function defaultModelRegistry(options: ModelRegistryOptions = {}): ModelRegistry {
  return new ModelRegistry(options);
}
