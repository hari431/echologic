import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startLabServer } from "./serve.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const OUTPUT_DIR = resolve(ROOT, "docs/screenshots");

mkdirSync(OUTPUT_DIR, { recursive: true });

async function settle(page) {
  await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => resolveFrame(null))));
}

const running = await startLabServer({ port: 0 });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(5000);

async function id(value) {
  return page.locator(`[data-testid="${value}"]`);
}

try {
  await page.goto(`${running.baseUrl}/shopping/`, { waitUntil: "load" });
  await (await id("increment-lamp")).click();
  await (await id("increment-mug")).click();
  await (await id("increment-apron")).click();
  await (await id("coupon-input")).fill("WELCOME10");
  await (await id("apply-coupon")).click();
  await (await id("field-fullName")).fill("Maya Chen");
  await (await id("field-email")).fill("maya.chen@example.com");
  await (await id("field-postcode")).fill("560001");
  await (await id("field-acceptsReturns")).setChecked(true);
  await settle(page);
  await page.screenshot({ path: resolve(OUTPUT_DIR, "el-02-shopping-checkout.png"), fullPage: true });
  await (await id("place-order")).click();
  await settle(page);
  await page.screenshot({ path: resolve(OUTPUT_DIR, "el-02-shopping-confirmation.png"), fullPage: true });

  await page.goto(`${running.baseUrl}/booking/`, { waitUntil: "load" });
  await (await id("service-deep-tissue")).check();
  await (await id("continue")).click();
  await (await id("addon-hotstones")).click();
  await (await id("addon-aromatherapy")).click();
  await (await id("promo-input")).fill("WELCOME15");
  await (await id("apply-promo")).click();
  await settle(page);
  await page.screenshot({ path: resolve(OUTPUT_DIR, "el-02-booking-options.png"), fullPage: true });
  await (await id("continue")).click();
  await (await id("field-fullName")).fill("Maya Chen");
  await (await id("field-email")).fill("maya.chen@example.com");
  await (await id("field-phone")).fill("9876543210");
  await (await id("continue")).click();
  await settle(page);
  await page.screenshot({ path: resolve(OUTPUT_DIR, "el-02-booking-review.png"), fullPage: true });
  console.log("Captured screenshots in docs/screenshots/");
} finally {
  await browser.close();
  await running.close();
}
