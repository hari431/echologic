import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Reads a dotenv-style file without touching process.env.
 * Supports `NAME=value`, `export NAME=value`, quoted values and `#` comments.
 * Values are never logged.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = text.startsWith("\uFEFF") ? text.slice(1) : text;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match === null) continue;
    const name = match[1] as string;
    let value = (match[2] as string).trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
      }
    }
    out[name] = value;
  }
  return out;
}

const DEFAULT_ENV_FILES = [".env.local", ".env.development.local", ".env"] as const;

/**
 * Loads local dotenv files into process.env for CLI and server entry points.
 * Variables already present in the process environment win (Next.js semantics), so a
 * shell-provided value is never overwritten. File values are applied only when non-empty.
 * Returns the file names that were found and read; never returns values.
 */
export function loadLocalEnv(options: { root?: string; files?: readonly string[] } = {}): string[] {
  const root = options.root ?? process.cwd();
  const files = options.files ?? DEFAULT_ENV_FILES;
  const loaded: string[] = [];
  for (const file of files) {
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    for (const [name, value] of Object.entries(parseEnvFile(text))) {
      if (value === "") continue;
      const existing = process.env[name];
      if (existing !== undefined && existing !== "") continue;
      process.env[name] = value;
    }
    loaded.push(file);
  }
  return loaded;
}
