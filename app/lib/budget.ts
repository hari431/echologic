export type BudgetLike = { limit: number; used: number; remaining: number };

export type BudgetState = "loading" | "available" | "exhausted" | "over-limit" | "unavailable";

export function budgetState(budget: BudgetLike | null, options: { error?: boolean } = {}): BudgetState {
  if (budget === null) return options.error === true ? "unavailable" : "loading";
  if (budgetExceedsLimit(budget)) return "over-limit";
  return budget.remaining <= 0 ? "exhausted" : "available";
}

export function budgetStateBadge(state: BudgetState): { label: string; tone: "ok" | "warn" | "err" | "neutral" } {
  switch (state) {
    case "available":
      return { label: "Budget available", tone: "ok" };
    case "exhausted":
      return { label: "Budget exhausted", tone: "warn" };
    case "over-limit":
      return { label: "Over configured limit", tone: "err" };
    case "unavailable":
      return { label: "Budget unavailable", tone: "err" };
    case "loading":
      return { label: "Reading budget…", tone: "neutral" };
  }
}

export function budgetExceedsLimit(budget: BudgetLike): boolean {
  return budget.used > budget.limit;
}

export function budgetUsedLabel(budget: BudgetLike): string {
  return budgetExceedsLimit(budget)
    ? `${budget.used} used · configured limit ${budget.limit}`
    : `${budget.used}/${budget.limit} used`;
}

export function budgetMetricValue(budget: BudgetLike): string {
  return budgetExceedsLimit(budget) ? `${budget.used}` : `${budget.used}/${budget.limit}`;
}

export function budgetMetricNote(budget: BudgetLike): string {
  return budgetExceedsLimit(budget)
    ? `${budget.used} consumed · configured limit ${budget.limit} · ${budget.remaining} remaining`
    : `${budget.remaining} remaining`;
}

export function budgetBlockHead(budget: BudgetLike): string {
  return budgetExceedsLimit(budget) ? `${budget.used}` : `${budget.used} / ${budget.limit}`;
}

export function budgetBlockDetail(budget: BudgetLike): string {
  return budgetExceedsLimit(budget)
    ? `generation requests used · configured limit ${budget.limit} · ${budget.remaining} remaining`
    : `generation requests used · ${budget.remaining} remaining`;
}

export function budgetStateLabel(budget: BudgetLike | null, options: { error?: boolean } = {}): string {
  const state = budgetState(budget, options);
  if (state === "loading") return "Budget: reading…";
  if (state === "unavailable" || budget === null) return "Budget unavailable";
  const used = budgetUsedLabel(budget);
  if (state === "exhausted") return `Generation budget: ${used} · exhausted`;
  if (state === "over-limit") return `Generation budget: ${used} · over configured limit`;
  return `Generation budget: ${used}`;
}

export function budgetStateNote(budget: BudgetLike | null, options: { error?: boolean } = {}): string {
  const state = budgetState(budget, options);
  if (budget === null) return state === "unavailable" ? "Budget unavailable" : "Reading budget…";
  const note = budgetMetricNote(budget);
  if (state === "exhausted") return `${note} · exhausted`;
  if (state === "over-limit") return `${note} · over configured limit`;
  return note;
}

export function budgetAriaLabel(budget: BudgetLike): string {
  return budgetExceedsLimit(budget)
    ? `${budget.used} generation requests consumed against a configured limit of ${budget.limit}`
    : `${budget.used} of ${budget.limit} generation requests used`;
}
