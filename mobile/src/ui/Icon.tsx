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
  bookmark: { ios: "bookmark", android: "bookmark" },
  bookmarkFilled: { ios: "bookmark.fill", android: "bookmark_added" },
  filter: { ios: "line.3.horizontal.decrease.circle", android: "tune" },
  attachment: { ios: "paperclip", android: "attach_file" },
  upload: { ios: "square.and.arrow.up", android: "upload_file" },
  clock: { ios: "clock", android: "schedule" },
  contract: { ios: "signature", android: "handshake" },
  check: { ios: "checkmark", android: "check" },
  calendar: { ios: "calendar", android: "calendar_today" },
  send: { ios: "paperplane", android: "send" },
  receipt: { ios: "doc.plaintext", android: "receipt_long" },
  history: { ios: "clock.arrow.circlepath", android: "history" },
  verified: { ios: "checkmark.seal", android: "verified" },
  location: { ios: "mappin.and.ellipse", android: "location_on" },
  payments: { ios: "banknote", android: "payments" },
  // Client workspace
  chevronDown: { ios: "chevron.down", android: "expand_more" },
  add: { ios: "plus", android: "add" },
  edit: { ios: "pencil", android: "edit" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  heart: { ios: "heart", android: "favorite" },
  heartFill: { ios: "heart.fill", android: "favorite" },
  flag: { ios: "flag", android: "flag" },
  attach: { ios: "paperclip", android: "attach_file" },
  trash: { ios: "trash", android: "delete" },
  company: { ios: "building.2", android: "business" },
  invite: { ios: "person.badge.plus", android: "person_add" },
  // Messages, notifications, profile, settings and support
  document: { ios: "doc", android: "draft" },
  image: { ios: "photo", android: "image" },
  camera: { ios: "camera", android: "photo_camera" },
  download: { ios: "arrow.down.circle", android: "download" },
  share: { ios: "square.and.arrow.up", android: "share" },
  plus: { ios: "plus", android: "add" },
  checkAll: { ios: "checkmark.circle", android: "done_all" },
  mute: { ios: "bell.slash", android: "notifications_off" },
  starFilled: { ios: "star.fill", android: "kid_star" },
  globe: { ios: "globe", android: "language" },
  shield: { ios: "checkmark.shield", android: "shield" },
  help: { ios: "questionmark.circle", android: "help" },
  eye: { ios: "eye", android: "visibility" },
  building: { ios: "building.2", android: "apartment" },
  key: { ios: "key", android: "key" },
  phone: { ios: "iphone", android: "smartphone" },
  link: { ios: "link", android: "link" },
  warning: { ios: "exclamationmark.triangle", android: "warning" },
  chat: { ios: "bubble.left", android: "chat_bubble" },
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
