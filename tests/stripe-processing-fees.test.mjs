import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Node 24 strips TypeScript types, and the module only has type imports, so
// the real Edge Function logic runs here without Stripe or Deno.
const { processingFeeLookup, feeRecordFromBalanceTransaction, collectProcessingFees } = await import(
  "../supabase/functions/_shared/stripe-fees.ts"
);

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");

function balance(overrides = {}) {
  return {
    id: "txn_charge1",
    object: "balance_transaction",
    amount: 10000,
    fee: 320,
    net: 9680,
    currency: "usd",
    created: 1_900_000_000,
    exchange_rate: null,
    fee_details: [{ type: "stripe_fee", amount: 320, currency: "usd", description: "Stripe processing fees", application: null }],
    ...overrides,
  };
}

function event(type, object, extra = {}) {
  return { id: "evt_1", type, livemode: false, account: undefined, data: { object }, ...extra };
}

function fakeStripe({ intent, charge, refund } = {}) {
  const calls = [];
  return {
    calls,
    paymentIntents: { retrieve: async (id, params) => { calls.push(["pi", id, params]); return intent; } },
    charges: { retrieve: async (id, params) => { calls.push(["ch", id, params]); return charge; } },
    refunds: { retrieve: async (id, params) => { calls.push(["re", id, params]); return refund; } },
  };
}

test("only platform charge, refund and dispute events look up a fee", () => {
  assert.deepEqual(processingFeeLookup(event("payment_intent.succeeded", { id: "pi_1" })), { kind: "payment_intent", id: "pi_1" });
  assert.deepEqual(
    processingFeeLookup(event("checkout.session.completed", { id: "cs_1", payment_status: "paid", payment_intent: "pi_2" })),
    { kind: "payment_intent", id: "pi_2" },
  );
  assert.equal(processingFeeLookup(event("checkout.session.completed", { id: "cs_1", payment_status: "unpaid", payment_intent: "pi_2" })), null);
  assert.deepEqual(processingFeeLookup(event("charge.updated", { id: "ch_1", status: "succeeded", paid: true })), { kind: "charge", id: "ch_1" });
  assert.equal(processingFeeLookup(event("charge.succeeded", { id: "ch_1", status: "pending", paid: false })), null);
  assert.deepEqual(processingFeeLookup(event("refund.updated", { id: "re_1", status: "succeeded" })), { kind: "refund", id: "re_1" });
  assert.equal(processingFeeLookup(event("refund.created", { id: "re_1", status: "pending" })), null);
  assert.equal(processingFeeLookup(event("charge.dispute.created", { id: "dp_1" })).kind, "dispute");
  assert.equal(processingFeeLookup(event("payout.paid", { id: "po_1" })), null);
  assert.equal(processingFeeLookup(event("transfer.created", { id: "tr_1" })), null);
  // Connected-account and live events are never recorded.
  assert.equal(processingFeeLookup(event("payment_intent.succeeded", { id: "pi_1" }, { account: "acct_1" })), null);
  assert.equal(processingFeeLookup(event("payment_intent.succeeded", { id: "pi_1" }, { livemode: true })), null);
});

test("balance transactions are normalised, and unavailable ones record nothing", () => {
  const record = feeRecordFromBalanceTransaction(balance(), {
    source: "charge", paymentIntentId: "pi_1", chargeId: "ch_1",
    metadata: { workora_transaction_id: "11111111-1111-4111-8111-111111111111" },
  });
  assert.equal(record.balance_transaction_id, "txn_charge1");
  assert.equal(record.fee_minor, 320);
  assert.equal(record.net_minor, 9680);
  assert.equal(record.amount_minor, 10000);
  assert.equal(record.currency, "USD");
  assert.equal(record.occurred_at, new Date(1_900_000_000 * 1000).toISOString());
  assert.equal(record.workora_transaction_id, "11111111-1111-4111-8111-111111111111");
  assert.equal(record.gospark_purchase_id, null);
  assert.deepEqual(record.fee_details, [{ type: "stripe_fee", amount: 320, currency: "USD", description: "Stripe processing fees" }]);
  // Not created yet / not expanded / malformed -> null.
  assert.equal(feeRecordFromBalanceTransaction(null, { source: "charge" }), null);
  assert.equal(feeRecordFromBalanceTransaction("txn_unexpanded", { source: "charge" }), null);
  assert.equal(feeRecordFromBalanceTransaction(balance({ id: "bad" }), { source: "charge" }), null);
  assert.equal(feeRecordFromBalanceTransaction(balance({ fee: 1.5 }), { source: "charge" }), null);
  assert.equal(feeRecordFromBalanceTransaction(balance({ currency: "dollars" }), { source: "charge" }), null);
});

test("a succeeded payment intent expands latest_charge.balance_transaction", async () => {
  const stripe = fakeStripe({
    intent: {
      id: "pi_1", status: "succeeded",
      metadata: { goworkora_gospark_purchase_id: "22222222-2222-4222-8222-222222222222" },
      latest_charge: { id: "ch_1", status: "succeeded", paid: true, payment_intent: "pi_1", metadata: {}, balance_transaction: balance() },
    },
  });
  const records = await collectProcessingFees(stripe, { kind: "payment_intent", id: "pi_1" });
  assert.deepEqual(stripe.calls, [["pi", "pi_1", { expand: ["latest_charge.balance_transaction"] }]]);
  assert.equal(records.length, 1);
  assert.equal(records[0].source, "charge");
  assert.equal(records[0].payment_intent_id, "pi_1");
  assert.equal(records[0].charge_id, "ch_1");
  assert.equal(records[0].gospark_purchase_id, "22222222-2222-4222-8222-222222222222");
});

test("a charge whose balance transaction is not ready yet records nothing", async () => {
  const pending = fakeStripe({
    intent: { id: "pi_1", status: "succeeded", metadata: {}, latest_charge: { id: "ch_1", status: "succeeded", paid: true, metadata: {}, balance_transaction: null } },
  });
  assert.deepEqual(await collectProcessingFees(pending, { kind: "payment_intent", id: "pi_1" }), []);
  const notExpanded = fakeStripe({ intent: { id: "pi_1", status: "succeeded", metadata: {}, latest_charge: "ch_1" } });
  assert.deepEqual(await collectProcessingFees(notExpanded, { kind: "payment_intent", id: "pi_1" }), []);
  const charge = fakeStripe({ charge: { id: "ch_1", status: "succeeded", paid: true, payment_intent: "pi_1", metadata: {}, balance_transaction: null } });
  assert.deepEqual(await collectProcessingFees(charge, { kind: "charge", id: "ch_1" }), []);
});

test("refund and dispute balance transactions keep Stripe's signed fee", async () => {
  const stripe = fakeStripe({
    refund: {
      id: "re_1", status: "succeeded", payment_intent: "pi_1", charge: "ch_1", metadata: {},
      balance_transaction: balance({ id: "txn_refund1", amount: -10000, fee: -320, net: -9680 }),
    },
  });
  const [refund] = await collectProcessingFees(stripe, { kind: "refund", id: "re_1" });
  assert.equal(refund.source, "refund");
  assert.equal(refund.fee_minor, -320);
  assert.equal(refund.refund_id, "re_1");
  assert.equal(refund.payment_intent_id, "pi_1");

  const disputes = await collectProcessingFees(fakeStripe(), {
    kind: "dispute",
    dispute: {
      id: "dp_1", charge: "ch_1", payment_intent: "pi_1", metadata: {},
      balance_transactions: [
        balance({ id: "txn_dispute1", amount: -10000, fee: 1500, net: -11500 }),
        balance({ id: "txn_dispute2", amount: 10000, fee: -1500, net: 11500 }),
      ],
    },
  });
  assert.deepEqual(disputes.map((row) => [row.balance_transaction_id, row.fee_minor, row.dispute_id]), [
    ["txn_dispute1", 1500, "dp_1"],
    ["txn_dispute2", -1500, "dp_1"],
  ]);
});

test("the webhook records fees after processing and never fails because of them", async () => {
  const webhook = await source("../supabase/functions/stripe-webhook/index.ts");
  assert.match(webhook, /processingFeeLookup\(event\)/);
  assert.match(webhook, /record_stripe_processing_fee/);
  assert.match(webhook, /const fees = await recordProcessingFees\(stripe, supabase, event\)/);
  assert.match(webhook, /return "error";/);
});

test("the fee migration is idempotent, service-only and guarded", async () => {
  const sql = await source("../supabase/migrations/20261125120000_stripe_processing_fees.sql");
  assert.match(sql, /create unique index if not exists finance_expenses_stripe_balance_transaction_key\s+on public\.finance_expenses \(stripe_balance_transaction_id\)/);
  assert.match(sql, /on conflict \(stripe_balance_transaction_id\) do nothing/);
  assert.match(sql, /coalesce\(auth\.role\(\), ''\) <> 'service_role'/);
  assert.match(sql, /revoke all on function public\.record_stripe_processing_fee\(jsonb, boolean\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.record_stripe_processing_fee\(jsonb, boolean\) to service_role/);
  assert.match(sql, /expense\.source = 'manual'/);
  assert.doesNotMatch(sql, /\bdrop table\b|\btruncate\b|\bdelete from\b/i);
  assert.match(sql.trim(), /select public\.attach_admin_view_session_guards\(\);$/);
});
