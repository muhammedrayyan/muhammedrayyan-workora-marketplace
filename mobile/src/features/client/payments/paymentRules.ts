// Payment rules and wording, ported from public/goworkora/features/payments/
// workflow.js, shared/payment-mode.js and shared/security.js (parity-tested).

import { safePaymentError } from "@/api/errors";

export type TransactionRow = {
  id: string;
  contract_id: string | null;
  milestone_id: string | null;
  transaction_type: string;
  status: string;
  amount_minor: number | null;
  platform_fee_minor: number | null;
  net_amount_minor: number | null;
  currency: string | null;
  created_at: string;
};

export function paymentStatusLabel(value: unknown): string {
  return String(value || "unknown")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}


export function milestonePaymentActions(milestone: { status: string; funding_source: string | null }, role: string): string[] {
  if (role !== "client") return [];
  const actions: string[] = [];
  if (milestone.status === "awaiting_funding" && milestone.funding_source === "unfunded") actions.push("fund");
  if (milestone.status === "approved" && milestone.funding_source === "verified") actions.push("release");
  if (["funded", "in_progress", "submitted", "revision_requested", "approved"].includes(milestone.status) && milestone.funding_source === "verified") actions.push("refund");
  return actions;
}

export type Totals = { funded: number; released: number; fees: number; refunded: number };

export function transactionTotals(transactions: Pick<TransactionRow, "status" | "transaction_type" | "amount_minor" | "net_amount_minor" | "platform_fee_minor">[]): Totals {
  return transactions.reduce<Totals>(
    (totals, transaction) => {
      if (transaction.status !== "succeeded") return totals;
      if (transaction.transaction_type === "funding") totals.funded += Number(transaction.amount_minor || 0);
      if (transaction.transaction_type === "release") {
        totals.released += Number(transaction.net_amount_minor || 0);
        totals.fees += Number(transaction.platform_fee_minor || 0);
      }
      if (transaction.transaction_type === "refund") totals.refunded += Number(transaction.amount_minor || 0);
      return totals;
    },
    { funded: 0, released: 0, fees: 0, refunded: 0 },
  );
}

/** Totals grouped by currency; known contract currencies show even before money moves. */
export function transactionTotalsByCurrency(transactions: TransactionRow[], knownCurrencies: (string | null | undefined)[] = []): [string, Totals][] {
  const currencies = [
    ...new Set(
      [...(transactions || []).map((item) => item.currency), ...knownCurrencies].filter(Boolean).map((code) => String(code).toUpperCase()),
    ),
  ];
  if (!currencies.length) currencies.push("USD");
  return currencies.sort().map((currency) => [currency, transactionTotals((transactions || []).filter((item) => String(item.currency || "").toUpperCase() === currency))]);
}

export function transactionLabel(type: string): string {
  if (type === "funding") return "Milestone funded into escrow";
  if (type === "release") return "Payment released";
  if (type === "refund") return "Refund";
  return paymentStatusLabel(type);
}

export const CLIENT_METRIC_LABELS: [keyof Totals, string][] = [
  ["funded", "Funded into escrow"],
  ["released", "Paid to freelancers"],
  ["fees", "Platform fees"],
  ["refunded", "Refunded to you"],
];

export const PAYMENTS_COPY = {
  title: "Milestone payments",
  intro: "Fund each milestone into escrow before work starts. You release payment only after you approve the delivered work.",
  companyHandledTitle: "Payments are handled by your company",
  companyHandledBody:
    "Milestone payments for company contracts are managed by the company owner, administrators, hiring managers and billing members. Ask one of them if you need payment details.",
  actionKicker: "Needs your action",
  actionTitle: "Milestones to fund or release",
  actionEmptyTitle: "Nothing to fund or release",
  actionEmptyBody: "When a contract has a milestone waiting for funding, or approved work ready to pay, it appears here.",
  recentKicker: "Latest activity",
  recentTitle: "Recent payments",
  recentEmptyTitle: "No payments yet",
  recentEmptyBody: "Payments appear here once you fund your first milestone.",
  fund: "Fund into escrow",
  release: "Release payment",
  refund: "Request full refund",
};

export const REFUND_CONFIRMATION = {
  title: "Refund this milestone?",
  message: "The funded amount is returned to the client and the milestone closes.",
  confirmLabel: "Refund milestone",
  cancelLabel: "Keep funds",
};

export type PaymentCopy = ReturnType<typeof paymentCopy>;

/** shared/payment-mode.js — test-mode wording unless live payments are switched on in production. */
export function isStripeTestMode(flags: Record<string, unknown> | null | undefined, environment: string): boolean {
  return environment !== "production" || flags?.stripe_live_payments !== true;
}

export function paymentCopy(testMode: boolean) {
  return testMode
    ? {
        testMode: true,
        badge: "Stripe test mode",
        fundingHint: "complete Stripe test checkout",
        sidebarTitle: "Stripe test mode only",
        sidebarBody: "This environment uses Stripe's test system, so no real money moves.",
        releaseDone: "Stripe test transfer created once.",
        submitted: (action: string) => `${action} submitted in Stripe test mode.`,
        lockTitle: "TEST",
        lockBody: "No real money moves",
      }
    : {
        testMode: false,
        badge: "Secure checkout by Stripe",
        fundingHint: "complete secure checkout by Stripe",
        sidebarTitle: "Secure checkout by Stripe",
        sidebarBody: "Stripe confirms every funding, release and refund.",
        releaseDone: "Payment release submitted.",
        submitted: (action: string) => `${action} submitted.`,
        lockTitle: "LIVE",
        lockBody: "Payments by Stripe",
      };
}

const STRIPE_NAVIGATION_HOSTS = new Set(["checkout.stripe.com", "connect.stripe.com", "dashboard.stripe.com", "express.stripe.com"]);

/** Only https Stripe hosts are opened (web: safeStripeNavigationUrl). */
export function safeStripeNavigationUrl(value: unknown, hosts: Set<string> = STRIPE_NAVIGATION_HOSTS): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !hosts.has(url.hostname)) return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Idempotency key kept for one fund/release attempt (web stores it in sessionStorage). */
const keys = new Map<string, string>();
export function paymentIdempotencyKey(action: string, resourceId: string, makeId: () => string): string {
  const storageKey = `${action}:${resourceId}`;
  const existing = keys.get(storageKey);
  if (existing) return existing;
  const value = `${action}:${resourceId}:${makeId()}`;
  keys.set(storageKey, value);
  return value;
}
export function clearPaymentIdempotencyKey(action: string, resourceId: string) {
  keys.delete(`${action}:${resourceId}`);
}

export const PAYMENT_SERVICE_UNAVAILABLE =
  "Secure checkout by Stripe isn’t available right now. Try again later, or fund and release this milestone on the GoWorkora website.";

/**
 * The app's wording for a failed fund/release call: the website's
 * safePaymentError, except that an edge-function failure it can only describe
 * with its generic fallback (for example Stripe not configured on a local
 * stack) says that checkout is unavailable, so the member knows what to do.
 */
export function paymentActionError(error: unknown): string {
  const fallback = "The payment action could not be completed. Please try again.";
  const mapped = safePaymentError(error, fallback);
  const name = String((error as { name?: unknown })?.name ?? "");
  if (mapped === fallback && /^Functions(Http|Relay|Fetch)Error$/.test(name)) return PAYMENT_SERVICE_UNAVAILABLE;
  return mapped;
}

// Error wording: the shared port in src/api/errors.ts (features/payments/workflow.js safePaymentError).
export { safePaymentError };
