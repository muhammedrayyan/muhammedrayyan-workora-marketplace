import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { View } from "react-native";

import { clientContractKeys, invokeMilestonePayment, loadPaymentMode, type PaymentAction } from "@/api/clientContracts";
import { errorMessage } from "@/api/errors";
import { loadPaymentsOverview, paymentKeys } from "@/api/payments";
import { Notice, SectionTitle } from "@/features/client/components/fields";
import { statusTone, useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, StatusChip, Text, useConfirm } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";

import { RELEASE_CONFIRMATION } from "../contracts/contractRules";
import { CLIENT_METRIC_LABELS, PAYMENTS_COPY, REFUND_CONFIRMATION, milestonePaymentActions, paymentStatusLabel, transactionLabel } from "./paymentRules";

const RECENT_TRANSACTION_LIMIT = 8;

/** Milestone payments (web renderPayments, client view), role-gated with per-currency totals. */
export function PaymentsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const access = useClientAccess();
  const allowed = access.data?.canViewPayments;
  const overview = useQuery({ queryKey: paymentKeys.overview(userId), queryFn: () => loadPaymentsOverview(userId), enabled: Boolean(allowed) });
  const mode = useQuery({ queryKey: clientContractKeys.paymentMode(), queryFn: loadPaymentMode, staleTime: 5 * 60_000 });
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const copy = mode.data;

  async function act(action: PaymentAction, milestoneId: string) {
    if (action === "release" && !(await confirm(RELEASE_CONFIRMATION))) return;
    if (action === "refund" && !(await confirm({ ...REFUND_CONFIRMATION, destructive: true }))) return;
    setBusy(`${milestoneId}:${action}`);
    try {
      const result = await invokeMilestonePayment(action, milestoneId);
      if (result.kind === "checkout") await WebBrowser.openBrowserAsync(result.url);
      else setAlert({ tone: "success", message: copy?.submitted(paymentStatusLabel(action)) ?? `${paymentStatusLabel(action)} submitted.` });
      await overview.refetch();
      void queryClient.invalidateQueries({ queryKey: ["client-contracts", userId] });
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  const companyHandled = (access.data && !allowed) || overview.data?.kind === "company_handled";
  let body: React.ReactNode;
  if (access.error || overview.error) body = <ErrorState title="Payments unavailable" message={errorMessage(access.error ?? overview.error)} onRetry={() => void overview.refetch()} />;
  else if (companyHandled) body = <EmptyState icon="lock" title={PAYMENTS_COPY.companyHandledTitle} body={PAYMENTS_COPY.companyHandledBody} />;
  else if (!overview.data || overview.data.kind !== "loaded") body = <LoadingState label="Loading only the financial records your account may see…" />;

  if (body)
    return (
      <>
        <Stack.Screen options={{ title: "Payments" }} />
        <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
          {body}
        </Screen>
      </>
    );

  const data = overview.data as Extract<NonNullable<typeof overview.data>, { kind: "loaded" }>;
  const contractMap = new Map(data.contracts.map((item) => [item.id, item]));
  // Only the contract client funds, releases or refunds; teammates see the milestones without buttons.
  const roleFor = (contractId: string) => (contractMap.get(contractId)?.client_user_id === userId ? "client" : "viewer");
  const actionable = data.milestones.filter((item) => milestonePaymentActions(item, roleFor(item.contract_id)).length);
  const recent = data.transactions.slice(0, RECENT_TRANSACTION_LIMIT);

  return (
    <>
      <Stack.Screen options={{ title: "Payments" }} />
      <Screen edges={["left", "right", "bottom"]} refreshing={overview.isRefetching} onRefresh={() => void overview.refetch()}>
        <View style={{ gap: 4 }}>
          <Text variant="kicker" tone="accent">
            {copy?.testMode ? copy.badge : "Escrow payments"}
          </Text>
          <Text variant="title">{PAYMENTS_COPY.title}</Text>
          <Text tone="secondary">{PAYMENTS_COPY.intro}</Text>
        </View>
        {copy?.testMode ? (
          <Card tone="warning">
            <Text variant="bodyStrong">{copy.lockTitle}</Text>
            <Text variant="small">{copy.lockBody}</Text>
          </Card>
        ) : null}
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {CLIENT_METRIC_LABELS.map(([key, label]) => (
            <Card key={key} style={{ flexBasis: "47%", flexGrow: 1, padding: 12, gap: 4 }}>
              <Text variant="kicker" tone="muted">
                {label}
              </Text>
              {data.totalsByCurrency.map(([currency, totals]) => (
                <Text key={currency} variant="heading">
                  {formatMoney(totals[key], currency)}
                </Text>
              ))}
            </Card>
          ))}
        </View>

        <SectionTitle kicker={PAYMENTS_COPY.actionKicker} title={PAYMENTS_COPY.actionTitle} />
        {actionable.length ? (
          actionable.map((milestone) => (
            <Card key={milestone.id}>
              <View style={{ flexDirection: "row", gap: 12 }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <StatusChip label={paymentStatusLabel(milestone.status)} tone={statusTone(milestone.status)} />
                  <Text variant="heading">{milestone.title}</Text>
                  <Text variant="small" tone="secondary">
                    {contractMap.get(milestone.contract_id)?.title || "GoWorkora contract"}
                  </Text>
                </View>
                <Text variant="bodyStrong">{formatMoney(milestone.amount_minor, milestone.currency)}</Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {milestonePaymentActions(milestone, roleFor(milestone.contract_id)).map((action) => (
                  <Button
                    key={action}
                    title={action === "fund" ? PAYMENTS_COPY.fund : action === "release" ? PAYMENTS_COPY.release : PAYMENTS_COPY.refund}
                    variant={action === "refund" ? "outline" : "primary"}
                    size="sm"
                    fullWidth={false}
                    loading={busy === `${milestone.id}:${action}`}
                    disabled={Boolean(busy)}
                    onPress={() => void act(action as PaymentAction, milestone.id)}
                  />
                ))}
                <Button title="Open contract" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.contract(milestone.contract_id), ANCHOR)} />
              </View>
            </Card>
          ))
        ) : (
          <Card>
            <Text variant="bodyStrong">{PAYMENTS_COPY.actionEmptyTitle}</Text>
            <Text variant="small" tone="secondary">
              {PAYMENTS_COPY.actionEmptyBody}
            </Text>
            <Button title="Go to contracts" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.contracts, ANCHOR)} />
          </Card>
        )}

        <SectionTitle kicker={PAYMENTS_COPY.recentKicker} title={PAYMENTS_COPY.recentTitle} />
        {recent.length ? (
          <Card style={{ padding: 0, gap: 0 }}>
            {recent.map((item) => (
              <View key={item.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">{transactionLabel(item.transaction_type)}</Text>
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {`${contractMap.get(item.contract_id ?? "")?.title || "GoWorkora contract"} · ${formatDate(item.created_at)}`}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text variant="bodyStrong">{formatMoney(item.amount_minor, item.currency || "USD")}</Text>
                  <StatusChip label={paymentStatusLabel(item.status)} tone={statusTone(item.status)} dot={false} />
                </View>
              </View>
            ))}
          </Card>
        ) : (
          <Card>
            <Text variant="bodyStrong">{PAYMENTS_COPY.recentEmptyTitle}</Text>
            <Text variant="small" tone="secondary">
              {PAYMENTS_COPY.recentEmptyBody}
            </Text>
          </Card>
        )}
      </Screen>
    </>
  );
}
