import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, Text } from "@/ui";

/**
 * Bottom sheet for forms and pickers (decline reason, invite, report, offer,
 * option lists). Same surface as the shared ConfirmSheet.
 */
export function Sheet({
  visible,
  title,
  kicker,
  onClose,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  kicker?: string;
  onClose: () => void;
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
          <View style={styles.header}>
            <View style={styles.fill}>
              {kicker ? (
                <Text variant="kicker" tone="accent">
                  {kicker}
                </Text>
              ) : null}
              <Text variant="title" accessibilityRole="header">
                {title}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10} style={styles.close}>
              <Icon name="close" size={20} color={colors.text2} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body} style={styles.scroll}>
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { maxHeight: "88%", paddingTop: 10, borderWidth: 1 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 20, paddingBottom: 8 },
  close: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 20, paddingBottom: 12, gap: 14 },
  footer: { paddingHorizontal: 20, paddingTop: 8, gap: 8 },
});
