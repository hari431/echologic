export type ShoppingProductId = "lamp" | "mug" | "apron" | "clock" | "tray" | "planter";
export type DeliveryMethod = "standard" | "express" | "pickup";
export type ShoppingTextField = "fullName" | "email" | "postcode";
export type ShoppingCouponCode = "WELCOME10" | "FREESHIP" | "SAVE5";

export type ShoppingMessage = { kind: "error" | "info" | "success"; text: string };

export type ShoppingState = {
  screen: "checkout" | "confirmation";
  cart: Record<ShoppingProductId, number>;
  couponInput: string;
  appliedCoupon: ShoppingCouponCode | null;
  delivery: DeliveryMethod;
  fullName: string;
  email: string;
  postcode: string;
  acceptsReturns: boolean;
  message: ShoppingMessage | null;
};

export type ShoppingAction =
  | { action: "reset" }
  | { action: "increment"; product: ShoppingProductId }
  | { action: "decrement"; product: ShoppingProductId }
  | { action: "setCouponInput"; value: string }
  | { action: "applyCoupon" }
  | { action: "removeCoupon" }
  | { action: "setDelivery"; method: DeliveryMethod }
  | { action: "setField"; field: ShoppingTextField; value: string }
  | { action: "toggleReturns"; value: boolean }
  | { action: "placeOrder" };

export type ShoppingSummary = {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  itemCount: number;
  distinctCount: number;
  appliedCoupon: string | null;
  delivery: DeliveryMethod;
};

export type ShoppingSnapshot = {
  screen: "checkout" | "confirmation";
  message: ShoppingMessage | null;
  summary: ShoppingSummary;
};

export declare const PRODUCTS: readonly { id: ShoppingProductId; name: string; priceCents: number; blurb: string }[];
export declare const MAX_QUANTITY: number;
export declare const DELIVERY_OPTIONS: readonly { id: DeliveryMethod; label: string; detail: string }[];
export declare function createState(): ShoppingState;
export declare function applyAction(state: ShoppingState, action: ShoppingAction): ShoppingState;
export declare function computeSummary(state: ShoppingState): ShoppingSummary;
export declare function snapshot(state: ShoppingState): ShoppingSnapshot;
