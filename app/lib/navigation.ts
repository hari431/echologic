export type SectionId = "home" | "reconstruct" | "explorer" | "simulator" | "verification" | "changes" | "laboratory" | "demos";

export type NavIcon =
  | "home"
  | "record"
  | "graph"
  | "play"
  | "check"
  | "swap"
  | "beaker"
  | "layers";

export type NavSection = {
  id: SectionId;
  label: string;
  group: "workspace" | "resources";
  icon: NavIcon;
  eyebrow: string;
  title: string;
  description: string;
};

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: "home",
    label: "Home",
    group: "workspace",
    icon: "home",
    eyebrow: "Workspace / Home",
    title: "Discover software behavior",
    description: "Transform screen recordings into executable software knowledge.",
  },
  {
    id: "reconstruct",
    label: "Reconstruct",
    group: "workspace",
    icon: "record",
    eyebrow: "Workspace / Reconstruct",
    title: "Reconstruct an application",
    description: "Turn authorized recordings into a validated behavioral model with live Gemini extraction.",
  },
  {
    id: "explorer",
    label: "Behavior Explorer",
    group: "workspace",
    icon: "graph",
    eyebrow: "Workspace / Behavior Explorer",
    title: "Explore the behavioral model",
    description: "Inspect screens, actions, transitions, guards, evidence and derived calculations.",
  },
  {
    id: "simulator",
    label: "Simulator",
    group: "workspace",
    icon: "play",
    eyebrow: "Workspace / Simulator",
    title: "Execute reconstructed behavior",
    description: "Run the compiled model deterministically and compare predictions with frozen observations.",
  },
  {
    id: "verification",
    label: "Verification",
    group: "workspace",
    icon: "check",
    eyebrow: "Workspace / Verification",
    title: "Verify behavioral evidence",
    description: "Score predictions against independent ground truth across tiers with an explicit ledger.",
  },
  {
    id: "changes",
    label: "Change Detection",
    group: "workspace",
    icon: "swap",
    eyebrow: "Workspace / Change Detection",
    title: "Detect meaningful behavior changes",
    description: "Investigate differences between predicted and observed behavior through mutation experiments.",
  },
  {
    id: "laboratory",
    label: "Testing Laboratory",
    group: "resources",
    icon: "beaker",
    eyebrow: "Resources / Testing Laboratory",
    title: "Benchmarks and diagnostics",
    description: "Benchmark reports, extraction diagnostics, budget details and third-party validation status.",
  },
  {
    id: "demos",
    label: "Explore Demos",
    group: "resources",
    icon: "layers",
    eyebrow: "Resources / Explore Demos",
    title: "Explore demo applications",
    description: "Run the frozen lab applications and distinguish synthetic references from Gemini extractions.",
  },
] as const;

export function isSectionId(value: string): value is SectionId {
  return NAV_SECTIONS.some((section) => section.id === value);
}

export function sectionById(id: SectionId): NavSection {
  const found = NAV_SECTIONS.find((section) => section.id === id);
  return found ?? (NAV_SECTIONS[0] as NavSection);
}
