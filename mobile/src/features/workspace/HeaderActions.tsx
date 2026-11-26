import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { badgeDescription } from "@/api/notifications";
import { useTheme } from "@/theme/ThemeProvider";
import { CountBadge, Icon, Text } from "@/ui";
import { formatCount } from "@/utils/format";

import { useWorkspace } from "./WorkspaceProvider";

/** Top-right header actions: GoSparks balance (freelancers) and the notifications bell. */
export function HeaderActions() {
  const { role, unread, goSparks } = useWorkspace();
  const { colors, radius, fonts } = useTheme();
  const router = useRouter();
  const moreRoute = role === "client" ? "/client/more" : "/freelancer/more";
  return (
    <View style={styles.row}>
      {role === "freelancer" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={goSparks === null ? "GoSparks balance unavailable" : `${formatCount(goSparks)} GoSparks available`}
          onPress={() => router.push("/freelancer/gosparks")}
          style={[styles.sparks, { backgroundColor: colors.accentSoft, borderRadius: radius.pill }]}
        >
          <Icon name="sparks" size={14} color={colors.accent} />
          <Text style={{ fontFamily: fonts.monoMedium, fontSize: 13, color: colors.accent }}>{goSparks === null ? "—" : formatCount(goSparks)}</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unread.notifications ? `Notifications, ${badgeDescription("notifications", unread.notifications)}` : "Notifications"}
        onPress={() => router.push("/notifications")}
        hitSlop={8}
        style={styles.bell}
      >
        <Icon name="notifications" size={22} color={colors.text2} />
        <View style={styles.bellBadge}>
          <CountBadge count={unread.notifications} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  sparks: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5 },
  bell: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  bellBadge: { position: "absolute", top: -4, right: -6 },
});
