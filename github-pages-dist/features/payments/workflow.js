import { ACCOUNT_RESTRICTED_MESSAGE, isAccountRestrictionError } from '../../shared/account-restriction.js';
import { profileApprovalErrorMessage } from '../../shared/profile-review.js?v=fl-pages-20261129';
export function formatPaymentMoney(amountMinor, currency = "USD") {
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 })
    .format(Number(amountMinor || 0) / 100);
}

export function paymentStatusLabel(value) {
  return String(value || "unknown").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function safePaymentError(error, fallback = "The payment action could not be completed. Please try again.") {
  const message = String(error?.message ?? error ?? "");
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  if (isAccountRestrictionError(message)) return ACCOUNT_RESTRICTED_MESSAGE;
  if (/session|jwt|authentication|401/i.test(message)) return "Your session has expired. Log in and try again.";
  if (/permission|not eligible|role|42501|row-level/i.test(message)) return "Your account cannot perform this payment action.";
  if (/connected account|payout|transfer.*active|requirements/i.test(message)) return "The freelancer must finish Stripe onboarding before funds can be released.";
  if (/currency|amount|minimum|canonical|tamper/i.test(message)) return "The milestone amount or currency does not meet the configured payment rules.";
  if (/already|duplicate|idempot/i.test(message)) return "This payment action is already being processed. Refresh to see its current status.";
  if (/network|fetch|functionshttperror/i.test(message)) return "The secure payment service could not be reached. Check the connection and try again.";
  if (/refund/i.test(message)) return "This milestone is not currently eligible for the requested refund.";
  return fallback;
}

// supabase-js reports every non-2xx Edge Function reply as a generic
// FunctionsHttpError; the reason the function gave is in the JSON body.
export async function paymentFunctionError(error) {
  try {
    const body = await error?.context?.clone?.().json();
    if (body?.message || body?.error) return `${body.error || ""} ${body.message || ""}`.trim();
  } catch {
    // Not a JSON reply; fall back to the error itself.
  }
  return error;
}

export function milestonePaymentActions(milestone, role) {
  if (role !== "client") return [];
  const actions = [];
  if (milestone.status === "awaiting_funding" && milestone.funding_source === "unfunded") actions.push("fund");
  if (milestone.status === "approved" && milestone.funding_source === "verified") actions.push("release");
  if (["funded", "in_progress", "submitted", "revision_requested", "approved"].includes(milestone.status)
    && milestone.funding_source === "verified") actions.push("refund");
  return actions;
}

export function transactionTotals(transactions) {
  return transactions.reduce((totals, transaction) => {
    if (transaction.status !== "succeeded") return totals;
    if (transaction.transaction_type === "funding") totals.funded += Number(transaction.amount_minor || 0);
    if (transaction.transaction_type === "release") {
      totals.released += Number(transaction.net_amount_minor || 0);
      totals.fees += Number(transaction.platform_fee_minor || 0);
    }
    if (transaction.transaction_type === "refund") totals.refunded += Number(transaction.amount_minor || 0);
    return totals;
  }, { funded: 0, released: 0, fees: 0, refunded: 0 });
}

/**
 * Totals grouped by currency, as [currency, totals] pairs. Currencies seen on
 * the account's contracts are included even before any money moves, so an AUD
 * company sees A$0.00 rather than a USD placeholder. USD is only the fallback
 * when there is nothing at all.
 */
export function transactionTotalsByCurrency(transactions, knownCurrencies = []) {
  const currencies = [...new Set([...(transactions || []).map((item) => item.currency), ...knownCurrencies].filter(Boolean).map((code) => String(code).toUpperCase()))];
  if (!currencies.length) currencies.push("USD");
  return currencies.sort().map((currency) => [currency, transactionTotals((transactions || []).filter((item) => String(item.currency || "").toUpperCase() === currency))]);
}

export function paymentIdempotencyKey(action, resourceId) {
  const storageKey = `workora:payment:${action}:${resourceId}`;
  const existing = globalThis.sessionStorage?.getItem(storageKey);
  if (existing) return existing;
  const value = `${action}:${resourceId}:${crypto.randomUUID()}`;
  globalThis.sessionStorage?.setItem(storageKey, value);
  return value;
}

export function clearPaymentIdempotencyKey(action, resourceId) {
  globalThis.sessionStorage?.removeItem(`workora:payment:${action}:${resourceId}`);
}

// Money is USD; a few older demo contracts are in another currency, so those amounts say which.
export function moneyWithCurrency(amountMinor, currency = "USD") {
  const code = String(currency || "USD").toUpperCase();
  const amount = formatPaymentMoney(amountMinor, code);
  return code === "USD" ? amount : `${amount} ${code}`;
}

// Milestone statuses where the client's money sits in escrow.
export const ESCROW_HELD_STATUSES = Object.freeze(["funded", "in_progress", "submitted", "revision_requested", "approved"]);

/** Escrow picture from milestones, per currency: held now, released, waiting to be funded. */
export function clientEscrowSummary(milestones = []) {
  const byCurrency = new Map();
  for (const milestone of milestones) {
    const currency = String(milestone.currency || "USD").toUpperCase();
    const row = byCurrency.get(currency) || { currency, heldMinor: 0, releasedMinor: 0, awaitingMinor: 0, awaitingCount: 0 };
    const amount = Number(milestone.amount_minor || 0);
    if (ESCROW_HELD_STATUSES.includes(milestone.status)) row.heldMinor += amount;
    else if (milestone.status === "released") row.releasedMinor += amount;
    else if (milestone.status === "awaiting_funding") { row.awaitingMinor += amount; row.awaitingCount += 1; }
    byCurrency.set(currency, row);
  }
  return [...byCurrency.values()].sort((a, b) => (a.currency === "USD" ? -1 : b.currency === "USD" ? 1 : a.currency.localeCompare(b.currency)));
}

