import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, ScrollView, View } from "react-native";

import { listContracts, type ContractListItem } from "@/api/contracts";
import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Card, EmptyState, ErrorState, Screen, SkeletonCard, StatusChip, Text } from "@/ui";
import { formatDate } from "@/utils/format";

import { CONTRACT_STATUSES, contractValue, fundingLabel, statusLabel } from "../contracts";
import { FilterChip, statusTone, useFreelancerLiveUpdates } from "../ui";

/** Your contracts (web contracts renderList, freelancer view). */
export function ContractsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors } = useTheme();
  useFreelancerLiveUpdates(userId);
  const [filter, setFilter] = useState<string>("all");
  const query = useQuery({ queryKey: queryKeys.contractList(userId), queryFn: listContracts, enabled: Boolean(userId) });
  const rows = query.data ?? [];
  const visible = rows.filter((item) => filter === "all" || item.contract.status === filter);
  const active = rows.filter((item) => item.contract.status === "active").length;
  const attention = rows.filter((item) => ["pending_funding", "paused", "disputed"].includes(item.contract.status)).length;
  const completed = rows.filter((item) => item.contract.status === "completed").length;

  let empty: React.ReactNode;
  if (query.isPending) empty = <View style={{ gap: 12 }}>{[0, 1].map((key) => <SkeletonCard key={key} />)}</View>;
  else if (query.isError) empty = <ErrorState title="Contracts unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  else
    empty = (
      <EmptyState
        icon="contract"
        title={rows.length ? "No contracts match" : "No contracts yet"}
        body={rows.length ? "Try another status or search term." : "Accepted proposals will appear here."}
      />
    );

  return (
    <Screen edges={["left", "right"]} scroll={false} padded={false} header={<TabStackHeader title="Your contracts" kicker="Freelancer workspace" onBack={() => router.back()} />}>
      <FlatList
        data={visible}
        keyExtractor={(item) => item.contract.id}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <Text tone="secondary">Track milestones, submit your work and see when payment is released, with every step recorded.</Text>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Summary label="Active" value={active} note="Work in progress" />
              <Summary label="Needs attention" value={attention} note="Funding, pause or dispute" />
              <Summary label="Completed" value={completed} note="Finished contracts" />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <FilterChip label="All statuses" selected={filter === "all"} onPress={() => setFilter("all")} />
              {CONTRACT_STATUSES.map((status) => (
                <FilterChip key={status} label={statusLabel(status)} selected={filter === status} onPress={() => setFilter(status)} />
              ))}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={<>{empty}</>}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.accent} colors={[colors.accent]} />}
        renderItem={({ item }) => <ContractCard item={item} onPress={() => router.push({ pathname: "/freelancer/contracts/[id]", params: { id: item.contract.id } }, { withAnchor: true })} />}
      />
    </Screen>
  );
}

function Summary({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <Card style={{ flex: 1, padding: 12, gap: 2 }}>
      <Text variant="kicker" tone="muted" numberOfLines={2}>
        {label}
      </Text>
      <Text variant="title">{String(value)}</Text>
      <Text variant="small" tone="muted" numberOfLines={2}>
        {note}
      </Text>
    </Card>
  );
}

export function ContractCard({ item, onPress }: { item: ContractListItem; onPress: () => void }) {
  const { contract, summary, milestoneCount } = item;
  return (
    <Card onPress={onPress} accessibilityLabel={contract.title}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <StatusChip label={statusLabel(contract.status)} tone={statusTone(contract.status)} />
        </View>
        <Text variant="bodyStrong">{contractValue(contract)}</Text>
      </View>
      <Text variant="heading">{contract.title}</Text>
      <Text variant="small" tone="secondary">{`With ${summary.client_name || "GoWorkora participant"} · Updated ${formatDate(contract.updated_at)}`}</Text>
      <Text variant="small" tone="muted">
        {[
          `${milestoneCount} milestone${milestoneCount === 1 ? "" : "s"}`,
          contract.deadline_at ? `Due ${formatDate(contract.deadline_at)}` : "No end date",
          fundingLabel(contract.funding_status),
        ].join(" · ")}
      </Text>
    </Card>
  );
}
