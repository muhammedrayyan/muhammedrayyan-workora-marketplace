import { Text as RNText, type TextProps as RNTextProps } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import type { TypeVariant } from "@/theme/tokens";

export type TextTone = "default" | "secondary" | "muted" | "accent" | "success" | "warning" | "danger" | "inverse";

export type TextProps = RNTextProps & {
  variant?: TypeVariant;
  tone?: TextTone;
  align?: "left" | "center" | "right";
};

/** Every piece of text goes through this component so fonts and colours follow the theme. */
export function Text({ variant = "body", tone = "default", align, style, ...rest }: TextProps) {
  const { colors, type } = useTheme();
  const color = {
    default: colors.text,
    secondary: colors.text2,
    muted: colors.text3,
    accent: colors.accent,
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
    inverse: colors.invertInk,
  }[tone];
  return <RNText maxFontSizeMultiplier={1.6} {...rest} style={[type[variant], { color }, align ? { textAlign: align } : null, style]} />;
}
