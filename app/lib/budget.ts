export type BudgetLike = { limit: number; used: number; remaining: number };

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

export function budgetAriaLabel(budget: BudgetLike): string {
  return budgetExceedsLimit(budget)
    ? `${budget.used} generation requests consumed against a configured limit of ${budget.limit}`
    : `${budget.used} of ${budget.limit} generation requests used`;
}
