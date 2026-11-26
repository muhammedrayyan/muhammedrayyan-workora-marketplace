import { useRouter } from "expo-router";
import { View } from "react-native";

import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { profileReviewState } from "@/features/profile/review";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, CountBadge, ListRow, Screen, StatusChip, Text } from "@/ui";
import { formatCount } from "@/utils/format";

import { useWorkspace } from "./WorkspaceProvider";

/** Account hub: profile, notifications, GoSparks, settings and sign out. */
export function MoreScreen() {
  const { user, profile } = useAuth();
  const { role, unread, goSparks } = useWorkspace();
  const { signOut, signingOut } = useSignOut();
  const { colors, radius } = useTheme();
  const router = useRouter();
  const review = profileReviewState(profile);

  return (
    <Screen edges={["left", "right"]} padded={false}>
      <View style={{ padding: 20, flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Avatar name={profile?.full_name || user?.email} size={56} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="heading">{profile?.full_name || "Your account"}</Text>
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {user?.email}
          </Text>
          {review.badge ? <StatusChip label={review.badge} tone={review.status === "rejected" ? "danger" : "warning"} /> : null}
        </View>
      </View>

      <View style={{ marginHorizontal: 16, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow
          icon="notifications"
          title="Notifications"
          subtitle="Coming soon in the app"
          trailing={<CountBadge count={unread.notifications} />}
          onPress={() => void openWebsite("/app/notifications")}
        />
        <ListRow icon="person" title="Profile" subtitle="View and edit on the website for now" onPress={() => void openWebsite("/app/profile/edit")} />
        {role === "freelancer" ? (
          <>
            <ListRow
              icon="sparks"
              title="GoSparks"
              subtitle={goSparks === null ? "Balance unavailable" : `${formatCount(goSparks)} available`}
              // The wallet screen hides buying on iOS (canPurchaseDigitalCredits()).
              onPress={() => router.push("/freelancer/gosparks")}
            />
            <ListRow icon="contract" title="Contracts" subtitle="Milestones, deliverables and activity" onPress={() => router.push("/freelancer/contracts")} />
            <ListRow icon="mail" title="Invitations" subtitle="Jobs clients invited you to" onPress={() => router.push("/freelancer/invitations")} />
            <ListRow icon="payments" title="Earnings & transactions" subtitle="Released payments and statements" onPress={() => router.push("/freelancer/earnings")} />
          </>
        ) : null}
        <ListRow icon="settings" title="Settings" subtitle="Account, security and notifications" onPress={() => void openWebsite("/app/settings")} />
        <ListRow icon="info" title="Help Centre" onPress={() => void openWebsite("/help")} />
        <ListRow icon="mail" title="Contact support" onPress={() => void openWebsite("/app/support")} />
      </View>

      <View style={{ margin: 16, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow icon="signOut" title={signingOut ? "Signing out…" : "Sign out"} onPress={() => void signOut("local")} showChevron={false} />
        <ListRow icon="lock" title="Sign out of all devices" destructive onPress={() => void signOut("global")} showChevron={false} />
      </View>
      <Text variant="small" tone="muted" align="center" style={{ marginBottom: 24 }}>
        {role === "client" ? "Client account" : "Freelancer account"}
      </Text>
    </Screen>
  );
}
