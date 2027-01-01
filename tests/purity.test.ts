import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";

function sourceFiles(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (full.endsWith(".ts")) out.push(full);
  }
  return out;
}

const DETERMINISTIC_DIRECTORIES = ["src/model", "src/compiler", "src/simulator"].map((dir) => resolve(REPO_ROOT, dir));

const FORBIDDEN: Array<[string, RegExp]> = [
  ["eval()", /\beval\s*\(/],
  ["new Function", /\bnew\s+Function\b/],
  ["Function()", /\bFunction\s*\(/],
  ["dynamic import", /\bimport\s*\(/],
  ["require()", /\brequire\s*\(/],
  ["Math.random", /Math\.random\b/],
  ["clock access", /\bDate\.now\b|\bnew\s+Date\b|\bperformance\.now\b|\bprocess\.hrtime\b/],
  ["environment access", /process\.env\b/],
  ["network access", /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/],
  ["timers", /\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b/],
  ["filesystem", /from\s+["']node:fs["']|from\s+["']node:fs\/promises["']/],
  ["network modules", /from\s+["']node:(http|https|net|tls|dns|dgram|child_process|worker_threads)["']/],
  ["random crypto", /crypto\.random(Bytes|UUID|Int)/],
  ["Gemini SDK", /@google\/genai/],
];

describe("deterministic core is pure", () => {
  const files = DETERMINISTIC_DIRECTORIES.flatMap(sourceFiles);

  it("contains the expected source files", () => {
    expect(files.length).toBeGreaterThan(8);
  });

  it.each(FORBIDDEN)("never uses %s", (_label, pattern) => {
    const offenders = files.filter((file) => pattern.test(readFileSync(file, "utf8"))).map((file) => relative(REPO_ROOT, file));
    expect(offenders).toEqual([]);
  });

  it("imports node:crypto only for hashing", () => {
    const importers = files.filter((file) => /node:crypto/.test(readFileSync(file, "utf8"))).map((file) => relative(REPO_ROOT, file).replace(/\\/g, "/"));
    expect(importers).toEqual(["src/model/canonical.ts"]);
  });

  it("keeps the Gemini SDK out of the deterministic core and pins every dependency exactly", () => {
    const manifest = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies).sort()).toEqual(["@google/genai", "next", "react", "react-dom", "zod"]);
    expect(Object.keys(manifest.devDependencies).sort()).toEqual([
      "@types/node",
      "@types/react",
      "@types/react-dom",
      "playwright",
      "tsx",
      "typescript",
      "vitest",
    ]);
    for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
    // The core directories scanned above never import the Gemini SDK; only src/extract and
    // src/server (the server-side extraction path) may.
    const coreImporters = files.filter((file) => /@google\/genai/.test(readFileSync(file, "utf8")));
    expect(coreImporters).toEqual([]);
    const otherProviders = Object.keys(manifest.dependencies).filter((name) => /openai|anthropic|mistral|cohere|ollama|vertex/i.test(name));
    expect(otherProviders).toEqual([]);
  });
});
