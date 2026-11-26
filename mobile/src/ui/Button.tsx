import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export type ButtonVariant = "primary" | "outline" | "ghost" | "danger";

export type ButtonProps = Omit<PressableProps, "style" | "children"> & {
  title: string;
  variant?: ButtonVariant;
  loading?: boolean;
  /** Label shown while loading, e.g. "Sending code…" (web parity). */
  loadingTitle?: string;
  icon?: IconName;
  size?: "md" | "sm";
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Button({
  title,
  variant = "primary",
  loading = false,
  loadingTitle,
  icon,
  size = "md",
  fullWidth = true,
  disabled,
  style,
  ...rest
}: ButtonProps) {
  const { colors, radius, fonts } = useTheme();
  const inactive = Boolean(disabled) || loading;
  const palette = {
    primary: { bg: colors.accent, fg: colors.accentInk, border: colors.accent },
    outline: { bg: "transparent", fg: colors.text, border: colors.lineStrong },
    ghost: { bg: "transparent", fg: colors.text2, border: "transparent" },
    danger: { bg: colors.dangerSoft, fg: colors.danger, border: colors.danger },
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      hitSlop={6}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: size === "sm" ? 38 : 50,
          paddingHorizontal: size === "sm" ? 14 : 20,
          borderRadius: radius.pill,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          opacity: inactive ? 0.5 : pressed ? 0.82 : 1,
          alignSelf: fullWidth ? "stretch" : "flex-start",
        },
        style,
      ]}
      {...rest}
    >
      <View style={styles.row}>
        {loading ? <ActivityIndicator size="small" color={palette.fg} /> : icon ? <Icon name={icon} size={18} color={palette.fg} /> : null}
        <Text style={{ color: palette.fg, fontFamily: fonts.semibold, fontSize: size === "sm" ? 14 : 15 }}>
          {loading && loadingTitle ? loadingTitle : title}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
});
