import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TempRecordingHandle = { id: string; path: string; directory: string };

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
      const directory = await mkdtemp(join(rootDirectory, "echologic-extract-"));
      const path = join(directory, `${safeName(id)}.${safeName(extension)}`);
      await writeFile(path, bytes);
      return { id, path, directory };
    },
    async delete(handle) {
      await rm(handle.directory, { recursive: true, force: true });
    },
  };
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
