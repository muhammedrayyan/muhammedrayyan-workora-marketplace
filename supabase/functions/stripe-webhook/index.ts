import Stripe from "npm:stripe@18.5.0";
import {
  jsonResponse,
  preflight,
  publicFailure,
  readTextBody,
  requirePost,
  serviceClient,
  stripeClient,
  stripeWebhookSecrets,
  type ServiceClient,
} from "../_shared/workora.ts";
import { collectProcessingFees, type FeeStripeClient, processingFeeLookup } from "../_shared/stripe-fees.ts";

function idOf(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null;
}

function metadataOf(object: Stripe.Event["data"]["object"]) {
  return "metadata" in object && object.metadata ? object.metadata : {};
}

// The subscription an event is about, for plan events: subscription changes,
// a completed subscription checkout, and paid or failed invoices.
function subscriptionIdOf(event: Stripe.Event): string | null {
  const object = event.data.object as unknown as Record<string, unknown>;
  if (event.type.startsWith("customer.subscription.")) return typeof object.id === "string" ? object.id : null;
  if (event.type === "checkout.session.completed" && object.mode === "subscription") return idOf(object.subscription as string | { id: string } | null);
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const parent = object.parent as { subscription_details?: { subscription?: string | { id: string } } } | null | undefined;
    return idOf((object.subscription as string | { id: string } | null | undefined) ?? parent?.subscription_details?.subscription ?? null);
  }
  return null;
}

/** Only GoWorkora's own metadata keys travel into the database. */
function pickMetadata(metadata: Record<string, string>) {
  return Object.fromEntries(Object.entries(metadata).filter(([key]) => /^goworkora_(user_id|company_id|plan|interval|payment_type)$/.test(key)).map(([key, value]) => [key, String(value).slice(0, 80)]));
}

function eventObjectId(event: Stripe.Event) {
  const object = event.data.object;
  return "id" in object && typeof object.id === "string" ? object.id : `event:${event.id}`;
}

function sanitizedPayload(event: Stripe.Event) {
  const object = event.data.object;
  const metadata = metadataOf(object);
  const base: Record<string, unknown> = {
    workora_transaction_id: metadata.workora_transaction_id || null,
    workora_contract_id: metadata.workora_contract_id || null,
    workora_milestone_id: metadata.workora_milestone_id || null,
    workora_user_id: metadata.workora_user_id || null,
    goworkora_gospark_purchase_id: metadata.goworkora_gospark_purchase_id || null,
    goworkora_payment_type: metadata.goworkora_payment_type || null,
    stripe_connected_account_id: event.account || null,
  };
  switch (event.type) {
    case "checkout.session.completed": {
      const session = object as Stripe.Checkout.Session;
      return {
        ...base,
        payment_intent_id: idOf(session.payment_intent),
        payment_status: session.payment_status,
        amount_total: session.amount_total,
        currency: session.currency,
      };
    }
    case "payment_intent.succeeded":
    case "payment_intent.payment_failed": {
      const intent = object as Stripe.PaymentIntent;
      return {
        ...base,
        amount_received: intent.amount_received,
        currency: intent.currency,
        charge_id: idOf(intent.latest_charge),
        failure_code: intent.last_payment_error?.code || null,
        failure_message: intent.last_payment_error?.message?.slice(0, 500) || null,
      };
    }
    case "account.updated": {
      const account = object as Stripe.Account;
      return {
        ...base,
        charges_enabled: account.charges_enabled,
        payouts_enabled: account.payouts_enabled,
        details_submitted: account.details_submitted,
        transfers_capability: account.capabilities?.transfers || "inactive",
        currently_due: account.requirements?.currently_due || [],
        eventually_due: account.requirements?.eventually_due || [],
        past_due: account.requirements?.past_due || [],
        disabled_reason: account.requirements?.disabled_reason || null,
        country_code: account.country || null,
        default_currency: account.default_currency || null,
      };
    }
    case "refund.created":
    case "refund.updated":
    case "refund.failed": {
      const refund = object as Stripe.Refund;
      return { ...base, refund_status: refund.status, failure_reason: refund.failure_reason || null, payment_intent_id: idOf(refund.payment_intent) };
    }
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      const dispute = object as Stripe.Dispute;
      return { charge_id: idOf(dispute.charge), dispute_status: dispute.status, amount: dispute.amount, currency: dispute.currency };
    }
    case "transfer.created":
    case "transfer.updated":
    case "transfer.reversed": {
      const transfer = object as Stripe.Transfer;
      return { ...base, amount: transfer.amount, currency: transfer.currency, destination: idOf(transfer.destination), reversed: transfer.reversed };
    }
    case "payout.created":
    case "payout.updated":
    case "payout.paid":
    case "payout.failed":
    case "payout.canceled": { // Stripe spells this event with one "l".
      const payout = object as Stripe.Payout;
      return { ...base, payout_status: payout.status, amount: payout.amount, currency: payout.currency, arrival_date: payout.arrival_date, failure_code: payout.failure_code || null };
    }
    default:
      return base;
  }
}

// Record Stripe's processing fee for the charge / refund / dispute behind this
// event. Best effort: the payment itself is already processed, so a missing
// or failed fee never fails the webhook. When the balance transaction does
// not exist yet nothing is written; the later charge.updated event (or a
// Stripe retry of this one) fills it in. Every write is idempotent on the
// Stripe balance transaction id.
async function recordProcessingFees(stripe: FeeStripeClient, supabase: ServiceClient, event: Stripe.Event) {
  const lookup = processingFeeLookup(event);
  if (!lookup) return "not_applicable";
  try {
    const records = await collectProcessingFees(stripe, lookup);
    if (records.length === 0) return "pending";
    for (const record of records) {
      const saved = await supabase.rpc("record_stripe_processing_fee", { p_record: record, p_livemode: event.livemode });
      if (saved.error) throw saved.error;
    }
    return "recorded";
  } catch (error) {
    console.error("GoWorkora Stripe fee recording failed", {
      eventId: event.id,
      eventType: event.type,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return "error";
  }
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  try {
    requirePost(request);
    const signature = request.headers.get("stripe-signature");
    if (!signature) return jsonResponse(request, { error: "missing_signature" }, 400);
    const rawBody = await readTextBody(request, 1024 * 1024);
    const stripe = stripeClient();
    let event: Stripe.Event | null = null;
    let verificationError: unknown = null;
    for (const secret of stripeWebhookSecrets()) {
      try {
        event = await stripe.webhooks.constructEventAsync(
          rawBody,
          signature,
          secret,
          undefined,
          Stripe.createSubtleCryptoProvider(),
        );
        break;
      } catch (error) {
        verificationError = error;
      }
    }
    // A bad signature is the sender's fault, not an outage: answer 400 so it
    // is not retried or reported as a server error.
    if (!event) {
      console.warn("stripe-webhook: signature verification failed", { errorName: verificationError instanceof Error ? verificationError.name : "unknown" });
      return jsonResponse(request, { error: "invalid_signature" }, 400);
    }
    // Plans (GoWorkora Pro / Team): recorded from the subscription as Stripe has it now.
    const subscriptionId = subscriptionIdOf(event);
    if (subscriptionId) {
      const supabase = serviceClient();
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const item = subscription.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
      const periodEnd = (subscription as unknown as { current_period_end?: number }).current_period_end ?? item?.current_period_end ?? null;
      const result = await supabase.rpc("process_subscription_webhook_event", {
        p_provider_event_id: event.id,
        p_event_type: event.type,
        p_object_id: eventObjectId(event),
        p_livemode: event.livemode,
        p_payload: {
          metadata: pickMetadata(subscription.metadata || {}),
          subscription: {
            id: subscription.id, status: subscription.status, customer: idOf(subscription.customer),
            interval: item?.price?.recurring?.interval || null, current_period_end: periodEnd,
            cancel_at_period_end: subscription.cancel_at_period_end, canceled_at: subscription.canceled_at,
          },
        },
      });
      if (result.error) throw result.error;
      const outcome = result.data as { processed?: boolean; duplicate?: boolean; status?: string } | null;
      // Ignored (not ours) and duplicates are answered 200 so Stripe doesn't retry them.
      return jsonResponse(request, { received: true, duplicate: Boolean(outcome?.duplicate), status: outcome?.status || "processed" });
    }
    // Merchandise orders (merch-checkout): confirmed from the Checkout Session as Stripe has it now.
    const merchOrderId = metadataOf(event.data.object).goworkora_merch_order_id;
    if (merchOrderId) {
      if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.expired") {
        return jsonResponse(request, { received: true, processed: false, status: "ignored_merch_event" });
      }
      const session = event.data.object as Stripe.Checkout.Session;
      const details = session as unknown as {
        collected_information?: { shipping_details?: { name?: string; address?: Record<string, string | null> } };
        shipping_details?: { name?: string; address?: Record<string, string | null> };
        shipping_cost?: { amount_total?: number };
      };
      const shipping = details.collected_information?.shipping_details || details.shipping_details || null;
      const supabase = serviceClient();
      const result = await supabase.rpc("process_merch_webhook_event", {
        p_provider_event_id: event.id,
        p_event_type: event.type,
        p_payload: {
          order_id: String(merchOrderId),
          payment_status: session.payment_status,
          amount_total: session.amount_total,
          shipping_minor: details.shipping_cost?.amount_total ?? null,
          email: session.customer_details?.email || null,
          shipping_name: shipping?.name || null,
          shipping_address: shipping?.address || null,
          payment_intent_id: idOf(session.payment_intent),
        },
      });
      if (result.error) throw result.error;
      const outcome = result.data as { duplicate?: boolean; status?: string } | null;
      return jsonResponse(request, { received: true, duplicate: Boolean(outcome?.duplicate), status: outcome?.status || "processed" });
    }
    const payload = sanitizedPayload(event);
    // A payment intent without a marketplace or Sparks id is a plan invoice's
    // own payment, already handled through invoice.paid above: acknowledged so
    // Stripe doesn't retry it, never treated as a milestone funding.
    if (event.type.startsWith("payment_intent.") && !payload.workora_transaction_id && !payload.goworkora_gospark_purchase_id) {
      return jsonResponse(request, { received: true, processed: false, status: "ignored_not_marketplace" });
    }
    const isGoSparkEvent = Boolean(payload.goworkora_gospark_purchase_id);
    const supabase = serviceClient();
    const result = await supabase.rpc(isGoSparkEvent ? "process_gospark_webhook_event" : "process_stripe_webhook_event", {
      p_provider_event_id: event.id,
      p_event_type: event.type,
      p_object_id: eventObjectId(event),
      p_livemode: event.livemode,
      p_payload: payload,
      ...(!isGoSparkEvent ? { p_api_version: event.api_version || null } : {}),
    });
    if (result.error) throw result.error;
    const outcome = result.data as { processed?: boolean; duplicate?: boolean; status?: string } | null;
    if (!outcome?.processed) {
      return jsonResponse(request, { received: true, processed: false, status: outcome?.status || "failed" }, 500);
    }
    const fees = await recordProcessingFees(stripe, supabase, event);
    return jsonResponse(request, { received: true, duplicate: Boolean(outcome.duplicate), status: outcome.status, fees });
  } catch (error) {
    return publicFailure(request, error);
  }
});
