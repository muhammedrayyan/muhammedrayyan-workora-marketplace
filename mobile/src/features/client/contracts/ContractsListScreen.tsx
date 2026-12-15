import { useQuery } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { clientContractKeys, listContracts } from "@/api/clientContracts";
import { errorMessage } from "@/api/errors";
import { SelectField } from "@/features/client/components/fields";
import { statusTone } from "@/features/client/hooks";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Button, Card, EmptyState, ErrorState, Screen, SkeletonCard, StatusChip, Text, TextField } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";

import { CONTRACT_FILTER_STATUSES, FUNDING_LABELS, statusLabel, type ContractRow } from "./contractRules";

export const contractValue = (contract: Pick<ContractRow, "contract_type" | "hourly_rate_minor" | "total_value_minor" | "currency">) =>
  contract.contract_type === "hourly" ? `${formatMoney(contract.hourly_rate_minor, contract.currency)}/hr` : formatMoney(contract.total_value_minor, contract.currency);

/** Your contracts (web contracts renderList), client side. */
export function ContractsListScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const list = useQuery({ queryKey: clientContractKeys.list(userId), queryFn: listContracts });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const rows = useMemo(() => list.data ?? [], [list.data]);
  const visible = rows.filter(
    ({ contract, info }) => (filter === "all" || contract.status === filter) && (!query || `${contract.title} ${info.freelancer_name || ""}`.toLowerCase().includes(query.toLowerCase())),
  );
  const count = (statuses: string[]) => rows.filter(({ contract }) => statuses.includes(contract.status)).length;

  return (
    <>
      <Stack.Screen options={{ title: "Contracts" }} />
      <Screen edges={["left", "right", "bottom"]} refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
        <View style={{ gap: 4 }}>
          <Text variant="kicker" tone="accent">
            Client workspace
          </Text>
          <Text variant="title">Your contracts</Text>
          <Text tone="secondary">Fund milestones, review delivered work and release payment, with every step recorded.</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Metric label="Active" value={count(["active"])} note="Work in progress" />
          <Metric label="Needs attention" value={count(["pending_funding", "paused", "disputed"])} note="Funding, pause or dispute" />
          <Metric label="Completed" value={count(["completed"])} note="Finished contracts" />
        </View>
        <TextField label="Search contracts" value={query} onChangeText={setQuery} placeholder="Search contracts or freelancers" autoCorrect={false} />
        <SelectField
          label="Status"
          value={filter}
          onChange={setFilter}
          options={[{ value: "all", label: "All statuses" }, ...CONTRACT_FILTER_STATUSES.map((value) => ({ value, label: statusLabel(value) }))]}
        />
        {list.error ? (
          <ErrorState title="Contracts unavailable" message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
        ) : !list.data ? (
          <>
            <SkeletonCard />
            <SkeletonCard />
          </>
        ) : !visible.length ? (
          <EmptyState
            icon="contract"
            title={rows.length ? "No contracts match" : "No contracts yet"}
            body={rows.length ? "Try another status or search term." : "Accept an eligible proposal to create a contract atomically."}
            actionTitle={rows.length ? undefined : "Manage tasks"}
            onAction={rows.length ? undefined : () => router.navigate(clientRoutes.jobs)}
          />
        ) : (
          visible.map(({ contract, info, milestoneCount }) => (
            <Card key={contract.id} onPress={() => router.push(clientRoutes.contract(contract.id), ANCHOR)} accessibilityLabel={`${contract.title}, open workspace`}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <StatusChip label={statusLabel(contract.status)} tone={statusTone(contract.status)} />
                  <Text variant="heading">{contract.title}</Text>
                  <Text variant="small" tone="secondary">{`With ${info.freelancer_name || "GoWorkora participant"} · Updated ${formatDate(contract.updated_at)}`}</Text>
                </View>
                <Text variant="bodyStrong">{contractValue(contract)}</Text>
              </View>
              <Text variant="small" tone="muted">
                {[
                  `${milestoneCount} milestone${milestoneCount === 1 ? "" : "s"}`,
                  contract.deadline_at ? `Due ${formatDate(contract.deadline_at)}` : "No end date",
                  FUNDING_LABELS[contract.funding_status ?? ""] || statusLabel(contract.funding_status),
                ].join(" · ")}
              </Text>
            </Card>
          ))
        )}
        <Button title="Payments" icon="payments" variant="outline" onPress={() => router.push(clientRoutes.payments, ANCHOR)} />
      </Screen>
    </>
  );
}

function Metric({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <Card style={{ flex: 1, padding: 12, gap: 4 }}>
      <Text variant="kicker" tone="muted" numberOfLines={1}>
        {label}
      </Text>
      <Text variant="title">{String(value)}</Text>
      <Text variant="small" tone="muted" numberOfLines={2}>
        {note}
      </Text>
    </Card>
  );
}
