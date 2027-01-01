/**
 * Shopper's Corner checkout — DOM-free state machine.
 *
 * Pure functions only: no DOM, no clock, no randomness, no storage. All money is integer cents.
 * Apply one action at a time and read the returned state; the page layer only renders it.
 */

export const PRODUCTS = [
  { id: "lamp", name: "Aster Desk Lamp", priceCents: 4800, blurb: "Powder-coated steel, warm brass stem." },
  { id: "mug", name: "Kiln Ceramic Mug", priceCents: 1200, blurb: "Stoneware, 300 ml, dishwasher safe." },
  { id: "apron", name: "Field Linen Apron", priceCents: 3500, blurb: "Washed linen with adjustable straps." },
  { id: "clock", name: "Oak Wall Clock", priceCents: 7500, blurb: "Solid oak face, silent sweep movement." },
  { id: "tray", name: "Walnut Serving Tray", priceCents: 5000, blurb: "Oil-finished walnut handles." },
  { id: "planter", name: "Glazed Planter", priceCents: 4200, blurb: "Hand-glazed ceramic with drainage." },
];

export const MAX_QUANTITY = 9;

export const DELIVERY_OPTIONS = [
  { id: "standard", label: "Standard delivery", detail: "3-5 working days" },
  { id: "express", label: "Express delivery", detail: "Next working day" },
  { id: "pickup", label: "Store pickup", detail: "Ready in 2 hours" },
];

const TAX_BASIS_POINTS = 825;
const STANDARD_SHIPPING_CENTS = 695;
const EXPRESS_SHIPPING_CENTS = 1495;
const FREE_SHIPPING_THRESHOLD_CENTS = 7500;

const COUPONS = {
  WELCOME10: { minSubtotalCents: 5000, percent: 10, maxDiscountCents: 2000 },
  FREESHIP: { minSubtotalCents: 3500 },
  SAVE5: { minSubtotalCents: 6000, minDistinctProducts: 2, amountCents: 500 },
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const POSTCODE_PATTERN = /^\d{4,6}$/;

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

function productById(id) {
  return PRODUCTS.find((product) => product.id === id);
}

export function createState() {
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

function errorMessage(text) {
  return { kind: "error", text };
}

function subtotalCents(state) {
  return PRODUCTS.reduce((sum, product) => sum + product.priceCents * state.cart[product.id], 0);
}

function distinctCount(state) {
  return PRODUCTS.filter((product) => state.cart[product.id] > 0).length;
}

function itemCount(state) {
  return PRODUCTS.reduce((sum, product) => sum + state.cart[product.id], 0);
}

function couponProblem(state, code) {
  const subtotal = subtotalCents(state);
  if (subtotal === 0) return "Add an item to your cart before applying a coupon.";
  if (code === "WELCOME10") {
    if (subtotal < COUPONS.WELCOME10.minSubtotalCents) {
      return `WELCOME10 requires a merchandise subtotal of ${formatCents(COUPONS.WELCOME10.minSubtotalCents)} or more.`;
    }
    return null;
  }
  if (code === "FREESHIP") {
    if (state.delivery === "pickup") return "FREESHIP applies to delivery orders only.";
    if (subtotal < COUPONS.FREESHIP.minSubtotalCents) {
      return `FREESHIP requires a merchandise subtotal of ${formatCents(COUPONS.FREESHIP.minSubtotalCents)} or more.`;
    }
    return null;
  }
  if (code === "SAVE5") {
    if (distinctCount(state) < COUPONS.SAVE5.minDistinctProducts) {
      return "SAVE5 requires at least two different products in your cart.";
    }
    if (subtotal < COUPONS.SAVE5.minSubtotalCents) {
      return `SAVE5 requires a merchandise subtotal of ${formatCents(COUPONS.SAVE5.minSubtotalCents)} or more.`;
    }
    return null;
  }
  return "That coupon code is not recognised.";
}

function reconcileCoupon(state) {
  if (state.appliedCoupon === null) return state;
  if (couponProblem(state, state.appliedCoupon) === null) return state;
  return {
    ...state,
    appliedCoupon: null,
    message: errorMessage(`Coupon ${state.appliedCoupon} was removed because it no longer applies.`),
  };
}

export function computeSummary(state) {
  const subtotal = subtotalCents(state);
  let discount = 0;
  if (state.appliedCoupon === "WELCOME10") {
    discount = Math.min(percentOfCents(subtotal, COUPONS.WELCOME10.percent), COUPONS.WELCOME10.maxDiscountCents);
  } else if (state.appliedCoupon === "SAVE5") {
    discount = COUPONS.SAVE5.amountCents;
  }
  const discountedMerchandise = subtotal - discount;
  let shipping = 0;
  if (subtotal === 0) {
    shipping = 0;
  } else if (state.delivery === "standard") {
    shipping = discountedMerchandise >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : STANDARD_SHIPPING_CENTS;
  } else if (state.delivery === "express") {
    shipping = state.appliedCoupon === "FREESHIP" ? 0 : EXPRESS_SHIPPING_CENTS;
  }
  const tax = basisPointsOfCents(discountedMerchandise, TAX_BASIS_POINTS);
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

function withMessage(state, message) {
  return { ...state, message };
}

export function applyAction(state, action) {
  switch (action.action) {
    case "reset":
      return createState();
    case "increment": {
      if (state.screen !== "checkout") return state;
      const current = state.cart[action.product];
      if (current >= MAX_QUANTITY) {
        return withMessage(state, errorMessage(`Maximum quantity for ${productById(action.product).name} is ${MAX_QUANTITY}.`));
      }
      const next = { ...state, cart: { ...state.cart, [action.product]: current + 1 } };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "decrement": {
      if (state.screen !== "checkout") return state;
      const current = state.cart[action.product];
      if (current === 0) return withMessage(state, null);
      const next = { ...state, cart: { ...state.cart, [action.product]: current - 1 } };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "setCouponInput":
      if (state.screen !== "checkout") return state;
      return { ...state, couponInput: action.value, message: null };
    case "applyCoupon": {
      if (state.screen !== "checkout") return state;
      const code = state.couponInput.trim().toUpperCase();
      if (code === "") return withMessage(state, errorMessage("Enter a coupon code."));
      if (!(code in COUPONS)) return withMessage(state, errorMessage("That coupon code is not recognised."));
      if (state.appliedCoupon === code) return withMessage(state, errorMessage(`Coupon ${code} is already applied.`));
      const problem = couponProblem(state, code);
      if (problem !== null) return withMessage(state, errorMessage(problem));
      return withMessage({ ...state, appliedCoupon: code }, { kind: "success", text: `Coupon ${code} applied.` });
    }
    case "removeCoupon":
      if (state.screen !== "checkout") return state;
      if (state.appliedCoupon === null) return { ...state, couponInput: "", message: null };
      return { ...state, appliedCoupon: null, couponInput: "", message: { kind: "info", text: "Coupon removed." } };
    case "setDelivery": {
      if (state.screen !== "checkout") return state;
      const next = { ...state, delivery: action.method };
      const reconciled = reconcileCoupon(next);
      return reconciled.appliedCoupon === state.appliedCoupon ? withMessage(reconciled, null) : reconciled;
    }
    case "setField":
      if (state.screen !== "checkout") return state;
      return { ...state, [action.field]: action.value, message: null };
    case "toggleReturns":
      if (state.screen !== "checkout") return state;
      return { ...state, acceptsReturns: action.value, message: null };
    case "placeOrder": {
      if (state.screen !== "checkout") return state;
      if (itemCount(state) === 0) return withMessage(state, errorMessage("Your cart is empty."));
      if (state.fullName.trim().length === 0) return withMessage(state, errorMessage("Enter your full name."));
      if (!EMAIL_PATTERN.test(state.email.trim())) return withMessage(state, errorMessage("Enter a valid email address."));
      if (state.delivery !== "pickup") {
        const postcode = state.postcode.trim();
        if (postcode.length === 0) return withMessage(state, errorMessage("Enter a delivery postcode."));
        if (!POSTCODE_PATTERN.test(postcode)) {
          return withMessage(state, errorMessage("Enter a valid delivery postcode (4-6 digits)."));
        }
      }
      if (!state.acceptsReturns) {
        return withMessage(state, errorMessage("Please accept the returns policy to place your order."));
      }
      return { ...state, screen: "confirmation", message: null };
    }
    default:
      return state;
  }
}

export function snapshot(state) {
  return { screen: state.screen, message: state.message, summary: computeSummary(state) };
}
