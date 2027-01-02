import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.js";
import { NAV_SECTIONS, isSectionId, sectionById, type SectionId } from "../app/lib/navigation.js";
import { Sidebar } from "../app/components/Sidebar.js";
import { EmptyState, ErrorState, LoadingState, UnsupportedState, SourceBadge } from "../app/components/ui.js";
import { HomeView } from "../app/components/views/HomeView.js";
import { ReconstructView } from "../app/components/views/ReconstructView.js";
import { ExplorerView } from "../app/components/views/ExplorerView.js";
import { SimulatorView } from "../app/components/views/SimulatorView.js";
import { VerificationView } from "../app/components/views/VerificationView.js";
import { ChangeDetectionView } from "../app/components/views/ChangeDetectionView.js";
import { LaboratoryView } from "../app/components/views/LaboratoryView.js";
import { DemosView } from "../app/components/views/DemosView.js";
import { listDemoApps, listModels, listScenarios, loadReports } from "../src/server/lab-library.js";
import type { BudgetResponse, LibraryResponse } from "../app/lib/types.js";

const isolatedModelStore = mkdtempSync(join(tmpdir(), "echologic-ui-regression-store-"));
process.env["ECHOLOGIC_MODEL_STORE"] = isolatedModelStore;
afterAll(() => rmSync(isolatedModelStore, { recursive: true, force: true }));

const library = {
  models: listModels(),
  reports: loadReports(),
  demoApps: listDemoApps(),
  scenarios: listScenarios(),
} as unknown as LibraryResponse;

const status: BudgetResponse = {
  budget: { limit: 14, used: 14, remaining: 0 },
  usage: [],
  geminiKeyConfigured: false,
  model: "gemini-3.8-flash",
  promptVersion: "el03-extract-v4",
};

function html(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

function source(path: string): string {
  return readFileSync(resolve(REPO_ROOT, path), "utf8");
}

describe("EL-UI-01 branding and navigation", () => {
  it("defines exactly the eight required sections in order", () => {
    expect(NAV_SECTIONS.map((section) => section.label)).toEqual([
      "Home",
      "Reconstruct",
      "Behavior Explorer",
      "Simulator",
      "Verification",
      "Change Detection",
      "Testing Laboratory",
      "Explore Demos",
    ]);
    for (const section of NAV_SECTIONS) {
      expect(section.eyebrow.length).toBeGreaterThan(0);
      expect(section.title.length).toBeGreaterThan(0);
      expect(section.description.length).toBeGreaterThan(0);
    }
    expect(isSectionId("explorer")).toBe(true);
    expect(isSectionId("testing-laboratory")).toBe(false);
    expect(sectionById("home").label).toBe("Home");
  });

  it("renders the sidebar with the Software Behavior Intelligence brand and all eight nav items", () => {
    const markup = html(<Sidebar active="home" open={false} status={null} onNavigate={() => undefined} onClose={() => undefined} />);
    expect(markup).toContain("EchoLogic");
    expect(markup).toContain("Software Behavior Intelligence");
    for (const section of NAV_SECTIONS) {
      expect(markup).toContain(`>${section.label}<`);
    }
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain("Reading runtime status");
  });

  it("shows live runtime state in the sidebar without hardcoding budget numbers", () => {
    const markup = html(<Sidebar active="explorer" open status={status} onNavigate={() => undefined} onClose={() => undefined} />);
    expect(markup).toContain("Gemini key missing");
    expect(markup).toContain("14/14 used");
    expect(markup).toContain('class="sidebar open"');
  });

  it("brands the document metadata as Software Behavior Intelligence and not a testing laboratory", () => {
    const layout = source("app/layout.tsx");
    expect(layout).toContain("EchoLogic — Software Behavior Intelligence");
    expect(layout).not.toContain("Testing Laboratory");
    const page = source("app/page.tsx");
    expect(page).not.toContain("Testing Laboratory</span>");
    expect(page).not.toContain("— Testing Laboratory");
  });

  it("keeps centralized design tokens with violet, blue, teal and amber accents and reduced-motion support", () => {
    const css = source("app/globals.css");
    for (const token of ["--violet:", "--blue:", "--teal:", "--amber:", "--primary:", "--bg:", "--surface:", "--radius:", "--sidebar-width:"]) {
      expect(css).toContain(token);
    }
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("@media (max-width: 980px)");
    expect(css).toContain("@media (max-width: 720px)");
    expect(css).toContain("focus-visible");
  });
});

describe("EL-UI-01 homepage is capability-focused, not benchmark-focused", () => {
  it("leads with capability cards and pipeline stages", () => {
    const markup = html(<HomeView library={library} status={status} onNavigate={() => undefined} />);
    expect(markup).toContain("Software behavior lives");
    for (const label of ["Reconstruct", "Behavior Explorer", "Simulator", "Verification", "Change Detection", "Explore Demos"]) {
      expect(markup).toContain(label);
    }
    for (const stage of ["Video", "Gemini", "Logic", "Verify"]) {
      expect(markup).toContain(`>${stage}<`);
    }
  });

  it("reports library counts from the API data rather than illustrative numbers", () => {
    const markup = html(<HomeView library={library} status={status} onNavigate={() => undefined} />);
    expect(markup).toContain(`<span class="snapshot-value">${library.models.length}</span>`);
    expect(markup).toContain("2 synthetic reference");
    expect(markup).toContain("1 live Gemini");
    expect(markup).toContain("1 recovered Gemini");
    expect(markup).not.toContain("3/6");
    expect(markup).not.toContain("16/16");
  });

  it("renders a loading state instead of fabricated content before the library arrives", () => {
    const markup = html(<HomeView library={null} status={null} onNavigate={() => undefined} />);
    expect(markup).toContain("Loading library");
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain("snapshot-value");
  });
});

describe("EL-UI-01 reusable states and evidence labels", () => {
  it("distinguishes live Gemini, deterministically recovered Gemini and synthetic reference models", () => {
    const live = html(<SourceBadge extracted />);
    const synthetic = html(<SourceBadge extracted={false} />);
    const recovered = html(<SourceBadge extracted kind="recovered-gemini" />);
    expect(live).toContain("Live Gemini extraction");
    expect(synthetic).toContain("Synthetic reference — not Gemini");
    expect(recovered).toContain("Deterministically recovered Gemini");
    expect(live).toContain("badge live");
    expect(synthetic).toContain("badge synthetic");
    expect(recovered).toContain("badge info");
    expect(html(<SourceBadge extracted={false} kind="synthetic-reference" />)).toContain("Synthetic reference — not Gemini");
    expect(html(<SourceBadge extracted kind="live-gemini" />)).toContain("Live Gemini extraction");
  });

  it("provides loading, empty, error and unsupported state components", () => {
    expect(html(<LoadingState label="Working" />)).toContain('role="status"');
    expect(html(<EmptyState title="Nothing here">Explain why</EmptyState>)).toContain("Nothing here");
    expect(html(<ErrorState title="Failed" message="Upstream 503" />)).toContain('role="alert"');
    expect(html(<UnsupportedState title="Not supported">No oracle</UnsupportedState>)).toContain("Not supported");
  });

  it("renders proper loading and error states in the views", () => {
    expect(html(<ExplorerView library={null} />)).toContain("Loading model library");
    expect(html(<SimulatorView library={null} />)).toContain("Loading simulator");
    expect(html(<VerificationView library={null} />)).toContain("Loading verification reports");
    expect(html(<ChangeDetectionView library={null} />)).toContain("Loading change detection");
    expect(html(<LaboratoryView library={null} status={null} lastResult={null} refreshStatus={async () => undefined} />)).toContain("Loading laboratory");
    expect(html(<DemosView library={null} />)).toContain("Loading demos");
    const emptyLibrary = { models: [], reports: { conformance: [], mutations: [] }, demoApps: [], scenarios: {} } as unknown as LibraryResponse;
    expect(html(<ExplorerView library={emptyLibrary} />)).toContain("No behavioral models in the library");
    expect(html(<VerificationView library={emptyLibrary} />)).toContain("No conformance reports available");
    expect(html(<ChangeDetectionView library={emptyLibrary} />)).toContain("No mutation report available");
    expect(html(<DemosView library={emptyLibrary} />)).toContain("No demo applications available");
  });
});

describe("EL-UI-01 functional surfaces keep their real data", () => {
  it("Reconstruct keeps upload warnings when the key is missing and budget is exhausted", () => {
    const markup = html(<ReconstructView status={status} result={null} onResult={() => undefined} onNavigate={() => undefined} />);
    expect(markup).toContain("Gemini key missing");
    expect(markup).toContain("Generation budget exhausted");
    expect(markup).toContain("I am authorized to record this application");
    expect(markup).toContain("No extraction in this session");
  });

  it("Reconstruct reports a returned model and delegates diagnostics to the laboratory", () => {
    const markup = html(
      <ReconstructView
        status={status}
        result={{
          status: "ok",
          requestId: "abcdef1234567890",
          compiledDigest: "digest-123",
          diagnostics: [{ severity: "warning", code: "EXPR_ESCAPE_NORMALIZED", path: "transitions[1]", message: "normalized" }],
          attempts: 1,
          repaired: true,
          usage: [],
          budget: { limit: 14, used: 14, remaining: 0 },
          model: { screens: [] },
        }}
        onResult={() => undefined}
        onNavigate={() => undefined}
      />,
    );
    expect(markup).toContain("Extraction complete");
    expect(markup).toContain("1 extraction diagnostic recorded");
    expect(markup).toContain("Open diagnostics");
    expect(markup).toContain("Export model JSON");
    expect(markup).not.toContain("normalized</li>");
  });

  it("Explorer and Simulator keep the model library selector with evidence badges", () => {
    const explorer = html(<ExplorerView library={library} />);
    expect(explorer).toContain("Select a model to inspect");
    const simulator = html(<SimulatorView library={library} />);
    expect(simulator).toContain("sim-model-select");
    expect(simulator).toContain("Shopper&#x27;s Corner — synthetic reference model");
    expect(simulator).toContain("Shopper&#x27;s Corner — deterministically recovered Gemini model");
    expect(simulator).toContain("No model selected");
  });

  it("Verification lists all four reports with separate accuracy, coverage and provenance", () => {
    const markup = html(<VerificationView library={library} />);
    expect(markup).toContain("reports/reference-shopping.verify.json");
    expect(markup).toContain("reports/reference-booking.verify.json");
    expect(markup).toContain("reports/live/shopping.verify.json");
    expect(markup).toContain("reports/tip-calculator.verify.json");
    expect(markup).toContain("Full-scenario accuracy");
    expect(markup).toContain("All-authored-step accuracy");
    expect(markup).toContain("Compared-step accuracy");
    expect(markup).toContain("Comparison coverage");
    expect(markup).toContain("21 / 23 (91.3%)");
    expect(markup).toContain("173 / 185 (93.5%)");
    expect(markup).toContain("185 / 185 (100.0%)");
    expect(markup).toContain("Synthetic reference — not Gemini");
    expect(markup).toContain("Confirmed (");
    expect(markup).toContain("Refutations (");
    const liveMarkup = html(
      <VerificationView
        library={{
          ...library,
          reports: { ...library.reports, conformance: library.reports.conformance.filter((entry) => entry.kind === "live-gemini") },
        }}
      />,
    );
    expect(liveMarkup).toContain("Live Gemini extraction");
    expect(liveMarkup).toContain("10 / 25 (40.0%)");
    expect(liveMarkup).toContain("25 / 34 (73.5%)");
    const recoveredMarkup = html(
      <VerificationView
        library={{
          ...library,
          reports: { ...library.reports, conformance: library.reports.conformance.filter((entry) => entry.kind === "recovered-gemini") },
        }}
      />,
    );
    expect(recoveredMarkup).toContain("Deterministically recovered Gemini");
    expect(recoveredMarkup).toContain("0 / 23 (0.0%)");
    expect(recoveredMarkup).toContain("9 / 23 (39.1%)");
    expect(recoveredMarkup).toContain("23 / 185 (12.4%)");
    expect(recoveredMarkup).toContain("9 / 185 (4.9%)");
    expect(recoveredMarkup).toContain("Historical evidence caveat");
    expect(recoveredMarkup).toContain("only the first of the 6 listed recordings");
  });

  it("Change Detection lists synthetic 16/16 and live 3/6 and recovered 0/8 reports with correct labels", () => {
    const markup = html(<ChangeDetectionView library={library} />);
    expect(markup).toContain("16/16 detected");
    expect(markup).toContain("3/6 detected");
    expect(markup).toContain("0/8 detected");
    expect(markup).toContain("synthetic reference demo models (not a Gemini accuracy claim, rerunnable in this session)");
    expect(markup).toContain("live Gemini tip-calculator model (third-party, historical evidence)");
    expect(markup).toContain("deterministically recovered Gemini shopping model (historical evidence)");
    expect(markup).toContain("Executable verification — runnable in this session");
    expect(markup).toContain("Historical evidence vs executable verification");
    expect(markup).toContain("Historical evidence — committed report on disk");

    const historical = html(
      <ChangeDetectionView
        library={{ ...library, reports: { ...library.reports, mutations: library.reports.mutations.filter((entry) => !entry.runnable) } }}
      />,
    );
    expect(historical).toContain("Historical evidence — committed report, read only");
    expect(historical).toContain("Deterministically recovered Gemini");
    expect(historical).toContain("live Gemini tip-calculator model (third-party, historical evidence)");
    expect(historical).toContain("3/6 detected");
    expect(historical).toContain("0/8 detected");
    expect(historical).not.toContain("Run selected (");
  });

  it("Laboratory lists every mutation report separately and keeps diagnostics and budget details", () => {
    const markup = html(
      <LaboratoryView
        library={library}
        status={status}
        lastResult={{
          status: "extraction-failed",
          requestId: "abcdef1234567890",
          code: "GEMINI_UNAVAILABLE",
          message: "503",
          diagnostics: [{ severity: "error", code: "EXTRACT_FAILED", path: "response", message: "upstream 503" }],
          attempts: 2,
          usage: [
            {
              requestId: "abcdef1234567890",
              purpose: "extract",
              model: "gemini-3.8-flash",
              startedAt: "2027-01-01T00:00:00Z",
              latencyMs: 6400,
              attempt: 0,
              ok: false,
              errorCode: "GEMINI_UNAVAILABLE",
            },
          ],
          budget: { limit: 14, used: 14, remaining: 0 },
        }}
        refreshStatus={async () => undefined}
      />,
    );
    expect(markup).toContain("16 / 16 detected");
    expect(markup).toContain("3 / 6 detected");
    expect(markup).toContain("0 / 8 detected");
    expect(markup).toContain("Historical evidence — committed report");
    expect(markup).toContain("Historical evidence vs executable verification");
    expect(markup).toContain("Recovered Gemini conformance reports");
    expect(markup).toContain("Full-scenario accuracy");
    expect(markup).toContain("All-authored-step accuracy");
    expect(markup).toContain("Comparison coverage");
    expect(markup).toContain("Historical evidence caveat");
    expect(markup).toContain("only the first of the 3 listed recordings");
    expect(markup).toContain("Diagnostics &amp; budget");
    expect(markup).toContain("Latest extraction diagnostics");
    expect(markup).toContain("upstream 503");
    expect(markup).toContain("Generation usage");
    expect(markup).toContain("Gemini key missing");
    expect(markup).toContain("14 / 14");
  });

  it("Demos lists every model's provenance distinction", () => {
    const markup = html(<DemosView library={library} />);
    expect(markup).toContain("Model provenance");
    expect(markup).toContain("Live Gemini extraction");
    expect(markup).toContain("Deterministically recovered Gemini");
    expect(markup).toContain("Synthetic reference — not Gemini");
    expect(markup).toContain("Historical evidence caveat");
    expect(markup).toContain("only the first of the 3 listed recordings");
    expect(markup).toContain("only the first of the 6 listed recordings");
    expect(markup).toContain("/lab/shopping/index.html");
    expect(markup).toContain("Willow &amp; Stone booking wizard");
  });
});


describe("EL-AUDIT-R02 dynamic model registry surfaces", () => {
  const importedModel = {
    id: "import-synthetic-parcel-postage-v1-7030b0cbc7f8",
    name: "parcel-postage — imported model",
    app: null,
    sourceKind: "offline-import" as const,
    extracted: false,
    label: "Offline import — user-supplied behavioral model JSON; not a Gemini extraction result",
    path: "data/model-registry/models/import-synthetic-parcel-postage-v1-7030b0cbc7f8.json",
    modelId: "synthetic-parcel-postage-v1",
    compiledDigest: "7030b0cbc7f8cc09cf51d9c2a07b15028af8e7c871407c8964c4fd3f339d4a1a",
    sourceModelDigest: "source-digest",
    compiles: true,
    diagnostics: [],
    model: {} as never,
    evidenceCaveat: null,
    origin: "user" as const,
    state: "valid" as const,
    storedAt: "2027-01-02T00:00:00.000Z",
    registration: { sourceKind: "offline-import" as const, importedFrom: "parcel-postage.model.json", registeredAt: "2027-01-02T00:00:00.000Z" },
  };
  const withImport = {
    ...library,
    models: [...library.models, importedModel],
    registry: { storeDir: "data/model-registry", builtinCount: 4, userCount: 1, invalid: [], manifestError: null },
  } as unknown as LibraryResponse;

  it("labels offline imports distinctly from Gemini output and references the runtime store", () => {
    const badge = html(<SourceBadge extracted={false} kind="offline-import" />);
    expect(badge).toContain("Offline import — not Gemini");
    const explorer = html(<ExplorerView library={withImport} />);
    expect(explorer).toContain("Import a behavioral model (offline)");
    expect(explorer).toContain("not Gemini extraction results");
    expect(explorer).toContain("data/model-registry");
    const home = html(<HomeView library={withImport} status={status} onNavigate={() => undefined} />);
    expect(home).toContain("5");
    expect(home).toContain("1 offline import");
  });

  it("reports an unsupported verification state for registered models without scenario evidence", () => {
    const markup = html(<VerificationView library={withImport} />);
    expect(markup).toContain("Model verification availability");
    expect(markup).toContain("Frozen oracle scenarios available");
    expect(markup).toContain("Unsupported verification — no scenario evidence");
    expect(markup).toContain("parcel-postage — imported model");
  });

  it("surfaces invalid registry entries in the explorer import panel", () => {
    const invalid = {
      ...withImport,
      registry: {
        storeDir: "data/model-registry",
        builtinCount: 4,
        userCount: 0,
        invalid: [{ id: "import-corrupt", name: "Corrupted artifact", message: "stored artifact could not be read: Unexpected token } in JSON", origin: "user" as const }],
        manifestError: null,
      },
    } as unknown as LibraryResponse;
    const markup = html(<ExplorerView library={invalid} />);
    expect(markup).toContain("Invalid registry entries");
    expect(markup).toContain("import-corrupt");
    expect(markup).toContain("stored artifact could not be read");
  });
});


describe("EL-AUDIT-R03 generic verification surfaces", () => {
  it("exposes generic scenario verification and keeps historical reports distinct from fresh runs", () => {
    const markup = html(<VerificationView library={{ ...library, verificationEvidence: [] }} />);
    expect(markup).toContain("Generic scenario verification");
    expect(markup).toContain("Import scenario evidence and verify");
    expect(markup).toContain("No scenario evidence for this model yet");
    expect(markup).toContain("Historical evidence — committed report on disk");
    expect(markup).toContain("Verify any registered model with independently supplied, declarative scenario evidence");
  });
});

describe("EL-UI-01 no fabricated results in the UI", () => {
  it("does not hardcode mutation or conformance results in view sources", () => {
    const files = [
      "app/components/views/HomeView.tsx",
      "app/components/views/ReconstructView.tsx",
      "app/components/views/ExplorerView.tsx",
      "app/components/views/SimulatorView.tsx",
      "app/components/views/VerificationView.tsx",
      "app/components/views/ChangeDetectionView.tsx",
      "app/components/views/LaboratoryView.tsx",
      "app/components/views/DemosView.tsx",
    ];
    for (const file of files) {
      const text = source(file);
      expect(text, file).not.toMatch(/\b16\s*\/\s*16\b/);
      expect(text, file).not.toMatch(/\b3\s*\/\s*6\b/);
      expect(text, file).not.toMatch(/\b0\s*\/\s*8\b/);
      expect(text, file).not.toMatch(/\d+% accuracy/);
    }
  });

  it("Left navigation ids are all covered by the page switch", () => {
    const page = source("app/page.tsx");
    for (const id of NAV_SECTIONS.map((section) => section.id) as SectionId[]) {
      expect(page).toContain(`section === "${id}"`);
    }
  });
});
