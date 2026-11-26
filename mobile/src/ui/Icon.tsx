import { SymbolView } from "expo-symbols";
import type { ColorValue, StyleProp, ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

// One icon vocabulary for the app: SF Symbols on iOS, Material Symbols on
// Android (both rendered natively by expo-symbols). Add new names here rather
// than passing raw symbol names from screens.
const ICONS = {
  home: { ios: "house", android: "home" },
  work: { ios: "briefcase", android: "work" },
  search: { ios: "magnifyingglass", android: "search" },
  proposals: { ios: "doc.text", android: "description" },
  messages: { ios: "bubble.left.and.bubble.right", android: "chat" },
  more: { ios: "ellipsis.circle", android: "more_horiz" },
  talent: { ios: "person.2", android: "group" },
  notifications: { ios: "bell", android: "notifications" },
  sparks: { ios: "bolt.fill", android: "bolt" },
  person: { ios: "person.crop.circle", android: "person" },
  signOut: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  back: { ios: "chevron.left", android: "arrow_back" },
  chevronRight: { ios: "chevron.right", android: "chevron_right" },
  success: { ios: "checkmark.circle.fill", android: "check_circle" },
  error: { ios: "exclamationmark.circle.fill", android: "error" },
  info: { ios: "info.circle", android: "info" },
  close: { ios: "xmark", android: "close" },
  mail: { ios: "envelope", android: "mail" },
  lock: { ios: "lock", android: "lock" },
  external: { ios: "arrow.up.right.square", android: "open_in_new" },
  refresh: { ios: "arrow.clockwise", android: "refresh" },
  settings: { ios: "gearshape", android: "settings" },
  star: { ios: "star", android: "star" },
  wallet: { ios: "creditcard", android: "wallet" },
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 22,
  color,
  style,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return <SymbolView name={ICONS[name]} size={size} tintColor={color ?? colors.text} style={style} />;
}
