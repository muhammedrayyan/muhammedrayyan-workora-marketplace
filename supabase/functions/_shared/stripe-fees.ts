// Stripe processing fees: work out which balance transaction(s) a webhook
// event refers to, fetch them, and turn them into the record that
// public.record_stripe_processing_fee stores.
//
// This module has no runtime imports (types only), so node --test can load it
// directly and the Stripe client is injected (tests pass a fake).
import type Stripe from "npm:stripe@18.5.0";

export type FeeSource = "charge" | "refund" | "dispute";

export type FeeRecord = {
  source: FeeSource;
  balance_transaction_id: string;
  fee_minor: number;
  net_minor: number;
  amount_minor: number;
  currency: string;
  occurred_at: string;
  payment_intent_id: string | null;
  charge_id: string | null;
  refund_id: string | null;
  dispute_id: string | null;
  workora_transaction_id: string | null;
  gospark_purchase_id: string | null;
  exchange_rate: number | null;
  fee_details: { type: string; amount: number; currency: string; description: string | null }[];
};

export type FeeLookup =
  | { kind: "payment_intent"; id: string }
  | { kind: "charge"; id: string }
  | { kind: "refund"; id: string }
  | { kind: "dispute"; dispute: Stripe.Dispute };

// The subset of the Stripe client this module uses.
export type FeeStripeClient = {
  paymentIntents: { retrieve(id: string, params?: { expand?: string[] }): Promise<Stripe.PaymentIntent> };
  charges: { retrieve(id: string, params?: { expand?: string[] }): Promise<Stripe.Charge> };
  refunds: { retrieve(id: string, params?: { expand?: string[] }): Promise<Stripe.Refund> };
};

type Expandable<T> = string | T | null | undefined;

function idOf(value: Expandable<{ id: string }>) {
  return typeof value === "string" ? value : value?.id || null;
}

function stringOrNull(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

const REFUND_FEE_EVENTS = new Set(["refund.created", "refund.updated", "charge.refund.updated"]);
const DISPUTE_FEE_EVENTS = new Set([
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
]);

// Which Stripe object holds the balance transaction for this event, or null
// when the event carries no platform fee. Events from connected accounts
// (event.account) are other businesses' balances and are never recorded.
export function processingFeeLookup(event: Pick<Stripe.Event, "type" | "account" | "livemode" | "data">): FeeLookup | null {
  if (event.account || event.livemode) return null;
  const object = event.data.object as unknown as Record<string, unknown>;
  switch (event.type) {
    case "payment_intent.succeeded": {
      const id = stringOrNull(object.id);
      return id ? { kind: "payment_intent", id } : null;
    }
    case "checkout.session.completed": {
      const session = object as unknown as Stripe.Checkout.Session;
      const intent = idOf(session.payment_intent);
      return session.payment_status === "paid" && intent ? { kind: "payment_intent", id: intent } : null;
    }
    case "charge.succeeded":
    case "charge.updated": {
      const charge = object as unknown as Stripe.Charge;
      return charge.status === "succeeded" && charge.paid && charge.id ? { kind: "charge", id: charge.id } : null;
    }
    default:
      break;
  }
  if (REFUND_FEE_EVENTS.has(event.type)) {
    const refund = object as unknown as Stripe.Refund;
    return refund.status === "succeeded" && refund.id ? { kind: "refund", id: refund.id } : null;
  }
  if (DISPUTE_FEE_EVENTS.has(event.type)) {
    return { kind: "dispute", dispute: object as unknown as Stripe.Dispute };
  }
  return null;
}

type Context = {
  source: FeeSource;
  paymentIntentId?: string | null;
  chargeId?: string | null;
  refundId?: string | null;
  disputeId?: string | null;
  metadata?: Record<string, string> | null;
};

// Normalise one balance transaction. Returns null while Stripe has not
// created it yet (unexpanded id, null) or when it is malformed, so the caller
// records nothing and a later event fills it in.
export function feeRecordFromBalanceTransaction(
  balance: Expandable<Stripe.BalanceTransaction>,
  context: Context,
): FeeRecord | null {
  if (!balance || typeof balance === "string") return null;
  if (typeof balance.id !== "string" || !/^txn_[A-Za-z0-9]{1,250}$/.test(balance.id)) return null;
  if (![balance.fee, balance.net, balance.amount].every((value) => Number.isSafeInteger(value))) return null;
  if (typeof balance.currency !== "string" || !/^[a-zA-Z]{3}$/.test(balance.currency)) return null;
  if (!Number.isSafeInteger(balance.created)) return null;
  const metadata = context.metadata || {};
  return {
    source: context.source,
    balance_transaction_id: balance.id,
    fee_minor: balance.fee,
    net_minor: balance.net,
    amount_minor: balance.amount,
    currency: balance.currency.toUpperCase(),
    occurred_at: new Date(balance.created * 1000).toISOString(),
    payment_intent_id: context.paymentIntentId || null,
    charge_id: context.chargeId || null,
    refund_id: context.refundId || null,
    dispute_id: context.disputeId || null,
    workora_transaction_id: stringOrNull(metadata.workora_transaction_id),
    gospark_purchase_id: stringOrNull(metadata.goworkora_gospark_purchase_id),
    exchange_rate: typeof balance.exchange_rate === "number" ? balance.exchange_rate : null,
    fee_details: (balance.fee_details || []).slice(0, 20).map((detail) => ({
      type: String(detail.type),
      amount: detail.amount,
      currency: String(detail.currency).toUpperCase(),
      description: detail.description ? String(detail.description).slice(0, 200) : null,
    })),
  };
}

function chargeRecord(charge: Stripe.Charge, metadata?: Record<string, string> | null) {
  return feeRecordFromBalanceTransaction(charge.balance_transaction, {
    source: "charge",
    paymentIntentId: idOf(charge.payment_intent),
    chargeId: charge.id,
    metadata: { ...(charge.metadata || {}), ...(metadata || {}) },
  });
}

// Fetch the balance transaction(s) for one lookup. Never throws for
// "not available yet"; Stripe API errors propagate to the caller.
export async function collectProcessingFees(stripe: FeeStripeClient, lookup: FeeLookup): Promise<FeeRecord[]> {
  switch (lookup.kind) {
    case "payment_intent": {
      const intent = await stripe.paymentIntents.retrieve(lookup.id, { expand: ["latest_charge.balance_transaction"] });
      if (intent.status !== "succeeded") return [];
      const charge = intent.latest_charge;
      if (!charge || typeof charge === "string") return [];
      const record = chargeRecord(charge, intent.metadata);
      return record ? [{ ...record, payment_intent_id: intent.id }] : [];
    }
    case "charge": {
      const charge = await stripe.charges.retrieve(lookup.id, { expand: ["balance_transaction"] });
      if (charge.status !== "succeeded" || !charge.paid) return [];
      const record = chargeRecord(charge);
      return record ? [record] : [];
    }
    case "refund": {
      const refund = await stripe.refunds.retrieve(lookup.id, { expand: ["balance_transaction"] });
      if (refund.status !== "succeeded") return [];
      const record = feeRecordFromBalanceTransaction(refund.balance_transaction, {
        source: "refund",
        paymentIntentId: idOf(refund.payment_intent),
        chargeId: idOf(refund.charge),
        refundId: refund.id,
        metadata: refund.metadata,
      });
      return record ? [record] : [];
    }
    case "dispute": {
      // Dispute objects embed their full balance transactions (withdrawal
      // plus dispute fee, and the reinstatement if the dispute is won).
      const dispute = lookup.dispute;
      return (dispute.balance_transactions || [])
        .map((balance) => feeRecordFromBalanceTransaction(balance, {
          source: "dispute",
          paymentIntentId: idOf(dispute.payment_intent),
          chargeId: idOf(dispute.charge),
          disputeId: dispute.id,
          metadata: dispute.metadata,
        }))
        .filter((record): record is FeeRecord => record !== null);
    }
  }
}
