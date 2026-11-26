import { forwardRef, useState } from "react";
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

import { Text } from "./Text";

export type TextFieldProps = TextInputProps & {
  label: string;
  error?: string | null;
  hint?: string | null;
  /** Password-style input (secureTextEntry). */
  secure?: boolean;
};

export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, hint, secure, multiline, style, onFocus, onBlur, ...rest },
  ref,
) {
  const { colors, radius, type } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.accent : colors.lineStrong;
  return (
    <View style={styles.wrap}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint ?? undefined}
        placeholderTextColor={colors.text3}
        selectionColor={colors.accent}
        secureTextEntry={secure}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          type.body,
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.panel,
            borderColor,
            borderRadius: radius.sm,
            minHeight: multiline ? 110 : 50,
            paddingTop: multiline ? 12 : 0,
          },
          style,
        ]}
        {...rest}
      />
      {error ? (
        <Text variant="small" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  input: { borderWidth: 1, paddingHorizontal: 14 },
});
