import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";

import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * Screen header used by tab and stack screens (render via the navigator's
 * `header` option or at the top of a Screen). Handles the top safe area.
 */
export function Header({
  title,
  kicker,
  onBack,
  right,
  safeTop = true,
}: {
  title: string;
  kicker?: string;
  onBack?: () => void;
  right?: ReactNode;
  safeTop?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: (safeTop ? insets.top : 0) + 10, backgroundColor: colors.bgElev, borderBottomColor: colors.line },
      ]}
    >
      {onBack ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={10} style={styles.back}>
          <Icon name="back" size={20} />
        </Pressable>
      ) : null}
      <View style={styles.titles}>
        {kicker ? (
          <Text variant="kicker" tone="accent">
            {kicker}
          </Text>
        ) : null}
        <Text variant="title" accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  back: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  titles: { flex: 1, gap: 2 },
  right: { flexDirection: "row", alignItems: "center", gap: 10 },
});
