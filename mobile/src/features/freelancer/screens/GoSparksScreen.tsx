import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { getGoSparkWallet, loadPaymentMode, startGoSparkCheckout, walletLedger, walletPacks } from "@/api/gosparks";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useInvalidateGoSparks } from "@/features/workspace/useGoSparks";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { canPurchaseDigitalCredits } from "@/lib/platform";
import { openWebsite } from "@/lib/website";
import { Button, Card, ErrorState, LoadingState, Screen, Text, useConfirm, useToast } from "@/ui";
import { formatCount, formatDateTime, formatMoney } from "@/utils/format";

import { GOSPARKS_EXPLAINER, GOSPARKS_SPEND_COPY, GOSPARKS_TERMS, GOSPARKS_UNAVAILABLE, ledgerDelta, ledgerEntryTitle, paymentCopy, type GoSparkPack } from "../money";
import { Notice, SectionHeader } from "../ui";

/**
 * GoSparks wallet and ledger (web gosparkPage). Buying is only offered where
 * canPurchaseDigitalCredits() is true (Android): it opens the website's Stripe
 * checkout in the in-app browser. iOS shows the balance and how GoSparks work.
 */
export function GoSparksScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const canBuy = canPurchaseDigitalCredits();
  const wallet = useQuery({ queryKey: queryKeys.goSparkWallet(userId), queryFn: getGoSparkWallet, enabled: Boolean(userId) });
  const mode = useQuery({ queryKey: queryKeys.paymentMode(), queryFn: loadPaymentMode, enabled: canBuy, staleTime: 5 * 60_000 });
  const header = <TabStackHeader title="GoSparks" kicker="Application credits" onBack={() => router.back()} />;

  if (wallet.isPending)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Loading your GoSparks…" />
      </Screen>
    );
  if (wallet.isError)
    return (
      <Screen edges={["left", "right"]} header={header}>
        <ErrorState message={GOSPARKS_UNAVAILABLE} onRetry={() => void wallet.refetch()} />
        <Card>
          <Text variant="heading">What are GoSparks?</Text>
          <Text tone="secondary">{GOSPARKS_EXPLAINER}</Text>
          <Button title="Contact support" icon="external" variant="outline" size="sm" fullWidth={false} onPress={() => void openWebsite("/app/support")} />
        </Card>
      </Screen>
    );

  const packs = walletPacks(wallet.data);
  const ledger = walletLedger(wallet.data);
  const copy = mode.data ?? paymentCopy(true);
  return (
    <Screen edges={["left", "right"]} header={header} refreshing={wallet.isRefetching} onRefresh={() => void wallet.refetch()}>
      <Card tone="accent">
        <Text variant="kicker" tone="muted">
          Available balance
        </Text>
        <Text variant="display" tone="accent">
          {formatCount(wallet.data.balance)}
        </Text>
        <Text tone="secondary">GoSparks</Text>
      </Card>
      <Card>
        <Text variant="heading">Spend GoSparks on the jobs that fit you best.</Text>
        <Text tone="secondary">{GOSPARKS_SPEND_COPY}</Text>
        <Button title="Find relevant work" variant="outline" size="sm" fullWidth={false} onPress={() => router.navigate("/freelancer/find-work")} />
      </Card>

      {canBuy ? (
        <View style={{ gap: 10 }}>
          <SectionHeader kicker="Top up" title="Buy more GoSparks" />
          <Text variant="small" tone="muted">
            {copy.checkoutNote}
          </Text>
          {packs.map((pack) => (
            <PackCard key={pack.code} pack={pack} copy={copy} onDone={() => void wallet.refetch()} />
          ))}
          <Text variant="small" tone="muted">
            {GOSPARKS_TERMS}
          </Text>
        </View>
      ) : (
        <Card>
          <Text variant="heading">What are GoSparks?</Text>
          <Text tone="secondary">{GOSPARKS_EXPLAINER}</Text>
        </Card>
      )}

      <View style={{ gap: 10 }}>
        <SectionHeader kicker="History" title="GoSpark activity" />
        <Text variant="small" tone="muted">
          Every top-up and proposal, newest first
        </Text>
        {ledger.length ? (
          ledger.map((entry) => (
            <Card key={entry.id} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Text variant="heading" tone={Number(entry.delta) > 0 ? "success" : "danger"} style={{ minWidth: 44 }}>
                {ledgerDelta(entry.delta)}
              </Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{ledgerEntryTitle(entry)}</Text>
                <Text variant="small" tone="muted">
                  {formatDateTime(entry.createdAt)}
                </Text>
              </View>
              <Text variant="small" tone="secondary">{`${Number(entry.balanceAfter || 0)} balance`}</Text>
            </Card>
          ))
        ) : (
          <Card>
            <Text variant="bodyStrong">No GoSpark activity yet.</Text>
            <Text tone="secondary">Your welcome GoSparks, top-ups and proposals will appear here.</Text>
          </Card>
        )}
      </View>
    </Screen>
  );
}

function PackCard({ pack, copy, onDone }: { pack: GoSparkPack; copy: ReturnType<typeof paymentCopy>; onDone: () => void }) {
  const { userId } = useWorkspace();
  const confirm = useConfirm();
  const toast = useToast();
  const invalidateGoSparks = useInvalidateGoSparks(userId);
  const [busy, setBusy] = useState(false);
  // Shown under the pack until the next attempt (a toast vanishes before it can be read).
  const [failure, setFailure] = useState("");

  async function buy() {
    const credits = Number(pack.credits || 0);
    if (!(await confirm({ title: `Buy ${credits} GoSparks?`, message: copy.checkoutConfirm, confirmLabel: "Continue to checkout" }))) return;
    setBusy(true);
    setFailure("");
    try {
      const result = await startGoSparkCheckout(pack.code, copy.checkoutFailed);
      if (result.kind === "already_completed") toast.show("This GoSpark purchase has already been completed.");
      else {
        // Same key until the purchase completes, so reopening resumes the open Stripe session (web: sessionStorage).
        await WebBrowser.openBrowserAsync(result.url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
      }
    } catch (error) {
      setFailure(errorMessage(error, copy.checkoutFailed));
    } finally {
      setBusy(false);
      void invalidateGoSparks();
      onDone();
    }
  }

  return (
    <Card>
      <Text variant="kicker" tone="muted">
        {pack.name}
      </Text>
      <Text variant="title">{`${formatCount(pack.credits)} GoSparks`}</Text>
      <Text tone="secondary">{pack.description || "GoSparks for proposals on public jobs."}</Text>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text variant="heading">{formatMoney(pack.amountMinor, pack.currency || "USD")}</Text>
        <Text variant="small" tone="muted">
          {copy.testMode || pack.testMode ? "Test checkout" : copy.checkoutLabel}
        </Text>
      </View>
      {failure ? <Notice tone="danger" title="Checkout didn’t start" body={failure} /> : null}
      <Button title={failure ? "Try again" : copy.checkoutButton} loading={busy} loadingTitle="Preparing secure checkout…" onPress={() => void buy()} />
    </Card>
  );
}
