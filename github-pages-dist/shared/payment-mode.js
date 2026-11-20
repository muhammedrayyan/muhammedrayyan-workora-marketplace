// Payment-mode wording. "Test mode" copy is shown only when the runtime
// environment is not production, or when the `stripe_live_payments` feature
// flag is off (or cannot be read). Otherwise neutral Stripe wording is used.

let flagsPromise = null;

export function runtimeEnvironment() {
  return String(globalThis.WORKORA_CONFIG?.environment || "development");
}

/**
 * @param {Record<string, boolean> | null | undefined} flags
 * @param {string} [environment]
 */
export function isStripeTestMode(flags, environment = runtimeEnvironment()) {
  return environment !== "production" || flags?.stripe_live_payments !== true;
}

/** Client-visible feature flags (enabled state only). Failures resolve to {}. */
export function loadClientFeatureFlags(supabase) {
  if (!flagsPromise) {
    flagsPromise = Promise.resolve()
      .then(() => supabase.rpc("get_client_feature_flags"))
      .then((result) => (result?.error || !result?.data || typeof result.data !== "object" ? {} : result.data))
      .catch(() => ({}));
    // Re-read flags on the next page load if this attempt failed.
    flagsPromise.then((flags) => { if (!Object.keys(flags).length) flagsPromise = null; });
  }
  return flagsPromise;
}

export async function loadPaymentMode(supabase) {
  const flags = await loadClientFeatureFlags(supabase);
  return paymentCopy(isStripeTestMode(flags));
}

/** @param {boolean} testMode */
export function paymentCopy(testMode) {
  return testMode
    ? {
      testMode: true,
      badge: "Stripe test mode",
      checkoutNote: "Stripe test mode · no live charge",
      checkoutLabel: "Test checkout",
      checkoutButton: "Continue to secure test checkout",
      checkoutConfirm: "You'll continue to Stripe test checkout. No live payment will be made in this build.",
      checkoutPreparing: "Preparing your Stripe test checkout…",
      checkoutFailed: "The secure test checkout could not be prepared. Try again.",
      fundingHint: "complete Stripe test checkout",
      sidebarTitle: "Stripe test mode only",
      sidebarBody: "This environment uses Stripe's test system, so no real money moves.",
      releaseDone: "Stripe test transfer created once.",
      onboardingDone: "Stripe test onboarding is complete.",
      dashboardUnavailable: "The Stripe test payout dashboard is not available yet.",
      submitted: (action) => `${action} submitted in Stripe test mode.`,
      lockTitle: "TEST",
      lockBody: "No real money moves",
      payoutReady: "This test payout account can receive released milestone payments. Stripe sets the bank payout schedule.",
    }
    : {
      testMode: false,
      badge: "Secure checkout by Stripe",
      checkoutNote: "Secure checkout by Stripe",
      checkoutLabel: "Secure checkout",
      checkoutButton: "Continue to secure checkout",
      checkoutConfirm: "You'll continue to secure checkout by Stripe to complete the purchase.",
      checkoutPreparing: "Preparing your secure checkout…",
      checkoutFailed: "The secure checkout could not be prepared. Try again.",
      fundingHint: "complete secure checkout by Stripe",
      sidebarTitle: "Secure checkout by Stripe",
      sidebarBody: "Stripe confirms every funding, release and refund.",
      releaseDone: "Payment release submitted.",
      onboardingDone: "Stripe onboarding is complete.",
      dashboardUnavailable: "The Stripe payout dashboard is not available yet.",
      submitted: (action) => `${action} submitted.`,
      lockTitle: "LIVE",
      lockBody: "Payments by Stripe",
      payoutReady: "Your payout account can receive released milestone payments. Stripe pays out to your bank on its usual schedule.",
    };
}
