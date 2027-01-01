export type BookingServiceId = "deep-tissue" | "express" | "facial";
export type BookingAddonId = "aromatherapy" | "hotstones" | "scalp";
export type DayOption = "weekday" | "saturday";
export type BookingTextField = "fullName" | "email" | "phone" | "notes";
export type BookingPromoCode = "WELCOME15" | "STUDENT20" | "ADDON5";
export type BookingStepName = "service" | "options" | "details" | "review" | "confirmation";

export type BookingMessage = { kind: "error" | "info" | "success"; text: string };

export type BookingState = {
  step: BookingStepName;
  service: BookingServiceId | null;
  addons: BookingAddonId[];
  day: DayOption;
  promoInput: string;
  appliedPromo: BookingPromoCode | null;
  fullName: string;
  email: string;
  phone: string;
  notes: string;
  message: BookingMessage | null;
};

export type BookingAction =
  | { action: "reset" }
  | { action: "selectService"; service: BookingServiceId }
  | { action: "toggleAddon"; addon: BookingAddonId }
  | { action: "setDay"; day: DayOption }
  | { action: "setPromoInput"; value: string }
  | { action: "applyPromo" }
  | { action: "removePromo" }
  | { action: "setField"; field: BookingTextField; value: string }
  | { action: "continue" }
  | { action: "back" }
  | { action: "confirm" };

export type BookingSummary = {
  service: BookingServiceId | null;
  serviceBaseCents: number;
  addonsTotalCents: number;
  surchargeCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  addonCount: number;
  day: DayOption;
  appliedPromo: string | null;
};

export type BookingSnapshot = {
  step: BookingStepName;
  message: BookingMessage | null;
  summary: BookingSummary;
};

export declare const SERVICES: readonly { id: BookingServiceId; name: string; priceCents: number; minutes: number; blurb: string }[];
export declare const ADDONS: readonly { id: BookingAddonId; name: string; priceCents: number; services: readonly BookingServiceId[]; blurb: string }[];
export declare const DAYS: readonly { id: DayOption; label: string; detail: string }[];
export declare const MAX_NOTES_LENGTH: number;
export declare const CONFIRMATION_REFERENCE: string;
export declare function createState(): BookingState;
export declare function addonAvailable(service: BookingServiceId | null, addon: BookingAddonId): boolean;
export declare function applyAction(state: BookingState, action: BookingAction): BookingState;
export declare function computeSummary(state: BookingState): BookingSummary;
export declare function snapshot(state: BookingState): BookingSnapshot;
