import { useRouter } from "expo-router";
import { View } from "react-native";

import type { AccountProfile } from "@/api/types";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, StatusChip, Text } from "@/ui";

import { reviewBanner } from "./review";

function Bullets({ items }: { items: string[] }) {
  return (
    <View style={{ gap: 4 }}>
      {items.map((item) => (
        <Text key={item} tone="secondary">
          • {item}
        </Text>
      ))}
    </View>
  );
}

/** Profile approval banner for dashboards (web: reviewBannerMarkup). Renders nothing when approved. */
export function ReviewBanner({ profile, hideAction = false }: { profile: AccountProfile | null; hideAction?: boolean }) {
  const { colors } = useTheme();
  const router = useRouter();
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
      {banner.list?.length ? <Bullets items={banner.list} /> : null}
      {banner.columns?.map((column) => (
        <View key={column.title} style={{ gap: 4 }}>
          <Text variant="bodyStrong">{column.title}</Text>
          <Bullets items={column.items} />
        </View>
      ))}
      {banner.reasons?.length ? (
        <View style={{ gap: 8 }}>
          {banner.status === "rejected" ? (
            <Text tone="secondary">
              <Text variant="bodyStrong">Reason:</Text> {banner.reasons.map((reason) => reason.label).join(", ")}
            </Text>
          ) : (
            banner.reasons.map((reason) => (
              <View key={reason.label} style={{ gap: 2 }}>
                <Text variant="bodyStrong">{reason.label}</Text>
                {reason.guidance ? (
                  <Text variant="small" tone="secondary">
                    {reason.guidance}
                  </Text>
                ) : null}
              </View>
            ))
          )}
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
      {hideAction ? null : (
        <Button
          title={banner.action.label}
          size="sm"
          fullWidth={false}
          variant={banner.action.primary ? "primary" : "outline"}
          onPress={() => router.push(banner.action.route as never)}
        />
      )}
    </Card>
  );
}
