import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { EvidenceCaveat, ProvenanceKind } from "../lib/types";
import { Icon, type IconName } from "./Icon";

const PROVENANCE_META: Record<ProvenanceKind, { tone: Tone; label: string; icon: IconName; title: string }> = {
  "live-gemini": {
    tone: "live",
    label: "Live Gemini extraction",
    icon: "spark",
    title: "Model produced by a live Gemini generation call.",
  },
  "recovered-gemini": {
    tone: "info",
    label: "Deterministically recovered Gemini",
    icon: "reset",
    title: "Gemini response recovered offline from a preserved payload via deterministic normalization — no new generation call.",
  },
  "synthetic-reference": {
    tone: "synthetic",
    label: "Synthetic reference — not Gemini",
    icon: "beaker",
    title: "Hand-built offline reference model; not Gemini output.",
  },
  "offline-import": {
    tone: "neutral",
    label: "Offline import — not Gemini",
    icon: "download",
    title: "User-supplied behavioral model JSON registered in the local model store; not a Gemini extraction result.",
  },
};

export type Tone = "live" | "synthetic" | "ok" | "warn" | "err" | "info" | "neutral" | "accent";

export function Badge({ tone = "neutral", children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`badge ${tone}`}>
      {icon !== undefined && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

export function ProvenanceBadge({ provenance }: { provenance: ProvenanceKind }) {
  const meta = PROVENANCE_META[provenance];
  return (
    <span className={`badge ${meta.tone}`} title={meta.title}>
      <Icon name={meta.icon} size={13} />
      {meta.label}
    </span>
  );
}

export function SourceBadge({ extracted, kind }: { extracted: boolean; kind?: string }) {
  if (kind === "recovered-gemini") return <ProvenanceBadge provenance="recovered-gemini" />;
  if (kind === "offline-import") return <ProvenanceBadge provenance="offline-import" />;
  if (kind === "live-gemini" || (kind === undefined && extracted)) return <ProvenanceBadge provenance="live-gemini" />;
  if (kind === "partial") {
    return (
      <Badge tone="warn" icon="alert">
        Blocked / partial
      </Badge>
    );
  }
  return <ProvenanceBadge provenance="synthetic-reference" />;
}

export function Chip({ children, icon }: { children: ReactNode; icon?: IconName }) {
  return (
    <span className="chip">
      {icon !== undefined && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

export function Card({
  children,
  className,
  accent,
  as: Tag = "section",
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  accent?: "violet" | "blue" | "teal" | "amber";
  as?: "section" | "div" | "article";
  ariaLabel?: string;
}) {
  const accentStyle =
    accent === undefined
      ? undefined
      : accent === "violet"
        ? ({ ["--accent" as string]: "var(--violet)", ["--tint" as string]: "var(--violet-tint)" } as React.CSSProperties)
        : accent === "blue"
          ? ({ ["--accent" as string]: "var(--blue)", ["--tint" as string]: "var(--blue-tint)" } as React.CSSProperties)
          : accent === "teal"
            ? ({ ["--accent" as string]: "var(--teal)", ["--tint" as string]: "var(--teal-tint)" } as React.CSSProperties)
            : ({ ["--accent" as string]: "var(--amber)", ["--tint" as string]: "var(--amber-tint)" } as React.CSSProperties);
  return (
    <Tag className={className === undefined ? "card" : `card ${className}`} style={accentStyle} aria-label={ariaLabel}>
      {children}
    </Tag>
  );
}

export function SectionHead({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {subtitle !== undefined && <p>{subtitle}</p>}
      </div>
      {actions !== undefined && <div className="section-actions">{actions}</div>}
    </div>
  );
}

export function Button({
  variant = "primary",
  icon,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost"; icon?: IconName }) {
  return (
    <button type="button" className={variant} {...rest}>
      {icon !== undefined && <Icon name={icon} size={15} />}
      {children}
    </button>
  );
}

export function MetricCard({
  value,
  label,
  note,
  accent,
  icon,
}: {
  value: ReactNode;
  label: string;
  note?: ReactNode;
  accent?: "violet" | "blue" | "teal" | "amber";
  icon?: IconName;
}) {
  return (
    <div className={`metric-card${accent === undefined ? "" : ` accent-${accent}`}`}>
      {icon !== undefined && (
        <span className="metric-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      )}
      <span className="metric-value">{value}</span>
      <span className="metric-label">{label}</span>
      {note !== undefined && <span className="note">{note}</span>}
    </div>
  );
}

export function LoadingState({ label, title }: { label: string; title?: string }) {
  return (
    <div className="state-panel loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <div>
        {title !== undefined && <strong>{title}</strong>}
        <p className="note">{label}</p>
      </div>
    </div>
  );
}

export function EmptyState({ title, children, icon = "info" }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="state-panel empty">
      <span className="state-icon" aria-hidden="true">
        <Icon name={icon} size={20} />
      </span>
      <div>
        <strong>{title}</strong>
        {children !== undefined && <p className="note">{children}</p>}
      </div>
    </div>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message?: string; onRetry?: () => void }) {
  return (
    <div className="state-panel error" role="alert">
      <span className="state-icon" aria-hidden="true">
        <Icon name="alert" size={20} />
      </span>
      <div>
        <strong>{title}</strong>
        {message !== undefined && message !== "" && <p className="note">{message}</p>}
        {onRetry !== undefined && (
          <Button variant="secondary" onClick={onRetry} icon="reset">
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

export function UnsupportedState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state-panel unsupported">
      <span className="state-icon" aria-hidden="true">
        <Icon name="shield" size={20} />
      </span>
      <div>
        <strong>{title}</strong>
        {children !== undefined && <div className="note">{children}</div>}
      </div>
    </div>
  );
}

export function WarningNote({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="state-panel warn" role="note">
      <span className="state-icon" aria-hidden="true">
        <Icon name="alert" size={20} />
      </span>
      <div>
        {title !== undefined && <strong>{title}</strong>}
        <div className="note">{children}</div>
      </div>
    </div>
  );
}

export function EvidenceCaveatNote({ caveat }: { caveat?: EvidenceCaveat | null }) {
  if (caveat === undefined || caveat === null) return null;
  return (
    <WarningNote title="Historical evidence caveat">
      {caveat.caveat} Listed recordings: {caveat.recordingsListed}; attached at generation time: {caveat.recordingsAttached}.
    </WarningNote>
  );
}

export function EvidenceLegend() {
  return (
    <div className="evidence-legend">
      <div className="legend-row">
        <ProvenanceBadge provenance="live-gemini" />
        <span className="note">Model came from a live Gemini generation call; accuracy claims apply to these.</span>
      </div>
      <div className="legend-row">
        <ProvenanceBadge provenance="recovered-gemini" />
        <span className="note">Gemini response recovered offline deterministically from a preserved payload — no new generation call.</span>
      </div>
      <div className="legend-row">
        <ProvenanceBadge provenance="synthetic-reference" />
        <span className="note">Hand-built offline reference model used to validate the harness and mutation lab.</span>
      </div>
      <div className="legend-row">
        <ProvenanceBadge provenance="offline-import" />
        <span className="note">User-supplied behavioral model JSON imported for offline use — not a Gemini extraction result.</span>
      </div>
      <div className="legend-row">
        <Badge tone="warn" icon="alert">
          Blocked / partial
        </Badge>
        <span className="note">Reported when the external API was unavailable; never silently replaced.</span>
      </div>
    </div>
  );
}

export function ProgressBar({ numerator, denominator, label }: { numerator: number; denominator: number; label: string }) {
  const width = denominator > 0 ? `${Math.max(0, Math.min(100, (numerator / denominator) * 100)).toFixed(1)}%` : "0%";
  return (
    <div className="progress-bar" role="img" aria-label={label} title={label}>
      <span style={{ width }} />
    </div>
  );
}
