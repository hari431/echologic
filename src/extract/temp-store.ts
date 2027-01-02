import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export type TempRecordingHandle = { id: string; path: string; directory: string };

const UPLOAD_DIRECTORY_PREFIX = "echologic-extract-";
const activeUploadDirectories = new Set<string>();

/** Stores an uploaded recording in a per-request temporary directory for the upload window only. */
export type TempRecordingStore = {
  write(params: { id: string; bytes: Uint8Array; extension: string }): Promise<TempRecordingHandle>;
  delete(handle: TempRecordingHandle): Promise<void>;
};

function safeName(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) || "recording";
}

export function createFsTempStore(rootDirectory = tmpdir()): TempRecordingStore {
  return {
    async write({ id, bytes, extension }) {
      const directory = await mkdtemp(join(rootDirectory, UPLOAD_DIRECTORY_PREFIX));
      activeUploadDirectories.add(resolve(directory));
      try {
        const path = join(directory, `${safeName(id)}.${safeName(extension)}`);
        await writeFile(path, bytes);
        return { id, path, directory };
      } catch (error) {
        activeUploadDirectories.delete(resolve(directory));
        await rm(directory, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
    },
    async delete(handle) {
      activeUploadDirectories.delete(resolve(handle.directory));
      await rm(handle.directory, { recursive: true, force: true });
    },
  };
}

export function activeUploadDirectoriesSnapshot(): ReadonlySet<string> {
  return new Set(activeUploadDirectories);
}

export type StaleUploadCleanupOptions = {
  rootDirectory?: string;
  maxAgeMs: number;
  nowMs?: number;
  activeDirectories?: ReadonlySet<string>;
};

/**
 * Removes stale per-request upload directories. Only directories carrying this application's
 * upload prefix and older than maxAgeMs are touched; active requests and unrelated files are
 * always left alone.
 */
export async function cleanupStaleUploads(options: StaleUploadCleanupOptions): Promise<string[]> {
  const root = resolve(options.rootDirectory ?? tmpdir());
  const nowMs = options.nowMs ?? Date.now();
  const active = options.activeDirectories ?? activeUploadDirectoriesSnapshot();
  const removed: string[] = [];
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return removed;
  }
  for (const entry of entries) {
    if (!entry.startsWith(UPLOAD_DIRECTORY_PREFIX)) continue;
    const path = resolve(join(root, entry));
    if (!path.startsWith(root)) continue;
    if (active.has(path)) continue;
    try {
      const info = await stat(path);
      if (!info.isDirectory()) continue;
      if (nowMs - info.mtimeMs > options.maxAgeMs) {
        await rm(path, { recursive: true, force: true });
        removed.push(path);
      }
    } catch {
      // A concurrently removed directory is already cleaned up.
    }
  }
  return removed;
}

/** In-memory store used by tests to prove temp recordings are deleted on every path. */
export function createMemoryTempStore(): TempRecordingStore & { live: Set<string> } {
  const live = new Set<string>();
  const contents = new Map<string, Uint8Array>();
  return {
    live,
    async write({ id, bytes, extension }) {
      const path = `/memory/${safeName(id)}.${safeName(extension)}`;
      live.add(path);
      contents.set(path, bytes);
      return { id, path, directory: `/memory/${safeName(id)}` };
    },
    async delete(handle) {
      live.delete(handle.path);
      contents.delete(handle.path);
    },
  };
}
