import {
  SERVICES,
  ADDONS,
  DAYS,
  MAX_NOTES_LENGTH,
  CONFIRMATION_REFERENCE,
  createState,
  addonAvailable,
  applyAction,
  computeSummary,
} from "./core.js";

const root = document.getElementById("app");
const messageEl = document.querySelector('[data-testid="message"]');
const serviceOptions = document.getElementById("service-options");
const addonOptions = document.getElementById("addon-options");
const dayOptions = document.getElementById("day-options");
const promoInput = document.querySelector('[data-testid="promo-input"]');
const removePromoButton = document.querySelector('[data-testid="remove-promo"]');
const fullNameInput = document.querySelector('[data-testid="field-fullName"]');
const emailInput = document.querySelector('[data-testid="field-email"]');
const phoneInput = document.querySelector('[data-testid="field-phone"]');
const notesInput = document.querySelector('[data-testid="field-notes"]');
const wizardNav = document.getElementById("wizard-nav");
const backButton = document.querySelector('[data-testid="back"]');
const continueButton = document.querySelector('[data-testid="continue"]');
const confirmButton = document.querySelector('[data-testid="confirm"]');
const stepPanels = {
  service: document.getElementById("step-service"),
  options: document.getElementById("step-options"),
  details: document.getElementById("step-details"),
  review: document.getElementById("step-review"),
  confirmation: document.getElementById("step-confirmation"),
};
const reviewFields = {
  service: document.getElementById("review-service"),
  day: document.getElementById("review-day"),
  addons: document.getElementById("review-addons"),
  promo: document.getElementById("review-promo"),
  contact: document.getElementById("review-contact"),
  notes: document.getElementById("review-notes"),
};
const confirmationCopy = document.getElementById("confirmation-copy");
const confirmationDetail = document.getElementById("confirmation-detail");
const stepOrder = ["service", "options", "details", "review"];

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

function buildServiceOptions() {
  for (const service of SERVICES) {
    const label = document.createElement("label");
    label.className = "service-card";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "service";
    input.value = service.id;
    input.dataset.testid = `service-${service.id}`;
    const text = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = service.name;
    const blurb = document.createElement("p");
    blurb.textContent = `${service.minutes} minutes · ${service.blurb}`;
    text.append(title, blurb);
    const meta = document.createElement("div");
    meta.className = "service-meta";
    meta.append(document.createTextNode(money(service.priceCents)));
    const duration = document.createElement("span");
    duration.textContent = `${service.minutes} min`;
    meta.append(duration);
    label.append(input, text, meta);
    serviceOptions.append(label);
  }
}

function buildAddonOptions() {
  for (const addon of ADDONS) {
    const label = document.createElement("label");
    label.className = "addon";
    label.dataset.addon = addon.id;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "addon";
    input.value = addon.id;
    input.dataset.testid = `addon-${addon.id}`;
    const text = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = addon.name;
    const blurb = document.createElement("span");
    blurb.textContent = addon.blurb;
    text.append(title, blurb);
    const price = document.createElement("div");
    price.className = "addon-price";
    price.textContent = `+${money(addon.priceCents)}`;
    label.append(input, text, price);
    addonOptions.append(label);
  }
}

function buildDayOptions() {
  for (const day of DAYS) {
    const label = document.createElement("label");
    label.className = "option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "day";
    input.value = day.id;
    input.dataset.testid = `day-${day.id}`;
    const text = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = day.label;
    const detail = document.createElement("span");
    detail.textContent = day.detail;
    text.append(title, detail);
    label.append(input, text);
    dayOptions.append(label);
  }
}

buildServiceOptions();
buildAddonOptions();
buildDayOptions();

let state = createState();

function dispatch(action) {
  state = applyAction(state, action);
  render();
}

serviceOptions.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.name === "service") {
    dispatch({ action: "selectService", service: target.value });
  }
});

addonOptions.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.name === "addon") {
    dispatch({ action: "toggleAddon", addon: target.value });
  }
});

dayOptions.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.name === "day") {
    dispatch({ action: "setDay", day: target.value });
  }
});

promoInput.addEventListener("input", () => {
  dispatch({ action: "setPromoInput", value: promoInput.value });
});

document.querySelector('[data-testid="apply-promo"]').addEventListener("click", () => {
  dispatch({ action: "applyPromo" });
});

removePromoButton.addEventListener("click", () => {
  dispatch({ action: "removePromo" });
});

fullNameInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "fullName", value: fullNameInput.value });
});

emailInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "email", value: emailInput.value });
});

phoneInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "phone", value: phoneInput.value });
});

notesInput.addEventListener("input", () => {
  dispatch({ action: "setField", field: "notes", value: notesInput.value });
});

continueButton.addEventListener("click", () => dispatch({ action: "continue" }));
backButton.addEventListener("click", () => dispatch({ action: "back" }));
confirmButton.addEventListener("click", () => dispatch({ action: "confirm" }));

for (const button of document.querySelectorAll('[data-testid="reset"], [data-testid="start-new-booking"]')) {
  button.addEventListener("click", () => dispatch({ action: "reset" }));
}

function setCents(testId, cents, text) {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  element.dataset.cents = String(cents);
  setText(element, text ?? money(cents));
}

function renderReview(summary) {
  const service = state.service === null ? null : SERVICES.find((item) => item.id === state.service);
  const addonNames = state.addons.map((id) => {
    const addon = ADDONS.find((item) => item.id === id);
    return addon ? `${addon.name} (+${money(addon.priceCents)})` : id;
  });
  const day = DAYS.find((item) => item.id === state.day);
  setText(reviewFields.service, service ? `${service.name} · ${service.minutes} min · ${money(service.priceCents)}` : "None");
  setText(reviewFields.day, day ? `${day.label} · ${day.detail}` : state.day);
  setText(reviewFields.addons, addonNames.length > 0 ? addonNames.join(", ") : "None");
  setText(reviewFields.promo, summary.appliedPromo ?? "None");
  setText(
    reviewFields.contact,
    `${state.fullName.trim() || "—"} · ${state.email.trim() || "—"} · ${state.phone.trim() || "—"}`,
  );
  setText(reviewFields.notes, state.notes.trim() === "" ? "None" : state.notes);
}

function render() {
  root.dataset.step = state.step;

  if (state.message) {
    messageEl.hidden = false;
    messageEl.dataset.kind = state.message.kind;
    setText(messageEl, state.message.text);
  } else {
    messageEl.hidden = true;
    delete messageEl.dataset.kind;
    setText(messageEl, "");
  }

  for (const [name, panel] of Object.entries(stepPanels)) {
    panel.hidden = name !== state.step;
  }

  const currentIndex = stepOrder.indexOf(state.step);
  for (const marker of document.querySelectorAll(".steps [data-marker]")) {
    const index = stepOrder.indexOf(marker.dataset.marker);
    marker.classList.toggle("active", index === currentIndex);
    marker.classList.toggle("done", currentIndex === -1 || index < currentIndex);
  }

  for (const radio of serviceOptions.querySelectorAll('input[name="service"]')) {
    radio.checked = radio.value === state.service;
  }

  for (const addon of ADDONS) {
    const label = addonOptions.querySelector(`[data-addon="${addon.id}"]`);
    const input = label.querySelector('input[name="addon"]');
    const available = addonAvailable(state.service, addon.id);
    label.classList.toggle("unavailable", !available);
    input.disabled = !available;
    input.checked = state.addons.includes(addon.id);
  }

  for (const radio of dayOptions.querySelectorAll('input[name="day"]')) {
    radio.checked = radio.value === state.day;
  }

  setValue(promoInput, state.promoInput);
  removePromoButton.hidden = state.appliedPromo === null;
  setValue(fullNameInput, state.fullName);
  setValue(emailInput, state.email);
  setValue(phoneInput, state.phone);
  setValue(notesInput, state.notes);

  wizardNav.hidden = state.step === "confirmation";
  backButton.hidden = state.step === "service" || state.step === "confirmation";
  continueButton.hidden = state.step === "review" || state.step === "confirmation";

  const summary = computeSummary(state);
  setCents("summary-service-base", summary.serviceBaseCents);
  setCents("summary-addons-total", summary.addonsTotalCents);
  setCents("summary-surcharge", summary.surchargeCents);
  setCents("summary-discount", summary.discountCents, summary.discountCents > 0 ? `-${money(summary.discountCents)}` : money(0));
  setCents("summary-tax", summary.taxCents);
  setCents("summary-total", summary.totalCents);

  const serviceEl = document.querySelector('[data-testid="summary-service"]');
  const service = state.service === null ? null : SERVICES.find((item) => item.id === state.service);
  serviceEl.dataset.value = summary.service ?? "";
  setText(serviceEl, service ? service.name : "None");
  const addonCountEl = document.querySelector('[data-testid="summary-addon-count"]');
  addonCountEl.dataset.value = String(summary.addonCount);
  setText(addonCountEl, String(summary.addonCount));
  const dayEl = document.querySelector('[data-testid="summary-day"]');
  const day = DAYS.find((item) => item.id === summary.day);
  dayEl.dataset.value = summary.day;
  setText(dayEl, day ? day.label : summary.day);
  const promoEl = document.querySelector('[data-testid="summary-applied-promo"]');
  promoEl.dataset.value = summary.appliedPromo ?? "";
  setText(promoEl, summary.appliedPromo ?? "None");

  renderReview(summary);

  const dayLabel = day ? day.label.toLowerCase() : summary.day;
  setText(
    confirmationCopy,
    `Thank you, ${state.fullName.trim() || "friend"}. Your ${service ? service.name : "appointment"} on ${dayLabel} is reserved.`,
  );
  const addonLabel = summary.addonCount === 1 ? "1 add-on" : `${summary.addonCount} add-ons`;
  setText(
    confirmationDetail,
    `Reference ${CONFIRMATION_REFERENCE} · ${addonLabel} · Total due ${money(summary.totalCents)} · Notes up to ${MAX_NOTES_LENGTH} characters.`,
  );
}

render();
