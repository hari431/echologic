import { Icon, LogoMark } from "./Icon";
import { budgetUsedLabel } from "../lib/budget";
import { NAV_SECTIONS, type SectionId } from "../lib/navigation";
import type { BudgetResponse } from "../lib/types";

export function Sidebar({
  active,
  open,
  status,
  statusError = false,
  onNavigate,
  onClose,
}: {
  active: SectionId;
  open: boolean;
  status: BudgetResponse | null;
  statusError?: boolean;
  onNavigate: (id: SectionId) => void;
  onClose: () => void;
}) {
  const workspace = NAV_SECTIONS.filter((section) => section.group === "workspace");
  const resources = NAV_SECTIONS.filter((section) => section.group === "resources");
  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={open ? "sidebar open" : "sidebar"} aria-label="EchoLogic navigation">
        <div className="brand">
          <LogoMark size={42} />
          <div>
            <strong className="brand-name">EchoLogic</strong>
            <small>Software Behavior Intelligence</small>
          </div>
          <button type="button" className="sidebar-close" onClick={onClose} aria-label="Close navigation">
            <Icon name="close" size={18} />
          </button>
        </div>
        <nav aria-label="Product sections">
          <p>Workspace</p>
          {workspace.map((section) => (
            <button
              key={section.id}
              type="button"
              className={active === section.id ? "nav-item active" : "nav-item"}
              onClick={() => onNavigate(section.id)}
              aria-current={active === section.id ? "page" : undefined}
            >
              <Icon name={section.icon} size={18} />
              <span>{section.label}</span>
            </button>
          ))}
          <p>Resources</p>
          {resources.map((section) => (
            <button
              key={section.id}
              type="button"
              className={active === section.id ? "nav-item active" : "nav-item"}
              onClick={() => onNavigate(section.id)}
              aria-current={active === section.id ? "page" : undefined}
            >
              <Icon name={section.icon} size={18} />
              <span>{section.label}</span>
            </button>
          ))}
        </nav>
        <div className="aside-foot">
          <div className="runtime-card">
            <span className="eyebrow">Runtime</span>
            <div className="runtime-line">
              <Icon name="spark" size={14} />
              <span>
                {status === null
                  ? statusError
                    ? "Runtime status unavailable"
                    : "Reading runtime status…"
                  : status.geminiKeyConfigured
                    ? "Gemini key configured"
                    : "Gemini key missing"}
              </span>
            </div>
            <div className="runtime-line">
              <Icon name="pulse" size={14} />
              <span>
                {status === null
                  ? statusError
                    ? "Budget unavailable"
                    : "Budget: reading…"
                  : `Generation budget: ${budgetUsedLabel(status.budget)}`}
              </span>
            </div>
          </div>
          <p className="aside-note">Evidence is always labelled live, synthetic or partial.</p>
        </div>
      </aside>
    </>
  );
}
