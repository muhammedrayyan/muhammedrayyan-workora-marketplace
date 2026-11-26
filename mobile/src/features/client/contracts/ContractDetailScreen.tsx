import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { View } from "react-native";

import {
  changeContractState,
  changeMilestoneState,
  clientContractKeys,
  invokeMilestonePayment,
  loadContractWorkspace,
  loadPaymentMode,
  reorderDraftMilestones,
  saveMilestone,
  startContractConversation,
  updateContractDeadline,
  type ContractWorkspace,
} from "@/api/clientContracts";
import { errorMessage } from "@/api/errors";
import { DateTimeField, Facts, Notice, SectionTitle } from "@/features/client/components/fields";
import { statusTone } from "@/features/client/hooks";
import { fromLocalDateTimeInput, toLocalDateTimeInput } from "@/features/client/jobs/jobRules";
import { ANCHOR, clientRoutes, openConversation } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, EmptyState, LoadingState, Screen, StatusChip, Text, TextField, useConfirm, useToast } from "@/ui";
import { formatDate, formatDateTime, formatMoney } from "@/utils/format";

import { contractValue } from "./ContractsListScreen";
import {
  CONTRACT_CONFIRMATIONS,
  FUNDING_LABELS,
  MILESTONE_SUCCESS,
  RELEASE_CONFIRMATION,
  canCompleteContract,
  contractActions,
  contractProgress,
  majorToMinor,
  milestoneActions,
  milestoneBudget,
  milestoneBudgetMessage,
  statusLabel,
  validateMilestoneDraft,
  type MilestoneRow,
} from "./contractRules";

type Editor = { id: string | null; title: string; amount: string; due: string; description: string };
const EMPTY_EDITOR: Editor = { id: null, title: "", amount: "", due: "", description: "" };

/** Client contract workspace (web contracts renderWorkspace + bindWorkspace). */
export function ContractDetailScreen({ contractId }: { contractId: string }) {
  const { userId } = useWorkspace();
  const queryClient = useQueryClient();
  const workspace = useQuery({ queryKey: clientContractKeys.detail(userId, contractId), queryFn: () => loadContractWorkspace(contractId) });
  const mode = useQuery({ queryKey: clientContractKeys.paymentMode(), queryFn: loadPaymentMode, staleTime: 5 * 60_000 });

  if (workspace.isPending) return <Shell><LoadingState label="Retrieving milestones, signed deliverables, and activity…" /></Shell>;
  if (!workspace.data)
    return (
      <Shell>
        <EmptyState icon="contract" title="Contract unavailable" body="This contract is unavailable or you are not a participant." actionTitle="Try again" onAction={() => void workspace.refetch()} />
      </Shell>
    );
  return (
    <Workspace
      data={workspace.data}
      refreshing={workspace.isRefetching}
      paymentCopy={mode.data}
      onRefresh={() => workspace.refetch()}
      onChanged={async () => {
        await workspace.refetch();
        void queryClient.invalidateQueries({ queryKey: clientContractKeys.list(userId) });
        void queryClient.invalidateQueries({ queryKey: ["payments", userId] });
      }}
    />
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Stack.Screen options={{ title: "Contract" }} />
      <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
        {children}
      </Screen>
    </>
  );
}

function Workspace({
  data,
  refreshing,
  paymentCopy,
  onRefresh,
  onChanged,
}: {
  data: ContractWorkspace;
  refreshing: boolean;
  paymentCopy: Awaited<ReturnType<typeof loadPaymentMode>> | undefined;
  onRefresh: () => unknown;
  onChanged: () => Promise<void>;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const { colors, radius } = useTheme();
  const { contract, info, milestones, deliverables, events } = data;
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editor, setEditor] = useState<Editor>(EMPTY_EDITOR);
  const [reason, setReason] = useState("");
  const [deadline, setDeadline] = useState(toLocalDateTimeInput(contract.deadline_at));

  const actions = contractActions(contract, "client");
  const progress = contractProgress(milestones);
  const planned = milestoneBudget(contract, milestones);
  const drafts = milestones.filter((item) => item.status === "draft");
  const canComplete = canCompleteContract(contract, "client", milestones);
  const money = (minor: number) => formatMoney(minor, contract.currency);
  const editing = milestoneBudget(contract, milestones, { editingId: editor.id, amountMinor: majorToMinor(editor.amount) || 0 });
  const budgetLine = milestoneBudgetMessage(editing, money);
  const editorOpen = ["pending_funding", "active", "paused"].includes(contract.status);

  async function run(key: string, action: () => Promise<unknown>, success: string) {
    setBusy(key);
    try {
      await action();
      await onChanged();
      setAlert({ tone: "success", message: success });
      toast.show(success);
      return true;
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function milestoneState(milestone: MilestoneRow, next: string) {
    const note = notes[milestone.id] || "";
    if (["revision_requested", "cancelled"].includes(next) && note.trim().length < 5) return setAlert({ tone: "error", message: "Add a short action note first." });
    const ok = await run(`${milestone.id}:${next}`, () => changeMilestoneState(milestone.id, next, note), MILESTONE_SUCCESS[next] || `Milestone ${statusLabel(next).toLowerCase()}.`);
    if (ok) setNotes((current) => ({ ...current, [milestone.id]: "" }));
  }

  async function payment(milestone: MilestoneRow, action: "fund" | "release") {
    if (action === "release" && !(await confirm(RELEASE_CONFIRMATION))) return;
    setBusy(`${milestone.id}:${action}`);
    try {
      const result = await invokeMilestonePayment(action, milestone.id);
      if (result.kind === "checkout") {
        // Stripe Checkout opens in the in-app browser; refresh when the member returns.
        await WebBrowser.openBrowserAsync(result.url);
        await onChanged();
      } else {
        await onChanged();
        setAlert({ tone: "success", message: paymentCopy?.releaseDone ?? "Payment release submitted." });
      }
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function saveEditor() {
    const dueIso = fromLocalDateTimeInput(editor.due);
    const errors = validateMilestoneDraft({ title: editor.title, amount: editor.amount, dueAt: dueIso });
    const first = Object.values(errors)[0];
    if (first) return setAlert({ tone: "error", message: first });
    const amountMinor = majorToMinor(editor.amount)!;
    const ok = await run(
      "editor",
      () => saveMilestone({ contractId: contract.id, milestoneId: editor.id, title: editor.title, description: editor.description, amountMinor, dueAt: dueIso }),
      editor.id ? "Draft milestone updated." : "Draft milestone created.",
    );
    if (ok) setEditor(EMPTY_EDITOR);
  }

  async function contractState(next: string) {
    if (["cancelled", "disputed"].includes(next) && reason.trim().length < 5) return setAlert({ tone: "error", message: "Add a short reason before continuing." });
    const confirmation = CONTRACT_CONFIRMATIONS[next];
    if (confirmation && !(await confirm(confirmation))) return;
    await run(`contract:${next}`, () => changeContractState(contract.id, next, reason), `Contract ${statusLabel(next).toLowerCase()}.`);
  }

  async function reorder(milestone: MilestoneRow, direction: -1 | 1) {
    const index = drafts.findIndex((item) => item.id === milestone.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= drafts.length) return;
    const ordered = [...drafts];
    [ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!];
    await run(`${milestone.id}:reorder`, () => reorderDraftMilestones(contract.id, ordered.map((item) => item.id)), "Draft milestones reordered.");
  }

  return (
    <>
      <Stack.Screen options={{ title: "Contract" }} />
      <Screen edges={["left", "right", "bottom"]} keyboard refreshing={refreshing} onRefresh={() => void onRefresh()}>
        <Card>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <StatusChip label={statusLabel(contract.status)} tone={statusTone(contract.status)} />
            <Text variant="small" tone="muted">{`${statusLabel(contract.contract_type)} contract`}</Text>
          </View>
          <Text variant="title">{contract.title}</Text>
          <Text tone="secondary">{`${info.company_name || info.client_name || "GoWorkora client"} with ${info.freelancer_name || "GoWorkora freelancer"}`}</Text>
          <Facts
            items={[
              ["Contract value", contractValue(contract)],
              ["Fee", `${contract.currency} · fee ${Number(contract.platform_fee_rate_basis_points || 0) / 100}%`],
              ["Funding", FUNDING_LABELS[contract.funding_status ?? ""] || statusLabel(contract.funding_status)],
            ]}
          />
        </Card>

        {contract.status === "disputed" ? (
          <Card tone="warning">
            <Text variant="bodyStrong">On hold — dispute open</Text>
            <Text variant="small">Milestone funding, submissions, approvals and releases are paused until GoWorkora resolves the dispute. You can still message each other.</Text>
          </Card>
        ) : null}
        {contract.funding_status === "test_funded" ? (
          <Card tone="warning">
            <Text variant="bodyStrong">Test workflow only</Text>
            <Text variant="small">No real money has been funded, charged, held, paid, or released.</Text>
          </Card>
        ) : null}
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}

        <SectionTitle kicker="Delivery plan" title="Milestones" />
        <View style={{ gap: 6 }}>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.panel2, overflow: "hidden" }} accessibilityRole="progressbar" accessibilityLabel="Delivery progress" accessibilityValue={{ min: 0, max: 100, now: progress.percent }}>
            <View style={{ width: `${progress.percent}%`, height: 8, backgroundColor: colors.accent }} />
          </View>
          <Text variant="bodyStrong">{`${progress.completedCount} of ${progress.totalCount} milestones approved`}</Text>
          <Text variant="small" tone="muted">
            {`${progress.inProgressCount} in progress · ${money(planned.plannedMinor)} planned${planned.valueMinor ? ` of ${money(planned.valueMinor)}` : ""}`}
          </Text>
        </View>
        {contract.status === "pending_funding" ? (
          <Text variant="small" tone="secondary">
            {`Create a milestone, request its funding, then ${paymentCopy?.fundingHint ?? "complete Stripe test checkout"}. The freelancer can start after funding is confirmed.`}
          </Text>
        ) : null}

        {milestones.length ? (
          milestones.map((milestone, index) => {
            const available = milestoneActions(milestone, "client", contract);
            const versions = deliverables.filter((item) => item.milestone_id === milestone.id);
            const needsNote = available.some((item) => ["request_revision", "approve", "cancel"].includes(item));
            const isBusy = (key: string) => busy === `${milestone.id}:${key}`;
            return (
              <Card key={milestone.id} style={editor.id === milestone.id ? { borderColor: colors.accent } : undefined}>
                <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
                  <View style={{ width: 30, height: 30, borderRadius: radius.pill, backgroundColor: colors.panel2, alignItems: "center", justifyContent: "center" }}>
                    <Text variant="kicker">{String(index + 1).padStart(2, "0")}</Text>
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                      <StatusChip label={statusLabel(milestone.status)} tone={statusTone(milestone.status)} />
                      {milestone.funding_source === "test" ? <StatusChip label="Test funding" tone="warning" dot={false} /> : null}
                    </View>
                    <Text variant="heading">{milestone.title}</Text>
                    <Text variant="small" tone="secondary">
                      {milestone.description || "No additional description."}
                    </Text>
                  </View>
                  <Text variant="bodyStrong">{formatMoney(milestone.amount_minor, milestone.currency)}</Text>
                </View>
                {contract.status !== "disputed" && milestone.status === "awaiting_funding" ? (
                  <Text variant="small" tone="accent">
                    Next step: Fund this milestone so the freelancer can start work.
                  </Text>
                ) : null}
                <Facts
                  items={[
                    ["Due", milestone.due_at ? formatDate(milestone.due_at) : "Not set"],
                    ["Versions", String(versions.length)],
                    ["Updated", formatDate(milestone.updated_at)],
                  ]}
                />
                {versions.map((item) => (
                  <View key={item.id} style={{ gap: 2, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
                    <Text variant="label">{`Version ${item.version_number} · ${formatDateTime(item.created_at)}`}</Text>
                    {item.message ? (
                      <Text variant="small" tone="secondary">
                        {item.message}
                      </Text>
                    ) : null}
                    {item.url ? (
                      <Button title={`Open ${item.file_name || "deliverable"}`} icon="external" variant="ghost" size="sm" fullWidth={false} onPress={() => void WebBrowser.openBrowserAsync(item.url!)} />
                    ) : null}
                  </View>
                ))}
                {needsNote ? (
                  <TextField label="Action note" value={notes[milestone.id] || ""} onChangeText={(value) => setNotes((current) => ({ ...current, [milestone.id]: value }))} multiline style={{ minHeight: 70 }} />
                ) : null}
                {available.length ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {available.includes("edit") ? (
                      <Button
                        title="Edit draft"
                        icon="edit"
                        variant="outline"
                        size="sm"
                        fullWidth={false}
                        onPress={() =>
                          setEditor({
                            id: milestone.id,
                            title: milestone.title,
                            amount: String(milestone.amount_minor / 100),
                            due: toLocalDateTimeInput(milestone.due_at),
                            description: milestone.description || "",
                          })
                        }
                      />
                    ) : null}
                    {available.includes("edit") && drafts.length > 1 ? (
                      <>
                        <Button title="Move up" variant="ghost" size="sm" fullWidth={false} disabled={drafts[0]?.id === milestone.id || Boolean(busy)} onPress={() => void reorder(milestone, -1)} />
                        <Button title="Move down" variant="ghost" size="sm" fullWidth={false} disabled={drafts.at(-1)?.id === milestone.id || Boolean(busy)} onPress={() => void reorder(milestone, 1)} />
                      </>
                    ) : null}
                    {available.includes("request_funding") ? (
                      <Button title="Request funding" size="sm" fullWidth={false} loading={isBusy("awaiting_funding")} disabled={Boolean(busy)} onPress={() => void milestoneState(milestone, "awaiting_funding")} />
                    ) : null}
                    {available.includes("fund_stripe_test") ? (
                      <Button title="Fund milestone" icon="payments" size="sm" fullWidth={false} loading={isBusy("fund")} disabled={Boolean(busy)} onPress={() => void payment(milestone, "fund")} />
                    ) : null}
                    {available.includes("request_revision") ? (
                      <Button title="Request revision" variant="outline" size="sm" fullWidth={false} loading={isBusy("revision_requested")} disabled={Boolean(busy)} onPress={() => void milestoneState(milestone, "revision_requested")} />
                    ) : null}
                    {available.includes("approve") ? (
                      <Button title="Approve work" size="sm" fullWidth={false} loading={isBusy("approved")} disabled={Boolean(busy)} onPress={() => void milestoneState(milestone, "approved")} />
                    ) : null}
                    {available.includes("release_stripe_test") ? (
                      <Button title="Release payment" icon="payments" size="sm" fullWidth={false} loading={isBusy("release")} disabled={Boolean(busy)} onPress={() => void payment(milestone, "release")} />
                    ) : null}
                    {available.includes("cancel") ? (
                      <Button title="Cancel milestone" variant="danger" size="sm" fullWidth={false} loading={isBusy("cancelled")} disabled={Boolean(busy)} onPress={() => void milestoneState(milestone, "cancelled")} />
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          })
        ) : (
          <EmptyState icon="contract" title="No milestones yet" body="The client has not added milestones yet." />
        )}

        {editorOpen ? (
          <Card>
            <SectionTitle
              kicker="Delivery planning"
              title={editor.id ? "Update draft milestone" : "Create a draft milestone"}
              right={editor.id ? <Button title="Cancel editing" variant="ghost" size="sm" fullWidth={false} onPress={() => setEditor(EMPTY_EDITOR)} /> : undefined}
            />
            <TextField label="Title" value={editor.title} onChangeText={(title) => setEditor({ ...editor, title })} maxLength={180} />
            <TextField label={`Amount (${contract.currency})`} value={editor.amount} onChangeText={(amount) => setEditor({ ...editor, amount })} keyboardType="decimal-pad" />
            <DateTimeField label="Due date" value={editor.due} onChange={(due) => setEditor({ ...editor, due })} minimumDate={new Date()} />
            <TextField label="Description" value={editor.description} onChangeText={(description) => setEditor({ ...editor, description })} multiline />
            <Text variant="small" tone={budgetLine.over ? "danger" : "secondary"} accessibilityLiveRegion="polite">
              {budgetLine.text}
            </Text>
            <Button
              title={editor.id ? "Save draft changes" : "Create draft milestone"}
              loading={busy === "editor"}
              disabled={editing.over || Boolean(busy)}
              accessibilityHint={editing.over ? budgetLine.text : undefined}
              onPress={() => void saveEditor()}
            />
          </Card>
        ) : null}

        <Card>
          <SectionTitle kicker="Participants" title={info.job_title || contract.title} />
          <Facts
            items={[
              ["Client", info.client_name || "GoWorkora client"],
              ["Freelancer", info.freelancer_name || "GoWorkora freelancer"],
              ["Started", contract.started_at ? formatDate(contract.started_at) : "Not set"],
              ["Completed", contract.completed_at ? formatDate(contract.completed_at) : "Not set"],
            ]}
          />
          {actions.includes("deadline") ? (
            <>
              <DateTimeField label="Contract deadline" value={deadline} onChange={setDeadline} />
              <Button
                title="Save deadline"
                variant="outline"
                size="sm"
                loading={busy === "deadline"}
                onPress={() => void run("deadline", () => updateContractDeadline(contract.id, fromLocalDateTimeInput(deadline)), "Contract deadline updated.")}
              />
            </>
          ) : (
            <Facts items={[["Deadline", contract.deadline_at ? formatDate(contract.deadline_at) : "Not set"]]} />
          )}
        </Card>

        <Card>
          <SectionTitle kicker="Allowed actions" title="Contract" />
          {actions.includes("pause") ? <Button title="Pause contract" variant="outline" loading={busy === "contract:paused"} onPress={() => void contractState("paused")} /> : null}
          {actions.includes("resume") ? <Button title="Resume contract" variant="outline" loading={busy === "contract:active"} onPress={() => void contractState("active")} /> : null}
          {actions.includes("complete") ? (
            <>
              <Button title="Complete contract" disabled={!canComplete} loading={busy === "contract:completed"} onPress={() => void contractState("completed")} />
              {canComplete ? null : (
                <Text variant="small" tone="muted">
                  Resolve every milestone before completing this contract.
                </Text>
              )}
            </>
          ) : null}
          <Button
            title="Open conversation"
            icon="messages"
            variant="outline"
            loading={busy === "message"}
            onPress={async () => {
              setBusy("message");
              try {
                openConversation(router, await startContractConversation(contract.id));
              } catch (error) {
                setAlert({ tone: "error", message: errorMessage(error) });
              } finally {
                setBusy(null);
              }
            }}
          />
          {actions.includes("cancel") ? (
            <>
              <TextField label="Reason for cancellation" value={reason} onChangeText={setReason} multiline style={{ minHeight: 70 }} />
              <Button title="Cancel contract" variant="danger" loading={busy === "contract:cancelled"} onPress={() => void contractState("cancelled")} />
            </>
          ) : null}
        </Card>

        <Card>
          <Text variant="kicker" tone="muted">
            Payments
          </Text>
          <Text variant="bodyStrong">{paymentCopy?.sidebarTitle ?? "Stripe test mode only"}</Text>
          <Text variant="small" tone="secondary">
            {paymentCopy?.sidebarBody ?? "This environment uses Stripe's test system, so no real money moves."}
          </Text>
          <Button title="Open payment history" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.payments, ANCHOR)} />
        </Card>

        <Card>
          <SectionTitle kicker="Permanent record" title="Contract activity" />
          {events.length ? (
            events.map((event) => (
              <View key={event.id} style={{ flexDirection: "row", gap: 10, paddingVertical: 4 }}>
                <View style={{ flex: 1 }}>
                  <Text variant="label">{statusLabel(event.event_type)}</Text>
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
            <Text variant="small" tone="muted">
              Contract activity will appear here.
            </Text>
          )}
        </Card>
      </Screen>
    </>
  );
}
