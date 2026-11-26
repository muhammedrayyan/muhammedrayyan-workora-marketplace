import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Switch, View } from "react-native";

import { localDateTimeToDate, toLocalDateTimeInput } from "@/features/client/jobs/jobRules";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, Icon, ListRow, Text, type IconName } from "@/ui";
import { formatDateTime } from "@/utils/format";

import { Sheet } from "./Sheet";

export type Option = { value: string; label: string; hint?: string; disabled?: boolean };

/** A labelled field that opens a bottom-sheet list of options (replaces a web <select>). */
export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose…",
  disabled,
  hint,
  error,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  hint?: string | null;
  error?: string | null;
}) {
  const { colors, radius, type } = useTheme();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <View style={styles.field}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? placeholder}`}
        accessibilityState={{ disabled: Boolean(disabled) }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.select,
          {
            borderRadius: radius.sm,
            borderColor: error ? colors.danger : colors.lineStrong,
            backgroundColor: pressed ? colors.panelHover : colors.panel,
            opacity: disabled ? 0.55 : 1,
          },
        ]}
      >
        <Text style={[type.body, styles.flex, { color: selected ? colors.text : colors.text3 }]} numberOfLines={1}>
          {selected?.label ?? placeholder}
        </Text>
        <Icon name="chevronDown" size={16} color={colors.text3} />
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
      <Sheet visible={open} title={label} onClose={() => setOpen(false)}>
        <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, overflow: "hidden" }}>
          {options.map((option) => (
            <ListRow
              key={option.value || "__empty"}
              title={option.label}
              subtitle={option.hint}
              showChevron={false}
              trailing={option.value === value ? <Icon name="check" size={18} color={colors.accent} /> : null}
              onPress={
                option.disabled
                  ? undefined
                  : () => {
                      onChange(option.value);
                      setOpen(false);
                    }
              }
            />
          ))}
        </View>
      </Sheet>
    </View>
  );
}

/**
 * Date and time in the device's timezone. `value` is a local
 * "YYYY-MM-DDTHH:mm" string (see jobRules.toLocalDateTimeInput), so what the
 * member picks is exactly what is saved, with no UTC shift.
 */
export function DateTimeField({
  label,
  value,
  onChange,
  hint,
  error,
  clearable = true,
  minimumDate,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string | null;
  error?: string | null;
  clearable?: boolean;
  minimumDate?: Date;
}) {
  const { colors, radius, type, scheme } = useTheme();
  const [iosOpen, setIosOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(new Date());
  const current = localDateTimeToDate(value);

  function open() {
    const start = current ?? defaultStart();
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: start,
        mode: "date",
        minimumDate,
        onValueChange: (_event, date) => {
          DateTimePickerAndroid.open({
            value: date,
            mode: "time",
            is24Hour: true,
            onValueChange: (_timeEvent, time) => {
              const merged = new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes());
              onChange(toLocalDateTimeInput(merged));
            },
          });
        },
      });
      return;
    }
    setDraft(start);
    setIosOpen(true);
  }

  return (
    <View style={styles.field}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${current ? formatDateTime(current) : "Not set"}`}
          onPress={open}
          style={({ pressed }) => [
            styles.select,
            styles.flex,
            { borderRadius: radius.sm, borderColor: error ? colors.danger : colors.lineStrong, backgroundColor: pressed ? colors.panelHover : colors.panel },
          ]}
        >
          <Icon name="calendar" size={18} color={colors.text3} />
          <Text style={[type.body, styles.flex, { color: current ? colors.text : colors.text3 }]} numberOfLines={1}>
            {current ? formatDateTime(current) : "Not set"}
          </Text>
        </Pressable>
        {clearable && current ? <Button title="Clear" variant="ghost" size="sm" fullWidth={false} onPress={() => onChange("")} /> : null}
      </View>
      {error ? (
        <Text variant="small" tone="danger">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="muted">
          {hint}
        </Text>
      ) : null}
      {Platform.OS === "ios" ? (
        <Sheet
          visible={iosOpen}
          title={label}
          onClose={() => setIosOpen(false)}
          footer={
            <Button
              title="Done"
              onPress={() => {
                onChange(toLocalDateTimeInput(draft));
                setIosOpen(false);
              }}
            />
          }
        >
          <DateTimePicker
            value={draft}
            mode="datetime"
            display="inline"
            minimumDate={minimumDate}
            themeVariant={scheme}
            accentColor={colors.accent}
            onValueChange={(_, date) => setDraft(date)}
          />
        </Sheet>
      ) : null}
    </View>
  );
}

function defaultStart(): Date {
  const date = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  date.setHours(17, 0, 0, 0);
  return date;
}

/** Switch with a label (web checkboxes: Required, Verified profiles only). */
export function SwitchRow({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (value: boolean) => void; hint?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{label}</Text>
        {hint ? (
          <Text variant="small" tone="muted">
            {hint}
          </Text>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.panel2 }}
        thumbColor={colors.text}
      />
    </View>
  );
}

/** Selectable pill (skills picker, filters). */
export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName }) {
  const { colors, radius, fonts } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? "checkbox" : undefined}
      accessibilityState={onPress ? { checked: Boolean(selected) } : undefined}
      onPress={onPress}
      disabled={!onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        {
          borderRadius: radius.pill,
          borderColor: selected ? colors.accent : colors.line,
          backgroundColor: selected ? colors.accentSoft : pressed ? colors.panelHover : colors.panel2,
        },
      ]}
    >
      {icon ? <Icon name={icon} size={14} color={selected ? colors.accent : colors.text2} /> : null}
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: selected ? colors.accent : colors.text2 }}>{label}</Text>
    </Pressable>
  );
}

/** Inline success / error / info message (web: jobs-alert). Errors are announced. */
export function Notice({ tone, message, onDismiss }: { tone: "success" | "error" | "info" | "warning"; message: string | null | undefined; onDismiss?: () => void }) {
  const { colors } = useTheme();
  if (!message) return null;
  const card = tone === "error" ? "danger" : tone === "warning" ? "warning" : tone === "success" ? "accent" : "panel";
  const icon: IconName = tone === "error" ? "error" : tone === "success" ? "success" : "info";
  const tint = tone === "error" ? colors.danger : tone === "success" ? colors.success : tone === "warning" ? colors.warning : colors.info;
  return (
    <Card tone={card}>
      <View style={styles.noticeRow} accessibilityRole={tone === "error" ? "alert" : undefined} accessibilityLiveRegion="polite">
        <Icon name={icon} size={18} color={tint} />
        <Text variant="small" style={styles.flex}>
          {message}
        </Text>
        {onDismiss ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss} hitSlop={10}>
            <Icon name="close" size={16} color={colors.text3} />
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

/** Kicker + heading block for screen sections. */
export function SectionTitle({ kicker, title, body, right }: { kicker?: string; title: string; body?: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <View style={styles.flex}>
        {kicker ? (
          <Text variant="kicker" tone="accent">
            {kicker}
          </Text>
        ) : null}
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
        {body ? (
          <Text variant="small" tone="secondary">
            {body}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** Label/value pairs (web: proposal-terms, milestone-meta). */
export function Facts({ items }: { items: [string, string][] }) {
  return (
    <View style={styles.facts}>
      {items.map(([label, value]) => (
        <View key={label} style={styles.fact}>
          <Text variant="kicker" tone="muted">
            {label}
          </Text>
          <Text variant="bodyStrong">{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  select: { minHeight: 50, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1 },
  noticeRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  sectionTitle: { flexDirection: "row", alignItems: "flex-end", gap: 12 },
  facts: { flexDirection: "row", flexWrap: "wrap", rowGap: 12, columnGap: 20 },
  fact: { minWidth: "40%", gap: 2 },
});
