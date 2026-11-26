import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export function ListRow({
  title,
  subtitle,
  icon,
  leading,
  trailing,
  onPress,
  destructive,
  showChevron = Boolean(onPress),
}: {
  title: string;
  subtitle?: string | null;
  icon?: IconName;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  showChevron?: boolean;
}) {
  const { colors } = useTheme();
  const content = (
    <>
      {leading ?? (icon ? <Icon name={icon} size={20} color={destructive ? colors.danger : colors.text2} /> : null)}
      <View style={styles.text}>
        <Text variant="bodyStrong" tone={destructive ? "danger" : "default"} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
      {showChevron ? <Icon name="chevronRight" size={16} color={colors.text3} /> : null}
    </>
  );
  if (!onPress) return <View style={[styles.row, { borderBottomColor: colors.line }]}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.line, backgroundColor: pressed ? colors.panelHover : "transparent" }]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, gap: 2 },
});
