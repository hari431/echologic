/**
 * Shared Playwright step driver for the two isolated demo applications.
 *
 * Used by the recording harness so that recordings exercise exactly the actions the frozen
 * scenarios describe. It only knows the demo apps' own `data-testid` attributes; it never reads
 * scenarios, expected outcomes, the oracle or anything Gemini-related into a page.
 */

export async function settle(page) {
  await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null))));
}

export async function performStep(page, app, step) {
  const testId = (id) => page.locator(`[data-testid="${id}"]`);
  if (app === "shopping") return performShoppingStep(testId, step);
  if (app === "booking") return performBookingStep(testId, step);
  throw new Error(`unsupported app ${app}`);
}

async function performShoppingStep(testId, step) {
  switch (step.action) {
    case "reset":
      await testId("reset").click();
      return;
    case "increment":
      await testId(`increment-${step.product}`).click();
      return;
    case "decrement":
      await testId(`decrement-${step.product}`).click();
      return;
    case "setCouponInput":
      await testId("coupon-input").fill(step.value);
      return;
    case "applyCoupon":
      await testId("apply-coupon").click();
      return;
    case "removeCoupon":
      await testId("remove-coupon").click();
      return;
    case "setDelivery":
      await testId(`delivery-${step.method}`).check();
      return;
    case "setField":
      await testId(`field-${step.field}`).fill(step.value);
      return;
    case "toggleReturns":
      await testId("field-acceptsReturns").setChecked(step.value);
      return;
    case "placeOrder":
      await testId("place-order").click();
      return;
    default:
      throw new Error(`unsupported shopping action ${step.action}`);
  }
}

async function performBookingStep(testId, step) {
  switch (step.action) {
    case "reset":
      await testId("reset").click();
      return;
    case "selectService":
      await testId(`service-${step.service}`).check();
      return;
    case "toggleAddon":
      await testId(`addon-${step.addon}`).click();
      return;
    case "setDay":
      await testId(`day-${step.day}`).check();
      return;
    case "setPromoInput":
      await testId("promo-input").fill(step.value);
      return;
    case "applyPromo":
      await testId("apply-promo").click();
      return;
    case "removePromo":
      await testId("remove-promo").click();
      return;
    case "setField":
      await testId(`field-${step.field}`).fill(step.value);
      return;
    case "continue":
      await testId("continue").click();
      return;
    case "back":
      await testId("back").click();
      return;
    case "confirm":
      await testId("confirm").click();
      return;
    default:
      throw new Error(`unsupported booking action ${step.action}`);
  }
}
