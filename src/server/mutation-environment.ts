const ALLOWED_ENV_KEYS = [
  "PATH",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "ComSpec",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMFILES",
  "ProgramFiles",
  "PROGRAMFILES(X86)",
  "ProgramFiles(x86)",
  "PROGRAMDATA",
  "ProgramData",
  "LANG",
  "LC_ALL",
  "NODE_ENV",
] as const;

/** Minimal subprocess environment: never inherits application secrets or arbitrary host variables. */
export function minimalMutationEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const key of ALLOWED_ENV_KEYS) {
    const value = source[key];
    if (typeof value === "string" && value !== "") env[key] = value;
  }
  return env as unknown as NodeJS.ProcessEnv;
}
