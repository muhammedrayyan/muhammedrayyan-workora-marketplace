import { View } from "react-native";

import type { AccountProfile } from "@/api/types";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, StatusChip, Text } from "@/ui";

import { reviewBanner } from "./review";

/** Profile approval banner for dashboards (web: reviewBannerMarkup). Renders nothing when approved. */
export function ReviewBanner({ profile }: { profile: AccountProfile | null }) {
  const { colors } = useTheme();
  const banner = reviewBanner(profile);
  if (!banner) return null;
  const tone = banner.status === "rejected" ? "danger" : banner.status === "changes_requested" ? "warning" : "accent";
  return (
    <Card tone={tone === "accent" ? "panel" : tone} accessibilityLabel={banner.title}>
      <StatusChip label={banner.chip} tone={tone} />
      <Text variant="heading" accessibilityRole="header">
        {banner.title}
      </Text>
      {banner.body ? <Text tone="secondary">{banner.body}</Text> : null}
      {banner.list?.length ? (
        <View style={{ gap: 4 }}>
          {banner.list.map((item) => (
            <Text key={item} tone="secondary">
              • {item}
            </Text>
          ))}
        </View>
      ) : null}
      {banner.reasons?.length ? (
        <View style={{ gap: 8 }}>
          {banner.reasons.map((reason) => (
            <View key={reason.label} style={{ gap: 2 }}>
              <Text variant="bodyStrong">{reason.label}</Text>
              {reason.guidance ? (
                <Text variant="small" tone="secondary">
                  {reason.guidance}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {banner.note ? (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 10, gap: 2 }}>
          <Text variant="kicker" tone="muted">
            Note from our team
          </Text>
          <Text tone="secondary">{banner.note}</Text>
        </View>
      ) : null}
      <Button
        title={banner.action.label}
        icon="external"
        size="sm"
        fullWidth={false}
        variant={banner.action.primary ? "primary" : "outline"}
        onPress={() => void openWebsite(banner.action.path)}
      />
    </Card>
  );
}
