// Small building blocks shared by the freelancer screens. They compose the
// @/ui kit and read every colour from useTheme().

import { useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { queryKeys } from "@/api/queryKeys";
import { onNotificationReceived } from "@/features/workspace/useUnreadCounts";
import { useTheme } from "@/theme/ThemeProvider";
import { Card, Icon, StatusChip, Text, type ChipTone, type IconName } from "@/ui";
import { formatDate } from "@/utils/format";

import { closedJobNote, compensation, statusText, type JobRow } from "./jobs";

/** Stack used by every freelancer route folder; screens render their own header. */
export function FreelancerStack() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}

/**
 * Proposals, contracts and invitations are not realtime tables; the website
 * reacts to new notifications. Do the same: a new notification row refreshes
 * these lists (plus React Query's refetch when the app returns to the foreground).
 */
export function useFreelancerLiveUpdates(userId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!userId) return undefined;
    return onNotificationReceived(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.proposals(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.contracts(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.freelancerDashboard(userId) });
    });
  }, [queryClient, userId]);
}

export function FilterChip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress: () => void; icon?: IconName }) {
  const { colors, radius, fonts } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        {
          borderRadius: radius.pill,
          borderColor: selected ? colors.accent : colors.lineStrong,
          backgroundColor: selected ? colors.accentSoft : pressed ? colors.panelHover : colors.panel,
        },
      ]}
    >
      {icon ? <Icon name={icon} size={15} color={selected ? colors.accent : colors.text2} /> : null}
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: selected ? colors.accent : colors.text2 }}>{label}</Text>
    </Pressable>
  );
}

export function SectionHeader({ kicker, title, actionLabel, onAction }: { kicker?: string; title: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <View style={{ flex: 1, gap: 2 }}>
        {kicker ? (
          <Text variant="kicker" tone="muted">
            {kicker}
          </Text>
        ) : null}
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="link" onPress={onAction} hitSlop={8}>
          <Text variant="label" tone="accent">
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Label / value pair used in fact grids. */
export function Fact({ label, value, style }: { label: string; value: string; style?: object }) {
  return (
    <View style={[{ gap: 2, minWidth: "45%", flexGrow: 1 }, style]}>
      <Text variant="kicker" tone="muted">
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
    </View>
  );
}

export function FactGrid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 12, columnGap: 12 }}>{children}</View>;
}

/** Info / warning / danger notice with a bold title (web .jobs-alert). */
export function Notice({ title, body, tone = "panel", children }: { title: string; body?: string; tone?: "panel" | "accent" | "warning" | "danger"; children?: ReactNode }) {
  return (
    <Card tone={tone} accessibilityLabel={title}>
      <Text variant="bodyStrong">{title}</Text>
      {body ? <Text tone="secondary">{body}</Text> : null}
      {children}
    </Card>
  );
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const { colors, radius } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{ height: 8, borderRadius: radius.pill, backgroundColor: colors.panel2, overflow: "hidden" }}
    >
      <View style={{ width: `${Math.max(0, Math.min(100, percent))}%`, height: "100%", backgroundColor: colors.accent }} />
    </View>
  );
}

export function SkillList({ skills, limit = 6 }: { skills: string[]; limit?: number }) {
  const { colors, radius } = useTheme();
  if (!skills.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {skills.slice(0, limit).map((skill, index) => (
        <View key={`${skill}-${index}`} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.panel2 }}>
          <Text variant="small" tone="secondary">
            {skill}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function SaveButton({ saved, title, onPress, busy }: { saved: boolean; title: string; onPress: () => void; busy?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={saved ? `Remove ${title} from saved jobs` : `Save ${title}`}
      accessibilityState={{ selected: saved, busy: Boolean(busy) }}
      disabled={busy}
      onPress={onPress}
      hitSlop={10}
      style={{ padding: 4, opacity: busy ? 0.5 : 1 }}
    >
      <Icon name={saved ? "bookmarkFilled" : "bookmark"} size={22} color={saved ? colors.accent : colors.text3} />
    </Pressable>
  );
}

const shortText = (value: string | null | undefined, max = 180) => {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 3).trimEnd()}…` : clean;
};

/** Job card for Find Work, saved jobs and the dashboard (web real-job-card). */
export function JobCard({
  job,
  saved,
  onToggleSave,
  saving,
  onPress,
  showCost,
}: {
  job: JobRow;
  saved?: boolean;
  onToggleSave?: () => void;
  saving?: boolean;
  onPress?: () => void;
  showCost?: boolean;
}) {
  const closed = job.accepting_proposals === false;
  const canOpen = !closed || job.status === "published";
  return (
    <Card onPress={canOpen ? onPress : undefined} accessibilityLabel={job.title}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <StatusChip label={statusText(job.engagement_type) || "Opportunity"} tone="accent" dot={false} />
          {closed ? <StatusChip label="No longer accepting proposals" tone="warning" /> : null}
          {job.is_demo ? <StatusChip label="Demo" tone="info" dot={false} /> : null}
          {showCost ? <StatusChip label={`${Number(job.application_credit_cost ?? 4)} GoSparks`} tone="neutral" dot={false} /> : null}
        </View>
        {onToggleSave ? <SaveButton saved={Boolean(saved)} title={job.title} onPress={onToggleSave} busy={saving} /> : null}
      </View>
      <Text variant="heading">{job.title}</Text>
      {closed ? (
        <Text variant="small" tone="warning">
          {closedJobNote(job)}
        </Text>
      ) : null}
      {job.description ? (
        <Text tone="secondary" numberOfLines={3}>
          {shortText(job.description)}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 4 }}>
        <Text variant="bodyStrong">{compensation(job)}</Text>
        {job.experience_level ? (
          <Text variant="small" tone="muted">
            {statusText(job.experience_level)}
          </Text>
        ) : null}
        {job.location_type ? (
          <Text variant="small" tone="muted">
            {statusText(job.location_type)}
          </Text>
        ) : null}
      </View>
      <SkillList skills={job.skillNames ?? []} />
      <Text variant="small" tone="muted">
        {[job.category, `Posted ${formatDate(job.published_at)}`, job.application_deadline && !closed ? `Apply by ${formatDate(job.application_deadline)}` : null]
          .filter(Boolean)
          .join(" · ")}
      </Text>
    </Card>
  );
}

/** Status chip tone for proposal / contract / milestone statuses. */
export function statusTone(status: string | null | undefined): ChipTone {
  switch (status) {
    case "accepted":
    case "active":
    case "approved":
    case "released":
    case "completed":
    case "succeeded":
    case "funded":
      return "success";
    case "shortlisted":
    case "interview":
    case "in_progress":
    case "submitted":
      return "accent";
    case "rejected":
    case "declined":
    case "cancelled":
    case "disputed":
    case "failed":
      return "danger";
    case "pending_funding":
    case "awaiting_funding":
    case "revision_requested":
    case "paused":
    case "pending":
    case "draft":
      return "warning";
    default:
      return "neutral";
  }
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 12, borderWidth: 1 },
  sectionHeader: { flexDirection: "row", alignItems: "flex-end", gap: 12 },
});
