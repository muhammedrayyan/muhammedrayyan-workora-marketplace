import * as Crypto from "expo-crypto";

import { isStripeTestMode, paymentCopy, safeStripeNavigationUrl, type GoSparkLedgerEntry, type GoSparkPack, type PaymentCopy } from "@/features/freelancer/money";
import { supabase } from "@/lib/supabase";

import { ApiError, safePaymentError, unwrap } from "./errors";
import type { GoSparkWallet } from "./types";

/** get_gospark_wallet() — the freelancer's GoSparks balance (same RPC as the web top bar). */
export async function getGoSparkWallet(): Promise<GoSparkWallet> {
  const data = unwrap(
    await supabase.rpc("get_gospark_wallet"),
    "Your GoSpark balance is temporarily unavailable. Please try again in a few minutes.",
  ) as Partial<GoSparkWallet> | null;
  return { ...(data ?? {}), balance: Number(data?.balance ?? 0) };
}

/** Packs and the latest 20 ledger rows from the same wallet payload (web gosparkPage). */
export function walletPacks(wallet: GoSparkWallet | null | undefined): GoSparkPack[] {
  return Array.isArray(wallet?.packs) ? (wallet.packs as GoSparkPack[]) : [];
}
export function walletLedger(wallet: GoSparkWallet | null | undefined): GoSparkLedgerEntry[] {
  return Array.isArray(wallet?.ledger) ? (wallet.ledger as GoSparkLedgerEntry[]) : [];
}

/** shared/payment-mode.js loadPaymentMode: test wording unless production + stripe_live_payments. */
export async function loadPaymentMode(): Promise<PaymentCopy> {
  const result = await supabase.rpc("get_client_feature_flags").then(
    (value) => value,
    () => ({ data: null, error: true }),
  );
  const flags = result.error || !result.data || typeof result.data !== "object" ? {} : (result.data as Record<string, boolean>);
  return paymentCopy(isStripeTestMode(flags, __DEV__ ? "development" : "production"));
}

// One idempotency key per pack for this app session (web keeps it in sessionStorage).
const purchaseKeys = new Map<string, string>();

export type CheckoutResult = { kind: "checkout"; url: string; packCode: string } | { kind: "already_completed" };

/**
 * stripe-buy-gosparks: prepares the same Stripe checkout the website uses.
 * Android only — callers must check canPurchaseDigitalCredits() first.
 */
export async function startGoSparkCheckout(packCode: string, failedMessage: string): Promise<CheckoutResult> {
  let idempotencyKey = purchaseKeys.get(packCode);
  if (!idempotencyKey) {
    idempotencyKey = `gosparks:${packCode}:${Crypto.randomUUID()}`;
    purchaseKeys.set(packCode, idempotencyKey);
  }
  const result = await supabase.functions.invoke("stripe-buy-gosparks", { body: { packCode, idempotencyKey } });
  const data = result.data as { checkoutUrl?: string; status?: string } | null;
  const checkoutUrl = safeStripeNavigationUrl(data?.checkoutUrl);
  if (result.error || (!checkoutUrl && data?.status !== "succeeded")) throw new ApiError(result.error ?? {}, failedMessage, safePaymentError);
  if (data?.status === "succeeded") {
    purchaseKeys.delete(packCode);
    return { kind: "already_completed" };
  }
  return { kind: "checkout", url: checkoutUrl as string, packCode };
}

export function forgetGoSparkCheckout(packCode: string) {
  purchaseKeys.delete(packCode);
}
