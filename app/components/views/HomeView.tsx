import type { BudgetResponse, LibraryResponse } from "../../lib/types";
import type { SectionId } from "../../lib/navigation";
import { provenanceCounts } from "../../lib/provenance";
import { Icon, type IconName } from "../Icon";
import { Badge, Card, Chip, EvidenceLegend, LoadingState, SectionHead } from "../ui";

const CAPABILITIES: Array<{
  id: SectionId;
  title: string;
  description: string;
  caption: string;
  icon: IconName;
  accent: "violet" | "blue" | "teal" | "amber";
}> = [
  {
    id: "reconstruct",
    title: "Reconstruct",
    description: "Turn authorized recordings into validated behavioral models with one live Gemini extraction.",
    caption: "Video evidence → model",
    icon: "record",
    accent: "violet",
  },
  {
    id: "explorer",
    title: "Behavior Explorer",
    description: "Explore screens, rules, transitions, guards and per-transition evidence in an interactive graph.",
    caption: "Understand the logic",
    icon: "graph",
    accent: "blue",
  },
  {
    id: "simulator",
    title: "Simulator",
    description: "Execute reconstructed behavior deterministically, offline, with reproducible digests.",
    caption: "Explore possible outcomes",
    icon: "play",
    accent: "teal",
  },
  {
    id: "verification",
    title: "Verification",
    description: "Compare predictions with independent observations across tiers and an explicit ledger.",
    caption: "Validate the evidence",
    icon: "check",
    accent: "amber",
  },
];

const PIPELINE: Array<{ label: string; icon: IconName; support: string }> = [
  { label: "Video", icon: "record", support: "Authorized recordings only" },
  { label: "Gemini", icon: "spark", support: "Live structured extraction" },
  { label: "Logic", icon: "graph", support: "Compiled deterministic model" },
  { label: "Verify", icon: "shield", support: "Independent ground truth" },
];

export function HomeView({
  library,
  status,
  statusError = false,
  onNavigate,
}: {
  library: LibraryResponse | null;
  status: BudgetResponse | null;
  statusError?: boolean;
  onNavigate: (section: SectionId) => void;
}) {
  const models = library?.models ?? [];
  const modelCounts = provenanceCounts(models.map((model) => ({ kind: model.sourceKind })));
  const conformanceReports = library?.reports.conformance ?? [];
  const mutationReports = library?.reports.mutations ?? [];
  const conformanceCounts = provenanceCounts(conformanceReports);
  const mutationCounts = provenanceCounts(mutationReports);

  return (
    <div className="stack">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Record · Reconstruct · Execute · Verify</p>
          <h2>
            Software behavior lives
            <br />
            beyond software.
          </h2>
          <p>
            Transform screen recordings into executable software knowledge. Explore application logic, simulate behavior
            and verify what changes.
          </p>
          <div className="actions">
            <button type="button" className="hero-primary" onClick={() => onNavigate("reconstruct")}>
              Reconstruct an application
              <Icon name="arrowRight" size={16} />
            </button>
            <button type="button" className="hero-secondary" onClick={() => onNavigate("demos")}>
              Explore a demo
            </button>
          </div>
        </div>
        <div className="pipeline" aria-label="Video to Gemini to logic to verification">
          {PIPELINE.map((stage, index) => (
            <div className="pipeline-stage" key={stage.label}>
              <span className={`pipeline-icon stage-${index}`}>
                <Icon name={stage.icon} size={26} />
              </span>
              <strong>{stage.label}</strong>
              <small>{stage.support}</small>
              {index < PIPELINE.length - 1 && (
                <span className="pipeline-arrow" aria-hidden="true">
                  <Icon name="arrowRight" size={16} />
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      <SectionHead title="Your workspace" subtitle="From visual evidence to verifiable behavior." />
      <div className="cap-grid">
        {CAPABILITIES.map((capability) => (
          <button
            key={capability.id}
            type="button"
            className={`cap-card accent-${capability.accent}`}
            onClick={() => onNavigate(capability.id)}
          >
            <span className="cap-icon" aria-hidden="true">
              <Icon name={capability.icon} size={22} />
            </span>
            <h3>{capability.title}</h3>
            <p>{capability.description}</p>
            <small>{capability.caption}</small>
          </button>
        ))}
      </div>

      <div className="lower-grid">
        <Card accent="violet" className="cap-wide">
          <button type="button" className="cap-card inline" onClick={() => onNavigate("changes")}>
            <span className="cap-icon" aria-hidden="true">
              <Icon name="swap" size={22} />
            </span>
            <div>
              <h3>Change Detection</h3>
              <p>Investigate differences between predicted and observed behavior through mutation experiments.</p>
            </div>
          </button>
        </Card>
        <Card accent="teal" className="cap-wide">
          <button type="button" className="cap-card inline" onClick={() => onNavigate("demos")}>
            <span className="cap-icon" aria-hidden="true">
              <Icon name="layers" size={22} />
            </span>
            <div>
              <h3>Explore Demos</h3>
              <p>Shopping, appointment booking and third-party examples. Synthetic references and Gemini extractions stay clearly distinguished.</p>
            </div>
          </button>
        </Card>
      </div>

      <SectionHead title="Behavioral library" subtitle="Counts read live from the local library API — no illustrative numbers." />
      {library === null ? (
        <LoadingState label="Reading the model library and committed reports." title="Loading library" />
      ) : (
        <div className="snapshot-grid">
          <Card accent="violet" className="snapshot-card">
            <span className="snapshot-value">{models.length}</span>
            <span className="snapshot-label">Behavioral models available</span>
            <span className="snapshot-split">
              <Badge tone="synthetic" icon="beaker">
                {modelCounts["synthetic-reference"]} synthetic reference
              </Badge>
              <Badge tone="live" icon="spark">
                {modelCounts["live-gemini"]} live Gemini
              </Badge>
              <Badge tone="info" icon="reset">
                {modelCounts["recovered-gemini"]} recovered Gemini
              </Badge>
              {modelCounts["offline-import"] > 0 && (
                <Badge tone="neutral" icon="download">
                  {modelCounts["offline-import"]} offline import
                </Badge>
              )}
            </span>
          </Card>
          <Card accent="blue" className="snapshot-card">
            <span className="snapshot-value">{conformanceReports.length}</span>
            <span className="snapshot-label">Conformance reports on disk</span>
            <span className="snapshot-split">
              <Badge tone="synthetic">{conformanceCounts["synthetic-reference"]} synthetic</Badge>
              <Badge tone="live">{conformanceCounts["live-gemini"]} live</Badge>
              <Badge tone="info">{conformanceCounts["recovered-gemini"]} recovered</Badge>
            </span>
          </Card>
          <Card accent="amber" className="snapshot-card">
            <span className="snapshot-value">{mutationReports.length}</span>
            <span className="snapshot-label">Mutation reports on disk</span>
            <span className="snapshot-split">
              <Badge tone="synthetic">{mutationCounts["synthetic-reference"]} synthetic</Badge>
              <Badge tone="live">{mutationCounts["live-gemini"]} live</Badge>
              <Badge tone="info">{mutationCounts["recovered-gemini"]} recovered</Badge>
            </span>
          </Card>
        </div>
      )}

      <div className="lower-grid">
        <Card accent="violet">
          <SectionHead title="Capabilities" subtitle="What the pipeline can do today." />
          <ul className="check-list">
            <li>
              <strong>Live extraction</strong> produces a typed behavioral model from recordings — not a scripted mock.
            </li>
            <li>The compiler enforces strict contracts, expression safety and stable digests.</li>
            <li>The simulator executes action scripts deterministically with no browser and no network.</li>
            <li>The verification harness scores predictions against frozen ground truth in four tiers.</li>
            <li>The change-detection lab confirms the harness catches real regressions in live demo apps.</li>
          </ul>
        </Card>
        <Card accent="blue">
          <SectionHead title="Evidence labels" subtitle="Every number carries its provenance." />
          <EvidenceLegend />
          <div className="chip-row">
            <Chip icon="spark">
              {status === null
                ? statusError
                  ? "Runtime status unavailable"
                  : "Runtime status: reading…"
                : status.geminiKeyConfigured
                  ? "Gemini key configured"
                  : "Gemini key missing"}
            </Chip>
            <Chip icon="pulse">
              {status === null
                ? statusError
                  ? "Budget: unavailable"
                  : "Budget: reading…"
                : `${status.budget.remaining} of ${status.budget.limit} generation requests remaining`}
            </Chip>
          </div>
        </Card>
      </div>
    </div>
  );
}
