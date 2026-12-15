import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { errorMessage } from "@/api/errors";
import { changeInvitationStatus, listInvitations } from "@/api/proposals";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, EmptyState, ErrorState, Screen, SkeletonCard, StatusChip, Text, useConfirm, useToast } from "@/ui";
import { formatDate } from "@/utils/format";

import { invitationIsActive, invitationNote, statusText, type InvitationRow } from "../jobs";
import { statusTone, useFreelancerLiveUpdates } from "../ui";

/** Invitations received from clients (web renderInvitations). Accepting opens the job to propose for free. */
export function InvitationsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors } = useTheme();
  useFreelancerLiveUpdates(userId);
  const query = useQuery({ queryKey: queryKeys.invitations(userId), queryFn: listInvitations, enabled: Boolean(userId) });
  const items = query.data ?? [];
  const open = items.filter((item) => ["pending", "viewed"].includes(item.status)).length;
  const accepted = items.filter((item) => item.status === "accepted").length;

  let empty: React.ReactNode;
  if (query.isPending) empty = <View style={{ gap: 12 }}>{[0, 1].map((key) => <SkeletonCard key={key} />)}</View>;
  else if (query.isError) empty = <ErrorState title="Invitations unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  else empty = <EmptyState icon="mail" title="No invitations yet" body="Complete your public profile and availability so clients can discover your work." />;

  return (
    <Screen
      edges={["left", "right"]}
      scroll={false}
      padded={false}
      header={<TabStackHeader title="Invitations" kicker="Freelancer invitations" onBack={() => router.back()} />}
    >
      <FlatList
        data={items}
        keyExtractor={(item) => item.invitation_id}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        ListHeaderComponent={
          items.length ? (
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Summary label="Total" value={items.length} note="Invitations received" />
              <Summary label="Open" value={open} note="Awaiting your response" />
              <Summary label="Accepted" value={accepted} note="Ready for proposal" />
            </View>
          ) : undefined
        }
        ListEmptyComponent={<>{empty}</>}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.accent} colors={[colors.accent]} />}
        renderItem={({ item }) => <InvitationCard item={item} />}
      />
    </Screen>
  );
}

function Summary({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <Card style={{ flex: 1, padding: 12, gap: 2 }}>
      <Text variant="kicker" tone="muted">
        {label}
      </Text>
      <Text variant="title">{String(value)}</Text>
      <Text variant="small" tone="muted" numberOfLines={2}>
        {note}
      </Text>
    </Card>
  );
}

function InvitationCard({ item }: { item: InvitationRow }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const active = invitationIsActive(item);
  const note = invitationNote(item);
  const openJob = () => item.job_slug && router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: item.job_slug } }, { withAnchor: true });

  async function change(status: "accepted" | "declined") {
    if (status === "declined" && !(await confirm({ title: "Decline this invitation?", message: "The client will see that you declined.", confirmLabel: "Decline", cancelLabel: "Keep invitation", destructive: true })))
      return;
    setBusy(status);
    try {
      const stored = await changeInvitationStatus(item.invitation_id, status);
      if (stored !== status) toast.show("This invitation has expired and can no longer be accepted.", "error");
      else if (status === "accepted") openJob();
      else toast.show("Invitation declined.");
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      setBusy(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.proposals(userId) });
    }
  }

  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <StatusChip label={statusText(item.status)} tone={statusTone(item.status)} />
        <Text variant="small" tone="muted">{`Expires ${formatDate(item.expires_at)}`}</Text>
      </View>
      <Text variant="heading">{item.job_title || "Invitation details"}</Text>
      <Text tone="secondary">{item.message || "A client invited you to review this opportunity."}</Text>
      <Text variant="small" tone="muted">{`${statusText(item.job_visibility)} task`}</Text>
      {note ? (
        <Text variant="small" tone="warning">
          {note}
        </Text>
      ) : null}
      <View style={{ gap: 8 }}>
        {active ? (
          <>
            <Button title="Accept & propose" loading={busy === "accepted"} disabled={busy !== null} onPress={() => void change("accepted")} />
            <Button title="Decline" variant="ghost" loading={busy === "declined"} disabled={busy !== null} onPress={() => void change("declined")} />
          </>
        ) : null}
        {item.job_slug && !active ? <Button title="Open task" variant="outline" onPress={openJob} /> : null}
      </View>
    </Card>
  );
}
