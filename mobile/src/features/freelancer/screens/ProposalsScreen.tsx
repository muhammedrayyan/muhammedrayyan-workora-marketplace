import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, RefreshControl, ScrollView, View } from "react-native";

import { errorMessage } from "@/api/errors";
import { listInvitations, listMyProposals, withdrawProposal, type ProposalWithJob } from "@/api/proposals";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, EmptyState, ErrorState, ListRow, Screen, SkeletonCard, StatusChip, Text, useConfirm, useToast } from "@/ui";
import { formatDate } from "@/utils/format";

import {
  invitationIsActive,
  isActiveProposal,
  PROPOSAL_TABS,
  proposalAmountLabel,
  proposalTab,
  rejectionNote,
  statusText,
  WITHDRAW_CONFIRMATION,
  type ProposalTab,
} from "../jobs";
import { FilterChip, statusTone, useFreelancerLiveUpdates } from "../ui";

const EMPTY_COPY: Record<ProposalTab, { title: string; body: string }> = {
  drafts: { title: "No drafts", body: "Drafts you save on a task page appear here until you submit them." },
  submitted: { title: "No submitted proposals", body: "Find a task and apply when ready." },
  shortlisted: { title: "No shortlisted proposals", body: "When a client shortlists your proposal, it appears here." },
  declined: { title: "No declined proposals", body: "Proposals the client declined or you withdrew appear here." },
  hired: { title: "No hires yet", body: "Accepted offers and hires appear here with a link to the contract." },
};

/** My proposals (web renderMyProposals) grouped into tabs. */
export function ProposalsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors, radius } = useTheme();
  useFreelancerLiveUpdates(userId);
  const [tab, setTab] = useState<ProposalTab>("submitted");
  const query = useQuery({ queryKey: queryKeys.myProposals(userId), queryFn: () => listMyProposals(userId), enabled: Boolean(userId) });
  const invitations = useQuery({ queryKey: queryKeys.invitations(userId), queryFn: listInvitations, enabled: Boolean(userId) });
  const openInvitations = (invitations.data ?? []).filter((item) => invitationIsActive(item)).length;

  const counts = useMemo(() => {
    const result: Record<ProposalTab, number> = { drafts: 0, submitted: 0, shortlisted: 0, declined: 0, hired: 0 };
    for (const entry of query.data ?? []) result[proposalTab(entry.proposal.status)] += 1;
    return result;
  }, [query.data]);
  const visible = (query.data ?? []).filter((entry) => proposalTab(entry.proposal.status) === tab);

  const header = (
    <View style={{ gap: 12, paddingBottom: 4 }}>
      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <ListRow
          icon="mail"
          title="Invitations"
          subtitle={openInvitations ? `${openInvitations} awaiting your response` : "Client invitations to apply"}
          trailing={openInvitations ? <StatusChip label={String(openInvitations)} tone="accent" dot={false} /> : undefined}
          onPress={() => router.push("/freelancer/invitations")}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {PROPOSAL_TABS.map((item) => (
          <FilterChip key={item.value} label={`${item.label} · ${counts[item.value]}`} selected={tab === item.value} onPress={() => setTab(item.value)} />
        ))}
      </ScrollView>
    </View>
  );

  let empty: React.ReactNode;
  if (query.isPending) empty = <View style={{ gap: 12 }}>{[0, 1].map((key) => <SkeletonCard key={key} />)}</View>;
  else if (query.isError) empty = <ErrorState title="Proposals unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  else
    empty = (
      <EmptyState
        icon="proposals"
        title={query.data.length ? EMPTY_COPY[tab].title : "No proposals yet"}
        body={query.data.length ? EMPTY_COPY[tab].body : "Find a task and apply when ready."}
        actionTitle="Find tasks"
        onAction={() => router.navigate("/freelancer/find-work")}
      />
    );

  return (
    <Screen edges={["left", "right"]} scroll={false} padded={false} header={<TabStackHeader title="Proposals" kicker="Your applications" />}>
      <FlatList
        data={visible}
        keyExtractor={(entry) => entry.proposal.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<>{empty}</>}
        contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => {
              void query.refetch();
              void invitations.refetch();
            }}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        renderItem={({ item }) => <ProposalCard entry={item} />}
      />
    </Screen>
  );
}

function ProposalCard({ entry }: { entry: ProposalWithJob }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const { proposal, job } = entry;
  const draft = proposal.status === "draft";
  const note = rejectionNote(proposal);
  // Drafts were never sent: the database only lets submitted proposals be withdrawn
  // (proposals_submission_check), and the website offers no withdraw for drafts either.
  const canWithdraw = isActiveProposal(proposal.status);

  async function withdraw() {
    if (!(await confirm(WITHDRAW_CONFIRMATION))) return;
    setBusy(true);
    try {
      await withdrawProposal(proposal.id);
      toast.show("Proposal withdrawn.");
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      setBusy(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.proposals(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.jobs(userId) }),
      ]);
    }
  }

  const open = () => {
    if (draft && job) router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: job.slug } }, { withAnchor: true });
    else if (!draft) router.push({ pathname: "/freelancer/proposals/[id]", params: { id: proposal.id } }, { withAnchor: true });
  };

  return (
    <Card onPress={open} accessibilityLabel={job?.title || "Task details unavailable"}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <StatusChip label={statusText(proposal.status)} tone={statusTone(proposal.status)} />
        <Text variant="small" tone="muted">{`Updated ${formatDate(proposal.updated_at)}`}</Text>
      </View>
      <Text variant="heading">{job?.title || "Task details unavailable"}</Text>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <View style={{ gap: 2 }}>
          <Text variant="kicker" tone="muted">
            Your offer
          </Text>
          <Text variant="bodyStrong">{proposalAmountLabel(proposal, job?.engagement_type)}</Text>
        </View>
        <View style={{ gap: 2 }}>
          <Text variant="kicker" tone="muted">
            Engagement
          </Text>
          <Text variant="bodyStrong">{statusText(job?.engagement_type || "Unavailable")}</Text>
        </View>
      </View>
      {note ? (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 10, gap: 2 }}>
          <Text variant="kicker" tone="muted">
            Note from the client
          </Text>
          <Text tone="secondary">{note}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {job ? <Button title={draft ? "Continue draft" : "View proposal"} size="sm" variant="outline" fullWidth={false} onPress={open} /> : null}
        {canWithdraw ? (
          <Button title="Withdraw" size="sm" variant="ghost" fullWidth={false} loading={busy} onPress={() => void withdraw()} />
        ) : null}
      </View>
    </Card>
  );
}
