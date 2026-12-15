import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, TextInput, View } from "react-native";

import { errorMessage } from "@/api/errors";
import { useAuth } from "@/features/auth/AuthProvider";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, CountBadge, EmptyState, ErrorState, Icon, Screen, SegmentedTabs, SkeletonCard, StatusChip, Text, useToast } from "@/ui";
import { formatRelative } from "@/utils/format";

import { useConversationFavorites, useConversations, useMessagingRealtime, useToggleFavorite } from "./hooks";
import { filterConversations, type ConversationSummary, type InboxFilter } from "./workflow";

/** Messages tab for both roles (web: the conversation sidebar in features/messaging/experience.js). */
export function InboxScreen() {
  const { user } = useAuth();
  const { role, unread } = useWorkspace();
  const userId = user?.id ?? "";
  const router = useRouter();
  const toast = useToast();
  const { colors, radius, type } = useTheme();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const { conversation: requested } = useLocalSearchParams<{ conversation?: string }>();

  // Other screens open a thread with /<role>/messages?conversation=<id>: show
  // the inbox underneath, open the thread on top, then clear the parameter so
  // returning to the tab does not reopen it.
  useEffect(() => {
    const id = typeof requested === "string" ? requested.trim() : "";
    if (!id || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return;
    router.setParams({ conversation: undefined });
    router.push({ pathname: "/messages/[id]", params: { id } });
  }, [requested, router]);

  const conversations = useConversations(userId);
  const favorites = useConversationFavorites(userId);
  const toggleFavorite = useToggleFavorite(userId);
  useMessagingRealtime(userId);

  const favoriteIds = useMemo(() => favorites.data ?? new Set<string>(), [favorites.data]);
  const rows = useMemo(() => filterConversations(conversations.data, { query, filter, favoriteIds }), [conversations.data, query, filter, favoriteIds]);

  async function refresh() {
    setRefreshing(true);
    await Promise.all([conversations.refetch(), favorites.refetch()]);
    setRefreshing(false);
  }

  function onToggleFavorite(item: ConversationSummary) {
    const favorite = !favoriteIds.has(item.conversation_id);
    toggleFavorite.mutate(
      { conversationId: item.conversation_id, favorite },
      { onError: (error) => toast.show(errorMessage(error, "That conversation could not be updated."), "error") },
    );
  }

  if (conversations.isPending) {
    return (
      <Screen edges={["left", "right"]}>
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </Screen>
    );
  }
  if (conversations.isError) {
    return (
      <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
        <ErrorState title="Messages unavailable" message={errorMessage(conversations.error)} onRetry={() => void conversations.refetch()} />
      </Screen>
    );
  }

  const all = conversations.data ?? [];
  if (!all.length) {
    return (
      <Screen edges={["left", "right"]} refreshing={refreshing} onRefresh={() => void refresh()} contentStyle={{ justifyContent: "center" }}>
        <EmptyState
          icon="messages"
          title="No conversations yet"
          body="Messages become available after an invitation, proposal, or contract creates a valid relationship."
          actionTitle={role === "client" ? "Find talent" : "Browse tasks"}
          onAction={() => router.navigate(role === "client" ? "/client/talent" : "/freelancer/find-work")}
        />
      </Screen>
    );
  }

  return (
    <Screen edges={["left", "right"]} scroll={false} padded={false}>
      <View style={styles.controls}>
        <View style={[styles.search, { backgroundColor: colors.panel, borderColor: colors.lineStrong, borderRadius: radius.pill }]}>
          <Icon name="search" size={18} color={colors.text3} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search conversations"
            placeholderTextColor={colors.text3}
            selectionColor={colors.accent}
            accessibilityLabel="Search conversations"
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={[type.body, styles.searchInput, { color: colors.text }]}
          />
        </View>
        <SegmentedTabs<InboxFilter>
          value={filter}
          onChange={setFilter}
          segments={[
            { value: "all", label: "All" },
            { value: "unread", label: "Unread", count: unread.messages },
            { value: "favorites", label: "Favorites" },
          ]}
        />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.conversation_id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} colors={[colors.accent]} />}
        contentContainerStyle={rows.length ? { paddingBottom: 24 } : { flexGrow: 1, justifyContent: "center" }}
        ListEmptyComponent={
          <EmptyState
            icon="search"
            title="No matching messages"
            body="Try a different search or show all conversations."
            actionTitle="Clear filters"
            onAction={() => {
              setFilter("all");
              setQuery("");
            }}
          />
        }
        renderItem={({ item }) => (
          <ConversationRow
            item={item}
            favorite={favoriteIds.has(item.conversation_id)}
            onPress={() => router.push(`/messages/${item.conversation_id}`)}
            onToggleFavorite={() => onToggleFavorite(item)}
          />
        )}
      />
    </Screen>
  );
}

function ConversationRow({
  item,
  favorite,
  onPress,
  onToggleFavorite,
}: {
  item: ConversationSummary;
  favorite: boolean;
  onPress: () => void;
  onToggleFavorite: () => void;
}) {
  const { colors, fonts } = useTheme();
  const unread = Number(item.unread_count || 0);
  const name = item.other_display_name || "GoWorkora member";
  return (
    <View style={[styles.row, { borderBottomColor: colors.line, backgroundColor: unread ? colors.panel : "transparent" }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open conversation with ${name}${unread ? `, ${unread} unread message${unread === 1 ? "" : "s"}` : ""}`}
        onPress={onPress}
        style={({ pressed }) => [styles.rowLink, pressed ? { opacity: 0.75 } : null]}
      >
        <Avatar name={name} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.rowTop}>
            <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1, fontFamily: unread ? fonts.semibold : fonts.medium }}>
              {name}
            </Text>
            <Text variant="small" tone={unread ? "accent" : "muted"}>
              {item.last_message_created_at ? formatRelative(item.last_message_created_at) : ""}
            </Text>
          </View>
          <Text variant="label" numberOfLines={1}>
            {item.subject || "GoWorkora conversation"}
          </Text>
          <View style={styles.rowTop}>
            <Text variant="small" tone={unread ? "secondary" : "muted"} numberOfLines={2} style={{ flex: 1 }}>
              {item.last_message_body || "Start the conversation"}
            </Text>
            <CountBadge count={unread} />
          </View>
          {item.muted ? <StatusChip label="Muted" dot={false} /> : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: favorite }}
        accessibilityLabel={favorite ? "Remove from favorites" : "Add to favorites"}
        onPress={onToggleFavorite}
        hitSlop={10}
        style={styles.star}
      >
        <Icon name={favorite ? "starFilled" : "star"} size={20} color={favorite ? colors.accent : colors.text3} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { padding: 16, gap: 12 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, paddingHorizontal: 14, minHeight: 44 },
  searchInput: { flex: 1, paddingVertical: 8 },
  row: { flexDirection: "row", alignItems: "flex-start", borderBottomWidth: StyleSheet.hairlineWidth, paddingRight: 8 },
  rowLink: { flex: 1, flexDirection: "row", gap: 12, paddingVertical: 14, paddingLeft: 16, paddingRight: 4 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  star: { width: 40, height: 44, alignItems: "center", justifyContent: "center", marginTop: 8 },
});
