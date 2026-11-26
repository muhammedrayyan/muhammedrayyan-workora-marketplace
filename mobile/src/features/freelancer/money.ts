// Earnings, transactions and GoSparks wording/rules, ported from
//   public/goworkora/features/freelancer/workspace.js (reports, transactions, statements)
//   public/goworkora/features/payments/experience.js (freelancer labels)
//   public/goworkora/pages/account-pages.js (gosparkPage)
//   public/goworkora/shared/payment-mode.js, shared/security.js
// money.test.ts compares them with the web files.

export type FinancialSummaryRow = {
  currency: string;
  released_minor: number;
  pending_minor: number;
  fee_minor: number;
  refunded_minor: number;
  transaction_count: number;
};

export type TransactionRow = {
  id: string;
  contract_id: string | null;
  milestone_id: string | null;
  transaction_type: string;
  provider_reference: string | null;
  amount_minor: number;
  platform_fee_minor: number | null;
  net_amount_minor: number | null;
  currency: string;
  status: string;
  processed_at: string | null;
  created_at: string;
};

export const TRANSACTION_TYPES = ["funding", "release", "refund", "fee", "adjustment"] as const;

const TRANSACTION_LABELS: Record<string, string> = {
  funding: "Milestone funded",
  release: "Payment released",
  refund: "Refund",
  fee: "Platform fee",
  adjustment: "Adjustment",
};

/** web freelancer/workspace.js humanStatus: "pending_funding" -> "Pending funding". */
export function humanStatus(value: unknown): string {
  const text = String(value || "unknown").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function transactionLabel(type: string): string {
  return TRANSACTION_LABELS[type] || humanStatus(type);
}

/** Amount a freelancer sees: net for releases, gross otherwise (web transactionsPage). */
export function transactionDisplayMinor(item: Pick<TransactionRow, "transaction_type" | "net_amount_minor" | "amount_minor">): number {
  return Number((item.transaction_type === "release" ? item.net_amount_minor : item.amount_minor) || 0);
}

export function transactionAmountNote(item: Pick<TransactionRow, "transaction_type" | "currency">): string {
  const kind = item.transaction_type === "release" ? "received after fees" : item.transaction_type === "funding" ? "held in escrow" : "amount";
  return `${item.currency} · ${kind}`;
}

/** Statements are offered for each succeeded release (web invoicesPage). */
export function statementEligible(rows: TransactionRow[]): TransactionRow[] {
  return rows.filter((row) => row.transaction_type === "release" && row.status === "succeeded");
}

export const NO_FINANCIAL_ACTIVITY = {
  title: "No financial activity yet",
  body: "Your earnings, fees and payment records appear here once a client funds and releases your first milestone.",
};

/** Release-ready reports copy: "Released earnings" across currencies, or "No activity" (web financialMetric). */
export function financialMetric(rows: FinancialSummaryRow[] | null, field: "released_minor" | "pending_minor", format: (minor: number, currency: string) => string): string {
  if (rows === null) return "Unavailable";
  if (!rows.length) return "No activity";
  return rows.map((row) => format(Number(row[field] || 0), row.currency || "USD")).join(" · ");
}

// ---- GoSparks --------------------------------------------------------------

export type GoSparkPack = {
  code: string;
  name: string;
  description?: string | null;
  credits: number;
  amountMinor: number;
  currency: string;
  testMode?: boolean;
};

export type GoSparkLedgerEntry = {
  id: string;
  delta: number;
  balanceAfter: number;
  type: string;
  description?: string | null;
  createdAt: string;
};

export const GOSPARKS_EXPLAINER =
  "GoSparks are credits you use to send proposals on public jobs. They have no cash value and cannot be withdrawn or transferred. Applying to a job you were invited to is free.";
export const GOSPARKS_SPEND_COPY =
  "Every public job shows its GoSpark cost before you apply. GoSparks are only taken from your balance when your proposal is submitted; saving a draft is free.";
export const GOSPARKS_TERMS =
  "GoSparks used on a submitted proposal are not refunded. GoSparks are not money and cannot be transferred or withdrawn. Applying to a job you were invited to costs nothing.";
export const GOSPARKS_DASHBOARD_COPY =
  "Each public job shows how many GoSparks a proposal costs. Applying to a job you were invited to is free.";
export const GOSPARKS_UNAVAILABLE = "Your GoSpark balance is temporarily unavailable. Please try again in a few minutes.";

export function ledgerEntryTitle(entry: Pick<GoSparkLedgerEntry, "description" | "type">): string {
  return entry.description || String(entry.type || "Activity").replaceAll("_", " ");
}

export function ledgerDelta(delta: unknown): string {
  const value = Number(delta);
  return `${value > 0 ? "+" : ""}${value}`;
}

/** shared/payment-mode.js: test copy unless production and the live flag is on. */
export function isStripeTestMode(flags: Record<string, boolean> | null | undefined, environment: string): boolean {
  return environment !== "production" || flags?.stripe_live_payments !== true;
}

export function paymentCopy(testMode: boolean) {
  return testMode
    ? {
        testMode: true,
        checkoutNote: "Stripe test mode · no live charge",
        checkoutLabel: "Test checkout",
        checkoutButton: "Continue to secure test checkout",
        checkoutConfirm: "You'll continue to Stripe test checkout. No live payment will be made in this build.",
        checkoutPreparing: "Preparing your Stripe test checkout…",
        checkoutFailed: "The secure test checkout could not be prepared. Try again.",
      }
    : {
        testMode: false,
        checkoutNote: "Secure checkout by Stripe",
        checkoutLabel: "Secure checkout",
        checkoutButton: "Continue to secure checkout",
        checkoutConfirm: "You'll continue to secure checkout by Stripe to complete the purchase.",
        checkoutPreparing: "Preparing your secure checkout…",
        checkoutFailed: "The secure checkout could not be prepared. Try again.",
      };
}
export type PaymentCopy = ReturnType<typeof paymentCopy>;

const STRIPE_NAVIGATION_HOSTS = new Set(["checkout.stripe.com", "connect.stripe.com", "dashboard.stripe.com", "express.stripe.com"]);

/** Only https Stripe pages may be opened from a function response (shared/security.js). */
export function safeStripeNavigationUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !STRIPE_NAVIGATION_HOSTS.has(url.hostname)) return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
