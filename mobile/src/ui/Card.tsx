import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

export function Card({
  children,
  onPress,
  tone = "panel",
  style,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress?: () => void;
  tone?: "panel" | "accent" | "danger" | "warning";
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { colors, radius } = useTheme();
  const surface = {
    panel: { backgroundColor: colors.panel, borderColor: colors.line },
    accent: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    danger: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
    warning: { backgroundColor: colors.warningSoft, borderColor: colors.warning },
  }[tone];
  const base = [{ borderWidth: 1, borderRadius: radius.md, padding: 16, gap: 10 }, surface, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [...base, pressed ? { backgroundColor: colors.panelHover } : null]}
    >
      {children}
    </Pressable>
  );
}
