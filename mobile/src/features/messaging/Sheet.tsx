import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, Text } from "@/ui";

/** Bottom sheet used by the conversation screen (report, preview, details, attach). Same look as ConfirmSheet. */
export function Sheet({
  visible,
  onClose,
  title,
  kicker,
  children,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityLabel="Close" style={[styles.fill, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: colors.bgElev,
              borderColor: colors.line,
              borderTopLeftRadius: radius.lg,
              borderTopRightRadius: radius.lg,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: colors.lineStrong }]} />
          <View style={styles.titleRow}>
            <View style={{ flex: 1, gap: 2 }}>
              {kicker ? (
                <Text variant="kicker" tone="accent">
                  {kicker}
                </Text>
              ) : null}
              <Text variant="title" accessibilityRole="header" numberOfLines={2}>
                {title}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10} style={styles.close}>
              <Icon name="close" size={18} color={colors.text2} />
            </Pressable>
          </View>
          <ScrollView style={styles.body} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={{ gap: 8 }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { paddingHorizontal: 20, paddingTop: 10, gap: 12, borderWidth: 1, maxHeight: "88%" },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 4 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  close: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  body: { flexGrow: 0 },
});
