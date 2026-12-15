import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { clientJobKeys, loadClientDashboard } from "@/api/clientJobs";
import { errorMessage } from "@/api/errors";
import { useAuth } from "@/features/auth/AuthProvider";
import { SectionTitle } from "@/features/client/components/fields";
import { CONTRACTS_IN_PROGRESS } from "@/features/client/contracts/contractRules";
import { statusTone, useClientAccess } from "@/features/client/hooks";
import { statusLabel } from "@/features/client/jobs/jobRules";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { safePublicDisplayName, safePublicProfessionalTitle } from "@/features/client/talent/talentRules";
import { ReviewBanner } from "@/features/profile/ReviewBanner";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Button, Card, ErrorState, ListRow, Screen, SkeletonCard, StatusChip, Text, type IconName } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";
import { useMyAvatar } from "@/features/profile/useMyAvatar";

/** Client dashboard (web features/client/workspace.js renderClientDashboard, trimmed for a phone). */
export function ClientHomeScreen() {
  const { profile, refreshProfile } = useAuth();
  const { userId } = useWorkspace();
  const avatarUrl = useMyAvatar(userId);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, radius } = useTheme();
  const access = useClientAccess();
  const dashboard = useQuery({ queryKey: clientJobKeys.dashboard(userId), queryFn: () => loadClientDashboard(userId, access.data!), enabled: Boolean(access.data) });
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    await Promise.all([refreshProfile(), queryClient.invalidateQueries()]);
    setRefreshing(false);
  }

  const data = dashboard.data;
  const canManage = Boolean(access.data?.canManageJobs);
  const name = profile?.full_name?.trim() || "there";
  const metrics: [string, number, string, Href][] = data
    ? [
        ["Active tasks", data.jobs.filter((job) => ["published", "paused"].includes(job.status)).length, "Published or paused task posts", clientRoutes.jobs],
        ["Draft tasks", data.jobs.filter((job) => job.status === "draft").length, "Drafts you can finish and publish", clientRoutes.jobs],
        ["New proposals", data.proposals.filter((proposal) => proposal.status === "submitted").length, canManage ? "Submitted and waiting for your review" : "Ask a company owner for hiring-manager access", canManage ? clientRoutes.proposals("submitted") : clientRoutes.jobs],
        ["Shortlisted candidates", data.proposals.filter((proposal) => ["shortlisted", "interview"].includes(proposal.status)).length, canManage ? "Shortlisted or in interview" : "Ask a company owner for hiring-manager access", canManage ? clientRoutes.proposals("shortlisted") : clientRoutes.jobs],
        ["Contracts in progress", data.contracts.filter((contract) => CONTRACTS_IN_PROGRESS.includes(contract.status)).length, "Work in progress, including funding and disputes", clientRoutes.contracts],
        ["Pending approvals", data.milestones.filter((milestone) => milestone.status === "submitted").length, "Delivered work waiting for your approval", clientRoutes.contracts],
      ]
    : [];
  const profileMap = new Map((data?.profiles ?? []).map((item) => [item.user_id, item]));
  const jobMap = new Map((data?.jobs ?? []).map((item) => [item.id, item]));
  const attention = (data?.milestones ?? []).filter((milestone) => ["submitted", "awaiting_funding", "revision_requested"].includes(milestone.status)).slice(0, 5);
  const inProgress = (data?.contracts ?? []).filter((contract) => CONTRACTS_IN_PROGRESS.includes(contract.status)).slice(0, 4);

  return (
    <Screen edges={["left", "right"]} refreshing={refreshing} onRefresh={() => void refresh()}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar name={profile?.full_name} uri={avatarUrl} size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title">Welcome, {name.split(" ")[0]}</Text>
          <Text tone="secondary" numberOfLines={1}>
            {profile?.organization || "Client account"}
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

      <Card>
        <Text variant="kicker" tone="accent">
          Hiring workspace
        </Text>
        <Text tone="secondary">Post tasks, review proposals, invite professionals and pay for approved work through escrow-protected milestones.</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {access.data ? (
            canManage ? (
              <Button title="Post a task" icon="add" style={{ flex: 1 }} onPress={() => router.push(clientRoutes.newJob, ANCHOR)} />
            ) : (
              <Button title="View company tasks" style={{ flex: 1 }} onPress={() => router.navigate(clientRoutes.jobs)} />
            )
          ) : null}
          <Button title="Find talent" variant="outline" style={{ flex: 1 }} onPress={() => router.navigate(clientRoutes.talent)} />
        </View>
      </Card>

      {access.error || dashboard.error ? (
        <ErrorState title="We couldn’t load your dashboard" message={errorMessage(access.error ?? dashboard.error, "Your client workspace could not be loaded.")} onRetry={() => void dashboard.refetch()} />
      ) : !data ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {metrics.map(([label, value, note, href]) => (
              <Card key={label} onPress={() => router.navigate(href)} accessibilityLabel={`${label}: ${value}`} style={{ flexBasis: "47%", flexGrow: 1, padding: 12, gap: 4 }}>
                <Text variant="kicker" tone="muted" numberOfLines={1}>
                  {label}
                </Text>
                <Text variant="title">{value.toLocaleString()}</Text>
                <Text variant="small" tone="muted" numberOfLines={2}>
                  {note}
                </Text>
              </Card>
            ))}
          </View>

          <SectionTitle
            kicker="Hiring pipeline"
            title="Recent proposals"
            right={canManage ? <Button title="Review all" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.proposals(), ANCHOR)} /> : undefined}
          />
          {data.proposals.length ? (
            <Panel>
              {data.proposals.slice(0, 5).map((proposal) => {
                const person = profileMap.get(proposal.freelancer_user_id);
                const display = safePublicDisplayName(person?.display_name);
                return (
                  <ListRow
                    key={proposal.id}
                    leading={<Avatar name={display} size={36} />}
                    title={display}
                    subtitle={`${jobMap.get(proposal.job_id)?.title || "Task no longer available"} · ${safePublicProfessionalTitle(person?.professional_title, "Public profile unavailable")}`}
                    trailing={<StatusChip label={statusLabel(proposal.status)} tone={statusTone(proposal.status)} dot={false} />}
                    onPress={() => router.push(clientRoutes.proposal(proposal.id), ANCHOR)}
                  />
                );
              })}
            </Panel>
          ) : (
            <Card>
              <Text variant="bodyStrong">No proposals yet</Text>
              <Text variant="small" tone="secondary">
                {canManage ? "New proposals for tasks your account manages will appear here." : "Only company owners, administrators and hiring managers can review proposals."}
              </Text>
            </Card>
          )}

          <SectionTitle kicker="Task posts" title="Your tasks" right={<Button title="Open all tasks" variant="ghost" size="sm" fullWidth={false} onPress={() => router.navigate(clientRoutes.jobs)} />} />
          {data.jobs.length ? (
            <Panel>
              {data.jobs.slice(0, 5).map((job) => (
                <ListRow
                  key={job.id}
                  title={job.title}
                  subtitle={`${job.category || "Uncategorised"} · updated ${formatDate(job.updated_at)}`}
                  trailing={<StatusChip label={statusLabel(job.status)} tone={statusTone(job.status)} dot={false} />}
                  onPress={canManage ? () => router.push(clientRoutes.editJob(job.slug), ANCHOR) : undefined}
                />
              ))}
            </Panel>
          ) : (
            <Card>
              <Text variant="bodyStrong">No tasks yet</Text>
              <Text variant="small" tone="secondary">
                {canManage ? "Write a draft brief now and publish it when you are ready for proposals." : "Company tasks will appear here when a hiring manager creates them."}
              </Text>
            </Card>
          )}

          <SectionTitle kicker="Delivery" title="Contracts in progress" right={<Button title="Review contracts" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.contracts, ANCHOR)} />} />
          {inProgress.length ? (
            <Panel>
              {inProgress.map((contract) => (
                <ListRow
                  key={contract.id}
                  title={contract.title}
                  subtitle={contract.total_value_minor != null ? formatMoney(contract.total_value_minor, contract.currency) : `${formatMoney(contract.hourly_rate_minor, contract.currency)}/hr`}
                  trailing={<StatusChip label={statusLabel(contract.status)} tone={statusTone(contract.status)} dot={false} />}
                  onPress={() => router.push(clientRoutes.contract(contract.id), ANCHOR)}
                />
              ))}
            </Panel>
          ) : (
            <Card>
              <Text variant="small" tone="secondary">
                Nothing needs your attention right now.
              </Text>
            </Card>
          )}
          {attention.length ? (
            <Card tone="warning">
              <Text variant="kicker" tone="muted">
                Needs your action
              </Text>
              <Text variant="heading">{`${attention.length} milestone${attention.length === 1 ? "" : "s"}`}</Text>
              {attention.map((milestone) => (
                <Pressable key={milestone.id} onPress={() => router.push(clientRoutes.contract(milestone.contract_id), ANCHOR)} accessibilityRole="button">
                  <Text variant="bodyStrong">{milestone.title}</Text>
                  <Text variant="small" tone="secondary">{`${statusLabel(milestone.status)} · ${formatMoney(milestone.amount_minor, milestone.currency)}`}</Text>
                </Pressable>
              ))}
            </Card>
          ) : null}
        </>
      )}

      <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>
        <QuickLink icon="contract" title="Contracts" subtitle="Milestones, approvals and releases" href={clientRoutes.contracts} />
        {access.data?.canViewPayments ? <QuickLink icon="payments" title="Payments" subtitle="Escrow funding and payment history" href={clientRoutes.payments} /> : null}
        <QuickLink icon="company" title="Company" subtitle="Company profile, team members and invitations" href={clientRoutes.company} />
      </View>
    </Screen>
  );

  function QuickLink({ icon, title, subtitle, href }: { icon: IconName; title: string; subtitle: string; href: Href }) {
    return <ListRow icon={icon} title={title} subtitle={subtitle} onPress={() => router.push(href)} />;
  }
}

function Panel({ children }: { children: React.ReactNode }) {
  const { colors, radius } = useTheme();
  return <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, overflow: "hidden" }}>{children}</View>;
}
