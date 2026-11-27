// Releases are Stripe transfers funded by the milestone's original charge
// (source_transaction). Stripe requires the transfer currency to match the
// currency that charge settled in, which is the platform account's
// settlement currency, not necessarily the currency the client paid in.
// A USD charge on a USD-settling account transfers the USD net unchanged; on
// an account that settles in another currency the freelancer receives the
// same share of the settled amount, in that currency.
// No Deno or network APIs here, so the test suite can import it directly.

export type SettlementInput = {
  chargeAmountMinor: number;
  chargeCurrency: string;
  settledAmountMinor: number;
  settledCurrency: string;
  netAmountMinor: number;
};

export function settlementTransfer(input: SettlementInput) {
  const chargeCurrency = input.chargeCurrency.toLowerCase();
  const settledCurrency = input.settledCurrency.toLowerCase();
  if (!(input.chargeAmountMinor > 0) || !(input.settledAmountMinor > 0)) throw new Error("The funding charge has no settled amount");
  if (!(input.netAmountMinor > 0) || input.netAmountMinor > input.chargeAmountMinor) throw new Error("The release amount does not fit the funding charge");
  if (settledCurrency === chargeCurrency) return { amount: input.netAmountMinor, currency: chargeCurrency, converted: false };
  // Round down so the transfer never exceeds what the charge settled.
  const amount = Math.floor(input.settledAmountMinor * input.netAmountMinor / input.chargeAmountMinor);
  return { amount, currency: settledCurrency, converted: true };
}
