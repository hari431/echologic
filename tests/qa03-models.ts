import { actionScriptSchema, type ActionScript } from "../src/simulator/script.js";

/**
 * Synthetic offline model used by the EL-QA-03 compiler and simulator checks. Its screens,
 * variables, arithmetic (25 cents per late day, 15% student discount) and waiver rules are
 * unrelated to the tip-calculator benchmark and to the EL-01/EL-02 lab fixtures.
 */
export function fineNoticeModel(): any {
  return {
    schemaVersion: 1,
    source: {
      neutralLabel: "synthetic-fine-notice",
      modelId: "qa03-fine-notice",
      recordings: [{ recordingId: "rec-a", durationMs: 20000 }],
    },
    initialScreen: "screen-entry",
    screens: [
      {
        id: "screen-entry",
        title: "Late return",
        kind: "form",
        elements: [
          { id: "field-days", label: "Days late", kind: "number", variable: "daysLate" },
          { id: "field-card", label: "Card status", kind: "select", variable: "cardStatus" },
          { id: "out-payable", label: "Payable", kind: "readonly", variable: "payableCents" },
        ],
      },
      { id: "screen-summary", title: "Fine summary", kind: "review", elements: [] },
      { id: "screen-waived", title: "Waived", kind: "confirm", elements: [] },
    ],
    actions: [
      { id: "act-set-days", screenId: "screen-entry", kind: "input", label: "Days late", variable: "daysLate", inputType: "number" },
      { id: "act-set-card", screenId: "screen-entry", kind: "select", label: "Card status", variable: "cardStatus", inputType: "string" },
      { id: "act-calc", screenId: "screen-entry", kind: "click", label: "Calculate" },
      { id: "act-waive", screenId: "screen-summary", kind: "click", label: "Waive" },
      { id: "act-reset", screenId: "screen-summary", kind: "back", label: "Back to entry" },
      { id: "act-restart", screenId: "screen-waived", kind: "back", label: "Start again" },
    ],
    variables: [
      { name: "daysLate", type: "number", initial: 0 },
      { name: "cardStatus", type: "string", initial: "standard", domain: { allowed: ["standard", "student", "staff"] } },
      { name: "fineCents", type: "number", initial: 0, domain: { min: 0, max: 100000 } },
      { name: "waived", type: "boolean", initial: false },
    ],
    derived: [
      { name: "baseCents", expr: "daysLate > 0 ? daysLate * 25 : 0" },
      { name: "discountCents", expr: "cardStatus == 'student' ? roundHalfUp(baseCents * 15, 100) : 0" },
      { name: "payableCents", expr: "baseCents - discountCents" },
      { name: "eligibleForWaiver", expr: "cardStatus == 'staff' || matches(cardStatus, '^student$')" },
    ],
    transitions: [
      {
        id: "tr-set-days",
        from: "screen-entry",
        actionId: "act-set-days",
        guards: [],
        to: "screen-entry",
        effects: [],
        message: null,
        messagePersists: true,
        evidence: { recordingId: "rec-a", tStartMs: 0, tEndMs: 100 },
        status: "observed",
      },
      {
        id: "tr-set-card",
        from: "screen-entry",
        actionId: "act-set-card",
        guards: [],
        to: "screen-entry",
        effects: [],
        message: null,
        messagePersists: true,
        evidence: { recordingId: "rec-a", tStartMs: 200, tEndMs: 300 },
        status: "observed",
      },
      {
        id: "tr-calc",
        from: "screen-entry",
        actionId: "act-calc",
        guards: ["daysLate >= 0", "daysLate <= 30"],
        to: "screen-summary",
        effects: [{ target: "fineCents", expr: "payableCents" }],
        message: { kind: "info", text: "Calculated." },
        messagePersists: false,
        evidence: { recordingId: "rec-a", tStartMs: 400, tEndMs: 500 },
        status: "observed",
      },
      {
        id: "tr-calc-reject",
        from: "screen-entry",
        actionId: "act-calc",
        guards: ["daysLate > 30"],
        to: "screen-entry",
        effects: [],
        message: { kind: "error", text: "Too late to calculate." },
        messagePersists: true,
        evidence: { recordingId: "rec-a", tStartMs: 600, tEndMs: 700 },
        status: "observed",
      },
      {
        id: "tr-waive",
        from: "screen-summary",
        actionId: "act-waive",
        guards: ["eligibleForWaiver", "fineCents > 0"],
        to: "screen-waived",
        effects: [
          { target: "waived", expr: "true" },
          { target: "fineCents", expr: "0" },
        ],
        message: { kind: "confirmation", text: "Fine waived." },
        messagePersists: false,
        evidence: { recordingId: "rec-a", tStartMs: 800, tEndMs: 900 },
        status: "observed",
      },
      {
        id: "tr-waive-reject",
        from: "screen-summary",
        actionId: "act-waive",
        guards: ["!eligibleForWaiver || fineCents <= 0"],
        to: "screen-summary",
        effects: [],
        message: { kind: "error", text: "Not eligible for a waiver." },
        messagePersists: false,
        evidence: { recordingId: "rec-a", tStartMs: 1000, tEndMs: 1100 },
        status: "observed",
      },
      {
        id: "tr-reset",
        from: "screen-summary",
        actionId: "act-reset",
        guards: [],
        to: "screen-entry",
        effects: [{ target: "fineCents", expr: "0" }],
        message: null,
        messagePersists: false,
        evidence: { recordingId: "rec-a", tStartMs: 1200, tEndMs: 1300 },
        status: "observed",
      },
      {
        id: "tr-restart",
        from: "screen-waived",
        actionId: "act-restart",
        guards: [],
        to: "screen-entry",
        effects: [
          { target: "waived", expr: "false" },
          { target: "fineCents", expr: "0" },
        ],
        message: null,
        messagePersists: false,
        evidence: { recordingId: "rec-a", tStartMs: 1400, tEndMs: 1500 },
        status: "observed",
      },
    ],
    unsupported: [],
    branchHypotheses: [],
    meta: { extractedAt: "2027-01-02T00:00:00.000Z", geminiModel: "none", promptVersion: "qa03-test" },
  };
}

export function fineModel(mutate?: (model: any) => void): any {
  const model = fineNoticeModel();
  if (mutate) mutate(model);
  return model;
}

export function fineScript(name: string, steps: Array<{ actionId: string; value?: string | number | boolean }>): ActionScript {
  return actionScriptSchema.parse({ schemaVersion: 1, name, steps });
}
