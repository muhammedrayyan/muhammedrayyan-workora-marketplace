import { useState, type ReactNode } from "react";
import { FlatList, Modal, Pressable, StyleSheet, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, Text } from "@/ui";

/** Grouped panel used by the settings and support screens (web: pages-account-panel). */
export function Panel({ title, kicker, children, padded = true }: { title?: string; kicker?: string; children: ReactNode; padded?: boolean }) {
  const { colors, radius } = useTheme();
  return (
    <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
      {title || kicker ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: padded ? 0 : 6, gap: 2 }}>
          {kicker ? (
            <Text variant="kicker" tone="accent">
              {kicker}
            </Text>
          ) : null}
          {title ? (
            <Text variant="heading" accessibilityRole="header">
              {title}
            </Text>
          ) : null}
        </View>
      ) : null}
      {padded ? <View style={{ padding: 16, gap: 12 }}>{children}</View> : children}
    </View>
  );
}

/** Inline status line (web: status(root, message, kind)). */
export function StatusNote({ message, tone = "info" }: { message: string; tone?: "info" | "success" | "error" }) {
  const { colors, radius } = useTheme();
  if (!message) return null;
  const palette = {
    info: { fg: colors.info, bg: colors.infoSoft, icon: "info" as const },
    success: { fg: colors.success, bg: colors.successSoft, icon: "success" as const },
    error: { fg: colors.danger, bg: colors.dangerSoft, icon: "error" as const },
  }[tone];
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : undefined}
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", gap: 8, alignItems: "flex-start", padding: 12, borderRadius: radius.sm, backgroundColor: palette.bg }}
    >
      <Icon name={palette.icon} size={18} color={palette.fg} />
      <Text variant="small" style={{ flex: 1, color: palette.fg }}>
        {message}
      </Text>
    </View>
  );
}

/** A labelled on/off choice (web: checkbox rows on the notification form). */
export function ToggleRow({
  title,
  description,
  value,
  onChange,
  disabled,
}: {
  title: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={title}
      accessibilityHint={description}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[styles.toggle, { borderBottomColor: colors.line }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        {description ? (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.accent, false: colors.lineStrong }}
        thumbColor={value ? colors.accentInk : colors.bgElev}
        ios_backgroundColor={colors.lineStrong}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

export type Choice = { value: string; label: string };

/** A select field: shows the chosen label and opens a bottom-sheet list. */
export function ChoiceField({
  label,
  value,
  choices,
  onChange,
  placeholder = "Choose…",
  disabled,
}: {
  label: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const { colors, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const selected = choices.find((choice) => choice.value === value);
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? placeholder}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[
          styles.field,
          { borderColor: colors.lineStrong, backgroundColor: colors.panel, borderRadius: radius.sm, opacity: disabled ? 0.5 : 1 },
        ]}
      >
        <Text style={{ flex: 1 }} tone={selected ? "default" : "muted"} numberOfLines={1}>
          {selected?.label ?? placeholder}
        </Text>
        <Icon name="chevronRight" size={16} color={colors.text3} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <Pressable accessibilityLabel="Close" style={{ flex: 1, backgroundColor: colors.overlay }} onPress={() => setOpen(false)} />
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: "70%",
            backgroundColor: colors.bgElev,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            borderColor: colors.line,
            borderWidth: 1,
            paddingBottom: insets.bottom + 8,
          }}
        >
          <View style={{ padding: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line }}>
            <Text variant="heading" accessibilityRole="header">
              {label}
            </Text>
          </View>
          <FlatList
            data={choices}
            keyExtractor={(item) => item.value || "__empty"}
            initialScrollIndex={Math.max(0, choices.findIndex((choice) => choice.value === value))}
            getItemLayout={(_, index) => ({ length: 52, offset: 52 * index, index })}
            renderItem={({ item }) => {
              const active = item.value === value;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    { borderBottomColor: colors.line, backgroundColor: pressed ? colors.panelHover : active ? colors.accentSoft : "transparent" },
                  ]}
                >
                  <Text style={{ flex: 1 }} tone={active ? "accent" : "default"} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {active ? <Icon name="check" size={18} color={colors.accent} /> : null}
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </View>
  );
}

/** Label/value rows (web: pages-account-details <dl>). */
export function DetailRows({ rows }: { rows: [string, string][] }) {
  const { colors } = useTheme();
  return (
    <View>
      {rows.map(([term, detail], index) => (
        <View
          key={term}
          style={[styles.detail, { borderTopColor: colors.line, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth }]}
        >
          <Text variant="small" tone="muted" style={{ flex: 1 }}>
            {term}
          </Text>
          <Text variant="label" style={{ flex: 1.4, textAlign: "right" }}>
            {detail}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  field: { minHeight: 50, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 8 },
  option: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  detail: { flexDirection: "row", gap: 12, paddingVertical: 10 },
});
