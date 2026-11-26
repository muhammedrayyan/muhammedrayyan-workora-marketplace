import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { listContracts } from "@/api/contracts";
import { loadEarningsOverview } from "@/api/earnings";
import { loadRecommendedJobs } from "@/api/jobs";
import { listInvitations, listMyProposals } from "@/api/proposals";
import { queryKeys } from "@/api/queryKeys";
import { useAuth } from "@/features/auth/AuthProvider";
import { ReviewBanner } from "@/features/profile/ReviewBanner";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { canPurchaseDigitalCredits } from "@/lib/platform";
import { Avatar, Button, Card, Screen, SkeletonCard, StatusChip, Text, TextField } from "@/ui";
import { formatCount, formatDate, formatMoney } from "@/utils/format";
import { useMyAvatar } from "@/features/profile/useMyAvatar";

import { CONTRACTS_IN_PROGRESS, CONTRACTS_IN_PROGRESS_HINT } from "../contracts";
import { invitationIsActive, isActiveProposal, statusText } from "../jobs";
import { financialMetric, GOSPARKS_DASHBOARD_COPY, GOSPARKS_UNAVAILABLE } from "../money";
import { JobCard, SectionHeader, statusTone, useFreelancerLiveUpdates } from "../ui";
import { ContractCard } from "./ContractsScreen";

/** Freelancer dashboard (web account-pages dashboardPage, freelancer view). */
export function FreelancerHomeScreen() {
  const { profile, refreshProfile } = useAuth();
  const { userId, unread, goSparks } = useWorkspace();
  const avatarUrl = useMyAvatar(userId);
  const router = useRouter();
  const queryClient = useQueryClient();
  useFreelancerLiveUpdates(userId);
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const enabled = Boolean(userId);
  const proposals = useQuery({ queryKey: queryKeys.myProposals(userId), queryFn: () => listMyProposals(userId), enabled });
  const invitations = useQuery({ queryKey: queryKeys.invitations(userId), queryFn: listInvitations, enabled });
  const contracts = useQuery({ queryKey: queryKeys.contractList(userId), queryFn: listContracts, enabled });
  const earnings = useQuery({ queryKey: queryKeys.earningsOverview(userId), queryFn: () => loadEarningsOverview(userId), enabled });
  const jobs = useQuery({ queryKey: [...queryKeys.freelancerDashboard(userId), "jobs"], queryFn: () => loadRecommendedJobs(12), enabled });

  async function refresh() {
    setRefreshing(true);
    await Promise.all([refreshProfile(), queryClient.invalidateQueries()]);
    setRefreshing(false);
  }

  const activeProposals = (proposals.data ?? []).filter((entry) => isActiveProposal(entry.proposal.status)).length;
  const openInvitations = (invitations.data ?? []).filter((item) => ["pending", "viewed"].includes(item.status));
  const inProgress = (contracts.data ?? []).filter((item) => (CONTRACTS_IN_PROGRESS as readonly string[]).includes(item.contract.status));
  const money = (minor: number, currency: string) => formatMoney(minor, currency);
  const released = earnings.isError ? "Unavailable" : earnings.data ? financialMetric(earnings.data.summary, "released_minor", money) : "—";
  const count = (query: { isError: boolean; data?: unknown }, value: number) => (query.isError ? "—" : query.data ? formatCount(value) : "…");
  const anyError = [proposals, invitations, contracts, earnings, jobs].some((query) => query.isError);
  const name = profile?.full_name?.trim() || "there";

  const overview: { label: string; value: string; note: string; onPress: () => void }[] = [
    { label: "Active proposals", value: count(proposals, activeProposals), note: "Submitted, viewed, shortlisted or interviewing", onPress: () => router.navigate("/freelancer/proposals") },
    { label: "Open invitations", value: count(invitations, openInvitations.length), note: "Client invitations awaiting action", onPress: () => router.push("/freelancer/invitations") },
    { label: "Contracts in progress", value: count(contracts, inProgress.length), note: CONTRACTS_IN_PROGRESS_HINT, onPress: () => router.push("/freelancer/contracts") },
    { label: "Released earnings", value: released, note: "Paid to you, after fees", onPress: () => router.push("/freelancer/earnings") },
    { label: "Unread messages", value: formatCount(unread.messages), note: "Across all your conversations", onPress: () => router.navigate("/freelancer/messages") },
    { label: "GoSparks", value: goSparks === null ? "—" : formatCount(goSparks), note: "Credits for proposals", onPress: () => router.push("/freelancer/gosparks") },
  ];

  return (
    <Screen edges={["left", "right"]} refreshing={refreshing} onRefresh={() => void refresh()}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar name={profile?.full_name} uri={avatarUrl} size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title">{`Welcome, ${name.split(" ")[0]}`}</Text>
          <Text tone="secondary" numberOfLines={1}>
            {profile?.headline || "Freelancer account"}
          </Text>
        </View>
        {profile?.is_demo ? <StatusChip label="Demo" tone="info" /> : null}
      </View>
      {profile?.is_demo ? (
        <Card tone="warning">
          <Text variant="small">You are viewing a GoWorkora demonstration account. Information and transactions in this account are fictional.</Text>
        </Card>
      ) : null}
      <ReviewBanner profile={profile} />
      {anyError ? (
        <Card tone="danger">
          <Text variant="small">Some dashboard figures could not be loaded. Pull to refresh to try again.</Text>
        </Card>
      ) : null}

      <TextField
        label="Search published jobs"
        placeholder="Search for jobs, skills or categories"
        value={search}
        onChangeText={setSearch}
        returnKeyType="search"
        onSubmitEditing={() => router.navigate({ pathname: "/freelancer/find-work", params: { q: search.trim() } })}
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {overview.map((item) => (
          <Card key={item.label} onPress={item.onPress} accessibilityLabel={`${item.label}: ${item.value}`} style={{ width: "47%", flexGrow: 1, gap: 4, padding: 14 }}>
            <Text variant="kicker" tone="muted" numberOfLines={2}>
              {item.label}
            </Text>
            <Text variant="heading" tone={item.label === "GoSparks" ? "accent" : "default"} numberOfLines={2}>
              {item.value}
            </Text>
            <Text variant="small" tone="muted" numberOfLines={2}>
              {item.note}
            </Text>
          </Card>
        ))}
      </View>

      <View style={{ gap: 12 }}>
        <SectionHeader kicker="Your work" title="Contracts in progress" actionLabel="View all" onAction={() => router.push("/freelancer/contracts")} />
        {contracts.isPending ? (
          <SkeletonCard />
        ) : inProgress.length ? (
          inProgress.slice(0, 3).map((item) => (
            <ContractCard key={item.contract.id} item={item} onPress={() => router.push({ pathname: "/freelancer/contracts/[id]", params: { id: item.contract.id } }, { withAnchor: true })} />
          ))
        ) : (
          <Text tone="muted">Accepted proposals will appear here.</Text>
        )}
      </View>

      <View style={{ gap: 12 }}>
        <SectionHeader kicker="Client interest" title="Invitations" actionLabel="Open invitations" onAction={() => router.push("/freelancer/invitations")} />
        {invitations.isPending ? (
          <SkeletonCard />
        ) : invitations.data?.length ? (
          invitations.data.slice(0, 3).map((invitation) => (
            <Card
              key={invitation.invitation_id}
              onPress={() =>
                invitation.job_slug && invitationIsActive(invitation)
                  ? router.push("/freelancer/invitations")
                  : invitation.job_slug && router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: invitation.job_slug } }, { withAnchor: true })
              }
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <StatusChip label={statusText(invitation.status)} tone={statusTone(invitation.status)} />
                <Text variant="small" tone="muted">
                  {invitation.expires_at ? `Expires ${formatDate(invitation.expires_at)}` : "No expiry date"}
                </Text>
              </View>
              <Text variant="heading">{invitation.job_title || "Invitation details"}</Text>
              <Text tone="secondary" numberOfLines={2}>
                {invitation.message || "A client invited you to review this opportunity."}
              </Text>
            </Card>
          ))
        ) : (
          <Card>
            <Text variant="bodyStrong">No invitations received yet.</Text>
            <Text tone="secondary">When a client invites you to a job, it appears here. A complete profile helps clients find you.</Text>
          </Card>
        )}
      </View>

      <Card tone="accent">
        <Text variant="kicker" tone="muted">
          GoSparks · Credits for proposals
        </Text>
        <Text variant="display" tone="accent">
          {goSparks === null ? "—" : formatCount(goSparks)}
        </Text>
        <Text tone="secondary">{goSparks === null ? GOSPARKS_UNAVAILABLE : GOSPARKS_DASHBOARD_COPY}</Text>
        <Button
          title={canPurchaseDigitalCredits() ? "Buy or review GoSparks" : "Review GoSparks"}
          variant="outline"
          size="sm"
          fullWidth={false}
          onPress={() => router.push("/freelancer/gosparks")}
        />
      </Card>

      <View style={{ gap: 12 }}>
        <SectionHeader kicker="Public marketplace" title="Jobs for you" actionLabel="Open Find Work" onAction={() => router.navigate("/freelancer/find-work")} />
        {jobs.isPending ? (
          <SkeletonCard />
        ) : jobs.data?.length ? (
          jobs.data.slice(0, 5).map((job) => (
            <JobCard key={job.id} job={job} showCost onPress={() => router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: job.slug } }, { withAnchor: true })} />
          ))
        ) : (
          <Card>
            <Text variant="bodyStrong">No public jobs are available right now.</Text>
            <Text tone="secondary">New published opportunities will appear here. You can still review saved jobs or strengthen your profile.</Text>
          </Card>
        )}
      </View>
    </Screen>
  );
}
