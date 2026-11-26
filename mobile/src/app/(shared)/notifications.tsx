import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";

import { errorMessage } from "@/api/errors";
import {
  getUnreadCounts,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATION_PAGE_SIZE,
  notificationCategory,
  notificationDisplayText,
  notificationFilterSegments,
  notificationMatches,
  type NotificationFilter,
  type NotificationRow,
} from "@/api/notifications";
import { queryKeys } from "@/api/queryKeys";
import { useAuth } from "@/features/auth/AuthProvider";
import { notificationRoute } from "@/features/notifications/route";
import { announceUnreadChange, onNotificationReceived } from "@/features/workspace/useUnreadCounts";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, EmptyState, ErrorState, Icon, Screen, SkeletonCard, Text, TextField, useToast, type IconName } from "@/ui";
import { formatRelative } from "@/utils/format";
import { usePullRefresh } from "@/lib/usePullRefresh";

type Pages = InfiniteData<NotificationRow[], number>;

/** web: notificationIcon() kinds, on the app's icon set. */
function notificationIcon(type: string): IconName {
  const value = type.toLowerCase();
  if (value.includes("message")) return "messages";
  if (value.includes("interview") || value.includes("offer")) return "notifications";
  if (value.includes("invitation")) return "talent";
  if (value.includes("proposal") || value.includes("application")) return "proposals";
  if (value.includes("job") || value.includes("opportunit")) return "work";
  if (value.includes("contract")) return "document";
  if (value.includes("milestone") || value.includes("work_") || value.includes("revision")) return "checkAll";
  if (/payment|payout|release|refund|fund/.test(value)) return "wallet";
  if (value.includes("review")) return "star";
  if (value.includes("dispute")) return "shield";
  if (value.includes("credit") || value.includes("gospark")) return "sparks";
  if (value.includes("support")) return "help";
  if (/profile|verification|account/.test(value)) return "person";
  return "info";
}

/** Notifications list (web: #notifications in features/messaging/experience.js). */
export default function NotificationsScreen() {
  const { user, profile } = useAuth();
  const userId = user?.id ?? "";
  const role = profile?.role === "client" ? "client" : "freelancer";
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { colors, radius, fonts } = useTheme();
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [query, setQuery] = useState("");
  const [markingAll, setMarkingAll] = useState(false);
  const listKey = queryKeys.notifications(userId);

  const list = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam }) => listNotifications(userId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _all, lastPage) => (last.length === NOTIFICATION_PAGE_SIZE ? lastPage + 1 : undefined),
    enabled: Boolean(userId),
    staleTime: 10_000,
  });
  const unread = useQuery({ queryKey: queryKeys.unreadCounts(userId), queryFn: getUnreadCounts, enabled: Boolean(userId), staleTime: 5_000 });
  const pull = usePullRefresh(() => Promise.all([list.refetch(), unread.refetch()]));

  // Realtime: new rows arrive through the unread-badge channel.
  useEffect(() => onNotificationReceived(() => void queryClient.invalidateQueries({ queryKey: listKey })), [queryClient, listKey]);
  // Coming back to the screen (e.g. from a conversation) picks up read changes made elsewhere.
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: listKey });
    }, [queryClient, listKey]),
  );

  const items = useMemo(() => (list.data?.pages ?? []).flat(), [list.data]);
  const unreadCount = unread.data?.notifications ?? items.filter((item) => !item.read_at).length;
  const visible = items.filter((item) => notificationMatches(item, filter, query));
  const segments = notificationFilterSegments(items, unreadCount);

  function markLocallyRead(ids: Set<string> | "all") {
    const now = new Date().toISOString();
    queryClient.setQueryData<Pages>(listKey, (data) =>
      data
        ? { ...data, pages: data.pages.map((page) => page.map((item) => (ids === "all" || ids.has(item.id) ? { ...item, read_at: item.read_at || now } : item))) }
        : data,
    );
  }

  async function open(item: NotificationRow) {
    if (!item.read_at) {
      try {
        await markNotificationRead(item.id);
        markLocallyRead(new Set([item.id]));
        announceUnreadChange();
      } catch (cause) {
        toast.show(errorMessage(cause), "error");
      }
    }
    const target = notificationRoute(item, role);
    if (target.kind === "native") router.push(target.href as never, { withAnchor: true });
    else if (target.kind === "website") void openWebsite(target.path);
  }

  async function markAll() {
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      markLocallyRead("all");
      announceUnreadChange();
      toast.show("All notifications marked as read.");
    } catch (cause) {
      toast.show(errorMessage(cause), "error");
    } finally {
      setMarkingAll(false);
    }
  }

  const header = (
    <View style={styles.header}>
      <Text tone="secondary">Messages, opportunities, contracts, and account activity—organized around what needs your attention.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} accessibilityRole="tablist">
        {segments.map((segment) => {
          const selected = segment.value === filter;
          return (
            <Pressable
              key={segment.value}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setFilter(segment.value)}
              style={[
                styles.chip,
                { borderRadius: radius.pill, backgroundColor: selected ? colors.accentSoft : colors.panel, borderColor: selected ? colors.accent : colors.line },
              ]}
            >
              <Text style={{ fontFamily: selected ? fonts.semibold : fonts.medium, fontSize: 13, color: selected ? colors.accent : colors.text2 }}>
                {segment.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <TextField
        label="Search notifications"
        value={query}
        onChangeText={setQuery}
        placeholder="Search notifications"
        returnKeyType="search"
        autoCorrect={false}
      />
      <Button
        title="Mark all as read"
        icon="checkAll"
        variant="outline"
        size="sm"
        fullWidth={false}
        loading={markingAll}
        disabled={!unreadCount}
        onPress={() => void markAll()}
      />
    </View>
  );

  let body: React.ReactNode;
  if (list.isPending) {
    body = (
      <View style={{ padding: 16, gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </View>
    );
  } else if (list.isError) {
    body = <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  } else {
    body = (
      <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        ListEmptyComponent={
          <EmptyState
            icon="checkAll"
            title={items.length ? "No notifications match" : "You’re all caught up"}
            body={items.length ? "Try another filter or search term." : "New marketplace activity will appear here."}
          />
        }
        ListFooterComponent={list.isFetchingNextPage ? <SkeletonCard /> : undefined}
        renderItem={({ item }) => {
          const isUnread = !item.read_at;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${isUnread ? "Unread. " : ""}${notificationDisplayText(item.title)}. ${notificationDisplayText(item.body)}`}
              onPress={() => void open(item)}
              style={({ pressed }) => [
                styles.card,
                {
                  borderRadius: radius.md,
                  backgroundColor: pressed ? colors.panelHover : isUnread ? colors.accentSoft : colors.panel,
                  borderColor: isUnread ? colors.accent : colors.line,
                },
              ]}
            >
              <View style={[styles.icon, { backgroundColor: colors.panel2 }]}>
                <Icon name={notificationIcon(item.notification_type || "")} size={18} color={isUnread ? colors.accent : colors.text2} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={styles.row}>
                  <Text variant="kicker" tone="muted" style={{ flex: 1 }} numberOfLines={1}>
                    {notificationCategory(item.notification_type)}
                  </Text>
                  <Text variant="small" tone="muted">
                    {formatRelative(item.created_at)}
                  </Text>
                </View>
                <Text variant="bodyStrong">{notificationDisplayText(item.title)}</Text>
                {item.body ? (
                  <Text variant="small" tone="secondary">
                    {notificationDisplayText(item.body)}
                  </Text>
                ) : null}
              </View>
              {isUnread ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : null}
            </Pressable>
          );
        }}
      />
    );
  }

  return (
    <Screen scroll={false} padded={false} edges={["left", "right", "bottom"]}>
      <Stack.Screen options={{ title: "Notifications" }} />
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { padding: 16, gap: 12 },
  filters: { gap: 8, paddingVertical: 2 },
  chip: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  card: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 14, marginHorizontal: 16, marginBottom: 10, borderWidth: 1 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
});
