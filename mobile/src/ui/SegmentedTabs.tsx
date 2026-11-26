import { Pressable, StyleSheet, View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

import { CountBadge } from "./Badge";
import { Text } from "./Text";

export type Segment<T extends string> = { value: T; label: string; count?: number };

/** Pill segmented control for switching list filters (e.g. Active / Archived). */
export function SegmentedTabs<T extends string>({
  segments,
  value,
  onChange,
}: {
  segments: Segment<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { colors, radius, fonts } = useTheme();
  return (
    <View accessibilityRole="tablist" style={[styles.track, { backgroundColor: colors.panel2, borderRadius: radius.pill }]}>
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <Pressable
            key={segment.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(segment.value)}
            style={[styles.segment, { borderRadius: radius.pill, backgroundColor: selected ? colors.panel : "transparent" }]}
          >
            <Text style={{ fontFamily: selected ? fonts.semibold : fonts.medium, fontSize: 14, color: selected ? colors.text : colors.text2 }}>
              {segment.label}
            </Text>
            {segment.count ? <CountBadge count={segment.count} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: "row", padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 36, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
});
