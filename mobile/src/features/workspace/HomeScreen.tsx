import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";

import { useAuth } from "@/features/auth/AuthProvider";
import { ReviewBanner } from "@/features/profile/ReviewBanner";
import { Avatar, Card, CountBadge, Screen, StatusChip, Text } from "@/ui";
import { formatCount } from "@/utils/format";
import { useMyAvatar } from "@/features/profile/useMyAvatar";

import { useWorkspace } from "./WorkspaceProvider";

/** Dashboard shell. The dashboards phase fills in real cards (jobs, proposals, contracts). */
export function HomeScreen() {
  const { profile, refreshProfile } = useAuth();
  const { role, userId, unread, goSparks } = useWorkspace();
  const avatarUrl = useMyAvatar(userId);
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    await Promise.all([refreshProfile(), queryClient.invalidateQueries()]);
    setRefreshing(false);
  }

  const name = profile?.full_name?.trim() || "there";
  return (
    <Screen edges={["left", "right"]} refreshing={refreshing} onRefresh={() => void refresh()}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar name={profile?.full_name} uri={avatarUrl} size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title">Welcome, {name.split(" ")[0]}</Text>
          <Text tone="secondary" numberOfLines={1}>
            {role === "client" ? profile?.organization || "Client account" : profile?.headline || "Freelancer account"}
          </Text>
        </View>
        {profile?.is_demo ? <StatusChip label="Demo" tone="info" /> : null}
      </View>

      {profile?.is_demo ? (
        <Card tone="warning">
          <Text variant="small">
            You are viewing a GoWorkora demonstration account. Information and transactions in this account are fictional.
          </Text>
        </Card>
      ) : null}

      <ReviewBanner profile={profile} />

      <View style={{ flexDirection: "row", gap: 12 }}>
        <Card style={{ flex: 1 }}>
          <Text variant="kicker" tone="muted">
            Messages
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text variant="title">{formatCount(unread.messages)}</Text>
            <CountBadge count={unread.messages} />
          </View>
          <Text variant="small" tone="secondary">
            unread
          </Text>
        </Card>
        {role === "freelancer" ? (
          <Card style={{ flex: 1 }}>
            <Text variant="kicker" tone="muted">
              GoSparks
            </Text>
            <Text variant="title" tone="accent">
              {goSparks === null ? "—" : formatCount(goSparks)}
            </Text>
            <Text variant="small" tone="secondary">
              available
            </Text>
          </Card>
        ) : (
          <Card style={{ flex: 1 }}>
            <Text variant="kicker" tone="muted">
              Notifications
            </Text>
            <Text variant="title">{formatCount(unread.notifications)}</Text>
            <Text variant="small" tone="secondary">
              unread
            </Text>
          </Card>
        )}
      </View>

      <Card>
        <Text variant="heading">{role === "client" ? "Your hiring dashboard" : "Your work dashboard"}</Text>
        <Text tone="secondary">
          {role === "client"
            ? "Jobs, proposals to review and active contracts will appear here."
            : "Recommended jobs, your proposals and active contracts will appear here."}
        </Text>
      </Card>
    </Screen>
  );
}
