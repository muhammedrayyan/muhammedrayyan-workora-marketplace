import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider, type Theme } from "expo-router";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { fonts, palettes, radius, space, type, type ColorScheme, type Palette } from "./tokens";

export type AppTheme = {
  scheme: ColorScheme;
  colors: Palette;
  fonts: typeof fonts;
  radius: typeof radius;
  space: typeof space;
  type: typeof type;
};

export function themeFor(scheme: ColorScheme): AppTheme {
  return { scheme, colors: palettes[scheme], fonts, radius, space, type };
}

const ThemeContext = createContext<AppTheme>(themeFor("dark"));

/** Dark by default; light only when the device explicitly asks for it. */
export function resolveScheme(system: string | null | undefined): ColorScheme {
  return system === "light" ? "light" : "dark";
}

function navigationTheme(theme: AppTheme): Theme {
  const base = theme.scheme === "dark" ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: theme.scheme === "dark",
    colors: {
      ...base.colors,
      primary: theme.colors.accent,
      background: theme.colors.bg,
      card: theme.colors.bgElev,
      text: theme.colors.text,
      border: theme.colors.line,
      notification: theme.colors.accent,
    },
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const theme = useMemo(() => themeFor(resolveScheme(system)), [system]);
  const navTheme = useMemo(() => navigationTheme(theme), [theme]);
  return (
    <ThemeContext.Provider value={theme}>
      <NavigationThemeProvider value={navTheme}>{children}</NavigationThemeProvider>
    </ThemeContext.Provider>
  );
}

export function useTheme(): AppTheme {
  return useContext(ThemeContext);
}
