import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";

export type ScreenProps = {
  children: ReactNode;
  /** Scroll the content (default). Use false for screens that host a FlatList. */
  scroll?: boolean;
  /** Pull-to-refresh: pass both to enable. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Safe-area edges to pad. Tab screens with a header usually want ["left", "right"]. */
  edges?: Edge[];
  padded?: boolean;
  keyboard?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  header?: ReactNode;
};

/** Base container for every screen: theme background, safe areas, optional scroll + pull-to-refresh. */
export function Screen({
  children,
  scroll = true,
  refreshing = false,
  onRefresh,
  edges = ["top", "left", "right", "bottom"],
  padded = true,
  keyboard = false,
  contentStyle,
  header,
}: ScreenProps) {
  const { colors } = useTheme();
  const padding = padded ? styles.padded : null;
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[padding, styles.grow, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      refreshControl={
        onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} /> : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.fill, padding, contentStyle]}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={[styles.fill, { backgroundColor: colors.bg }]}>
      {header}
      {keyboard ? (
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  padded: { padding: 20, gap: 16 },
});
