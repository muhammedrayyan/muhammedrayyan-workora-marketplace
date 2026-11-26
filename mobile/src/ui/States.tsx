import { useEffect, useState } from "react";
import { ActivityIndicator, Animated, StyleSheet, View, type DimensionValue } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export function EmptyState({
  title,
  body,
  icon = "info",
  actionTitle,
  onAction,
}: {
  title: string;
  body?: string;
  icon?: IconName;
  actionTitle?: string;
  onAction?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.center}>
      <View style={[styles.iconWrap, { backgroundColor: colors.panel2 }]}>
        <Icon name={icon} size={26} color={colors.text2} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      {body ? (
        <Text tone="secondary" align="center">
          {body}
        </Text>
      ) : null}
      {actionTitle && onAction ? <Button title={actionTitle} onPress={onAction} variant="outline" fullWidth={false} style={{ alignSelf: "center" }} /> : null}
    </View>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.center} accessibilityRole="alert">
      <View style={[styles.iconWrap, { backgroundColor: colors.dangerSoft }]}>
        <Icon name="error" size={26} color={colors.danger} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      <Text tone="secondary" align="center">
        {message}
      </Text>
      {onRetry ? <Button title="Try again" icon="refresh" onPress={onRetry} variant="outline" fullWidth={false} style={{ alignSelf: "center" }} /> : null}
    </View>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.center} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator color={colors.accent} />
      <Text tone="muted" variant="small">
        {label}
      </Text>
    </View>
  );
}

/** Pulsing placeholder block for skeleton layouts. */
export function Skeleton({ width = "100%", height = 14, radius = 8 }: { width?: DimensionValue; height?: number; radius?: number }) {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.5));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={{ width, height, borderRadius: radius, backgroundColor: colors.panel2, opacity }} />;
}

/** A card-shaped skeleton: a title line and two body lines. */
export function SkeletonCard() {
  const { colors, radius } = useTheme();
  return (
    <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 16, gap: 10, backgroundColor: colors.panel }}>
      <Skeleton width="55%" height={16} />
      <Skeleton />
      <Skeleton width="80%" />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", gap: 12, paddingVertical: 40, paddingHorizontal: 24 },
  iconWrap: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
});
