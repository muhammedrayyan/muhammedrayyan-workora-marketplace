import { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";

import { Icon } from "./Icon";
import { Text } from "./Text";

export type SelectOption = { value: string; label: string };

/**
 * A form field that opens a bottom sheet of options (replaces the website's
 * <select>). Shows `placeholder` when nothing is chosen.
 */
export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose one",
  hint,
  error,
  disabled,
}: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string | null;
  error?: string | null;
  disabled?: boolean;
}) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current?.label ?? placeholder}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[
          styles.field,
          { backgroundColor: colors.panel, borderColor: error ? colors.danger : colors.lineStrong, borderRadius: radius.sm, opacity: disabled ? 0.5 : 1 },
        ]}
      >
        <Text style={{ flex: 1 }} tone={current ? "default" : "muted"} numberOfLines={1}>
          {current?.label ?? placeholder}
        </Text>
        <Icon name="chevronRight" size={16} color={colors.text3} />
      </Pressable>
      {error ? (
        <Text variant="small" tone="danger">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="muted">
          {hint}
        </Text>
      ) : null}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <Pressable accessibilityLabel="Close" style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={() => setOpen(false)} />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            { backgroundColor: colors.bgElev, borderColor: colors.line, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingBottom: insets.bottom + 12 },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: colors.lineStrong }]} />
          <Text variant="heading" accessibilityRole="header" style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
            {label}
          </Text>
          <FlatList
            data={options as SelectOption[]}
            keyExtractor={(item) => item.value || "__empty"}
            renderItem={({ item }) => {
              const selected = item.value === value;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [styles.option, { backgroundColor: pressed ? colors.panelHover : "transparent", borderBottomColor: colors.line }]}
                >
                  <Text style={{ flex: 1 }} variant={selected ? "bodyStrong" : "body"}>
                    {item.label}
                  </Text>
                  {selected ? <Icon name="check" size={18} color={colors.accent} /> : null}
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </View>
  );
}

/** Toggleable pill for multi-select lists (skills, hiring categories). */
export function ChoiceChip({ label, selected, onPress, disabled }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean }) {
  const { colors, radius, fonts } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.chip,
        {
          borderRadius: radius.pill,
          backgroundColor: selected ? colors.accentSoft : colors.panel,
          borderColor: selected ? colors.accent : colors.line,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      {selected ? <Icon name="check" size={14} color={colors.accent} /> : null}
      <Text style={{ fontFamily: selected ? fonts.semibold : fonts.medium, fontSize: 14, color: selected ? colors.accent : colors.text }}>{label}</Text>
    </Pressable>
  );
}

/** Checkbox with a label (agreements, "I currently work here"). */
export function CheckRow({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={styles.check}
    >
      <View
        style={[
          styles.box,
          { borderRadius: radius.sm / 2, borderColor: checked ? colors.accent : colors.lineStrong, backgroundColor: checked ? colors.accent : "transparent" },
        ]}
      >
        {checked ? <Icon name="check" size={14} color={colors.accentInk} /> : null}
      </View>
      <Text style={{ flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

/** Thin horizontal meter (profile strength, onboarding progress). */
export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const { colors, radius } = useTheme();
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: value }}
      style={{ height: 6, borderRadius: radius.pill, backgroundColor: colors.panel2, overflow: "hidden" }}
    >
      <View style={{ width: `${value}%`, height: "100%", backgroundColor: colors.accent, borderRadius: radius.pill }} />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 50, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 8 },
  backdrop: { flex: 1 },
  sheet: { maxHeight: "75%", paddingTop: 10, borderWidth: 1 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 10 },
  option: { minHeight: 50, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  check: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  box: { width: 22, height: 22, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
});
