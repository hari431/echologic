import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { request } from "node:http";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";
import { createLabServer } from "../tools/lab/serve.mjs";

function filesUnder(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

const LAB_PUBLIC = resolve(REPO_ROOT, "public/lab");
const ORACLE_DIR = resolve(REPO_ROOT, "fixtures/lab/oracle");
const appFiles = filesUnder(LAB_PUBLIC);
const appTextFiles = appFiles.filter((file) => /\.(html|js|css|d\.ts)$/.test(file));
const oracleTextFiles = filesUnder(ORACLE_DIR);

const appText = (file: string) => readFileSync(file, "utf8");

function httpGetStatus(port: number, path: string): Promise<number> {
  return new Promise((resolveStatus, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (response) => {
      response.resume();
      response.on("end", () => resolveStatus(response.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("evidence isolation and application determinism", () => {
  it("keeps application source free of ground-truth, answers and Gemini references", () => {
    const forbidden: Array<[string, RegExp]> = [
      ["fixtures path", /fixtures\//],
      ["oracle reference", /\boracle\b/i],
      ["benchmark answers", /\bexpected[-_ ]?(outcome|answer)/i],
      ["scenario reference", /\bscenario\b/i],
      ["recording plan", /recording-plan/i],
      ["Gemini SDK", /@google\/genai|\bgemini\b/i],
      ["answer key", /\banswer key\b/i],
    ];
    for (const [label, pattern] of forbidden) {
      const offenders = appTextFiles.filter((file) => pattern.test(appText(file))).map((file) => relative(REPO_ROOT, file));
      expect(offenders, label).toEqual([]);
    }
  });

  it("keeps demo applications free of network, clock, randomness, timers and storage", () => {
    const forbidden: Array<[string, RegExp]> = [
      ["Math.random", /Math\.random\b/],
      ["clock access", /\bDate\.now\b|\bnew\s+Date\b|\bperformance\.now\b/],
      ["network access", /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/],
      ["browser storage", /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie/],
      ["timers", /\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b/],
      ["random crypto", /crypto\.random(Bytes|UUID|Int)/],
    ];
    for (const [label, pattern] of forbidden) {
      const offenders = appTextFiles.filter((file) => pattern.test(appText(file))).map((file) => relative(REPO_ROOT, file));
      expect(offenders, label).toEqual([]);
    }
  });

  it("keeps application source plain static files with local imports only", () => {
    const allowed = [".html", ".css", ".js", ".d.ts"];
    for (const file of appFiles) {
      expect(allowed.some((extension) => file.endsWith(extension)), relative(REPO_ROOT, file)).toBe(true);
    }
    for (const file of appFiles.filter((entry) => entry.endsWith(".js"))) {
      const imports = [...appText(file).matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
      for (const specifier of imports) {
        expect(specifier, relative(REPO_ROOT, file)).toBe("./core.js");
      }
      expect(appText(file)).not.toMatch(/\bimport\s*\(/);
      expect(appText(file)).not.toMatch(/\brequire\s*\(/);
    }
  });

  it("keeps the oracle independent of application and engine source", () => {
    expect(oracleTextFiles.length).toBeGreaterThanOrEqual(4);
    for (const file of oracleTextFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, relative(REPO_ROOT, file)).not.toMatch(/from\s+["'][^"']*(public\/lab|src\/|tools\/|tests\/)[^"']*["']/);
      expect(text, relative(REPO_ROOT, file)).not.toMatch(/@google\/genai|\bfetch\s*\(/);
    }
  });

  it("publishes only the static lab folder from the local server", async () => {
    const server = createLabServer();
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    try {
      expect(await httpGetStatus(port, "/shopping/")).toBe(200);
      expect(await httpGetStatus(port, "/booking/")).toBe(200);
      expect(await httpGetStatus(port, "/../fixtures/lab/expected/shopping.recording.expected.json")).not.toBe(200);
      expect(await httpGetStatus(port, "/fixtures/lab/expected/shopping.recording.expected.json")).toBe(404);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  it("declares only the EL-03 server dependencies and the expected development tools", () => {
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
    // Gemini is the sole AI inference provider and is never reachable from the demo app sources.
    for (const file of appTextFiles) {
      expect(appText(file), relative(REPO_ROOT, file)).not.toMatch(/@google\/genai|openai|anthropic|mistral|cohere/i);
    }
  });
});
