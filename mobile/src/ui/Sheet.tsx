import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, View, type KeyboardEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";

import { Icon } from "./Icon";
import { KeyboardSafeView } from "./KeyboardSafeView";
import { Text } from "./Text";
import { useFocusedInputVisible } from "./useFocusedInputVisible";

/** Bottom gesture/navigation bar height to keep clear when an Android modal reports no inset. */
const ANDROID_MIN_BOTTOM_INSET = 28;

/**
 * Bottom sheet for forms, pickers and previews (report, re-verify, attach,
 * offer…). Same surface as ConfirmSheet. The footer (usually the submit
 * button) stays pinned above the keyboard, the body scrolls, and the focused
 * field is scrolled into view.
 */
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
  const keyboard = useKeyboardHeight(visible);
  const { ref: scrollRef, onScroll, scrollEventThrottle } = useFocusedInputVisible(48);
  const bottomInset = Math.max(insets.bottom, Platform.OS === "android" ? ANDROID_MIN_BOTTOM_INSET : 0);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {/* Pads by exactly the part of the window the keyboard covers (0 if the modal window already resized). */}
      <KeyboardSafeView>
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
              paddingBottom: keyboard ? 12 : bottomInset + 16,
              maxHeight: keyboard ? "96%" : "88%",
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
              <Text variant="title" accessibilityRole="header" numberOfLines={2}>
                {title}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10} style={styles.close}>
              <Icon name="close" size={20} color={colors.text2} />
            </Pressable>
          </View>
          <ScrollView
            ref={scrollRef}
            onScroll={onScroll}
            scrollEventThrottle={scrollEventThrottle}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.body}
            style={styles.scroll}
          >
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

/** Keyboard height while `active` (modal windows cover the whole screen, so the overlap is the full height). */
function useKeyboardHeight(active: boolean): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!active) return;
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event: KeyboardEvent) => setHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
      setHeight(0);
    };
  }, [active]);
  return active ? height : 0;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { paddingTop: 10, borderWidth: 1 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 20, paddingBottom: 8 },
  close: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, paddingBottom: 12, gap: 14 },
  footer: { paddingHorizontal: 20, paddingTop: 8, gap: 8 },
});
