import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, RefreshControl, ScrollView, View } from "react-native";

import { loadEarningsOverview, loadTransactions, TRANSACTION_PAGE_SIZE } from "@/api/earnings";
import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Card, EmptyState, ErrorState, ListRow, LoadingState, Screen, SkeletonCard, StatusChip, Text } from "@/ui";
import { formatCount, formatDate, formatMoney } from "@/utils/format";

import { formatWorkDuration } from "../contracts";
import {
  humanStatus,
  NO_FINANCIAL_ACTIVITY,
  statementEligible,
  TRANSACTION_TYPES,
  transactionAmountNote,
  transactionDisplayMinor,
  transactionLabel,
  type TransactionRow,
} from "../money";
import { Fact, FactGrid, FilterChip, SectionHeader, statusTone } from "../ui";

/** Earnings overview (web freelancer reportsOverview). Read-only. */
export function EarningsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors, radius } = useTheme();
  const query = useQuery({ queryKey: queryKeys.earningsOverview(userId), queryFn: () => loadEarningsOverview(userId), enabled: Boolean(userId) });
  const header = <TabStackHeader title="Earnings" kicker="Freelancer reports" onBack={() => router.back()} />;

  if (query.isPending)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Loading your earnings…" />
      </Screen>
    );
  if (query.isError)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <ErrorState title="Reports unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </Screen>
    );
  const { summary, activeContracts, weeklyMinutes } = query.data;
  return (
    <Screen edges={["left", "right"]} header={header} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <Text tone="secondary">Know where your work and earnings stand.</Text>
      {summary.length ? (
        summary.map((row) => (
          <Card key={row.currency}>
            <Text variant="kicker" tone="muted">
              {row.currency}
            </Text>
            <Text variant="display" tone="accent">
              {formatMoney(row.released_minor, row.currency)}
            </Text>
            <Text tone="secondary">Released to you</Text>
            <FactGrid>
              <Fact label="On the way" value={formatMoney(row.pending_minor, row.currency)} />
              <Fact label="Platform fees" value={formatMoney(row.fee_minor, row.currency)} />
              <Fact label="Transactions" value={formatCount(row.transaction_count)} />
            </FactGrid>
          </Card>
        ))
      ) : (
        <Card>
          <Text variant="kicker" tone="muted">
            Financial reports
          </Text>
          <Text variant="heading">{NO_FINANCIAL_ACTIVITY.title}</Text>
          <Text tone="secondary">{NO_FINANCIAL_ACTIVITY.body}</Text>
        </Card>
      )}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Card style={{ flex: 1 }}>
          <Text variant="kicker" tone="muted">
            Work activity
          </Text>
          <Text variant="heading">{weeklyMinutes === null ? "Unavailable" : formatWorkDuration(weeklyMinutes)}</Text>
          <Text variant="small" tone="muted">
            recorded in the last 7 days
          </Text>
        </Card>
        <Card style={{ flex: 1 }} onPress={() => router.push("/freelancer/contracts")}>
          <Text variant="kicker" tone="muted">
            Contracts
          </Text>
          <Text variant="heading">{`${activeContracts} active`}</Text>
          <Text variant="small" tone="muted">
            Open contracts
          </Text>
        </Card>
      </View>
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow
          icon="history"
          title="Transaction history"
          subtitle="Every funding, release and refund."
          onPress={() => router.push("/freelancer/earnings/transactions")}
        />
        <ListRow
          icon="receipt"
          title="Receipts & statements"
          subtitle="A statement for each payment released to you."
          onPress={() => router.push({ pathname: "/freelancer/earnings/transactions", params: { view: "statements" } })}
        />
      </View>
    </Screen>
  );
}

type View_ = "all" | "statements" | (typeof TRANSACTION_TYPES)[number];

/** Transaction history and released-payment statements (web transactionsPage / invoicesPage). Read-only. */
export function TransactionsScreen({ initialView = "all" }: { initialView?: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors } = useTheme();
  const [view, setView] = useState<View_>((["all", "statements", ...TRANSACTION_TYPES] as string[]).includes(initialView) ? (initialView as View_) : "all");
  const type = view === "statements" ? "release" : view === "all" ? "" : view;
  const query = useInfiniteQuery({
    queryKey: queryKeys.transactions(userId, view),
    queryFn: ({ pageParam }) => loadTransactions(userId, pageParam, type),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (pages.length * TRANSACTION_PAGE_SIZE < last.count ? pages.length : undefined),
    enabled: Boolean(userId),
  });
  const contracts = useQuery({ queryKey: queryKeys.earningsOverview(userId), queryFn: () => loadEarningsOverview(userId), enabled: Boolean(userId) });
  const titles = useMemo(() => new Map((contracts.data?.contracts ?? []).map((contract) => [contract.id, contract.title])), [contracts.data]);
  const rows = useMemo(() => {
    const all = (query.data?.pages ?? []).flatMap((page) => page.rows);
    return view === "statements" ? statementEligible(all) : all;
  }, [query.data, view]);
  const count = query.data?.pages[0]?.count ?? 0;

  let empty: React.ReactNode;
  if (query.isPending) empty = <View style={{ gap: 12 }}>{[0, 1].map((key) => <SkeletonCard key={key} />)}</View>;
  else if (query.isError) empty = <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  else if (view === "statements")
    empty = <EmptyState icon="receipt" title="No statements available" body="A statement becomes available as soon as a client releases a milestone payment to you." />;
  else empty = <EmptyState icon="history" title="No matching transactions" body="Try a wider date range or clear the filters." />;

  return (
    <Screen
      edges={["left", "right"]}
      scroll={false}
      padded={false}
      header={<TabStackHeader title={view === "statements" ? "Receipts & statements" : "Transaction history"} kicker="Freelancer reports" onBack={() => router.back()} />}
    >
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <FilterChip label="All types" selected={view === "all"} onPress={() => setView("all")} />
              {TRANSACTION_TYPES.map((value) => (
                <FilterChip key={value} label={transactionLabel(value)} selected={view === value} onPress={() => setView(value)} />
              ))}
              <FilterChip icon="receipt" label="Statements" selected={view === "statements"} onPress={() => setView("statements")} />
            </ScrollView>
            {view === "statements" ? (
              <Text variant="small" tone="muted">
                A statement for each payment released to you. Statements never include anyone’s contact, card or bank details.
              </Text>
            ) : query.data ? (
              <SectionHeader kicker="Payment history" title={`${count.toLocaleString()} transaction${count === 1 ? "" : "s"}`} />
            ) : null}
          </View>
        }
        ListEmptyComponent={<>{empty}</>}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.accent} colors={[colors.accent]} />}
        renderItem={({ item }) => <TransactionCard item={item} title={titles.get(item.contract_id ?? "") || "Contract unavailable"} statement={view === "statements"} />}
      />
    </Screen>
  );
}

function TransactionCard({ item, title, statement }: { item: TransactionRow; title: string; statement: boolean }) {
  return (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text variant="bodyStrong" style={{ flex: 1 }}>
          {statement ? title : transactionLabel(item.transaction_type)}
        </Text>
        <StatusChip label={humanStatus(item.status)} tone={statusTone(item.status)} />
      </View>
      {!statement ? (
        <Text variant="small" tone="secondary">
          {title}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 8 }}>
        <Text variant="small" tone="muted">
          {statement
            ? `${formatDate(item.processed_at || item.created_at)} · Reference ${(item.provider_reference || item.id).slice(0, 24)}`
            : formatDate(item.processed_at || item.created_at)}
        </Text>
        <View style={{ alignItems: "flex-end" }}>
          <Text variant="heading">{formatMoney(statement ? item.net_amount_minor : transactionDisplayMinor(item), item.currency)}</Text>
          {!statement ? (
            <Text variant="small" tone="muted">
              {transactionAmountNote(item)}
            </Text>
          ) : null}
        </View>
      </View>
    </Card>
  );
}
