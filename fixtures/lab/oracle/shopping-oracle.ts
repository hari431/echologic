import { basisPointsOfCents, formatCents, percentOfCents } from "./money.js";
import type {
  DeliveryMethod,
  LabMessage,
  ShoppingProductId,
  ShoppingSnapshot,
  ShoppingStep,
} from "./types.js";

/**
 * Independent ground-truth oracle for the shopping checkout demo application.
 *
 * Authored from the written specification (docs/EL-02-DEMO-APPS.md) without importing or
 * reading the application source in public/lab/shopping. All money is integer cents.
 */

export const SHOPPING_ORACLE_NAME = "shopping-oracle-v1";
export const SHOPPING_TAX_BASIS_POINTS = 825;
export const SHOPPING_STANDARD_SHIPPING_CENTS = 695;
export const SHOPPING_EXPRESS_SHIPPING_CENTS = 1495;
export const SHOPPING_FREE_SHIPPING_THRESHOLD_CENTS = 7500;
export const SHOPPING_MAX_QUANTITY = 9;

export const SHOPPING_CATALOG: readonly { id: ShoppingProductId; name: string; priceCents: number }[] = [
  { id: "lamp", name: "Aster Desk Lamp", priceCents: 4800 },
  { id: "mug", name: "Kiln Ceramic Mug", priceCents: 1200 },
  { id: "apron", name: "Field Linen Apron", priceCents: 3500 },
  { id: "clock", name: "Oak Wall Clock", priceCents: 7500 },
  { id: "tray", name: "Walnut Serving Tray", priceCents: 5000 },
  { id: "planter", name: "Glazed Planter", priceCents: 4200 },
];

export const SHOPPING_COUPONS = {
  WELCOME10: { minSubtotalCents: 5000, percent: 10, maxDiscountCents: 2000 },
  FREESHIP: { minSubtotalCents: 3500 },
  SAVE5: { minSubtotalCents: 6000, minDistinctProducts: 2, amountCents: 500 },
} as const;

export type ShoppingCouponCode = keyof typeof SHOPPING_COUPONS;

export type ShoppingOracleState = {
  screen: "checkout" | "confirmation";
  cart: Record<ShoppingProductId, number>;
  couponInput: string;
  appliedCoupon: ShoppingCouponCode | null;
  delivery: DeliveryMethod;
  fullName: string;
  email: string;
  postcode: string;
  acceptsReturns: boolean;
  message: LabMessage | null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const POSTCODE_PATTERN = /^\d{4,6}$/;

export function initialShoppingState(): ShoppingOracleState {
  return {
    screen: "checkout",
    cart: { lamp: 0, mug: 0, apron: 0, clock: 0, tray: 0, planter: 0 },
    couponInput: "",
    appliedCoupon: null,
    delivery: "standard",
    fullName: "",
    email: "",
    postcode: "",
    acceptsReturns: false,
    message: null,
  };
}

function productById(id: ShoppingProductId) {
  const product = SHOPPING_CATALOG.find((item) => item.id === id);
  if (!product) throw new Error(`unknown product ${id}`);
  return product;
}

function subtotalCents(state: ShoppingOracleState): number {
  return SHOPPING_CATALOG.reduce((sum, product) => sum + product.priceCents * state.cart[product.id], 0);
}

function distinctCount(state: ShoppingOracleState): number {
  return SHOPPING_CATALOG.filter((product) => state.cart[product.id] > 0).length;
}

function itemCount(state: ShoppingOracleState): number {
  return SHOPPING_CATALOG.reduce((sum, product) => sum + state.cart[product.id], 0);
}

/** The first eligibility failure for a coupon code, or null when the coupon applies. */
export function shoppingCouponProblem(state: ShoppingOracleState, code: ShoppingCouponCode): string | null {
  const subtotal = subtotalCents(state);
  if (subtotal === 0) return "Add an item to your cart before applying a coupon.";
  switch (code) {
    case "WELCOME10":
      if (subtotal < SHOPPING_COUPONS.WELCOME10.minSubtotalCents) {
        return `WELCOME10 requires a merchandise subtotal of ${formatCents(SHOPPING_COUPONS.WELCOME10.minSubtotalCents)} or more.`;
      }
      return null;
    case "FREESHIP":
      if (state.delivery === "pickup") return "FREESHIP applies to delivery orders only.";
      if (subtotal < SHOPPING_COUPONS.FREESHIP.minSubtotalCents) {
        return `FREESHIP requires a merchandise subtotal of ${formatCents(SHOPPING_COUPONS.FREESHIP.minSubtotalCents)} or more.`;
      }
      return null;
    case "SAVE5":
      if (distinctCount(state) < SHOPPING_COUPONS.SAVE5.minDistinctProducts) {
        return "SAVE5 requires at least two different products in your cart.";
      }
      if (subtotal < SHOPPING_COUPONS.SAVE5.minSubtotalCents) {
        return `SAVE5 requires a merchandise subtotal of ${formatCents(SHOPPING_COUPONS.SAVE5.minSubtotalCents)} or more.`;
      }
      return null;
  }
}

function reconcileCoupon(state: ShoppingOracleState): ShoppingOracleState {
  const code = state.appliedCoupon;
  if (code === null) return state;
  if (shoppingCouponProblem(state, code) === null) return state;
  return {
    ...state,
    appliedCoupon: null,
    message: { kind: "error", text: `Coupon ${code} was removed because it no longer applies.` },
  };
}

export type ShoppingSummary = ShoppingSnapshot["summary"];

export function computeShoppingSummary(state: ShoppingOracleState): ShoppingSummary {
  const subtotal = subtotalCents(state);
  let discount = 0;
  if (state.appliedCoupon !== null && shoppingCouponProblem(state, state.appliedCoupon) === null) {
    if (state.appliedCoupon === "WELCOME10") {
      discount = Math.min(
        percentOfCents(subtotal, SHOPPING_COUPONS.WELCOME10.percent),
        SHOPPING_COUPONS.WELCOME10.maxDiscountCents,
      );
    } else if (state.appliedCoupon === "SAVE5") {
      discount = SHOPPING_COUPONS.SAVE5.amountCents;
    }
  }
  const discountedMerchandise = subtotal - discount;
  let shipping = 0;
  if (subtotal === 0) {
    shipping = 0;
  } else if (state.delivery === "standard") {
    shipping = discountedMerchandise >= SHOPPING_FREE_SHIPPING_THRESHOLD_CENTS ? 0 : SHOPPING_STANDARD_SHIPPING_CENTS;
  } else if (state.delivery === "express") {
    shipping = state.appliedCoupon === "FREESHIP" ? 0 : SHOPPING_EXPRESS_SHIPPING_CENTS;
  }
  const tax = basisPointsOfCents(discountedMerchandise, SHOPPING_TAX_BASIS_POINTS);
  return {
    subtotalCents: subtotal,
    discountCents: discount,
    shippingCents: shipping,
    taxCents: tax,
    totalCents: discountedMerchandise + shipping + tax,
    itemCount: itemCount(state),
    distinctCount: distinctCount(state),
    appliedCoupon: state.appliedCoupon,
    delivery: state.delivery,
  };
}

function withMessage(state: ShoppingOracleState, message: LabMessage | null): ShoppingOracleState {
  return { ...state, message };
}

function error(text: string): LabMessage {
  return { kind: "error", text };
}

export function applyShoppingStep(state: ShoppingOracleState, step: ShoppingStep): ShoppingOracleState {
  switch (step.action) {
    case "reset":
      return initialShoppingState();
    case "increment": {
      if (state.screen !== "checkout") return state;
      const current = state.cart[step.product];
      if (current >= SHOPPING_MAX_QUANTITY) {
        return withMessage(state, error(`Maximum quantity for ${productById(step.product).name} is ${SHOPPING_MAX_QUANTITY}.`));
      }
      const next: ShoppingOracleState = { ...state, cart: { ...state.cart, [step.product]: current + 1 } };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "decrement": {
      if (state.screen !== "checkout") return state;
      const current = state.cart[step.product];
      if (current === 0) return withMessage(state, null);
      const next: ShoppingOracleState = { ...state, cart: { ...state.cart, [step.product]: current - 1 } };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "setCouponInput":
      if (state.screen !== "checkout") return state;
      return { ...state, couponInput: step.value, message: null };
    case "applyCoupon": {
      if (state.screen !== "checkout") return state;
      const code = state.couponInput.trim().toUpperCase();
      if (code === "") return withMessage(state, error("Enter a coupon code."));
      if (!(code in SHOPPING_COUPONS)) return withMessage(state, error("That coupon code is not recognised."));
      const coupon = code as ShoppingCouponCode;
      if (state.appliedCoupon === coupon) return withMessage(state, error(`Coupon ${coupon} is already applied.`));
      const problem = shoppingCouponProblem(state, coupon);
      if (problem !== null) return withMessage(state, error(problem));
      return withMessage({ ...state, appliedCoupon: coupon }, { kind: "success", text: `Coupon ${coupon} applied.` });
    }
    case "removeCoupon":
      if (state.screen !== "checkout") return state;
      if (state.appliedCoupon === null) return { ...state, couponInput: "", message: null };
      return { ...state, appliedCoupon: null, couponInput: "", message: { kind: "info", text: "Coupon removed." } };
    case "setDelivery": {
      if (state.screen !== "checkout") return state;
      const next: ShoppingOracleState = { ...state, delivery: step.method };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "setField":
      if (state.screen !== "checkout") return state;
      return { ...state, [step.field]: step.value, message: null };
    case "toggleReturns":
      if (state.screen !== "checkout") return state;
      return { ...state, acceptsReturns: step.value, message: null };
    case "placeOrder": {
      if (state.screen !== "checkout") return state;
      if (itemCount(state) === 0) return withMessage(state, error("Your cart is empty."));
      if (state.fullName.trim().length === 0) return withMessage(state, error("Enter your full name."));
      if (!EMAIL_PATTERN.test(state.email.trim())) return withMessage(state, error("Enter a valid email address."));
      if (state.delivery !== "pickup") {
        const postcode = state.postcode.trim();
        if (postcode.length === 0) return withMessage(state, error("Enter a delivery postcode."));
        if (!POSTCODE_PATTERN.test(postcode)) return withMessage(state, error("Enter a valid delivery postcode (4-6 digits)."));
      }
      if (!state.acceptsReturns) return withMessage(state, error("Please accept the returns policy to place your order."));
      return { ...state, screen: "confirmation", message: null };
    }
  }
}

export function shoppingSnapshot(state: ShoppingOracleState): ShoppingSnapshot {
  return {
    screen: state.screen,
    message: state.message,
    summary: computeShoppingSummary(state),
  };
}

/** Execute an action list and return the snapshot after every step. */
export function runShoppingScenario(steps: readonly ShoppingStep[]): { steps: ShoppingSnapshot[]; final: ShoppingSnapshot } {
  let state = initialShoppingState();
  const snapshots: ShoppingSnapshot[] = [];
  for (const step of steps) {
    state = applyShoppingStep(state, step);
    snapshots.push(shoppingSnapshot(state));
  }
  return { steps: snapshots, final: shoppingSnapshot(state) };
}
