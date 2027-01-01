import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type Tone = "live" | "synthetic" | "ok" | "warn" | "err" | "info" | "neutral" | "accent";

export function Badge({ tone = "neutral", children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`badge ${tone}`}>
      {icon !== undefined && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

export function SourceBadge({ extracted, kind }: { extracted: boolean; kind?: string }) {
  if (extracted) {
    return (
      <Badge tone="live" icon="spark">
        Live Gemini extraction
      </Badge>
    );
  }
  return (
    <Badge tone="synthetic" icon="beaker">
      {kind === "partial" ? "Blocked / partial" : "Synthetic reference — not Gemini"}
    </Badge>
  );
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

export function EvidenceLegend() {
  return (
    <div className="evidence-legend">
      <div className="legend-row">
        <Badge tone="live" icon="spark">
          Live Gemini extraction
        </Badge>
        <span className="note">Model came from a real Gemini generation call; accuracy claims apply only to these.</span>
      </div>
      <div className="legend-row">
        <Badge tone="synthetic" icon="beaker">
          Synthetic reference — not Gemini
        </Badge>
        <span className="note">Hand-built offline reference model used to validate the harness and mutation lab.</span>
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
