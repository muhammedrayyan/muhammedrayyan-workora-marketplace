import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { settlementTransfer } = await import("../supabase/functions/_shared/settlement.ts");

test("a charge that settled in its own currency transfers the net unchanged", () => {
  assert.deepEqual(
    settlementTransfer({ chargeAmountMinor: 120000, chargeCurrency: "usd", settledAmountMinor: 120000, settledCurrency: "USD", netAmountMinor: 108000 }),
    { amount: 108000, currency: "usd", converted: false },
  );
});

test("a charge settled in another currency transfers the same share of what settled", () => {
  // US$1,200 settled as AED 4,407.30 on the UAE test account; the freelancer's 90% is AED 3,966.57.
  assert.deepEqual(
    settlementTransfer({ chargeAmountMinor: 120000, chargeCurrency: "usd", settledAmountMinor: 440730, settledCurrency: "aed", netAmountMinor: 108000 }),
    { amount: 396657, currency: "aed", converted: true },
  );
  const rounding = settlementTransfer({ chargeAmountMinor: 3, chargeCurrency: "usd", settledAmountMinor: 10, settledCurrency: "aed", netAmountMinor: 2 });
  assert.equal(rounding.amount, 6, "rounds down so the transfer never exceeds what settled");
});

test("bad inputs are refused rather than guessed", () => {
  assert.throws(() => settlementTransfer({ chargeAmountMinor: 0, chargeCurrency: "usd", settledAmountMinor: 0, settledCurrency: "usd", netAmountMinor: 1 }));
  assert.throws(() => settlementTransfer({ chargeAmountMinor: 100, chargeCurrency: "usd", settledAmountMinor: 100, settledCurrency: "usd", netAmountMinor: 101 }));
});

test("the release function transfers in the settled currency", async () => {
  // The client's release and the automatic payout share one release path.
  const entry = await readFile(new URL("../supabase/functions/stripe-release-milestone/index.ts", import.meta.url), "utf8");
  assert.match(entry, /releaseApprovedMilestone\(/);
  const source = await readFile(new URL("../supabase/functions/_shared/milestone-release.ts", import.meta.url), "utf8");
  assert.match(source, /expand: \["balance_transaction"\]/);
  assert.match(source, /currency: payout\.currency/);
  assert.match(source, /stripeIdempotencyKey\(`workora_transfer_\$\{transaction\.id\}`, stripeParams\)/);
  assert.match(source, /currency: payout\.currency/);
});
