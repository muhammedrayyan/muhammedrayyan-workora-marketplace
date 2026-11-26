import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";

import { Button } from "./Button";
import { Text } from "./Text";

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for destructive actions (withdraw, decline, sign out everywhere). */
  destructive?: boolean;
};

/** Height of the Android gesture/navigation bar area to keep clear when the inset is unknown. */
const ANDROID_MIN_BOTTOM_INSET = 28;

type ConfirmApi = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmApi>(async () => false);

/**
 * Bottom-sheet replacement for the website's confirmDialog(). Usage:
 *   const confirm = useConfirm();
 *   if (await confirm({ title: "Withdraw proposal?", destructive: true })) { ... }
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmApi>((next) => {
    resolver.current?.(false);
    setOptions(next);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOptions(null);
  }, []);

  const api = useMemo(() => confirm, [confirm]);
  return (
    <ConfirmContext.Provider value={api}>
      {children}
      <ConfirmSheet options={options} onClose={close} />
    </ConfirmContext.Provider>
  );
}

export function ConfirmSheet({ options, onClose }: { options: ConfirmOptions | null; onClose: (confirmed: boolean) => void }) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={Boolean(options)} transparent animationType="slide" onRequestClose={() => onClose(false)} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel="Cancel" style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={() => onClose(false)} />
      <View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          {
            backgroundColor: colors.bgElev,
            borderColor: colors.line,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            // Some Android modal windows report a 0 bottom inset: keep at least the gesture-bar height clear.
            paddingBottom: Math.max(insets.bottom, Platform.OS === "android" ? ANDROID_MIN_BOTTOM_INSET : 0) + 20,
          },
        ]}
      >
        <View style={[styles.handle, { backgroundColor: colors.lineStrong }]} />
        <Text variant="title" accessibilityRole="header">
          {options?.title ?? ""}
        </Text>
        {options?.message ? <Text tone="secondary">{options.message}</Text> : null}
        <View style={styles.actions}>
          <Button
            title={options?.confirmLabel ?? "Confirm"}
            variant={options?.destructive ? "danger" : "primary"}
            onPress={() => onClose(true)}
          />
          <Button title={options?.cancelLabel ?? "Cancel"} variant="ghost" onPress={() => onClose(false)} />
        </View>
      </View>
    </Modal>
  );
}

export function useConfirm(): ConfirmApi {
  return useContext(ConfirmContext);
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { paddingHorizontal: 20, paddingTop: 10, gap: 12, borderWidth: 1 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  actions: { gap: 8, marginTop: 8 },
});
