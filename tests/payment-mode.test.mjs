import assert from "node:assert/strict";
import test from "node:test";

const { isStripeTestMode, paymentCopy } = await import("../public/goworkora/shared/payment-mode.js");

test("Stripe test wording shows outside production or while live payments are off", () => {
  assert.equal(isStripeTestMode({ stripe_live_payments: true }, "development"), true);
  assert.equal(isStripeTestMode({ stripe_live_payments: false }, "production"), true);
  assert.equal(isStripeTestMode({}, "production"), true, "an unreadable flag fails closed to test wording");
  assert.equal(isStripeTestMode({ stripe_live_payments: true }, "production"), false);
});

test("live copy never mentions test mode", () => {
  const live = paymentCopy(false);
  for (const [key, value] of Object.entries(live)) {
    const text = typeof value === "function" ? value("Release") : String(value);
    assert.doesNotMatch(text, /test|no live charge/i, key);
  }
  assert.equal(live.badge, "Secure checkout by Stripe");
  assert.match(paymentCopy(true).checkoutNote, /Stripe test mode/);
});
