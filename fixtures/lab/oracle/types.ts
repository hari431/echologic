import { z } from "zod";

export const FIXTURE_SET = "el02-lab-v1" as const;
export const SHOPPING_ORACLE_ID = "shopping-oracle-v1" as const;
export const BOOKING_ORACLE_ID = "booking-oracle-v1" as const;

export const tierSchema = z.enum(["recording", "heldout", "unseen", "boundary"]);
export type LabTier = z.infer<typeof tierSchema>;

export const labMessageSchema = z.strictObject({
  kind: z.enum(["error", "info", "success"]),
  text: z.string().min(1),
});
export type LabMessage = z.infer<typeof labMessageSchema>;

export const shoppingProductIdSchema = z.enum(["lamp", "mug", "apron", "clock", "tray", "planter"]);
export type ShoppingProductId = z.infer<typeof shoppingProductIdSchema>;
export const deliveryMethodSchema = z.enum(["standard", "express", "pickup"]);
export type DeliveryMethod = z.infer<typeof deliveryMethodSchema>;
export const shoppingTextFieldSchema = z.enum(["fullName", "email", "postcode"]);
export type ShoppingTextField = z.infer<typeof shoppingTextFieldSchema>;

export const shoppingStepSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("increment"), product: shoppingProductIdSchema }),
  z.strictObject({ action: z.literal("decrement"), product: shoppingProductIdSchema }),
  z.strictObject({ action: z.literal("setCouponInput"), value: z.string().max(64) }),
  z.strictObject({ action: z.literal("applyCoupon") }),
  z.strictObject({ action: z.literal("removeCoupon") }),
  z.strictObject({ action: z.literal("setDelivery"), method: deliveryMethodSchema }),
  z.strictObject({ action: z.literal("setField"), field: shoppingTextFieldSchema, value: z.string().max(120) }),
  z.strictObject({ action: z.literal("toggleReturns"), value: z.boolean() }),
  z.strictObject({ action: z.literal("placeOrder") }),
  z.strictObject({ action: z.literal("reset") }),
]);
export type ShoppingStep = z.infer<typeof shoppingStepSchema>;

export const bookingServiceIdSchema = z.enum(["deep-tissue", "express", "facial"]);
export type BookingServiceId = z.infer<typeof bookingServiceIdSchema>;
export const bookingAddonIdSchema = z.enum(["aromatherapy", "hotstones", "scalp"]);
export type BookingAddonId = z.infer<typeof bookingAddonIdSchema>;
export const dayOptionSchema = z.enum(["weekday", "saturday"]);
export type DayOption = z.infer<typeof dayOptionSchema>;
export const bookingTextFieldSchema = z.enum(["fullName", "email", "phone", "notes"]);
export type BookingTextField = z.infer<typeof bookingTextFieldSchema>;

export const bookingStepSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("selectService"), service: bookingServiceIdSchema }),
  z.strictObject({ action: z.literal("toggleAddon"), addon: bookingAddonIdSchema }),
  z.strictObject({ action: z.literal("setDay"), day: dayOptionSchema }),
  z.strictObject({ action: z.literal("setPromoInput"), value: z.string().max(64) }),
  z.strictObject({ action: z.literal("applyPromo") }),
  z.strictObject({ action: z.literal("removePromo") }),
  z.strictObject({ action: z.literal("setField"), field: bookingTextFieldSchema, value: z.string().max(200) }),
  z.strictObject({ action: z.literal("continue") }),
  z.strictObject({ action: z.literal("back") }),
  z.strictObject({ action: z.literal("confirm") }),
  z.strictObject({ action: z.literal("reset") }),
]);
export type BookingStep = z.infer<typeof bookingStepSchema>;

const scenarioBase = {
  schemaVersion: z.literal(1),
  fixtureSet: z.literal(FIXTURE_SET),
  id: z.string().regex(/^[a-z0-9-]+$/, "scenario id must be lowercase kebab-case"),
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(500),
  tags: z.array(z.string().min(1)).min(1).max(12),
  valid: z.boolean(),
};

export const shoppingScenarioSchema = z.strictObject({
  ...scenarioBase,
  app: z.literal("shopping"),
  tier: tierSchema,
  steps: z.array(shoppingStepSchema).min(1).max(80),
});
export const bookingScenarioSchema = z.strictObject({
  ...scenarioBase,
  app: z.literal("booking"),
  tier: tierSchema,
  steps: z.array(bookingStepSchema).min(1).max(80),
});

export const shoppingScenarioFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fixtureSet: z.literal(FIXTURE_SET),
  app: z.literal("shopping"),
  tier: tierSchema,
  scenarios: z.array(shoppingScenarioSchema).min(1),
});
export const bookingScenarioFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fixtureSet: z.literal(FIXTURE_SET),
  app: z.literal("booking"),
  tier: tierSchema,
  scenarios: z.array(bookingScenarioSchema).min(1),
});

export type ShoppingScenario = z.infer<typeof shoppingScenarioSchema>;
export type BookingScenario = z.infer<typeof bookingScenarioSchema>;
export type ShoppingScenarioFile = z.infer<typeof shoppingScenarioFileSchema>;
export type BookingScenarioFile = z.infer<typeof bookingScenarioFileSchema>;

export const shoppingSummarySchema = z.strictObject({
  subtotalCents: z.number().int().nonnegative(),
  discountCents: z.number().int().nonnegative(),
  shippingCents: z.number().int().nonnegative(),
  taxCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
  itemCount: z.number().int().nonnegative(),
  distinctCount: z.number().int().nonnegative(),
  appliedCoupon: z.string().nullable(),
  delivery: deliveryMethodSchema,
});

export const shoppingSnapshotSchema = z.strictObject({
  screen: z.enum(["checkout", "confirmation"]),
  message: labMessageSchema.nullable(),
  summary: shoppingSummarySchema,
});
export type ShoppingSnapshot = z.infer<typeof shoppingSnapshotSchema>;

export const bookingSummarySchema = z.strictObject({
  service: bookingServiceIdSchema.nullable(),
  serviceBaseCents: z.number().int().nonnegative(),
  addonsTotalCents: z.number().int().nonnegative(),
  surchargeCents: z.number().int().nonnegative(),
  discountCents: z.number().int().nonnegative(),
  taxCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
  addonCount: z.number().int().nonnegative(),
  day: dayOptionSchema,
  appliedPromo: z.string().nullable(),
});

export const bookingSnapshotSchema = z.strictObject({
  step: z.enum(["service", "options", "details", "review", "confirmation"]),
  message: labMessageSchema.nullable(),
  summary: bookingSummarySchema,
});
export type BookingSnapshot = z.infer<typeof bookingSnapshotSchema>;

export const shoppingExpectedScenarioSchema = z.strictObject({
  id: z.string(),
  tier: tierSchema,
  valid: z.boolean(),
  steps: z.array(shoppingSnapshotSchema).min(1),
});
export const bookingExpectedScenarioSchema = z.strictObject({
  id: z.string(),
  tier: tierSchema,
  valid: z.boolean(),
  steps: z.array(bookingSnapshotSchema).min(1),
});

export const shoppingExpectedFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fixtureSet: z.literal(FIXTURE_SET),
  app: z.literal("shopping"),
  tier: tierSchema,
  oracle: z.literal(SHOPPING_ORACLE_ID),
  scenarios: z.array(shoppingExpectedScenarioSchema).min(1),
});
export const bookingExpectedFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  fixtureSet: z.literal(FIXTURE_SET),
  app: z.literal("booking"),
  tier: tierSchema,
  oracle: z.literal(BOOKING_ORACLE_ID),
  scenarios: z.array(bookingExpectedScenarioSchema).min(1),
});

export type ShoppingExpectedFile = z.infer<typeof shoppingExpectedFileSchema>;
export type BookingExpectedFile = z.infer<typeof bookingExpectedFileSchema>;
export type ShoppingExpectedScenario = z.infer<typeof shoppingExpectedScenarioSchema>;
export type BookingExpectedScenario = z.infer<typeof bookingExpectedScenarioSchema>;
