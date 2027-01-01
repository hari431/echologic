import { mkdirSync, writeFileSync } from "node:fs";

const REC = "rec-reference-01";
let t = 100;
const ev = () => { t += 100; return { recordingId: REC, tStartMs: t, tEndMs: t + 80 }; };
const observed = () => ({ evidence: ev(), status: "observed" });

function action(id, screenId, kind, label, extra = {}) {
  return { id, screenId, kind, label, ...extra };
}
function tr(id, from, actionId, guards, to, opts = {}) {
  return {
    id, from, actionId, guards, to,
    effects: opts.effects ?? [],
    message: opts.message ?? null,
    messagePersists: opts.messagePersists ?? false,
    ...observed(),
  };
}

const SHOP_PRODUCTS = [
  ["lamp", "Aster Desk Lamp", 4800],
  ["mug", "Kiln Ceramic Mug", 1200],
  ["apron", "Field Linen Apron", 3500],
  ["clock", "Oak Wall Clock", 7500],
  ["tray", "Walnut Serving Tray", 5000],
  ["planter", "Glazed Planter", 4200],
];

const shopActions = [];
const shopTransitions = [];
for (const [id, name] of SHOP_PRODUCTS) {
  shopActions.push(action(`act-inc-${id}`, "checkout", "click", `Add one ${name}`));
  shopActions.push(action(`act-dec-${id}`, "checkout", "click", `Remove one ${name}`));
  shopTransitions.push(tr(`tr-inc-${id}-max`, "checkout", `act-inc-${id}`, [`q_${id} >= 9`], "checkout", { message: { kind: "error", text: `Maximum quantity for ${name} is 9.` } }));
  shopTransitions.push(tr(`tr-inc-${id}`, "checkout", `act-inc-${id}`, [`q_${id} < 9`], "checkout", { effects: [{ target: `q_${id}`, expr: `q_${id} + 1` }] }));
  shopTransitions.push(tr(`tr-dec-${id}-none`, "checkout", `act-dec-${id}`, [`q_${id} <= 0`], "checkout"));
  shopTransitions.push(tr(`tr-dec-${id}`, "checkout", `act-dec-${id}`, [`q_${id} > 0`], "checkout", { effects: [{ target: `q_${id}`, expr: `q_${id} - 1` }] }));
}
shopActions.push(action("act-reset", "checkout", "click", "Reset demo"));
shopTransitions.push(tr("tr-reset", "checkout", "act-reset", [], "checkout", {
  effects: [
    ...[...SHOP_PRODUCTS.map(([id]) => id)].map((id) => ({ target: `q_${id}`, expr: "0" })),
    { target: "coupon", expr: "\"\"" },
    { target: "appliedCoupon", expr: "\"\"" },
    { target: "delivery", expr: "\"standard\"" },
    { target: "fullName", expr: "\"\"" },
    { target: "email", expr: "\"\"" },
    { target: "postcode", expr: "\"\"" },
    { target: "acceptsReturns", expr: "false" },
  ],
}));
shopActions.push(action("act-coupon-input", "checkout", "input", "Coupon code", { variable: "coupon", inputType: "string" }));
shopTransitions.push(tr("tr-coupon-input", "checkout", "act-coupon-input", [], "checkout"));
shopActions.push(action("act-apply-coupon", "checkout", "click", "Apply coupon"));
shopTransitions.push(
  tr("tr-coupon-unknown", "checkout", "act-apply-coupon", ["coupon != \"WELCOME10\" && coupon != \"FREESHIP\" && coupon != \"SAVE5\""], "checkout", { message: { kind: "error", text: "That coupon code is not recognised." } }),
  tr("tr-coupon-w10-min", "checkout", "act-apply-coupon", ["coupon == \"WELCOME10\" && subtotalCents < 5000"], "checkout", { message: { kind: "error", text: "WELCOME10 requires a merchandise subtotal of $50.00 or more." } }),
  tr("tr-coupon-w10-ok", "checkout", "act-apply-coupon", ["coupon == \"WELCOME10\" && subtotalCents >= 5000"], "checkout", { effects: [{ target: "appliedCoupon", expr: "\"WELCOME10\"" }], message: { kind: "info", text: "Coupon WELCOME10 applied." } }),
  tr("tr-coupon-free-pickup", "checkout", "act-apply-coupon", ["coupon == \"FREESHIP\" && delivery == \"pickup\""], "checkout", { message: { kind: "error", text: "FREESHIP applies to delivery orders only." } }),
  tr("tr-coupon-free-min", "checkout", "act-apply-coupon", ["coupon == \"FREESHIP\" && delivery != \"pickup\" && subtotalCents < 3500"], "checkout", { message: { kind: "error", text: "FREESHIP requires a merchandise subtotal of $35.00 or more." } }),
  tr("tr-coupon-free-ok", "checkout", "act-apply-coupon", ["coupon == \"FREESHIP\" && delivery != \"pickup\" && subtotalCents >= 3500"], "checkout", { effects: [{ target: "appliedCoupon", expr: "\"FREESHIP\"" }], message: { kind: "info", text: "Coupon FREESHIP applied." } }),
  tr("tr-coupon-save5-distinct", "checkout", "act-apply-coupon", ["coupon == \"SAVE5\" && distinctCount < 2"], "checkout", { message: { kind: "error", text: "SAVE5 requires at least two different products in your cart." } }),
  tr("tr-coupon-save5-min", "checkout", "act-apply-coupon", ["coupon == \"SAVE5\" && distinctCount >= 2 && subtotalCents < 6000"], "checkout", { message: { kind: "error", text: "SAVE5 requires a merchandise subtotal of $60.00 or more." } }),
  tr("tr-coupon-save5-ok", "checkout", "act-apply-coupon", ["coupon == \"SAVE5\" && distinctCount >= 2 && subtotalCents >= 6000"], "checkout", { effects: [{ target: "appliedCoupon", expr: "\"SAVE5\"" }], message: { kind: "info", text: "Coupon SAVE5 applied." } }),
);
shopActions.push(action("act-remove-coupon", "checkout", "click", "Remove coupon"));
shopTransitions.push(tr("tr-remove-coupon", "checkout", "act-remove-coupon", [], "checkout", {
  effects: [{ target: "appliedCoupon", expr: "\"\"" }, { target: "coupon", expr: "\"\"" }],
  message: { kind: "info", text: "Coupon removed." },
}));
for (const [method, label] of [["standard", "Standard delivery"], ["express", "Express delivery"], ["pickup", "Pickup"]]) {
  shopActions.push(action(`act-delivery-${method}`, "checkout", "click", label));
  shopTransitions.push(tr(`tr-delivery-${method}-free-withdrawn`, "checkout", `act-delivery-${method}`, [`appliedCoupon == "FREESHIP" && "${method}" == "pickup"`], "checkout", {
    effects: [{ target: "delivery", expr: `"${method}"` }, { target: "appliedCoupon", expr: "\"\"" }],
    message: { kind: "info", text: "Coupon FREESHIP was removed because it no longer applies." },
  }));
  shopTransitions.push(tr(`tr-delivery-${method}`, "checkout", `act-delivery-${method}`, [], "checkout", { effects: [{ target: "delivery", expr: `"${method}"` }] }));
}
for (const [field, label] of [["fullName", "Full name"], ["email", "Email"], ["postcode", "Delivery postcode"]]) {
  shopActions.push(action(`act-field-${field}`, "checkout", "input", label, { variable: field, inputType: "string" }));
  shopTransitions.push(tr(`tr-field-${field}`, "checkout", `act-field-${field}`, [], "checkout"));
}
shopActions.push(action("act-returns", "checkout", "input", "I accept the returns policy", { variable: "acceptsReturns", inputType: "boolean" }));
shopTransitions.push(tr("tr-returns", "checkout", "act-returns", [], "checkout"));
shopActions.push(action("act-place-order", "checkout", "click", "Place order"));
shopTransitions.push(
  tr("tr-place-empty", "checkout", "act-place-order", ["subtotalCents == 0"], "checkout", { message: { kind: "error", text: "Your cart is empty." } }),
  tr("tr-place-name", "checkout", "act-place-order", ["len(fullName) == 0"], "checkout", { message: { kind: "error", text: "Enter your full name." } }),
  tr("tr-place-email", "checkout", "act-place-order", ["!matches(email, \"^[^@]+@[^@]+\\\\.[A-Za-z]{2,}$\")"], "checkout", { message: { kind: "error", text: "Enter a valid email address." } }),
  tr("tr-place-postcode-empty", "checkout", "act-place-order", ["delivery != \"pickup\" && len(postcode) == 0"], "checkout", { message: { kind: "error", text: "Enter a delivery postcode." } }),
  tr("tr-place-postcode-invalid", "checkout", "act-place-order", ["delivery != \"pickup\" && !matches(postcode, \"^[0-9]{4,6}$\")"], "checkout", { message: { kind: "error", text: "Enter a valid delivery postcode (4-6 digits)." } }),
  tr("tr-place-returns", "checkout", "act-place-order", ["!acceptsReturns"], "checkout", { message: { kind: "error", text: "Please accept the returns policy to place your order." } }),
  tr("tr-place-ok", "checkout", "act-place-order", [], "confirmation"),
);

const shopModel = {
  schemaVersion: 1,
  source: { neutralLabel: "reference-shopping", modelId: "reference-shopping-v1", recordings: [{ recordingId: REC, durationMs: 60000 }] },
  initialScreen: "checkout",
  screens: [
    { id: "checkout", title: "Your cart", kind: "form", elements: [] },
    { id: "confirmation", title: "Order confirmed", kind: "confirm", elements: [] },
  ],
  actions: shopActions,
  variables: [
    ...SHOP_PRODUCTS.map(([id]) => ({ name: `q_${id}`, type: "number", initial: 0, domain: { min: 0, max: 9 } })),
    { name: "coupon", type: "string", initial: "" },
    { name: "appliedCoupon", type: "string", initial: "" },
    { name: "delivery", type: "string", initial: "standard" },
    { name: "fullName", type: "string", initial: "" },
    { name: "email", type: "string", initial: "" },
    { name: "postcode", type: "string", initial: "" },
    { name: "acceptsReturns", type: "boolean", initial: false },
  ],
  derived: [
    { name: "subtotalCents", expr: SHOP_PRODUCTS.map(([id, , price]) => `q_${id} * ${price}`).join(" + ") },
    { name: "distinctCount", expr: SHOP_PRODUCTS.map(([id]) => `(q_${id} > 0 ? 1 : 0)`).join(" + ") },
    { name: "discountCents", expr: 'appliedCoupon == "WELCOME10" ? (roundHalfUp(subtotalCents * 10, 100) > 2000 ? 2000 : roundHalfUp(subtotalCents * 10, 100)) : (appliedCoupon == "SAVE5" ? 500 : 0)' },
    { name: "discountedCents", expr: "subtotalCents - discountCents" },
    { name: "shippingCents", expr: 'subtotalCents == 0 ? 0 : (delivery == "pickup" ? 0 : (delivery == "express" ? (appliedCoupon == "FREESHIP" ? 0 : 1495) : (appliedCoupon == "FREESHIP" ? 0 : (discountedCents >= 7500 ? 0 : 695))))' },
    { name: "taxCents", expr: "roundHalfUp(discountedCents * 825, 10000)" },
    { name: "totalCents", expr: "discountedCents + shippingCents + taxCents" },
  ],
  transitions: shopTransitions,
  unsupported: [],
  branchHypotheses: [],
  meta: { extractedAt: "2027-01-01T00:00:00.000Z", geminiModel: "offline-synthetic-reference", promptVersion: "el06-reference-v1" },
};

// ---------------- booking ----------------
const bookActions = [];
const bookTransitions = [];
for (const [id, label] of [["deep-tissue", "Deep Tissue Massage"], ["express", "Express Massage"], ["facial", "Radiance Facial"]]) {
  bookActions.push(action(`act-service-${id}`, "service", "click", label));
  bookTransitions.push(tr(`tr-service-${id}`, "service", `act-service-${id}`, [], "service", { effects: [{ target: "service", expr: `"${id}"` }], messagePersists: false }));
}
bookActions.push(action("act-continue", "service", "click", "Continue"));
bookActions.push(action("act-continue-options", "options", "click", "Continue"));
bookTransitions.push(
  tr("tr-continue-service-none", "service", "act-continue", ["service == \"\""], "service", { message: { kind: "error", text: "Choose a service to continue." } }),
  tr("tr-continue-service", "service", "act-continue", ["service != \"\""], "options"),
  tr("tr-continue-options", "options", "act-continue-options", [], "details"),
);
for (const [id, label] of [["aromatherapy", "Aromatherapy Oils"], ["hotstones", "Hot Stone Therapy"], ["scalp", "Scalp Renewal"]]) {
  bookActions.push(action(`act-addon-${id}`, "options", "click", label));
  bookTransitions.push(tr(`tr-addon-${id}`, "options", `act-addon-${id}`, [], "options", {
    effects: [{ target: `has_${id}`, expr: `has_${id} ? false : true` }],
    messagePersists: true,
  }));
}
for (const [id, label] of [["weekday", "Weekday"], ["saturday", "Saturday"]]) {
  bookActions.push(action(`act-day-${id}`, "options", "click", label));
  bookTransitions.push(tr(`tr-day-${id}`, "options", `act-day-${id}`, [], "options", { effects: [{ target: "day", expr: `"${id}"` }], messagePersists: true }));
}
bookActions.push(action("act-promo-input", "options", "input", "Promo code", { variable: "promoInput", inputType: "string" }));
bookTransitions.push(tr("tr-promo-input", "options", "act-promo-input", [], "options"));
bookActions.push(action("act-apply-promo", "options", "click", "Apply"));
bookTransitions.push(
  tr("tr-promo-empty", "options", "act-apply-promo", ["len(promoInput) == 0"], "options", { message: { kind: "error", text: "Enter a promo code." } }),
  tr("tr-promo-unknown", "options", "act-apply-promo", ["promoInput != \"WELCOME15\" && promoInput != \"STUDENT20\" && promoInput != \"ADDON5\""], "options", { message: { kind: "error", text: "That promo code is not recognised." } }),
  tr("tr-promo-w15-min", "options", "act-apply-promo", ["promoInput == \"WELCOME15\" && serviceBase < 6000"], "options", { message: { kind: "error", text: "WELCOME15 requires a service priced at $60.00 or more." } }),
  tr("tr-promo-w15-ok", "options", "act-apply-promo", ["promoInput == \"WELCOME15\" && serviceBase >= 6000"], "options", { effects: [{ target: "appliedPromo", expr: "\"WELCOME15\"" }], message: { kind: "info", text: "Promo WELCOME15 applied." } }),
  tr("tr-promo-s20-day", "options", "act-apply-promo", ["promoInput == \"STUDENT20\" && day != \"weekday\""], "options", { message: { kind: "error", text: "STUDENT20 is only available on weekdays." } }),
  tr("tr-promo-s20-min", "options", "act-apply-promo", ["promoInput == \"STUDENT20\" && day == \"weekday\" && serviceBase < 6000"], "options", { message: { kind: "error", text: "STUDENT20 requires a service priced at $60.00 or more." } }),
  tr("tr-promo-s20-ok", "options", "act-apply-promo", ["promoInput == \"STUDENT20\" && day == \"weekday\" && serviceBase >= 6000"], "options", { effects: [{ target: "appliedPromo", expr: "\"STUDENT20\"" }], message: { kind: "info", text: "Promo STUDENT20 applied." } }),
  tr("tr-promo-addon5-min", "options", "act-apply-promo", ["promoInput == \"ADDON5\" && addonCount < 2"], "options", { message: { kind: "error", text: "ADDON5 requires at least two add-ons." } }),
  tr("tr-promo-addon5-ok", "options", "act-apply-promo", ["promoInput == \"ADDON5\" && addonCount >= 2"], "options", { effects: [{ target: "appliedPromo", expr: "\"ADDON5\"" }], message: { kind: "info", text: "Promo ADDON5 applied." } }),
);
bookActions.push(action("act-remove-promo", "options", "click", "Remove"));
bookTransitions.push(tr("tr-remove-promo", "options", "act-remove-promo", [], "options", {
  effects: [{ target: "appliedPromo", expr: "\"\"" }, { target: "promoInput", expr: "\"\"" }],
  message: { kind: "info", text: "Promo removed." },
}));
bookActions.push(action("act-back-options", "options", "click", "Back"));
bookActions.push(action("act-back-details", "details", "click", "Back"));
bookActions.push(action("act-back-review", "review", "click", "Back"));
bookTransitions.push(
  tr("tr-back-options", "options", "act-back-options", [], "service"),
  tr("tr-back-details", "details", "act-back-details", [], "options"),
  tr("tr-back-review", "review", "act-back-review", [], "details"),
);
for (const [field, label, inputType] of [["fullName", "Full name", "string"], ["email", "Email", "string"], ["phone", "Phone", "string"], ["notes", "Notes", "string"]]) {
  bookActions.push(action(`act-field-${field}`, "details", "input", label, { variable: field, inputType }));
  bookTransitions.push(tr(`tr-field-${field}`, "details", `act-field-${field}`, [], "details"));
}
bookActions.push(action("act-continue-review", "details", "click", "Continue"));
bookTransitions.push(
  tr("tr-details-name", "details", "act-continue-review", ["len(fullName) < 2"], "details", { message: { kind: "error", text: "Enter your full name." } }),
  tr("tr-details-email", "details", "act-continue-review", ["len(fullName) >= 2 && !matches(email, \"^[^@]+@[^@]+\\\\.[A-Za-z]{2,}$\")"], "details", { message: { kind: "error", text: "Enter a valid email address." } }),
  tr("tr-details-phone", "details", "act-continue-review", ["len(fullName) >= 2 && matches(email, \"^[^@]+@[^@]+\\\\.[A-Za-z]{2,}$\") && !matches(phone, \"^[0-9]{10}$\")"], "details", { message: { kind: "error", text: "Enter a 10-digit phone number." } }),
  tr("tr-details-notes", "details", "act-continue-review", ["len(fullName) >= 2 && matches(email, \"^[^@]+@[^@]+\\\\.[A-Za-z]{2,}$\") && matches(phone, \"^[0-9]{10}$\") && len(notes) > 120"], "details", { message: { kind: "error", text: "Notes must be 120 characters or fewer." } }),
  tr("tr-details-ok", "details", "act-continue-review", ["len(fullName) >= 2 && matches(email, \"^[^@]+@[^@]+\\\\.[A-Za-z]{2,}$\") && matches(phone, \"^[0-9]{10}$\") && len(notes) <= 120"], "review"),
);
bookActions.push(action("act-confirm", "review", "click", "Confirm booking"));
bookTransitions.push(tr("tr-confirm", "review", "act-confirm", [], "confirmation"));
bookActions.push(action("act-reset", "service", "click", "Reset demo"));
bookTransitions.push(tr("tr-reset", "service", "act-reset", [], "service", {
  effects: [
    { target: "service", expr: "\"\"" },
    { target: "has_aromatherapy", expr: "false" },
    { target: "has_hotstones", expr: "false" },
    { target: "has_scalp", expr: "false" },
    { target: "day", expr: "\"weekday\"" },
    { target: "promoInput", expr: "\"\"" },
    { target: "appliedPromo", expr: "\"\"" },
    { target: "fullName", expr: "\"\"" },
    { target: "email", expr: "\"\"" },
    { target: "phone", expr: "\"\"" },
    { target: "notes", expr: "\"\"" },
  ],
}));

for (const transition of bookTransitions) {
  if (transition.actionId === "act-apply-promo" && transition.message !== null) transition.messagePersists = true;
}
const bookModel = {
  schemaVersion: 1,
  source: { neutralLabel: "reference-booking", modelId: "reference-booking-v1", recordings: [{ recordingId: REC, durationMs: 60000 }] },
  initialScreen: "service",
  screens: [
    { id: "service", title: "Choose your service", kind: "form", elements: [] },
    { id: "options", title: "Options", kind: "form", elements: [] },
    { id: "details", title: "Your details", kind: "form", elements: [] },
    { id: "review", title: "Review booking", kind: "review", elements: [] },
    { id: "confirmation", title: "Booking confirmed", kind: "confirm", elements: [] },
  ],
  actions: bookActions,
  variables: [
    { name: "service", type: "string", initial: "" },
    { name: "has_aromatherapy", type: "boolean", initial: false },
    { name: "has_hotstones", type: "boolean", initial: false },
    { name: "has_scalp", type: "boolean", initial: false },
    { name: "day", type: "string", initial: "weekday" },
    { name: "promoInput", type: "string", initial: "" },
    { name: "appliedPromo", type: "string", initial: "" },
    { name: "fullName", type: "string", initial: "" },
    { name: "email", type: "string", initial: "" },
    { name: "phone", type: "string", initial: "" },
    { name: "notes", type: "string", initial: "" },
  ],
  derived: [
    { name: "serviceBase", expr: 'service == "deep-tissue" ? 9500 : (service == "express" ? 5500 : (service == "facial" ? 7000 : 0))' },
    { name: "addonsTotalCents", expr: "(has_aromatherapy ? 1200 : 0) + (has_hotstones ? 1800 : 0) + (has_scalp ? 1500 : 0)" },
    { name: "addonCount", expr: "(has_aromatherapy ? 1 : 0) + (has_hotstones ? 1 : 0) + (has_scalp ? 1 : 0)" },
    { name: "surchargeCents", expr: 'day == "saturday" && service != "" ? roundHalfUp(serviceBase * 15, 100) : 0' },
    { name: "preDiscountCents", expr: "serviceBase + addonsTotalCents + surchargeCents" },
    { name: "discountCents", expr: 'appliedPromo == "WELCOME15" ? (roundHalfUp(serviceBase * 15, 100) > 1200 ? 1200 : roundHalfUp(serviceBase * 15, 100)) : (appliedPromo == "STUDENT20" ? (roundHalfUp(serviceBase * 20, 100) > 1500 ? 1500 : roundHalfUp(serviceBase * 20, 100)) : (appliedPromo == "ADDON5" ? 500 : 0))' },
    { name: "discountedCents", expr: "preDiscountCents - discountCents" },
    { name: "taxCents", expr: "roundHalfUp(discountedCents * 825, 10000)" },
    { name: "totalCents", expr: "discountedCents + taxCents" },
  ],
  transitions: bookTransitions,
  unsupported: [],
  branchHypotheses: [],
  meta: { extractedAt: "2027-01-01T00:00:00.000Z", geminiModel: "offline-synthetic-reference", promptVersion: "el06-reference-v1" },
};

mkdirSync("fixtures/reference", { recursive: true });
writeFileSync("fixtures/reference/shopping.model.json", JSON.stringify(shopModel, null, 2) + "\n");
writeFileSync("fixtures/reference/booking.model.json", JSON.stringify(bookModel, null, 2) + "\n");
console.log("wrote reference models", shopTransitions.length, bookTransitions.length);
