import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../app/components/Sidebar.js";
import { LaboratoryView } from "../app/components/views/LaboratoryView.js";
import { budgetState, budgetStateBadge, budgetStateLabel, budgetStateNote } from "../app/lib/budget.js";
import type { LibraryResponse } from "../app/lib/types.js";
import { ModelRegistry } from "../src/registry/model-registry.js";
import { REPO_ROOT } from "./helpers.js";

const fsFault = vi.hoisted(() => ({ lockOpenErrorCode: null as string | null }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    openSync: ((
      path: Parameters<typeof actual.openSync>[0],
      flags: Parameters<typeof actual.openSync>[1],
      mode?: Parameters<typeof actual.openSync>[2],
    ) => {
      if (fsFault.lockOpenErrorCode !== null && String(path).endsWith("registry.lock")) {
        const error = new Error("permission denied") as NodeJS.ErrnoException;
        error.code = fsFault.lockOpenErrorCode;
        throw error;
      }
      return actual.openSync(path, flags, mode);
    }) as typeof actual.openSync,
  };
});

const SAMPLE_MODEL = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/import-samples/parcel-postage.model.json"), "utf8")) as Record<string, unknown>;
const tempDirs: string[] = [];

function tempDir(prefix = "echologic-qa06r-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  fsFault.lockOpenErrorCode = null;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("EL-QA-06R registry lock error classification", () => {
  it("classifies non-EEXIST lock-open filesystem failures as storage unavailable", () => {
    const storeDir = tempDir();
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir, lockTimeoutMs: 200 });
    fsFault.lockOpenErrorCode = "EACCES";
    const result = registry.register({ model: JSON.parse(JSON.stringify(SAMPLE_MODEL)) as Record<string, unknown>, provenance: "offline-import" });
    expect(result.status).toBe("store-corrupt");
    expect(result.status === "store-corrupt" ? result.message : "").toContain("unavailable");
    expect(result.status === "store-corrupt" ? result.message : "").toContain("permission denied");
  });

  it("preserves ordinary lock contention as a conflict", () => {
    const storeDir = tempDir();
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(
      resolve(storeDir, "registry.lock"),
      JSON.stringify({ pid: process.pid, hostname: hostname(), acquiredAt: new Date().toISOString() }),
      "utf8",
    );
    const registry = new ModelRegistry({ rootDir: REPO_ROOT, storeDir, lockTimeoutMs: 50 });
    const result = registry.register({ model: JSON.parse(JSON.stringify(SAMPLE_MODEL)) as Record<string, unknown>, provenance: "offline-import" });
    expect(result.status).toBe("conflict");
    if (result.status !== "conflict") return;
    expect(result.message).toMatch(/another model registration is in progress/i);
  });
});

const emptyLibrary = { models: [], reports: { conformance: [], mutations: [] }, demoApps: [], scenarios: {} } as unknown as LibraryResponse;

function labMarkup(status: Parameters<typeof LaboratoryView>[0]["status"], statusError = false): string {
  return renderToStaticMarkup(
    <LaboratoryView
      library={emptyLibrary}
      status={status}
      lastResult={null}
      refreshStatus={async () => undefined}
      statusError={statusError}
    />,
  );
}

describe("EL-QA-06R budget state consistency", () => {
  it("classifies loading, available, exhausted, over-limit and unavailable states", () => {
    expect(budgetState(null)).toBe("loading");
    expect(budgetState(null, { error: true })).toBe("unavailable");
    expect(budgetState({ limit: 14, used: 3, remaining: 11 })).toBe("available");
    expect(budgetState({ limit: 14, used: 14, remaining: 0 })).toBe("exhausted");
    expect(budgetState({ limit: 14, used: 17, remaining: 0 })).toBe("over-limit");
    expect(budgetStateBadge("available").label).toBe("Budget available");
    expect(budgetStateBadge("exhausted").label).toBe("Budget exhausted");
    expect(budgetStateBadge("over-limit").label).toBe("Over configured limit");
    expect(budgetStateBadge("unavailable").label).toBe("Budget unavailable");
    expect(budgetStateBadge("loading").label).toBe("Reading budget…");
    expect(budgetStateLabel(null)).toBe("Budget: reading…");
    expect(budgetStateLabel(null, { error: true })).toBe("Budget unavailable");
    expect(budgetStateLabel({ limit: 14, used: 14, remaining: 0 })).toContain("exhausted");
    expect(budgetStateLabel({ limit: 14, used: 17, remaining: 0 })).toContain("over configured limit");
    expect(budgetStateNote(null)).toBe("Reading budget…");
    expect(budgetStateNote(null, { error: true })).toBe("Budget unavailable");
  });

  it("renders the same unavailable and loading states in Sidebar and Laboratory", () => {
    const sidebarUnavailable = renderToStaticMarkup(
      <Sidebar active="laboratory" open={false} status={null} statusError onNavigate={() => undefined} onClose={() => undefined} />,
    );
    expect(sidebarUnavailable).toContain("Budget unavailable");
    const sidebarLoading = renderToStaticMarkup(
      <Sidebar active="laboratory" open={false} status={null} onNavigate={() => undefined} onClose={() => undefined} />,
    );
    expect(sidebarLoading).toContain("Budget: reading…");

    expect(labMarkup(null, true)).toContain("Budget unavailable");
    expect(labMarkup(null)).toContain("Reading budget…");
  });

  it("renders over-limit and exhausted laboratory states with the configured-limit wording preserved", () => {
    const over = labMarkup({ budget: { limit: 14, used: 17, remaining: 0 }, usage: [], geminiKeyConfigured: true });
    expect(over).toContain("Over configured limit");
    expect(over).toContain("configured limit 14");
    expect(over).not.toContain("17/14");

    const exhausted = labMarkup({ budget: { limit: 14, used: 14, remaining: 0 }, usage: [], geminiKeyConfigured: false });
    expect(exhausted).toContain("Budget exhausted");

    const available = labMarkup({ budget: { limit: 14, used: 3, remaining: 11 }, usage: [], geminiKeyConfigured: true });
    expect(available).toContain("Budget available");
  });
});
