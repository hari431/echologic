"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "./components/Icon";
import { Sidebar } from "./components/Sidebar";
import { Chip, ErrorState } from "./components/ui";
import { HomeView } from "./components/views/HomeView";
import { ReconstructView } from "./components/views/ReconstructView";
import { ExplorerView } from "./components/views/ExplorerView";
import { SimulatorView } from "./components/views/SimulatorView";
import { VerificationView } from "./components/views/VerificationView";
import { ChangeDetectionView } from "./components/views/ChangeDetectionView";
import { LaboratoryView } from "./components/views/LaboratoryView";
import { DemosView } from "./components/views/DemosView";
import { isSectionId, sectionById, type SectionId } from "./lib/navigation";
import type { BudgetResponse, ExtractResponse, LibraryResponse } from "./lib/types";

export default function HomePage() {
  const [section, setSection] = useState<SectionId>("home");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [status, setStatus] = useState<BudgetResponse | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [lastExtraction, setLastExtraction] = useState<ExtractResponse | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error(`status request failed (${response.status})`);
      setStatus((await response.json()) as BudgetResponse);
      setStatusError(false);
    } catch {
      setStatusError(true);
    }
  }, []);

  const loadLibrary = useCallback(async () => {
    setLibraryError(null);
    try {
      const response = await fetch("/api/library", { cache: "no-store" });
      if (!response.ok) throw new Error(`library request failed (${response.status})`);
      setLibrary((await response.json()) as LibraryResponse);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : "Could not load the behavioral library");
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    void loadLibrary();
    const applyHash = (): void => {
      const id = window.location.hash.replace("#", "");
      if (isSectionId(id)) setSection(id);
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    window.addEventListener("popstate", applyHash);
    return () => {
      window.removeEventListener("hashchange", applyHash);
      window.removeEventListener("popstate", applyHash);
    };
  }, [loadLibrary, refreshStatus]);

  const navigate = useCallback((next: SectionId) => {
    setSection(next);
    setSidebarOpen(false);
    if (typeof window !== "undefined") {
      if (window.location.hash !== `#${next}`) window.history.pushState(null, "", `#${next}`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  const current = sectionById(section);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <Sidebar
        active={section}
        open={sidebarOpen}
        status={status}
        statusError={statusError}
        onNavigate={navigate}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="main-column">
        <div className="mobile-bar">
          <button
            type="button"
            className="menu-button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
          >
            <Icon name="menu" size={20} />
          </button>
          <span className="mobile-brand">EchoLogic</span>
          <span className="mobile-tag">Software Behavior Intelligence</span>
        </div>
        <main id="main-content" className="main">
          <header className="page-head">
            <div>
              <p className="eyebrow">{current.eyebrow}</p>
              <h1>{current.title}</h1>
              <p className="page-description">{current.description}</p>
            </div>
            <Chip icon="spark">Gemini-powered runtime</Chip>
          </header>

          {libraryError !== null && (
            <ErrorState title="Could not load the behavioral library" message={libraryError} onRetry={() => void loadLibrary()} />
          )}

          {section === "home" && <HomeView library={library} status={status} statusError={statusError} onNavigate={navigate} />}
          {section === "reconstruct" && (
            <ReconstructView
              status={status}
              result={lastExtraction}
              onResult={(result) => {
                setLastExtraction(result);
                void refreshStatus();
                void loadLibrary();
              }}
              onNavigate={navigate}
            />
          )}
          {section === "explorer" && <ExplorerView library={library} onRefreshLibrary={loadLibrary} />}
          {section === "simulator" && <SimulatorView library={library} />}
          {section === "verification" && <VerificationView library={library} />}
          {section === "changes" && <ChangeDetectionView library={library} />}
          {section === "laboratory" && (
            <LaboratoryView
              library={library}
              status={status}
              lastResult={lastExtraction}
              refreshStatus={refreshStatus}
              statusError={statusError}
            />
          )}
          {section === "demos" && <DemosView library={library} />}

          <footer className="footer">
            <span>
              EchoLogic · Software Behavior Intelligence · deterministic behavioral models from recordings · generated
              evidence is labelled live, synthetic or partial.
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
