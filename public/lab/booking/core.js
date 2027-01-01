/**
 * Willow & Stone Studio booking wizard — DOM-free state machine.
 *
 * Pure functions only: no DOM, no clock, no randomness, no storage. All money is integer cents.
 * Apply one action at a time and read the returned state; the page layer only renders it.
 */

export const SERVICES = [
  { id: "deep-tissue", name: "Deep Tissue Massage", priceCents: 9500, minutes: 60, blurb: "Focused pressure for tired shoulders and backs." },
  { id: "express", name: "Express Massage", priceCents: 5500, minutes: 30, blurb: "A quick reset for a busy week." },
  { id: "facial", name: "Radiance Facial", priceCents: 7000, minutes: 45, blurb: "Cleanse, exfoliate and hydrate." },
];

export const ADDONS = [
  { id: "aromatherapy", name: "Aromatherapy Oils", priceCents: 1200, services: ["deep-tissue", "express", "facial"], blurb: "A calming blend during your treatment." },
  { id: "hotstones", name: "Hot Stone Therapy", priceCents: 1800, services: ["deep-tissue"], blurb: "Warm basalt stones, deep tissue only." },
  { id: "scalp", name: "Scalp Renewal", priceCents: 1500, services: ["deep-tissue", "facial"], blurb: "A restorative scalp treatment." },
];

export const DAYS = [
  { id: "weekday", label: "Weekday", detail: "Monday to Friday" },
  { id: "saturday", label: "Saturday", detail: "15% studio surcharge" },
];

const PROMOS = {
  WELCOME15: { minServiceCents: 6000, percent: 15, maxDiscountCents: 1200 },
  STUDENT20: { minServiceCents: 6000, percent: 20, maxDiscountCents: 1500, weekdayOnly: true },
  ADDON5: { minAddons: 2, amountCents: 500 },
};

export const MAX_NOTES_LENGTH = 120;
export const CONFIRMATION_REFERENCE = "WS-2041";

const TAX_BASIS_POINTS = 825;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const PHONE_PATTERN = /^\d{10}$/;

function roundHalfUp(numerator, denominator) {
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

function percentOfCents(cents, percent) {
  return roundHalfUp(cents * percent, 100);
}

function basisPointsOfCents(cents, basisPoints) {
  return roundHalfUp(cents * basisPoints, 10000);
}

function formatCents(cents) {
  return `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function serviceById(id) {
  return SERVICES.find((service) => service.id === id);
}

function addonById(id) {
  return ADDONS.find((addon) => addon.id === id);
}

function addonOrder(id) {
  return ADDONS.findIndex((addon) => addon.id === id);
}

function sortedAddons(ids) {
  return [...ids].sort((a, b) => addonOrder(a) - addonOrder(b));
}

function errorMessage(text) {
  return { kind: "error", text };
}

function infoMessage(text) {
  return { kind: "info", text };
}

export function createState() {
  return {
    step: "service",
    service: null,
    addons: [],
    day: "weekday",
    promoInput: "",
    appliedPromo: null,
    fullName: "",
    email: "",
    phone: "",
    notes: "",
    message: null,
  };
}

export function addonAvailable(service, addon) {
  if (service === null) return false;
  return addonById(addon).services.includes(service);
}

function promoProblem(state, code) {
  if (state.service === null) return "Choose a service before applying a promo code.";
  const service = serviceById(state.service);
  if (code === "WELCOME15") {
    if (service.priceCents < PROMOS.WELCOME15.minServiceCents) {
      return `WELCOME15 requires a service priced at ${formatCents(PROMOS.WELCOME15.minServiceCents)} or more.`;
    }
    return null;
  }
  if (code === "STUDENT20") {
    if (state.day !== "weekday") return "STUDENT20 is only available on weekdays.";
    if (service.priceCents < PROMOS.STUDENT20.minServiceCents) {
      return `STUDENT20 requires a service priced at ${formatCents(PROMOS.STUDENT20.minServiceCents)} or more.`;
    }
    return null;
  }
  if (code === "ADDON5") {
    if (state.addons.length < PROMOS.ADDON5.minAddons) return "ADDON5 requires at least two add-ons.";
    return null;
  }
  return "That promo code is not recognised.";
}

function reconcilePromo(state) {
  if (state.appliedPromo === null) return state;
  if (promoProblem(state, state.appliedPromo) === null) return state;
  return {
    ...state,
    appliedPromo: null,
    message: errorMessage(`Promo ${state.appliedPromo} was removed because it no longer applies.`),
  };
}

export function computeSummary(state) {
  const service = state.service === null ? null : serviceById(state.service);
  const serviceBaseCents = service === null ? 0 : service.priceCents;
  const addonsTotalCents = state.addons.reduce((sum, id) => sum + addonById(id).priceCents, 0);
  const surchargeCents = service !== null && state.day === "saturday" ? percentOfCents(serviceBaseCents, 15) : 0;
  const preDiscount = serviceBaseCents + addonsTotalCents + surchargeCents;
  let discountCents = 0;
  if (state.appliedPromo === "WELCOME15") {
    discountCents = Math.min(percentOfCents(serviceBaseCents, PROMOS.WELCOME15.percent), PROMOS.WELCOME15.maxDiscountCents);
  } else if (state.appliedPromo === "STUDENT20") {
    discountCents = Math.min(percentOfCents(serviceBaseCents, PROMOS.STUDENT20.percent), PROMOS.STUDENT20.maxDiscountCents);
  } else if (state.appliedPromo === "ADDON5") {
    discountCents = PROMOS.ADDON5.amountCents;
  }
  const taxable = preDiscount - discountCents;
  const taxCents = basisPointsOfCents(taxable, TAX_BASIS_POINTS);
  return {
    service: state.service,
    serviceBaseCents,
    addonsTotalCents,
    surchargeCents,
    discountCents,
    taxCents,
    totalCents: taxable + taxCents,
    addonCount: state.addons.length,
    day: state.day,
    appliedPromo: state.appliedPromo,
  };
}

function detailsProblem(state) {
  if (state.fullName.trim().length < 2) return "Enter your full name.";
  if (!EMAIL_PATTERN.test(state.email.trim())) return "Enter a valid email address.";
  if (!PHONE_PATTERN.test(state.phone.trim())) return "Enter a 10-digit phone number.";
  if (state.notes.length > MAX_NOTES_LENGTH) return `Notes must be ${MAX_NOTES_LENGTH} characters or fewer.`;
  return null;
}

function withMessage(state, message) {
  return { ...state, message };
}

export function applyAction(state, action) {
  switch (action.action) {
    case "reset":
      return createState();
    case "selectService": {
      if (state.step !== "service") return state;
      const removed = state.addons.filter((id) => !addonAvailable(action.service, id));
      const kept = sortedAddons(state.addons.filter((id) => addonAvailable(action.service, id)));
      let next = { ...state, service: action.service, addons: kept };
      const promoBefore = next.appliedPromo;
      next = reconcilePromo(next);
      let message = null;
      if (next.appliedPromo !== promoBefore) {
        message = next.message;
      } else if (removed.length > 0) {
        const names = removed.map((id) => addonById(id).name);
        const joined = names.length <= 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
        const verb = removed.length === 1 ? "was" : "were";
        const pronoun = removed.length === 1 ? "it is" : "they are";
        message = infoMessage(`${joined} ${verb} removed because ${pronoun} not available with ${serviceById(action.service).name}.`);
      }
      return { ...next, message };
    }
    case "toggleAddon": {
      if (state.step !== "options") return state;
      if (state.service === null) return withMessage(state, errorMessage("Choose a service before adding options."));
      if (!addonAvailable(state.service, action.addon)) {
        return withMessage(state, errorMessage(`${addonById(action.addon).name} is not available with ${serviceById(state.service).name}.`));
      }
      const addons = state.addons.includes(action.addon)
        ? state.addons.filter((id) => id !== action.addon)
        : sortedAddons([...state.addons, action.addon]);
      const reconciled = reconcilePromo({ ...state, addons });
      return reconciled;
    }
    case "setDay": {
      if (state.step !== "options") return state;
      return reconcilePromo({ ...state, day: action.day });
    }
    case "setPromoInput":
      if (state.step !== "options") return state;
      return { ...state, promoInput: action.value, message: null };
    case "applyPromo": {
      if (state.step !== "options") return state;
      const code = state.promoInput.trim().toUpperCase();
      if (code === "") return withMessage(state, errorMessage("Enter a promo code."));
      if (!(code in PROMOS)) return withMessage(state, errorMessage("That promo code is not recognised."));
      if (state.appliedPromo === code) return withMessage(state, errorMessage(`Promo ${code} is already applied.`));
      const problem = promoProblem(state, code);
      if (problem !== null) return withMessage(state, errorMessage(problem));
      return withMessage({ ...state, appliedPromo: code }, { kind: "success", text: `Promo ${code} applied.` });
    }
    case "removePromo":
      if (state.step !== "options") return state;
      if (state.appliedPromo === null) return { ...state, promoInput: "", message: null };
      return { ...state, appliedPromo: null, promoInput: "", message: infoMessage("Promo removed.") };
    case "setField":
      if (state.step !== "details") return state;
      return { ...state, [action.field]: action.value, message: null };
    case "continue": {
      if (state.step === "service") {
        if (state.service === null) return withMessage(state, errorMessage("Choose a service to continue."));
        return { ...state, step: "options", message: null };
      }
      if (state.step === "options") return { ...state, step: "details", message: null };
      if (state.step === "details") {
        const problem = detailsProblem(state);
        if (problem !== null) return withMessage(state, errorMessage(problem));
        return { ...state, step: "review", message: null };
      }
      return state;
    }
    case "back": {
      if (state.step === "options") return { ...state, step: "service", message: null };
      if (state.step === "details") return { ...state, step: "options", message: null };
      if (state.step === "review") return { ...state, step: "details", message: null };
      return withMessage(state, null);
    }
    case "confirm": {
      if (state.step !== "review") return state;
      return { ...state, step: "confirmation", message: null };
    }
    default:
      return state;
  }
}

export function snapshot(state) {
  return { step: state.step, message: state.message, summary: computeSummary(state) };
}
