import { Image } from "expo-image";
import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { initials } from "@/utils/format";

import { Text } from "./Text";

/** Profile photo, or initials on a panel when there is no photo. */
export function Avatar({ name, uri, size = 40 }: { name?: string | null; uri?: string | null; size?: number }) {
  const { colors, fonts } = useTheme();
  const frame = { width: size, height: size, borderRadius: size / 2 };
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={[frame, { backgroundColor: colors.panel2 }]}
        contentFit="cover"
        transition={150}
        accessibilityLabel={name ? `${name}’s photo` : "Profile photo"}
      />
    );
  }
  return (
    <View
      accessibilityLabel={name ?? undefined}
      style={[frame, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line }]}
    >
      <Text style={{ color: colors.accent, fontFamily: fonts.semibold, fontSize: Math.round(size * 0.38) }}>{initials(name)}</Text>
    </View>
  );
}
