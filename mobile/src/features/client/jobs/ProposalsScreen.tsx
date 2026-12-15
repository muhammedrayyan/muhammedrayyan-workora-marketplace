import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { clientJobKeys, listJobProposals, listProposalInbox, rejectProposal, shortlistProposal, startJobConversation, type ProposalCard } from "@/api/clientJobs";
import { errorMessage } from "@/api/errors";
import { Notice, SelectField } from "@/features/client/components/fields";
import { statusTone, useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes, openConversation } from "@/features/client/navigation";
import { safePublicDisplayName, safePublicProfessionalTitle } from "@/features/client/talent/talentRules";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Avatar, Button, Card, EmptyState, ErrorState, Screen, SkeletonCard, StatusChip, Text, TextField, useToast } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";

import { PROPOSAL_FILTER_STATUSES, proposalReviewActions, statusLabel } from "./jobRules";
import { RejectSheet } from "./RejectSheet";

/**
 * Proposal review list. With a `slug`, the proposals for one job (web
 * renderProposalManager); without, every proposal across managed jobs
 * (web renderClientProposalInbox) with search and a status filter.
 */
export function ProposalsScreen({ slug }: { slug: string | null }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const params = useLocalSearchParams<{ status?: string }>();
  const access = useClientAccess();
  const [filter, setFilter] = useState(PROPOSAL_FILTER_STATUSES.includes(params.status ?? "") ? (params.status as string) : "all");
  const [query, setQuery] = useState("");
  const [rejecting, setRejecting] = useState<ProposalCard | null>(null);
  const [alert, setAlert] = useState<string | null>(null);

  const data = useQuery({
    queryKey: slug ? clientJobKeys.proposals(userId, slug) : clientJobKeys.inbox(userId),
    queryFn: async () => (slug ? listJobProposals(slug) : { job: null, cards: await listProposalInbox(userId, access.data!) }),
    enabled: Boolean(access.data?.canManageJobs),
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: clientJobKeys.all(userId) });
  const nameOf = (card: ProposalCard, fallback = "GoWorkora freelancer") => safePublicDisplayName(card.profile?.display_name, fallback);

  const shortlist = useMutation({
    mutationFn: (card: ProposalCard) => shortlistProposal(card.proposal.id),
    onSuccess: (_, card) => {
      toast.show(`${nameOf(card, "The freelancer")} shortlisted.`);
      refresh();
    },
    onError: (error) => setAlert(errorMessage(error)),
  });
  const reject = useMutation({
    mutationFn: ({ card, reason }: { card: ProposalCard; reason: string }) => rejectProposal(card.proposal.id, reason),
    onSuccess: (_, { card }) => {
      setRejecting(null);
      toast.show(`Proposal from ${nameOf(card, "The freelancer")} declined.`);
      refresh();
    },
    onError: (error) => {
      setRejecting(null);
      setAlert(errorMessage(error));
    },
  });
  const message = useMutation({
    mutationFn: (card: ProposalCard) => startJobConversation(card.proposal.id),
    onSuccess: (conversationId) => openConversation(router, conversationId),
    onError: (error) => setAlert(errorMessage(error)),
  });

  const cards = useMemo(() => data.data?.cards ?? [], [data.data]);
  const visible = useMemo(
    () =>
      cards.filter((card) => {
        const matchesStatus = filter === "all" || card.proposal.status === filter;
        const text = `${card.job?.title || ""} ${card.profile?.display_name || ""} ${card.profile?.professional_title || ""} ${card.proposal.cover_letter || ""}`.toLowerCase();
        return matchesStatus && (!query || text.includes(query.toLowerCase()));
      }),
    [cards, filter, query],
  );

  const title = slug ? (data.data?.job?.title ?? "Proposals") : "Proposals";
  const screenOptions = <Stack.Screen options={{ title: slug ? "Task proposals" : "Proposals" }} />;

  if (access.data && !access.data.canManageJobs) {
    return (
      <>
        {screenOptions}
        <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
          <EmptyState
            icon="lock"
            title="Hiring manager access required"
            body={
              slug
                ? "Recruiters can source and invite talent, while proposal decisions remain with owners, administrators and hiring managers."
                : "Proposal decisions are available to company owners, administrators and hiring managers."
            }
          />
        </Screen>
      </>
    );
  }

  const error = access.error ?? data.error;
  return (
    <>
      {screenOptions}
      <Screen edges={["left", "right", "bottom"]} refreshing={data.isRefetching} onRefresh={() => void data.refetch()}>
        <View style={{ gap: 4 }}>
          <Text variant="kicker" tone="accent">
            {slug ? "Proposal review" : "Client workspace"}
          </Text>
          <Text variant="title">{title}</Text>
          {data.data ? (
            <Text tone="secondary">
              {slug
                ? `${cards.length} proposal${cards.length === 1 ? "" : "s"} received.`
                : `${cards.length} submitted proposal${cards.length === 1 ? "" : "s"} across your managed tasks.`}
            </Text>
          ) : null}
        </View>
        {!slug ? (
          <>
            <TextField label="Search proposals" value={query} onChangeText={setQuery} placeholder="Search by freelancer or task" autoCorrect={false} />
            <SelectField
              label="Status"
              value={filter}
              onChange={setFilter}
              options={[{ value: "all", label: "All statuses" }, ...PROPOSAL_FILTER_STATUSES.map((value) => ({ value, label: statusLabel(value) }))]}
            />
            {data.data ? (
              <Text variant="small" tone="muted">
                Showing {visible.length} of {cards.length} proposals
              </Text>
            ) : null}
          </>
        ) : null}
        <Notice tone="error" message={alert} onDismiss={() => setAlert(null)} />

        {error ? (
          <ErrorState title="Proposals unavailable" message={errorMessage(error)} onRetry={() => void data.refetch()} />
        ) : !data.data ? (
          <>
            <SkeletonCard />
            <SkeletonCard />
          </>
        ) : !visible.length ? (
          <EmptyState
            icon="proposals"
            title={cards.length ? "No proposals match" : "No proposals yet"}
            body={cards.length ? "Try another status or search term." : slug ? "New proposals will appear here." : "New proposals for your tasks will appear here."}
          />
        ) : (
          visible.map((card) => {
            const { proposal, job, profile } = card;
            const name = nameOf(card);
            const hourly = job?.engagement_type === "hourly";
            const amount = hourly ? proposal.proposed_rate_minor : proposal.proposed_budget_minor;
            const letter = String(proposal.cover_letter || "").trim();
            const actions = proposalReviewActions(proposal);
            const busy = shortlist.isPending || reject.isPending || message.isPending;
            return (
              <Card key={proposal.id} onPress={() => router.push(clientRoutes.proposal(proposal.id), ANCHOR)} accessibilityLabel={`Proposal from ${name}`}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Avatar name={name} uri={card.avatarUrl} size={44} />
                  <View style={{ flex: 1 }}>
                    <Text variant="heading" numberOfLines={1}>
                      {name}
                    </Text>
                    <Text variant="small" tone="secondary" numberOfLines={1}>
                      {safePublicProfessionalTitle(profile?.professional_title, "Public profile limited")}
                    </Text>
                  </View>
                  <StatusChip label={statusLabel(proposal.status)} tone={statusTone(proposal.status)} />
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 6 }}>
                  {!slug ? <Fact label="Task" value={job?.title || "Task unavailable"} /> : null}
                  <Fact label={slug ? "Proposal amount" : "Offer"} value={`${formatMoney(amount, proposal.currency)}${hourly ? "/hr" : ""}`} />
                  <Fact label="Duration" value={proposal.estimated_duration || "Not specified"} />
                  {!slug ? <Fact label="Submitted" value={formatDate(proposal.submitted_at)} /> : null}
                </View>
                <Text tone="secondary" numberOfLines={4}>
                  {letter ? (letter.length > 260 ? `${letter.slice(0, 257)}…` : letter) : "No cover letter was provided."}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <Button title="Message" icon="messages" variant="outline" size="sm" fullWidth={false} disabled={busy} onPress={() => message.mutate(card)} />
                  {actions.shortlist ? <Button title="Shortlist" variant="outline" size="sm" fullWidth={false} disabled={busy} onPress={() => shortlist.mutate(card)} /> : null}
                  {actions.offer ? <Button title="Send offer" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.proposal(proposal.id, "offer"), ANCHOR)} /> : null}
                  {actions.reject ? <Button title="Reject" variant="danger" size="sm" fullWidth={false} disabled={busy} onPress={() => setRejecting(card)} /> : null}
                </View>
              </Card>
            );
          })
        )}
      </Screen>
      <RejectSheet
        visible={Boolean(rejecting)}
        freelancerName={rejecting ? nameOf(rejecting, "The freelancer") : ""}
        busy={reject.isPending}
        onCancel={() => setRejecting(null)}
        onConfirm={(reason) => rejecting && reject.mutate({ card: rejecting, reason })}
      />
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2, maxWidth: "100%" }}>
      <Text variant="kicker" tone="muted">
        {label}
      </Text>
      <Text variant="bodyStrong" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}
