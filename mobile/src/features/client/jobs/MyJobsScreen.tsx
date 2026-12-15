import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { changeJobStatus, clientJobKeys, duplicateJob, listManagedJobs, type ManagedJob } from "@/api/clientJobs";
import { errorMessage } from "@/api/errors";
import { Sheet } from "@/features/client/components/Sheet";
import { Notice } from "@/features/client/components/fields";
import { statusTone, useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Button, Card, EmptyState, ErrorState, ListRow, Screen, SegmentedTabs, SkeletonCard, StatusChip, Text, useConfirm, useToast } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";

import { JOB_STATE_CONFIRMATIONS, JOB_STATE_DONE, compensation, jobManageActions, statusLabel, type JobAction } from "./jobRules";

type Filter = "all" | "live" | "draft" | "ended";
const FILTERS: Record<Filter, (status: string) => boolean> = {
  all: () => true,
  live: (status) => status === "published" || status === "paused",
  draft: (status) => status === "draft",
  ended: (status) => ["closed", "filled", "cancelled"].includes(status),
};

const ACTION_STATE: Partial<Record<JobAction, string>> = { publish: "published", reopen: "published", pause: "paused", close: "closed", cancel: "cancelled" };
const ACTION_LABEL: Record<JobAction, string> = {
  edit: "Edit",
  proposals: "Proposals",
  duplicate: "Duplicate",
  publish: "Publish",
  pause: "Pause",
  close: "Close",
  reopen: "Reopen",
  cancel: "Cancel",
};

/** My jobs (web renderManage): statuses, proposal counts and the actions the member's role allows. */
export function MyJobsScreen() {
  const { userId } = useWorkspace();
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const access = useClientAccess();
  const [filter, setFilter] = useState<Filter>(params.status === "draft" ? "draft" : params.status === "published" ? "live" : "all");
  const [menuJob, setMenuJob] = useState<ManagedJob | null>(null);
  const [alert, setAlert] = useState<string | null>(null);

  const jobs = useQuery({
    queryKey: clientJobKeys.list(userId),
    queryFn: () => listManagedJobs(userId, access.data!),
    enabled: Boolean(access.data),
  });

  const stateChange = useMutation({
    mutationFn: ({ job, next }: { job: ManagedJob; next: string }) => changeJobStatus(job.id, next),
    onSuccess: (_, { next }) => {
      setAlert(null);
      toast.show(JOB_STATE_DONE[next] || "Task updated.");
      void queryClient.invalidateQueries({ queryKey: clientJobKeys.all(userId) });
    },
    onError: (error) => setAlert(errorMessage(error)),
  });

  const duplicate = useMutation({
    mutationFn: (job: ManagedJob) => duplicateJob(job.id),
    onSuccess: (slug) => {
      void queryClient.invalidateQueries({ queryKey: clientJobKeys.all(userId) });
      router.push(clientRoutes.editJob(slug), ANCHOR);
    },
    onError: (error) => setAlert(errorMessage(error)),
  });

  async function run(job: ManagedJob, action: JobAction) {
    setMenuJob(null);
    if (action === "edit") return router.push(clientRoutes.editJob(job.slug), ANCHOR);
    if (action === "proposals") return router.push(clientRoutes.jobProposals(job.slug), ANCHOR);
    if (action === "duplicate") return duplicate.mutate(job);
    const next = ACTION_STATE[action];
    if (!next) return;
    const confirmation = JOB_STATE_CONFIRMATIONS[next];
    if (confirmation && !(await confirm(confirmation))) return;
    stateChange.mutate({ job, next });
  }

  const rows = useMemo(() => (jobs.data ?? []).filter((job) => FILTERS[filter](job.status)), [jobs.data, filter]);
  const canManage = Boolean(access.data?.canManageJobs);
  const busy = stateChange.isPending || duplicate.isPending;
  const error = access.error ?? jobs.error;

  return (
    <Screen edges={["left", "right"]} refreshing={jobs.isRefetching} onRefresh={() => void jobs.refetch()}>
      <View style={{ gap: 6 }}>
        <Text variant="kicker" tone="accent">
          Client workspace
        </Text>
        <Text variant="title">Tasks and hiring activity</Text>
        <Text tone="secondary">
          {canManage || !access.data
            ? "Post tasks, review proposals and pause or close listings when you have hired."
            : "Review company tasks with actions matched to your assigned role."}
        </Text>
      </View>
      {access.data ? (
        canManage ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Post a task" icon="add" style={{ flex: 1 }} onPress={() => router.push(clientRoutes.newJob, ANCHOR)} />
            <Button title="Proposals" variant="outline" style={{ flex: 1 }} onPress={() => router.push(clientRoutes.proposals(), ANCHOR)} />
          </View>
        ) : access.data.canRecruit ? (
          <Button title="Find talent" variant="outline" onPress={() => router.navigate(clientRoutes.talent)} />
        ) : null
      ) : null}

      <SegmentedTabs<Filter>
        value={filter}
        onChange={setFilter}
        segments={[
          { value: "all", label: "All" },
          { value: "live", label: "Live" },
          { value: "draft", label: "Drafts" },
          { value: "ended", label: "Ended" },
        ]}
      />
      <Notice tone="error" message={alert} onDismiss={() => setAlert(null)} />

      {error ? (
        <ErrorState title="Tasks unavailable" message={errorMessage(error)} onRetry={() => void (access.error ? access.refetch() : jobs.refetch())} />
      ) : !jobs.data ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : !jobs.data.length ? (
        canManage ? (
          <EmptyState icon="work" title="Post your first task" body="Create a private draft and publish when ready." actionTitle="Create draft" onAction={() => router.push(clientRoutes.newJob, ANCHOR)} />
        ) : (
          <EmptyState icon="work" title="No company tasks to show" body="Your company role is read-only. Ask an owner or hiring manager when task changes are needed." />
        )
      ) : !rows.length ? (
        <EmptyState icon="work" title="No tasks match" body="Try another filter." />
      ) : (
        rows.map((job) => {
          const actions = jobManageActions(job.status, canManage);
          const primary = actions.find((action) => action === "publish" || action === "reopen" || action === "pause");
          return (
            <Card key={job.id}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <StatusChip label={statusLabel(job.status)} tone={statusTone(job.status)} />
                  <Text variant="heading">{job.title}</Text>
                  <Text variant="small" tone="secondary">
                    {compensation(job, formatMoney)} · Updated {formatDate(job.updated_at)}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text variant="title">{canManage ? String(job.proposalCount) : "Read only"}</Text>
                  <Text variant="small" tone="muted">
                    {canManage ? "Proposals" : statusLabel(access.data?.companyRole || "viewer")}
                  </Text>
                </View>
              </View>
              {canManage ? (
                <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                  <Button title="Edit" variant="outline" size="sm" fullWidth={false} onPress={() => void run(job, "edit")} />
                  <Button title="Proposals" variant="outline" size="sm" fullWidth={false} onPress={() => void run(job, "proposals")} />
                  {primary ? (
                    <Button
                      title={ACTION_LABEL[primary]}
                      variant={primary === "pause" ? "outline" : "primary"}
                      size="sm"
                      fullWidth={false}
                      disabled={busy}
                      onPress={() => void run(job, primary)}
                    />
                  ) : null}
                  <Button title="More" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`More actions for ${job.title}`} onPress={() => setMenuJob(job)} />
                </View>
              ) : null}
            </Card>
          );
        })
      )}

      <Sheet visible={Boolean(menuJob)} title={menuJob?.title ?? ""} kicker="Task actions" onClose={() => setMenuJob(null)}>
        {menuJob
          ? jobManageActions(menuJob.status, canManage)
              .filter((action) => !["edit", "proposals"].includes(action))
              .map((action) => (
                <ListRow
                  key={action}
                  icon={action === "duplicate" ? "copy" : action === "cancel" || action === "close" ? "close" : "work"}
                  title={ACTION_LABEL[action]}
                  destructive={action === "cancel" || action === "close"}
                  showChevron={false}
                  onPress={() => void run(menuJob, action)}
                />
              ))
          : null}
      </Sheet>
    </Screen>
  );
}
