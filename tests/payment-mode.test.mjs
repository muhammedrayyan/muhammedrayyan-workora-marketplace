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

test("Stripe returns people to canonical app routes, not /#legacy hashes", async () => {
  const { matchRoute } = await import("../public/goworkora/routing/site-routes.js");
  const { readFileSync } = await import("node:fs");
  const returns = [];
  for (const name of ["stripe-connect-account", "stripe-fund-milestone", "stripe-buy-gosparks"]) {
    const source = readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), "utf8");
    for (const match of source.matchAll(/safeReturnUrl\([`"]([^`"]+)[`"]\)/g)) returns.push(match[1]);
  }
  assert.equal(returns.length, 6);
  for (const value of returns) {
    const path = value.replace("${transaction.contract_id}", "demo-contract").split("?")[0];
    assert.ok(path.startsWith("/app/") && matchRoute(path), `${value} is not an app route`);
  }
});

test("payment errors use the reason the Edge Function returned", async () => {
  const { paymentFunctionError, safePaymentError } = await import("../public/goworkora/features/payments/workflow.js");
  const reply = new Response(JSON.stringify({ error: "freelancer_payouts_not_ready", message: "The freelancer must finish payout setup with Stripe before this payment can be released." }), { status: 409 });
  const error = Object.assign(new Error("Edge Function returned a non-2xx status code"), { context: reply });
  assert.equal(safePaymentError(error), "The payment action could not be completed. Please try again.");
  assert.equal(safePaymentError(await paymentFunctionError(error)), "The freelancer must finish Stripe onboarding before funds can be released.");
  const plain = new Error("offline");
  assert.equal(await paymentFunctionError(plain), plain);
});

test("a finished payout account only offers the Stripe dashboard", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../public/goworkora/features/payments/experience.js", import.meta.url), "utf8");
  const actions = source.match(/const accountActions = payoutReady\s*\?\s*('[^']*')\s*:\s*`([^`]*)`/);
  assert.ok(actions, "payout actions depend on payoutReady");
  assert.match(actions[1], /wp-dashboard/);
  assert.doesNotMatch(actions[1], /wp-connect|wp-refresh|Finish payout setup/);
  assert.match(actions[2], /Finish payout setup/);
});

test("prices are in US dollars only", async () => {
  const { JOB_CURRENCIES } = await import("../public/goworkora/features/jobs/workflow.js");
  const { TALENT_CURRENCIES } = await import("../public/goworkora/features/talent/workflow.js");
  assert.deepEqual(JOB_CURRENCIES, ["USD"]);
  assert.deepEqual(TALENT_CURRENCIES, ["USD"]);
});
