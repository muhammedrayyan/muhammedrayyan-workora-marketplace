import type Stripe from "npm:stripe@18.5.0";
import {
  PublicError,
  safeStripeFailure,
  type ServiceClient,
  stripeClient,
  stripeIdempotencyKey,
} from "./workora.ts";
import { settlementTransfer } from "./settlement.ts";

// The one path that pays an approved milestone to the freelancer: the
// database prepares (and dedupes) the release transaction, Stripe transfers
// the net amount from the funding charge, and the database records it.
// stripe-release-milestone (client clicks "Release payment") and
// milestone-auto-release (no review in time) both call this.

type ReleaseTransaction = {
  id: string;
  contract_id: string;
  milestone_id: string;
  currency: string;
  net_amount_minor: number;
  status: string;
  stripe_transfer_id: string | null;
  provider_data: { source_charge_id?: string; destination_account_id?: string };
};

export type ReleaseResult = { status: "succeeded"; transactionId: string; transferId: string | null };

export async function releaseApprovedMilestone(
  supabase: ServiceClient,
  actorUserId: string,
  milestoneId: string,
  idempotencyKey: string,
): Promise<ReleaseResult> {
  let transaction: ReleaseTransaction | null = null;
  try {
    const prepared = await supabase.rpc("prepare_milestone_release", {
      p_actor_user_id: actorUserId,
      p_milestone_id: milestoneId,
      p_idempotency_key: idempotencyKey,
    });
    if (prepared.error && /not ready for transfers/i.test(prepared.error.message || "")) {
      throw new PublicError("The freelancer must finish payout setup with Stripe before this payment can be released.", 409, "freelancer_payouts_not_ready");
    }
    if (prepared.error || !prepared.data) throw prepared.error || new Error("Release transaction was not created");
    transaction = prepared.data as ReleaseTransaction;
    if (transaction.status === "succeeded") {
      return { status: "succeeded", transactionId: transaction.id, transferId: transaction.stripe_transfer_id };
    }
    const sourceCharge = transaction.provider_data?.source_charge_id;
    const destination = transaction.provider_data?.destination_account_id;
    if (!sourceCharge || !destination) throw new Error("Canonical Stripe release references are missing");
    const stripe = stripeClient();
    const charge = await stripe.charges.retrieve(sourceCharge, { expand: ["balance_transaction"] });
    const settled = charge.balance_transaction;
    if (!settled || typeof settled === "string") throw new Error("The funding charge has not settled yet");
    const payout = settlementTransfer({
      chargeAmountMinor: charge.amount,
      chargeCurrency: charge.currency,
      settledAmountMinor: settled.amount,
      settledCurrency: settled.currency,
      netAmountMinor: transaction.net_amount_minor,
    });
    const stripeParams: Stripe.TransferCreateParams = {
      amount: payout.amount,
      currency: payout.currency,
      destination,
      source_transaction: sourceCharge,
      transfer_group: `workora_contract_${transaction.contract_id}`,
      metadata: {
        workora_transaction_id: transaction.id,
        workora_contract_id: transaction.contract_id,
        workora_milestone_id: transaction.milestone_id,
        workora_net_amount_minor: String(transaction.net_amount_minor),
        workora_currency: transaction.currency,
        environment: "test",
      },
    // The currency is part of the key: an attempt in the wrong currency is a
    // different request, and Stripe keeps the result of a failed one.
    };
    const transfer = await stripe.transfers.create(stripeParams, { idempotencyKey: await stripeIdempotencyKey(`workora_transfer_${transaction.id}`, stripeParams) });
    const completed = await supabase.rpc("complete_milestone_release", {
      p_transaction_id: transaction.id,
      p_stripe_transfer_id: transfer.id,
    });
    if (completed.error) throw completed.error;
    return { status: "succeeded", transactionId: transaction.id, transferId: transfer.id };
  } catch (error) {
    // Do not mark this operation failed here. Stripe may have created the
    // transfer before a network/database acknowledgement was lost. Retrying the
    // same transaction reuses Stripe's deterministic idempotency key.
    if (transaction && transaction.status !== "succeeded") {
      const failure = safeStripeFailure(error);
      await supabase.rpc("record_payment_attempt_error", {
        p_transaction_id: transaction.id,
        p_provider_status: "transfer_retry_required",
        p_failure_code: failure.code,
        p_failure_message: failure.message,
      });
    }
    throw error;
  }
}
