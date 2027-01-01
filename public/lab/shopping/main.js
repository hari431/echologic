import {
  PRODUCTS,
  DELIVERY_OPTIONS,
  MAX_QUANTITY,
  createState,
  applyAction,
  computeSummary,
} from "./core.js";

const root = document.getElementById("app");
const messageEl = document.querySelector('[data-testid="message"]');
const productList = document.getElementById("product-list");
const deliveryOptions = document.getElementById("delivery-options");
const checkoutView = document.getElementById("checkout-view");
const confirmationView = document.getElementById("confirmation-view");
const couponInput = document.querySelector('[data-testid="coupon-input"]');
const removeCouponButton = document.querySelector('[data-testid="remove-coupon"]');
const postcodeField = document.getElementById("postcode-field");
const fullNameInput = document.querySelector('[data-testid="field-fullName"]');
const emailInput = document.querySelector('[data-testid="field-email"]');
const postcodeInput = document.querySelector('[data-testid="field-postcode"]');
const returnsInput = document.querySelector('[data-testid="field-acceptsReturns"]');
const confirmationCopy = document.getElementById("confirmation-copy");
const confirmationDelivery = document.getElementById("confirmation-delivery");

const productIcons = { lamp: "AL", mug: "KM", apron: "FA", clock: "OC", tray: "WT", planter: "GP" };

function money(cents) {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  return `${sign}$${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function setValue(element, value) {
  if (element.value !== value) element.value = value;
}

function buildProducts() {
  for (const product of PRODUCTS) {
    const card = document.createElement("article");
    card.className = "product";
    card.dataset.product = product.id;

    const icon = document.createElement("div");
    icon.className = "product-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = productIcons[product.id] ?? product.id.slice(0, 2).toUpperCase();

    const info = document.createElement("div");
    const name = document.createElement("h3");
    name.className = "product-name";
    name.textContent = product.name;
    const blurb = document.createElement("p");
    blurb.className = "product-blurb";
    blurb.textContent = product.blurb;
    info.append(name, blurb);

    const price = document.createElement("div");
    price.className = "product-price";
    price.textContent = money(product.priceCents);

    const stepper = document.createElement("div");
    stepper.className = "stepper";
    const minus = document.createElement("button");
    minus.type = "button";
    minus.dataset.op = "decrement";
    minus.dataset.product = product.id;
    minus.dataset.testid = `decrement-${product.id}`;
    minus.setAttribute("aria-label", `Remove one ${product.name}`);
    minus.textContent = "−";
    const qty = document.createElement("output");
    qty.dataset.testid = `qty-${product.id}`;
    qty.textContent = "0";
    const plus = document.createElement("button");
    plus.type = "button";
    plus.dataset.op = "increment";
    plus.dataset.product = product.id;
    plus.dataset.testid = `increment-${product.id}`;
    plus.setAttribute("aria-label", `Add one ${product.name}`);
    plus.title = `Maximum ${MAX_QUANTITY}`;
    plus.textContent = "+";
    stepper.append(minus, qty, plus);

    card.append(icon, info, price, stepper);
    productList.append(card);
  }
}

function buildDeliveryOptions() {
  for (const option of DELIVERY_OPTIONS) {
    const label = document.createElement("label");
    label.className = "option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "delivery";
    input.value = option.id;
    input.dataset.testid = `delivery-${option.id}`;
    const text = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = option.label;
    const span = document.createElement("span");
    span.textContent = option.detail;
    text.append(strong, span);
    label.append(input, text);
    deliveryOptions.append(label);
  }
}

buildProducts();
buildDeliveryOptions();

let state = createState();

function dispatch(action) {
  state = applyAction(state, action);
  render();
}

productList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-op]");
  if (!button) return;
  dispatch({ action: button.dataset.op, product: button.dataset.product });
});

couponInput.addEventListener("input", () => {
  dispatch({ action: "setCouponInput", value: couponInput.value });
});

document.querySelector('[data-testid="apply-coupon"]').addEventListener("click", () => {
  dispatch({ action: "applyCoupon" });
});

removeCouponButton.addEventListener("click", () => {
  dispatch({ action: "removeCoupon" });
});

deliveryOptions.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.name === "delivery") {
    dispatch({ action: "setDelivery", method: target.value });
  }
});

fullNameInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "fullName", value: fullNameInput.value });
});

emailInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "email", value: emailInput.value });
});

postcodeInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "postcode", value: postcodeInput.value });
});

returnsInput.addEventListener("change", () => {
  dispatch({ action: "toggleReturns", value: returnsInput.checked });
});

document.querySelector('[data-testid="place-order"]').addEventListener("click", () => {
  dispatch({ action: "placeOrder" });
});

for (const button of document.querySelectorAll('[data-testid="reset"], [data-testid="start-new-order"]')) {
  button.addEventListener("click", () => dispatch({ action: "reset" }));
}

function setCents(testId, cents, text) {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  element.dataset.cents = String(cents);
  setText(element, text ?? money(cents));
}

function render() {
  root.dataset.screen = state.screen;

  if (state.message) {
    messageEl.hidden = false;
    messageEl.dataset.kind = state.message.kind;
    setText(messageEl, state.message.text);
  } else {
    messageEl.hidden = true;
    delete messageEl.dataset.kind;
    setText(messageEl, "");
  }

  checkoutView.hidden = state.screen !== "checkout";
  confirmationView.hidden = state.screen !== "confirmation";

  for (const product of PRODUCTS) {
    const card = productList.querySelector(`[data-product="${product.id}"]`);
    const qty = state.cart[product.id];
    card.classList.toggle("active", qty > 0);
    card.querySelector(`[data-testid="qty-${product.id}"]`).textContent = String(qty);
    card.querySelector(`[data-testid="decrement-${product.id}"]`).disabled = qty === 0;
  }

  setValue(couponInput, state.couponInput);
  removeCouponButton.hidden = state.appliedCoupon === null;
  postcodeField.hidden = state.delivery === "pickup";
  setValue(fullNameInput, state.fullName);
  setValue(emailInput, state.email);
  setValue(postcodeInput, state.postcode);
  returnsInput.checked = state.acceptsReturns;

  for (const radio of deliveryOptions.querySelectorAll('input[name="delivery"]')) {
    radio.checked = radio.value === state.delivery;
  }

  const summary = computeSummary(state);
  setCents("summary-subtotal", summary.subtotalCents);
  setCents("summary-discount", summary.discountCents, summary.discountCents > 0 ? `-${money(summary.discountCents)}` : money(0));
  setCents("summary-shipping", summary.shippingCents);
  setCents("summary-tax", summary.taxCents);
  setCents("summary-total", summary.totalCents);

  const itemCountEl = document.querySelector('[data-testid="summary-item-count"]');
  itemCountEl.dataset.value = String(summary.itemCount);
  setText(itemCountEl, String(summary.itemCount));
  const distinctEl = document.querySelector('[data-testid="summary-distinct-count"]');
  distinctEl.dataset.value = String(summary.distinctCount);
  setText(distinctEl, String(summary.distinctCount));
  const couponEl = document.querySelector('[data-testid="summary-applied-coupon"]');
  couponEl.dataset.value = summary.appliedCoupon ?? "";
  setText(couponEl, summary.appliedCoupon ?? "None");
  const deliveryEl = document.querySelector('[data-testid="summary-delivery"]');
  const deliveryOption = DELIVERY_OPTIONS.find((option) => option.id === summary.delivery);
  deliveryEl.dataset.value = summary.delivery;
  setText(deliveryEl, deliveryOption ? deliveryOption.label : summary.delivery);

  setText(
    confirmationCopy,
    `Thank you, ${state.fullName.trim() || "friend"}. A receipt is on its way to ${state.email.trim()}.`,
  );
  if (state.delivery === "pickup") {
    setText(confirmationDelivery, "Collect from the Shopper's Corner counter — bring your order email.");
  } else {
    setText(confirmationDelivery, `${deliveryOption ? deliveryOption.label : "Delivery"} to postcode ${state.postcode.trim()}.`);
  }
}

render();
