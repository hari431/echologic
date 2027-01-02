import type { OperatingConfig, OperatingMode } from "./operating-mode.js";
import { sessionPaths } from "./sessions.js";

export type AccessScope = {
  mode: OperatingMode;
  sessionId: string | null;
  registryStoreDir: string | undefined;
  evidenceDir: string | undefined;
};

/**
 * Public mode isolates every session's registry and evidence store under its own directory.
 * Local mode keeps the existing shared runtime stores.
 */
export function createAccessScope(config: OperatingConfig, sessionId: string | null): AccessScope {
  if (config.mode === "local") {
    return { mode: "local", sessionId: null, registryStoreDir: undefined, evidenceDir: undefined };
  }
  if (sessionId === null) throw new Error("public access scope requires a session");
  const paths = sessionPaths(config.dataDir, sessionId);
  return { mode: "public", sessionId, registryStoreDir: paths.registryDir, evidenceDir: paths.evidenceDir };
}

export function registryOptionsForScope(scope: AccessScope): { storeDir?: string } {
  return scope.registryStoreDir === undefined ? {} : { storeDir: scope.registryStoreDir };
}

export function evidenceOptionsForScope(scope: AccessScope): { dir?: string } {
  return scope.evidenceDir === undefined ? {} : { dir: scope.evidenceDir };
}
