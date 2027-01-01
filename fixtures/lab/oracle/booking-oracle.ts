import { basisPointsOfCents, formatCents, percentOfCents } from "./money.js";
import type {
  BookingAddonId,
  BookingServiceId,
  BookingSnapshot,
  BookingStep,
  DayOption,
  LabMessage,
} from "./types.js";

/**
 * Independent ground-truth oracle for the appointment booking wizard.
 *
 * Authored from the written specification (docs/EL-02-DEMO-APPS.md) without importing or
 * reading the application source in public/lab/booking. All money is integer cents.
 */

export const BOOKING_ORACLE_NAME = "booking-oracle-v1";
export const BOOKING_TAX_BASIS_POINTS = 825;
export const BOOKING_MAX_NOTES_LENGTH = 120;
export const BOOKING_CONFIRMATION_REFERENCE = "WS-2041";

export const BOOKING_SERVICES: readonly { id: BookingServiceId; name: string; priceCents: number; durationMinutes: number }[] = [
  { id: "deep-tissue", name: "Deep Tissue Massage", priceCents: 9500, durationMinutes: 60 },
  { id: "express", name: "Express Massage", priceCents: 5500, durationMinutes: 30 },
  { id: "facial", name: "Radiance Facial", priceCents: 7000, durationMinutes: 45 },
];

export const BOOKING_ADDONS: readonly { id: BookingAddonId; name: string; priceCents: number; services: readonly BookingServiceId[] }[] = [
  { id: "aromatherapy", name: "Aromatherapy Oils", priceCents: 1200, services: ["deep-tissue", "express", "facial"] },
  { id: "hotstones", name: "Hot Stone Therapy", priceCents: 1800, services: ["deep-tissue"] },
  { id: "scalp", name: "Scalp Renewal", priceCents: 1500, services: ["deep-tissue", "facial"] },
];

export const BOOKING_PROMOS = {
  WELCOME15: { minServiceCents: 6000, percent: 15, maxDiscountCents: 1200 },
  STUDENT20: { minServiceCents: 6000, percent: 20, maxDiscountCents: 1500, weekdayOnly: true },
  ADDON5: { minAddons: 2, amountCents: 500 },
} as const;

export type BookingPromoCode = keyof typeof BOOKING_PROMOS;

export type BookingOracleState = {
  step: "service" | "options" | "details" | "review" | "confirmation";
  service: BookingServiceId | null;
  addons: BookingAddonId[];
  day: DayOption;
  promoInput: string;
  appliedPromo: BookingPromoCode | null;
  fullName: string;
  email: string;
  phone: string;
  notes: string;
  message: LabMessage | null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const PHONE_PATTERN = /^\d{10}$/;

export function initialBookingState(): BookingOracleState {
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

function serviceById(id: BookingServiceId) {
  const service = BOOKING_SERVICES.find((item) => item.id === id);
  if (!service) throw new Error(`unknown service ${id}`);
  return service;
}

function addonById(id: BookingAddonId) {
  const addon = BOOKING_ADDONS.find((item) => item.id === id);
  if (!addon) throw new Error(`unknown addon ${id}`);
  return addon;
}

function addonOrder(id: BookingAddonId): number {
  return BOOKING_ADDONS.findIndex((item) => item.id === id);
}

function sortedAddons(ids: readonly BookingAddonId[]): BookingAddonId[] {
  return [...ids].sort((a, b) => addonOrder(a) - addonOrder(b));
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function withMessage(state: BookingOracleState, message: LabMessage | null): BookingOracleState {
  return { ...state, message };
}

function error(text: string): LabMessage {
  return { kind: "error", text };
}

function info(text: string): LabMessage {
  return { kind: "info", text };
}

export function bookingAddonAvailable(service: BookingServiceId | null, addon: BookingAddonId): boolean {
  if (service === null) return false;
  return addonById(addon).services.includes(service);
}

export function bookingPromoProblem(state: BookingOracleState, code: BookingPromoCode): string | null {
  if (state.service === null) return "Choose a service before applying a promo code.";
  const service = serviceById(state.service);
  switch (code) {
    case "WELCOME15":
      if (service.priceCents < BOOKING_PROMOS.WELCOME15.minServiceCents) {
        return `WELCOME15 requires a service priced at ${formatCents(BOOKING_PROMOS.WELCOME15.minServiceCents)} or more.`;
      }
      return null;
    case "STUDENT20":
      if (state.day !== "weekday") return "STUDENT20 is only available on weekdays.";
      if (service.priceCents < BOOKING_PROMOS.STUDENT20.minServiceCents) {
        return `STUDENT20 requires a service priced at ${formatCents(BOOKING_PROMOS.STUDENT20.minServiceCents)} or more.`;
      }
      return null;
    case "ADDON5":
      if (state.addons.length < BOOKING_PROMOS.ADDON5.minAddons) return "ADDON5 requires at least two add-ons.";
      return null;
  }
}

function reconcilePromo(state: BookingOracleState): BookingOracleState {
  const code = state.appliedPromo;
  if (code === null) return state;
  if (bookingPromoProblem(state, code) === null) return state;
  return {
    ...state,
    appliedPromo: null,
    message: error(`Promo ${code} was removed because it no longer applies.`),
  };
}

export type BookingSummary = BookingSnapshot["summary"];

export function computeBookingSummary(state: BookingOracleState): BookingSummary {
  const service = state.service === null ? null : serviceById(state.service);
  const serviceBase = service?.priceCents ?? 0;
  const addonsTotal = state.addons.reduce((sum, id) => sum + addonById(id).priceCents, 0);
  const surcharge = service !== null && state.day === "saturday" ? percentOfCents(serviceBase, 15) : 0;
  const preDiscount = serviceBase + addonsTotal + surcharge;
  let discount = 0;
  if (state.appliedPromo !== null && bookingPromoProblem(state, state.appliedPromo) === null) {
    if (state.appliedPromo === "WELCOME15") {
      discount = Math.min(
        percentOfCents(serviceBase, BOOKING_PROMOS.WELCOME15.percent),
        BOOKING_PROMOS.WELCOME15.maxDiscountCents,
      );
    } else if (state.appliedPromo === "STUDENT20") {
      discount = Math.min(
        percentOfCents(serviceBase, BOOKING_PROMOS.STUDENT20.percent),
        BOOKING_PROMOS.STUDENT20.maxDiscountCents,
      );
    } else {
      discount = BOOKING_PROMOS.ADDON5.amountCents;
    }
  }
  const taxable = preDiscount - discount;
  const tax = basisPointsOfCents(taxable, BOOKING_TAX_BASIS_POINTS);
  return {
    service: state.service,
    serviceBaseCents: serviceBase,
    addonsTotalCents: addonsTotal,
    surchargeCents: surcharge,
    discountCents: discount,
    taxCents: tax,
    totalCents: taxable + tax,
    addonCount: state.addons.length,
    day: state.day,
    appliedPromo: state.appliedPromo,
  };
}

function detailsProblem(state: BookingOracleState): string | null {
  if (state.fullName.trim().length < 2) return "Enter your full name.";
  if (!EMAIL_PATTERN.test(state.email.trim())) return "Enter a valid email address.";
  if (!PHONE_PATTERN.test(state.phone.trim())) return "Enter a 10-digit phone number.";
  if (state.notes.length > BOOKING_MAX_NOTES_LENGTH) {
    return `Notes must be ${BOOKING_MAX_NOTES_LENGTH} characters or fewer.`;
  }
  return null;
}

export function applyBookingStep(state: BookingOracleState, step: BookingStep): BookingOracleState {
  switch (step.action) {
    case "reset":
      return initialBookingState();
    case "selectService": {
      if (state.step !== "service") return state;
      const removed = state.addons.filter((id) => !bookingAddonAvailable(step.service, id));
      const kept = sortedAddons(state.addons.filter((id) => bookingAddonAvailable(step.service, id)));
      let next: BookingOracleState = { ...state, service: step.service, addons: kept };
      const promoBefore = next.appliedPromo;
      next = reconcilePromo(next);
      let message: LabMessage | null = null;
      if (next.appliedPromo !== promoBefore) {
        message = next.message;
      } else if (removed.length > 0) {
        const names = joinNames(removed.map((id) => addonById(id).name));
        const verb = removed.length === 1 ? "was" : "were";
        const pronoun = removed.length === 1 ? "it is" : "they are";
        message = info(
          `${names} ${verb} removed because ${pronoun} not available with ${serviceById(step.service).name}.`,
        );
      }
      return { ...next, message };
    }
    case "toggleAddon": {
      if (state.step !== "options") return state;
      if (state.service === null) return withMessage(state, error("Choose a service before adding options."));
      if (!bookingAddonAvailable(state.service, step.addon)) {
        return withMessage(state, error(`${addonById(step.addon).name} is not available with ${serviceById(state.service).name}.`));
      }
      const addons = state.addons.includes(step.addon)
        ? state.addons.filter((id) => id !== step.addon)
        : sortedAddons([...state.addons, step.addon]);
      const next: BookingOracleState = { ...state, addons };
      const promoBefore = next.appliedPromo;
      const reconciled = reconcilePromo(next);
      if (reconciled.appliedPromo !== promoBefore) return reconciled;
      return reconciled;
    }
    case "setDay": {
      if (state.step !== "options") return state;
      const next: BookingOracleState = { ...state, day: step.day };
      return reconcilePromo(next);
    }
    case "setPromoInput":
      if (state.step !== "options") return state;
      return { ...state, promoInput: step.value, message: null };
    case "applyPromo": {
      if (state.step !== "options") return state;
      const code = state.promoInput.trim().toUpperCase();
      if (code === "") return withMessage(state, error("Enter a promo code."));
      if (!(code in BOOKING_PROMOS)) return withMessage(state, error("That promo code is not recognised."));
      const promo = code as BookingPromoCode;
      if (state.appliedPromo === promo) return withMessage(state, error(`Promo ${promo} is already applied.`));
      const problem = bookingPromoProblem(state, promo);
      if (problem !== null) return withMessage(state, error(problem));
      return withMessage({ ...state, appliedPromo: promo }, { kind: "success", text: `Promo ${promo} applied.` });
    }
    case "removePromo":
      if (state.step !== "options") return state;
      if (state.appliedPromo === null) return { ...state, promoInput: "", message: null };
      return { ...state, appliedPromo: null, promoInput: "", message: info("Promo removed.") };
    case "setField":
      if (state.step !== "details") return state;
      return { ...state, [step.field]: step.value, message: null };
    case "continue": {
      if (state.step === "service") {
        if (state.service === null) return withMessage(state, error("Choose a service to continue."));
        return { ...state, step: "options", message: null };
      }
      if (state.step === "options") return { ...state, step: "details", message: null };
      if (state.step === "details") {
        const problem = detailsProblem(state);
        if (problem !== null) return withMessage(state, error(problem));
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
  }
}

export function bookingSnapshot(state: BookingOracleState): BookingSnapshot {
  return {
    step: state.step,
    message: state.message,
    summary: computeBookingSummary(state),
  };
}

export function runBookingScenario(steps: readonly BookingStep[]): { steps: BookingSnapshot[]; final: BookingSnapshot } {
  let state = initialBookingState();
  const snapshots: BookingSnapshot[] = [];
  for (const step of steps) {
    state = applyBookingStep(state, step);
    snapshots.push(bookingSnapshot(state));
  }
  return { steps: snapshots, final: bookingSnapshot(state) };
}
