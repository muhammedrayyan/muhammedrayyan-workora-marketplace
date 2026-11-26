import * as Application from "expo-application";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";

import { useAuth } from "@/features/auth/AuthProvider";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useSignOut } from "@/features/auth/useSignOut";
import { profileReviewState } from "@/features/profile/review";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, CountBadge, ListRow, Screen, StatusChip, Text } from "@/ui";
import { formatCount } from "@/utils/format";
import { useMyAvatar } from "@/features/profile/useMyAvatar";

import { useWorkspace } from "./WorkspaceProvider";

/** "GoWorkora 0.1.0 (12)" — native version + build when available, else the JS config version. */
export function appVersionLabel(): string {
  const version = Application.nativeApplicationVersion || Constants.expoConfig?.version || "";
  const build = Application.nativeBuildVersion;
  return version ? `GoWorkora ${version}${build ? ` (${build})` : ""}` : "GoWorkora";
}

const LEGAL_LINKS: [string, string][] = [
  ["Terms of Service", "/terms"],
  ["Privacy Policy", "/privacy"],
  ["Cookie Policy", "/cookies"],
  ["Acceptable Use Policy", "/acceptable-use"],
  ["Fees", "/fees"],
  ["Refunds", "/refunds"],
  ["Trust and safety", "/trust-and-safety"],
  ["Accessibility", "/accessibility"],
];

/** Account hub: profile, notifications, GoSparks, settings, support, legal and sign out. */
export function MoreScreen() {
  const { user, profile } = useAuth();
  const avatarUrl = useMyAvatar(user?.id);
  const { role, unread, goSparks } = useWorkspace();
  const { signOut, signingOut } = useSignOut();
  const router = useRouter();
  const review = profileReviewState(profile);

  return (
    <Screen edges={["left", "right"]} padded={false}>
      <View style={{ padding: 20, flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Avatar name={profile?.full_name || user?.email} uri={avatarUrl} size={56} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="heading">{profile?.full_name || "Your account"}</Text>
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {user?.email}
          </Text>
          {review.badge ? <StatusChip label={review.badge} tone={review.status === "rejected" ? "danger" : "warning"} /> : null}
        </View>
      </View>

      <Group>
        <ListRow icon="person" title="Profile" subtitle="View and edit your profile" onPress={() => router.push("/profile")} />
        <ListRow
          icon="notifications"
          title="Notifications"
          trailing={<CountBadge count={unread.notifications} />}
          onPress={() => router.push("/notifications")}
        />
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
        ) : (
          <>
            <ListRow icon="contract" title="Contracts" subtitle="Milestones, funding and approvals" onPress={() => router.push(clientRoutes.contracts, ANCHOR)} />
            <ListRow icon="payments" title="Payments" subtitle="Funding, invoices and receipts" onPress={() => router.push(clientRoutes.payments, ANCHOR)} />
            <ListRow icon="company" title="Company" subtitle="Company profile and verification" onPress={() => router.push(clientRoutes.company, ANCHOR)} />
            <ListRow icon="talent" title="Team" subtitle="Members, roles and invitations" onPress={() => router.push(clientRoutes.team, ANCHOR)} />
          </>
        )}
        <ListRow icon="settings" title="Settings" subtitle="Account, security, notifications and privacy" onPress={() => router.push("/settings")} />
      </Group>

      <Group>
        <ListRow icon="help" title="Help & support" subtitle="Ask the GoWorkora team for help and track your requests" onPress={() => router.push("/support")} />
        <ListRow
          icon="warning"
          title="Report a problem"
          onPress={() => router.push({ pathname: "/support/new", params: { category: "technical", report: "1" } })}
        />
        <ListRow icon="info" title="Help Centre" onPress={() => void openWebsite("/help")} />
      </Group>

      <Group>
        {LEGAL_LINKS.map(([title, path]) => (
          <ListRow key={path} title={title} showChevron={false} onPress={() => void openWebsite(path)} />
        ))}
      </Group>

      <Group>
        <ListRow icon="signOut" title={signingOut ? "Signing out…" : "Sign out"} onPress={() => void signOut("local")} showChevron={false} />
        <ListRow icon="lock" title="Sign out of all devices" destructive onPress={() => void signOut("global")} showChevron={false} />
      </Group>
      <View style={{ alignItems: "center", gap: 2, marginBottom: 24 }}>
        <Text variant="small" tone="muted" align="center">
          {role === "client" ? "Client account" : "Freelancer account"}
        </Text>
        <Text variant="mono" tone="muted" align="center">
          {appVersionLabel()}
        </Text>
      </View>
    </Screen>
  );
}

function Group({ children }: { children: ReactNode }) {
  const { colors, radius } = useTheme();
  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: 16,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.panel,
        overflow: "hidden",
      }}
    >
      {children}
    </View>
  );
}
