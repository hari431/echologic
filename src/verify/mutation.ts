export type MutationStatus = "detected" | "missed" | "inconclusive" | "invalid";

export type MutationClassificationInput = {
  /** The one-line change applied exactly once and changed the target text. */
  applicable: boolean;
  /** The reconstructed model agrees with the original application on the probe. */
  modelAgrees: boolean;
  /** The mutated application differs from the frozen ground truth on the probe. */
  mutantObservable: boolean;
};

/** Classifies one mutation using the documented detection methodology. */
export function classifyMutation(input: MutationClassificationInput): MutationStatus {
  if (!input.applicable) return "invalid";
  if (!input.modelAgrees) return "inconclusive";
  return input.mutantObservable ? "detected" : "missed";
}

/** Detection score with every mutation in the denominator, including inconclusive and invalid cases. */
export function mutationDetectionRate(detected: number, mutations: number): number | null {
  if (!Number.isFinite(detected) || !Number.isFinite(mutations) || mutations <= 0) return null;
  return Number((detected / mutations).toFixed(4));
}

export type TextMutationResult =
  | { ok: true; text: string }
  | { ok: false; reason: "not-found" | "ambiguous" | "unchanged" };

/** Applies a text mutation only when the target occurs exactly once and the text actually changes. */
export function applyTextMutation(original: string, find: string, replace: string): TextMutationResult {
  if (find === "") return { ok: false, reason: "not-found" };
  const occurrences = original.split(find).length - 1;
  if (occurrences === 0) return { ok: false, reason: "not-found" };
  if (occurrences > 1) return { ok: false, reason: "ambiguous" };
  if (find === replace) return { ok: false, reason: "unchanged" };
  const text = original.replace(find, replace);
  if (text === original) return { ok: false, reason: "unchanged" };
  return { ok: true, text };
}
