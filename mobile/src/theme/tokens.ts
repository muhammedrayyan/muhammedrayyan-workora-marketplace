// Nocturne palette, ported 1:1 from public/goworkora/styles/nocturne.css.
// Dark is the default; light follows the device setting. Screens read colours
// through useTheme() — never hard-code a hex value in a feature screen.

export type ColorScheme = "dark" | "light";

export type Palette = {
  bg: string;
  bgElev: string;
  panel: string;
  panel2: string;
  panelHover: string;
  line: string;
  lineStrong: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  accentHover: string;
  accentInk: string;
  accentSoft: string;
  invert: string;
  invertInk: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  overlay: string;
};

export const palettes: Record<ColorScheme, Palette> = {
  dark: {
    bg: "#0e0e10",
    bgElev: "#141416",
    panel: "#19191c",
    panel2: "#212125",
    panelHover: "#26262a",
    line: "rgba(255, 255, 255, 0.09)",
    lineStrong: "rgba(255, 255, 255, 0.18)",
    text: "#f2f2ef",
    text2: "rgba(242, 242, 239, 0.7)",
    text3: "rgba(242, 242, 239, 0.5)",
    accent: "#ffb000",
    accentHover: "#ffc233",
    accentInk: "#141416",
    accentSoft: "rgba(255, 176, 0, 0.14)",
    invert: "#f2f2ef",
    invertInk: "#101012",
    success: "#4ade80",
    successSoft: "rgba(74, 222, 128, 0.13)",
    warning: "#fbbf24",
    warningSoft: "rgba(251, 191, 36, 0.13)",
    danger: "#f87171",
    dangerSoft: "rgba(248, 113, 113, 0.13)",
    info: "#7aa2ff",
    infoSoft: "rgba(122, 162, 255, 0.13)",
    overlay: "rgba(6, 6, 8, 0.72)",
  },
  light: {
    bg: "#f4f3ef",
    bgElev: "#fbfaf7",
    panel: "#ffffff",
    panel2: "#f1f0ec",
    panelHover: "#ebeae5",
    line: "rgba(16, 16, 18, 0.1)",
    lineStrong: "rgba(16, 16, 18, 0.2)",
    text: "#121214",
    text2: "rgba(18, 18, 20, 0.7)",
    text3: "rgba(18, 18, 20, 0.54)",
    accent: "#ffb000",
    accentHover: "#e69d00",
    accentInk: "#141416",
    accentSoft: "rgba(255, 176, 0, 0.18)",
    invert: "#121214",
    invertInk: "#f6f5f1",
    success: "#15803d",
    successSoft: "rgba(21, 128, 61, 0.1)",
    warning: "#a16207",
    warningSoft: "rgba(161, 98, 7, 0.1)",
    danger: "#b91c1c",
    dangerSoft: "rgba(185, 28, 28, 0.08)",
    info: "#1d4ed8",
    infoSoft: "rgba(29, 78, 216, 0.08)",
    overlay: "rgba(18, 18, 20, 0.5)",
  },
};

/** Font family names registered in src/theme/fonts.ts. */
export const fonts = {
  regular: "Geist_400Regular",
  medium: "Geist_500Medium",
  semibold: "Geist_600SemiBold",
  bold: "Geist_700Bold",
  mono: "GeistMono_400Regular",
  monoMedium: "GeistMono_500Medium",
} as const;

export const radius = { sm: 10, md: 16, lg: 22, pill: 999 } as const;

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;

export const type = {
  display: { fontFamily: fonts.semibold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  title: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  heading: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 22 },
  small: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  label: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  // Kickers mirror the web's uppercase mono eyebrow labels.
  kicker: { fontFamily: fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 1.2, textTransform: "uppercase" as const },
  mono: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 18 },
} as const;

export type TypeVariant = keyof typeof type;
