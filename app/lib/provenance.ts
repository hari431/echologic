import type { ProvenanceKind } from "./types";

export function provenanceSentence(kind: ProvenanceKind): string {
  switch (kind) {
    case "live-gemini":
      return "Live Gemini extraction model — produced by a live generation call; accuracy claims apply to this model.";
    case "recovered-gemini":
      return "Deterministically recovered Gemini model — recovered offline from a preserved response by allowed normalization rules; no new generation call was made.";
    case "synthetic-reference":
      return "Synthetic reference model — hand-built offline reference used to validate tooling; not a Gemini accuracy claim.";
    case "offline-import":
      return "Offline import — a user-supplied behavioral model JSON registered in the local model store; it is not a Gemini extraction result.";
  }
}

export function provenanceCounts(entries: Array<{ kind: ProvenanceKind }>): Record<ProvenanceKind, number> {
  const counts: Record<ProvenanceKind, number> = { "synthetic-reference": 0, "live-gemini": 0, "recovered-gemini": 0, "offline-import": 0 };
  for (const entry of entries) counts[entry.kind] += 1;
  return counts;
}
