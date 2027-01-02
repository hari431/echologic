import { useEffect, useState } from "react";
import type { LibraryResponse } from "../../lib/types";
import { Badge, Card, EmptyState, EvidenceCaveatNote, LoadingState, SectionHead, SourceBadge } from "../ui";
import { Icon } from "../Icon";

export function DemosView({ library }: { library: LibraryResponse | null }) {
  const apps = library?.demoApps ?? [];
  const [active, setActive] = useState("shopping");

  useEffect(() => {
    if (apps.length > 0 && !apps.some((app) => app.id === active)) setActive(apps[0]?.id ?? "");
  }, [apps, active]);

  if (library === null) {
    return <LoadingState label="Reading the demo application catalog." title="Loading demos" />;
  }
  if (apps.length === 0) {
    return <EmptyState title="No demo applications available" icon="layers" />;
  }

  const current = apps.find((app) => app.id === active) ?? apps[0];
  const models = library.models;

  return (
    <div className="stack">
      <Card accent="teal">
        <SectionHead
          title="Demo applications"
          subtitle="Frozen, deterministic applications served from the same origin."
        />
        <p className="note">
          These applications are the live apps used to record evidence and to generate the frozen oracle used by the
          verification harness.
        </p>
        <div className="subtabs" role="tablist" aria-label="Demo applications">
          {apps.map((app) => (
            <button
              key={app.id}
              type="button"
              role="tab"
              aria-selected={active === app.id}
              className={active === app.id ? "subtab active" : "subtab"}
              onClick={() => setActive(app.id)}
            >
              {app.name}
            </button>
          ))}
          {current !== undefined && (
            <a className="subtab" href={current.href} target="_blank" rel="noreferrer">
              Open in new tab <Icon name="arrowRight" size={13} />
            </a>
          )}
        </div>
        {current !== undefined && (
          <p className="note">
            {current.note} · <code>{current.href}</code>
          </p>
        )}
      </Card>

      {current !== undefined && (
        <Card>
          <iframe key={current.id} className="lab-frame tall" title={current.name} src={current.href} />
        </Card>
      )}

      <Card accent="violet">
        <SectionHead
          title="Model provenance"
          subtitle="Synthetic references and Gemini-generated models are listed separately and never conflated."
        />
        <div className="card-grid">
          {models.map((model) => (
            <div key={model.id} className="mini-card">
              <strong>{model.name}</strong>
              <div className="chip-row">
                <SourceBadge extracted={model.extracted} kind={model.sourceKind} />
                <Badge tone={model.compiles ? "ok" : "err"}>{model.compiles ? "compiles" : "did not compile"}</Badge>
              </div>
              <p className="note">{model.label}</p>
              <EvidenceCaveatNote caveat={model.evidenceCaveat} />
              <p className="note">
                model id <code>{model.modelId ?? "—"}</code>
                {model.compiledDigest !== null && (
                  <>
                    {" "}
                    · digest <code>{model.compiledDigest.slice(0, 12)}…</code>
                  </>
                )}
              </p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
