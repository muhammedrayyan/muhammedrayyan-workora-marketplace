import { View } from "react-native";

import { badgeText } from "@/api/notifications";
import { useTheme } from "@/theme/ThemeProvider";

import { Text } from "./Text";

export type ChipTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

/** Status pill, e.g. "Profile approval pending", "Active", "Funded". */
export function StatusChip({ label, tone = "neutral", dot = true }: { label: string; tone?: ChipTone; dot?: boolean }) {
  const { colors, radius, fonts } = useTheme();
  const palette = {
    neutral: { fg: colors.text2, bg: colors.panel2 },
    accent: { fg: colors.accent, bg: colors.accentSoft },
    success: { fg: colors.success, bg: colors.successSoft },
    warning: { fg: colors.warning, bg: colors.warningSoft },
    danger: { fg: colors.danger, bg: colors.dangerSoft },
    info: { fg: colors.info, bg: colors.infoSoft },
  }[tone];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: palette.bg,
      }}
    >
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: palette.fg }} /> : null}
      <Text style={{ color: palette.fg, fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 }}>{label}</Text>
    </View>
  );
}

/** Small count bubble ("99+" max), for unread counts on icons and rows. */
export function CountBadge({ count }: { count: number }) {
  const { colors, fonts } = useTheme();
  if (!count) return null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        minWidth: 18,
        height: 18,
        paddingHorizontal: 5,
        borderRadius: 9,
        backgroundColor: colors.accent,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: colors.accentInk, fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14 }}>{badgeText(count)}</Text>
    </View>
  );
}
