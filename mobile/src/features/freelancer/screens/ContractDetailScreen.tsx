import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Pressable, View } from "react-native";

import {
  addWorkDiaryEntry,
  changeContractState,
  changeMilestoneState,
  loadContractWorkspace,
  removeWorkDiaryEntry,
  submitMilestoneWork,
  type ContractWorkspace,
  type DeliverableFile,
} from "@/api/contracts";
import { errorMessage } from "@/api/errors";
import { startContractConversation } from "@/api/messaging";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, ErrorState, Icon, LoadingState, Screen, StatusChip, Text, TextField, useConfirm, useToast } from "@/ui";
import { formatDate, formatDateTime, formatMoney } from "@/utils/format";

import {
  CONTRACT_HOLD_BANNER,
  contractActions,
  contractProgress,
  contractValue,
  DELIVERABLE_PICKER_TYPES,
  deliverableMimeType,
  FREELANCER_CLOSE_GUIDANCE,
  formatWorkDuration,
  fundingLabel,
  localDateValue,
  MILESTONE_SUCCESS,
  milestoneActions,
  milestoneNextStep,
  statusLabel,
  TEST_FUNDING_BANNER,
  validateSubmission,
  validateWorkDiaryEntry,
  type ContractRow,
  type DeliverableRow,
  type MilestoneRow,
} from "../contracts";
import { Fact, FactGrid, Notice, ProgressBar, SectionHeader, statusTone, useFreelancerLiveUpdates } from "../ui";

/** Freelancer contract workspace (web contracts renderWorkspace). */
export function ContractDetailScreen({ contractId }: { contractId: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  useFreelancerLiveUpdates(userId);
  const query = useQuery({ queryKey: queryKeys.contractDetail(userId, contractId), queryFn: () => loadContractWorkspace(userId, contractId), enabled: Boolean(userId) });
  const back = () => (router.canGoBack() ? router.back() : router.navigate("/freelancer/contracts"));
  const header = <TabStackHeader title="Contract" kicker="Private workspace" onBack={back} />;

  if (query.isPending)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Retrieving milestones, signed deliverables, and activity…" />
      </Screen>
    );
  if (query.isError || !query.data)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <ErrorState
          title="Contract unavailable"
          message={query.isError ? errorMessage(query.error) : "This contract is unavailable or you are not a participant."}
          onRetry={() => void query.refetch()}
        />
      </Screen>
    );
  return <Workspace data={query.data} header={header} refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />;
}

function useRefreshContract() {
  const { userId } = useWorkspace();
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.contracts(userId) }), queryClient.invalidateQueries({ queryKey: queryKeys.earnings(userId) })]);
}

function Workspace({ data, header, refreshing, onRefresh }: { data: ContractWorkspace; header: React.ReactNode; refreshing: boolean; onRefresh: () => void }) {
  const { contract, summary, milestones, deliverables, events } = data;
  const router = useRouter();
  const toast = useToast();
  const refresh = useRefreshContract();
  const [busy, setBusy] = useState<string | null>(null);
  const progress = contractProgress(milestones);
  const planned = milestones.filter((item) => !["cancelled", "refunded"].includes(item.status)).reduce((sum, item) => sum + Number(item.amount_minor || 0), 0);
  const actions = contractActions(contract, "freelancer");

  const openConversation = async () => {
    setBusy("message");
    try {
      const conversationId = await startContractConversation(contract.id);
      if (conversationId) router.push({ pathname: "/messages/[id]", params: { id: conversationId } });
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  };

  const changeState = async (next: "paused" | "active") => {
    setBusy(next);
    try {
      await changeContractState(contract.id, next);
      toast.show(`Contract ${statusLabel(next).toLowerCase()}.`);
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  return (
    <Screen edges={["left", "right"]} header={header} keyboard refreshing={refreshing} onRefresh={onRefresh}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <StatusChip label={statusLabel(contract.status)} tone={statusTone(contract.status)} />
          <Text variant="small" tone="muted">{`${statusLabel(contract.contract_type)} contract`}</Text>
        </View>
        <Text variant="title" accessibilityRole="header">
          {contract.title}
        </Text>
        <Text tone="secondary">{`${summary.company_name || summary.client_name || "GoWorkora client"} with ${summary.freelancer_name || "GoWorkora freelancer"}`}</Text>
      </View>

      <Card>
        <FactGrid>
          <Fact label="Contract value" value={contractValue(contract)} />
          <Fact label="Funding" value={fundingLabel(contract.funding_status)} />
          <Fact label="Currency" value={`${contract.currency} · fee ${Number(contract.platform_fee_rate_basis_points || 0) / 100}%`} />
          <Fact label="Deadline" value={contract.deadline_at ? formatDate(contract.deadline_at) : "Not set"} />
        </FactGrid>
      </Card>

      {contract.status === "disputed" ? (
        <Notice tone="danger" title={CONTRACT_HOLD_BANNER.title} body={CONTRACT_HOLD_BANNER.body}>
          <Button title="View dispute" icon="external" size="sm" variant="outline" fullWidth={false} onPress={() => void openWebsite(`/app/disputes?contract=${encodeURIComponent(contract.id)}`)} />
        </Notice>
      ) : null}
      {contract.funding_status === "test_funded" ? <Notice tone="warning" title={TEST_FUNDING_BANNER.title} body={TEST_FUNDING_BANNER.body} /> : null}

      <View style={{ gap: 10 }}>
        <SectionHeader kicker="Delivery plan" title="Milestones" />
        <ProgressBar percent={progress.percent} label="Delivery progress" />
        <Text variant="bodyStrong">{`${progress.completedCount} of ${progress.totalCount} milestones approved`}</Text>
        <Text variant="small" tone="muted">
          {`${progress.inProgressCount} in progress · ${formatMoney(planned, contract.currency)} planned${contract.contract_type !== "hourly" && Number(contract.total_value_minor) > 0 ? ` of ${formatMoney(contract.total_value_minor, contract.currency)}` : ""}`}
        </Text>
        {milestones.length ? (
          milestones.map((milestone, index) => (
            <MilestoneCard
              key={milestone.id}
              index={index}
              contract={contract}
              milestone={milestone}
              versions={deliverables.filter((item) => item.milestone_id === milestone.id)}
            />
          ))
        ) : (
          <Card>
            <Text variant="bodyStrong">No milestones yet</Text>
            <Text tone="secondary">The client has not added milestones yet.</Text>
          </Card>
        )}
      </View>

      {contract.contract_type === "hourly" ? <WorkDiary data={data} /> : null}

      <View style={{ gap: 10 }}>
        <SectionHeader kicker="Permanent record" title="Contract activity" />
        {events.length ? (
          events.map((event) => (
            <View key={event.id} style={{ flexDirection: "row", gap: 10 }}>
              <Icon name="history" size={16} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{statusLabel(event.event_type)}</Text>
                <Text variant="small" tone="muted">
                  {formatDateTime(event.created_at)}
                </Text>
                {event.metadata?.reason ? (
                  <Text variant="small" tone="secondary">
                    {event.metadata.reason}
                  </Text>
                ) : null}
              </View>
              {event.to_status ? <StatusChip label={statusLabel(event.to_status)} tone={statusTone(event.to_status)} dot={false} /> : null}
            </View>
          ))
        ) : (
          <Text tone="muted">Contract activity will appear here.</Text>
        )}
      </View>

      <Card>
        <Text variant="kicker" tone="muted">
          Schedule
        </Text>
        <FactGrid>
          <Fact label="Started" value={contract.started_at ? formatDate(contract.started_at) : "Not set"} />
          <Fact label="Completed" value={contract.completed_at ? formatDate(contract.completed_at) : "Not set"} />
          <Fact label="Client" value={summary.client_name || "GoWorkora client"} />
          <Fact label="Job" value={summary.job_title || contract.title} />
        </FactGrid>
        {summary.job_slug ? (
          <Button
            title="View original job"
            variant="outline"
            size="sm"
            fullWidth={false}
            onPress={() => router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: summary.job_slug ?? "" } }, { withAnchor: true })}
          />
        ) : null}
      </Card>

      <Button title="Open conversation" icon="messages" variant="outline" loading={busy === "message"} onPress={() => void openConversation()} />

      {actions.includes("pause") || actions.includes("resume") ? (
        <View style={{ gap: 8 }}>
          {actions.includes("pause") ? <Button title="Pause contract" variant="outline" loading={busy === "paused"} onPress={() => void changeState("paused")} /> : null}
          {actions.includes("resume") ? <Button title="Resume contract" loading={busy === "active"} onPress={() => void changeState("active")} /> : null}
          {actions.includes("dispute") ? (
            <Button title="Open dispute" variant="ghost" icon="external" onPress={() => void openWebsite(`/app/disputes?contract=${encodeURIComponent(contract.id)}`)} />
          ) : null}
          <Text variant="small" tone="muted">
            {FREELANCER_CLOSE_GUIDANCE}
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

function MilestoneCard({ milestone, contract, index, versions }: { milestone: MilestoneRow; contract: ContractRow; index: number; versions: DeliverableRow[] }) {
  const { userId } = useWorkspace();
  const { colors } = useTheme();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshContract();
  const actions = milestoneActions(milestone, "freelancer", contract);
  const next = milestoneNextStep(milestone, contract);
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<DeliverableFile | null>(null);
  const [busy, setBusy] = useState<"start" | "submit" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState(false);

  async function start() {
    setBusy("start");
    try {
      await changeMilestoneState(milestone.id, "in_progress");
      toast.show(MILESTONE_SUCCESS.in_progress ?? "Work started.");
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  async function pick() {
    const result = await DocumentPicker.getDocumentAsync({ type: DELIVERABLE_PICKER_TYPES, copyToCacheDirectory: true, multiple: false });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    setFile({ uri: asset.uri, name: asset.name, size: Number(asset.size ?? 0), type: deliverableMimeType(asset.name, asset.mimeType) });
    setProblem(null);
  }

  async function submit() {
    const errors = validateSubmission({ message, file });
    const first = Object.values(errors)[0];
    if (first) {
      setProblem(first);
      return;
    }
    if (
      !(await confirm({
        title: milestone.status === "revision_requested" ? "Submit revised version?" : "Submit for review?",
        message: "The client will approve the work or request a revision.",
        confirmLabel: milestone.status === "revision_requested" ? "Submit revised version" : "Submit for review",
        cancelLabel: "Keep editing",
      }))
    )
      return;
    setBusy("submit");
    setProblem(null);
    try {
      await submitMilestoneWork({ userId, contractId: contract.id, milestoneId: milestone.id, message, file });
      setMessage("");
      setFile(null);
      toast.show("Work submitted for client review.");
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text variant="mono" tone="muted">
          {String(index + 1).padStart(2, "0")}
        </Text>
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <StatusChip label={statusLabel(milestone.status)} tone={statusTone(milestone.status)} />
          {milestone.funding_source === "test" ? <StatusChip label="Test funding" tone="warning" dot={false} /> : null}
        </View>
        <Text variant="bodyStrong">{formatMoney(milestone.amount_minor, milestone.currency)}</Text>
      </View>
      <Text variant="heading">{milestone.title}</Text>
      <Text tone="secondary">{milestone.description || "No additional description."}</Text>
      {next ? (
        <Text variant="small" tone="secondary">
          <Text variant="small" style={{ fontWeight: "600" }}>
            {next.strong}
          </Text>
          {` ${next.rest}`}
        </Text>
      ) : null}
      <FactGrid>
        <Fact label="Due" value={milestone.due_at ? formatDate(milestone.due_at) : "Not set"} style={{ minWidth: "28%" }} />
        <Fact label="Versions" value={String(versions.length)} style={{ minWidth: "28%" }} />
        <Fact label="Updated" value={formatDate(milestone.updated_at)} style={{ minWidth: "28%" }} />
      </FactGrid>
      {versions.length ? (
        <View style={{ gap: 8 }}>
          <Pressable accessibilityRole="button" onPress={() => setShowVersions((value) => !value)} hitSlop={6}>
            <Text variant="label" tone="accent">{`${showVersions ? "Hide" : "View"} ${versions.length} submission version${versions.length === 1 ? "" : "s"}`}</Text>
          </Pressable>
          {showVersions
            ? versions.map((item) => (
                <View key={item.id} style={{ gap: 4, borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 10 }}>
                  <Text variant="bodyStrong">{`Version ${item.version_number} · ${formatDateTime(item.created_at)}`}</Text>
                  {item.message ? <Text tone="secondary">{item.message}</Text> : null}
                  {item.url ? (
                    <Pressable accessibilityRole="link" onPress={() => item.url && void WebBrowser.openBrowserAsync(item.url)}>
                      <Text variant="label" tone="accent">{`Open ${item.file_name || "deliverable"} ↗`}</Text>
                      <Text variant="small" tone="muted">
                        Signed link expires in 10 minutes
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ))
            : null}
        </View>
      ) : null}
      {actions.includes("start") ? <Button title="Start work" loading={busy === "start"} onPress={() => void start()} /> : null}
      {actions.includes("submit") ? (
        <View style={{ gap: 10 }}>
          <TextField label="Submission message" multiline value={message} onChangeText={setMessage} maxLength={10000} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={file ? `Deliverable ${file.name}. Choose another file` : "Choose deliverable file"}
            onPress={() => void pick()}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              padding: 14,
              borderRadius: 12,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.lineStrong,
              backgroundColor: pressed ? colors.panelHover : "transparent",
            })}
          >
            <Icon name="upload" size={20} color={colors.text2} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {file?.name || "Choose deliverable file"}
              </Text>
              <Text variant="small" tone="muted">
                Optional · 25 MB maximum
              </Text>
            </View>
            {file ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Remove file" hitSlop={10} onPress={() => setFile(null)}>
                <Icon name="close" size={18} color={colors.text3} />
              </Pressable>
            ) : null}
          </Pressable>
          {problem ? (
            <Text variant="small" tone="danger" accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <Button
            title={milestone.status === "revision_requested" ? "Submit revised version" : "Submit for review"}
            loading={busy === "submit"}
            loadingTitle="Uploading…"
            onPress={() => void submit()}
          />
        </View>
      ) : null}
    </Card>
  );
}

function WorkDiary({ data }: { data: ContractWorkspace }) {
  const { userId } = useWorkspace();
  const toast = useToast();
  const refresh = useRefreshContract();
  const canRecord = data.contract.status === "active";
  const [workDate, setWorkDate] = useState(localDateValue());
  const [hours, setHours] = useState("");
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const total = data.diary.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);

  async function record() {
    const values = { contractId: data.contract.id, workDate, hours, memo };
    const first = Object.values(validateWorkDiaryEntry(values))[0];
    if (first) {
      setProblem(first);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await addWorkDiaryEntry(userId, { ...values, billable: true });
      setHours("");
      setMemo("");
      toast.show("Work diary entry recorded.");
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function remove(id: string) {
    try {
      await removeWorkDiaryEntry(id);
      toast.show("Work diary entry removed.");
    } catch (error) {
      toast.show(errorMessage(error), "error");
    } finally {
      await refresh();
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <SectionHeader kicker="Recorded activity" title={`Work diary · ${formatWorkDuration(total)}`} />
      {canRecord ? (
        <Card>
          <Text variant="bodyStrong">Add completed work</Text>
          <Text variant="small" tone="muted">
            Entries must belong to your active hourly contract. Recording time does not bill a client or guarantee payment.
          </Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField label="Work date" placeholder="YYYY-MM-DD" value={workDate} onChangeText={setWorkDate} autoCapitalize="none" />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Hours" keyboardType="decimal-pad" value={hours} onChangeText={setHours} />
            </View>
          </View>
          <TextField label="Work memo" multiline placeholder="Describe the work completed for this contract." value={memo} onChangeText={setMemo} maxLength={2000} />
          {problem ? (
            <Text variant="small" tone="danger" accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <Button title="Record time" icon="clock" loading={busy} onPress={() => void record()} />
        </Card>
      ) : null}
      {data.diary.length ? (
        data.diary.map((entry) => (
          <Card key={entry.id} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text variant="bodyStrong">{formatDate(`${entry.work_date}T12:00:00`)}</Text>
              <Text variant="bodyStrong">{formatWorkDuration(entry.minutes)}</Text>
            </View>
            <Text tone="secondary">{entry.memo}</Text>
            <Text variant="small" tone="muted">{`${entry.billable ? "Billable" : "Non-billable"} · ${entry.status}`}</Text>
            {entry.status === "recorded" ? <Button title="Remove" size="sm" variant="ghost" fullWidth={false} onPress={() => void remove(entry.id)} /> : null}
          </Card>
        ))
      ) : (
        <Text tone="muted">Record completed time once an hourly contract is active.</Text>
      )}
    </View>
  );
}
