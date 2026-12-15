import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import {
  clientJobKeys,
  loadProposalDetail,
  rejectProposal,
  scheduleProposalInterview,
  sendProposalOffer,
  shortlistProposal,
  startJobConversation,
  withdrawProposalOffer,
} from "@/api/clientJobs";
import { errorMessage } from "@/api/errors";
import { AgreementText } from "@/features/agreements/AgreementText";
import { OfferAgreementPicker, useOfferAgreement } from "@/features/agreements/OfferAgreementPicker";
import { Sheet } from "@/features/client/components/Sheet";
import { DateTimeField, Facts, Notice, SelectField } from "@/features/client/components/fields";
import { statusTone, useClientAccess } from "@/features/client/hooks";
import { ANCHOR, clientRoutes, openConversation } from "@/features/client/navigation";
import { safePublicDisplayName, safePublicProfessionalTitle } from "@/features/client/talent/talentRules";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Avatar, Button, Card, EmptyState, ErrorState, LoadingState, Screen, StatusChip, Text, TextField, useConfirm, useToast } from "@/ui";
import { formatDate, formatMoney } from "@/utils/format";

import { RejectSheet } from "./RejectSheet";
import { fromLocalDateTimeInput, majorToMinor, minorToMajor, proposalReviewActions, statusLabel } from "./jobRules";

const OFFER_TITLES: Record<string, string> = {
  pending: "Offer awaiting response",
  accepted: "Offer accepted",
  declined: "Offer declined",
  withdrawn: "Offer withdrawn",
};

/** One proposal, with shortlist / message / decline / interview / offer (web renderProposalDetail, client side). */
export function ProposalDetailScreen({ proposalId, action }: { proposalId: string; action: string | null }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const access = useClientAccess();
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [rejecting, setRejecting] = useState(false);
  // "auto": opened by ?action=offer once the proposal shows it can receive an offer.
  const [offerState, setOfferState] = useState<"auto" | "open" | "closed">(action === "offer" ? "auto" : "closed");
  const [interviewOpen, setInterviewOpen] = useState(false);

  const detail = useQuery({
    queryKey: clientJobKeys.proposal(userId, proposalId),
    queryFn: () => loadProposalDetail(userId, access.data!, proposalId),
    enabled: Boolean(access.data?.canManageJobs),
  });

  const data = detail.data;
  const offerEligible = data ? proposalReviewActions(data.proposal, { offerPending: data.offer?.status === "pending", hasContract: Boolean(data.contract) }).offer : false;
  const offerOpen = offerState === "open" || (offerState === "auto" && offerEligible);
  const setOfferOpen = (open: boolean) => setOfferState(open ? "open" : "closed");

  const done = (message: string) => {
    setAlert({ tone: "success", message });
    toast.show(message);
    void queryClient.invalidateQueries({ queryKey: clientJobKeys.all(userId) });
  };
  const fail = (error: unknown) => setAlert({ tone: "error", message: errorMessage(error) });

  const shortlist = useMutation({ mutationFn: () => shortlistProposal(proposalId), onSuccess: () => done("Proposal shortlisted."), onError: fail });
  const reject = useMutation({
    mutationFn: (reason: string) => rejectProposal(proposalId, reason),
    onSuccess: () => {
      setRejecting(false);
      done("Proposal declined. The freelancer has been notified.");
    },
    onError: (error) => {
      setRejecting(false);
      fail(error);
    },
  });
  const message = useMutation({ mutationFn: () => startJobConversation(proposalId), onSuccess: (id) => openConversation(router, id), onError: fail });
  const withdrawOffer = useMutation({ mutationFn: (offerId: string) => withdrawProposalOffer(offerId), onSuccess: () => done("Offer withdrawn."), onError: fail });

  const title = "Proposal";
  if (access.data && !access.data.canManageJobs)
    return (
      <Shell title={title}>
        <EmptyState icon="lock" title="Hiring manager access required" body="Proposal decisions are available to company owners, administrators and hiring managers." />
      </Shell>
    );
  if (access.error || detail.error)
    return (
      <Shell title={title}>
        <ErrorState title="Proposal unavailable" message={errorMessage(access.error ?? detail.error)} onRetry={() => void detail.refetch()} />
      </Shell>
    );
  if (!access.data || detail.isPending) return <Shell title={title}>{<LoadingState label="Opening the submitted proposal…" />}</Shell>;
  if (!data)
    return (
      <Shell title={title}>
        <EmptyState icon="proposals" title="Proposal unavailable" body="This proposal could not be found or is not available to your account." />
      </Shell>
    );

  const { proposal, job, profile, offer, agreement, interview, contract, questions } = data;
  const name = safePublicDisplayName(profile?.display_name, "GoWorkora freelancer");
  const hourly = job.engagement_type === "hourly";
  const amount = hourly ? proposal.proposed_rate_minor : proposal.proposed_budget_minor;
  const offerPending = offer?.status === "pending";
  const actions = proposalReviewActions(proposal, { offerPending, hasContract: Boolean(contract), interviewStatus: interview?.status ?? null });
  const canInterview = actions.interview || (["shortlisted", "interview"].includes(proposal.status) && !offerPending && ["declined", "cancelled"].includes(interview?.status ?? ""));
  const answers = proposal.answers && typeof proposal.answers === "object" ? proposal.answers : {};
  const answerRows = questions.filter((question) => String(answers[question.id] || "").trim());
  const busy = shortlist.isPending || reject.isPending || message.isPending;

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen edges={["left", "right", "bottom"]} refreshing={detail.isRefetching} onRefresh={() => void detail.refetch()}>
        <View style={{ gap: 4 }}>
          <Text variant="kicker" tone="accent">
            Proposal review
          </Text>
          <Text variant="title">{`Proposal for ${job.title}`}</Text>
          <Text tone="secondary">{`${statusLabel(proposal.status)} · Submitted ${formatDate(proposal.submitted_at)}`}</Text>
        </View>
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}

        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Avatar name={name} uri={data.avatarUrl} size={52} />
            <View style={{ flex: 1 }}>
              <Text variant="heading">{name}</Text>
              <Text variant="small" tone="secondary">
                {safePublicProfessionalTitle(profile?.professional_title, "Public profile limited")}
              </Text>
            </View>
            <StatusChip label={statusLabel(proposal.status)} tone={statusTone(proposal.status)} />
          </View>
          <Facts
            items={[
              ["Proposal amount", `${formatMoney(amount, proposal.currency)}${hourly ? "/hr" : ""}`],
              ["Duration", proposal.estimated_duration || "Not specified"],
              ["Available from", proposal.availability_date ? formatDate(proposal.availability_date) : "Not set"],
              ["Submitted", formatDate(proposal.submitted_at)],
            ]}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {profile?.profile_slug ? (
              <Button title="Public profile" variant="outline" size="sm" fullWidth={false} onPress={() => router.push(clientRoutes.talentProfile(profile.profile_slug as string), ANCHOR)} />
            ) : null}
            <Button title="Message" icon="messages" variant="outline" size="sm" fullWidth={false} loading={message.isPending} disabled={busy} onPress={() => message.mutate()} />
            {actions.shortlist ? <Button title="Shortlist" variant="outline" size="sm" fullWidth={false} loading={shortlist.isPending} disabled={busy} onPress={() => shortlist.mutate()} /> : null}
            {actions.reject ? <Button title="Reject" variant="danger" size="sm" fullWidth={false} disabled={busy} onPress={() => setRejecting(true)} /> : null}
          </View>
        </Card>

        {proposal.status === "rejected" && String(proposal.rejection_reason || "").trim() ? (
          <Card tone="warning">
            <Text variant="kicker" tone="muted">
              Note from the client
            </Text>
            <Text>{proposal.rejection_reason}</Text>
          </Card>
        ) : null}

        <Card>
          <Text variant="heading">Cover letter</Text>
          <Text tone="secondary">{proposal.cover_letter || "No cover letter was provided."}</Text>
        </Card>

        {answerRows.length ? (
          <Card>
            <Text variant="heading">Screening answers</Text>
            {answerRows.map((question) => (
              <View key={question.id} style={{ gap: 2 }}>
                <Text variant="label" tone="secondary">
                  {question.label}
                </Text>
                <Text>{answers[question.id]}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {interview ? (
          <Card>
            <Text variant="heading">{`Screening call · ${statusLabel(interview.status)}`}</Text>
            <Text tone="secondary">{`${formatInterviewTime(interview.scheduled_at)} · ${interview.duration_minutes} minutes`}</Text>
            {interview.notes ? <Text tone="secondary">{interview.notes}</Text> : null}
            {interview.status === "confirmed" ? (
              <Text variant="small" tone="muted">
                The call room opens 15 minutes before the scheduled start.
              </Text>
            ) : null}
          </Card>
        ) : null}
        {canInterview ? <Button title="Propose interview time" variant="outline" icon="calendar" onPress={() => setInterviewOpen(true)} /> : null}

        {offer ? (
          <Card>
            <Text variant="heading">{OFFER_TITLES[offer.status] ?? "Previous offer"}</Text>
            <Text variant="bodyStrong">
              {formatMoney(hourly ? offer.offered_rate_minor : offer.offered_budget_minor, offer.currency)}
              {hourly ? "/hr" : ""}
              {offer.estimated_duration ? ` · ${offer.estimated_duration}` : ""}
            </Text>
            {offer.terms ? <Text tone="secondary">{offer.terms}</Text> : null}
            {agreement ? (
              <View style={{ gap: 8 }}>
                <Text variant="kicker" tone="muted">
                  {agreement.accepted_at ? "Signed agreement" : "Agreement sent with this offer"}
                </Text>
                <Text variant="small" tone="muted">{`${agreement.template_name} · version ${agreement.template_version}${agreement.edited_for_offer ? " · edited for this offer" : ""}`}</Text>
                <AgreementText body={agreement.body} />
                {agreement.accepted_at ? (
                  <Text variant="small" tone="muted">{`Accepted by ${agreement.accepted_by ?? "the freelancer"} · ${formatDate(agreement.accepted_at)} · SHA-256 ${agreement.sha256 ?? ""}`}</Text>
                ) : offerPending ? (
                  <Text variant="small" tone="muted">
                    Freelancer details are filled in from their legal details when they accept.
                  </Text>
                ) : null}
              </View>
            ) : null}
            {offerPending ? (
              <>
                <Text variant="small" tone="muted">
                  The freelancer has not responded yet. You can withdraw the offer until they accept it.
                </Text>
                <Button
                  title="Withdraw offer"
                  variant="danger"
                  loading={withdrawOffer.isPending}
                  onPress={async () => {
                    const ok = await confirm({
                      title: "Withdraw this offer?",
                      message: "The freelancer is told the offer was withdrawn and can no longer accept it. The proposal stays on your shortlist, so you can send a new offer later.",
                      confirmLabel: "Withdraw offer",
                      cancelLabel: "Keep offer",
                      destructive: true,
                    });
                    if (ok) withdrawOffer.mutate(offer.id);
                  }}
                />
              </>
            ) : null}
            {contract ? <Button title={`Open contract · ${statusLabel(contract.status)}`} onPress={() => router.push(clientRoutes.contract(contract.id), ANCHOR)} /> : null}
          </Card>
        ) : null}
        {actions.offer ? <Button title="Send offer to freelancer" icon="contract" onPress={() => setOfferOpen(true)} /> : null}
      </Screen>

      <RejectSheet visible={rejecting} freelancerName={name} busy={reject.isPending} onCancel={() => setRejecting(false)} onConfirm={(reason) => reject.mutate(reason)} />
      <OfferSheet
        visible={offerOpen}
        proposalId={proposalId}
        onClose={() => setOfferOpen(false)}
        hourly={hourly}
        currency={job.currency || proposal.currency}
        defaultAmount={minorToMajor(amount)}
        defaultDuration={proposal.estimated_duration || ""}
        onSend={async (values) => {
          await sendProposalOffer({ proposalId, hourly, ...values });
          setOfferOpen(false);
          done(
            values.templateId
              ? "Offer sent with the written agreement. The freelancer has been notified and must read and agree to it before accepting."
              : "Offer sent. The freelancer has been notified and can accept or decline it.",
          );
        }}
      />
      <InterviewSheet
        visible={interviewOpen}
        onClose={() => setInterviewOpen(false)}
        onSchedule={async (values) => {
          await scheduleProposalInterview({ proposalId, ...values });
          setInterviewOpen(false);
          done("Interview time proposed. The freelancer will be asked to confirm it.");
        }}
      />
    </>
  );
}

/** The interview time in the device's timezone with its zone name (web formatInterviewTime, viewer side). */
function formatInterviewTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time not set";
  try {
    return new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short" }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
        {children}
      </Screen>
    </>
  );
}

function OfferSheet(props: Parameters<typeof OfferForm>[0]) {
  return props.visible ? <OfferForm {...props} /> : null;
}

function InterviewSheet(props: Parameters<typeof InterviewForm>[0]) {
  return props.visible ? <InterviewForm {...props} /> : null;
}

function OfferForm({
  visible,
  onClose,
  proposalId,
  hourly,
  currency,
  defaultAmount,
  defaultDuration,
  onSend,
}: {
  visible: boolean;
  onClose: () => void;
  proposalId: string;
  hourly: boolean;
  currency: string;
  defaultAmount: string;
  defaultDuration: string;
  onSend: (values: { amountMinor: number; duration: string; terms: string; templateId: string | null; agreementBody: string | null }) => Promise<void>;
}) {
  const [amount, setAmount] = useState(defaultAmount);
  const [duration, setDuration] = useState(defaultDuration);
  const [terms, setTerms] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agreement = useOfferAgreement(proposalId);
  const previewMinor = majorToMinor(amount);
  const validMinor = previewMinor != null && Number.isSafeInteger(previewMinor) && previewMinor > 0 ? previewMinor : null;
  async function send() {
    const minor = majorToMinor(amount);
    if (minor == null || !Number.isSafeInteger(minor) || minor <= 0) {
      setAmountError("Enter a positive offer amount.");
      return setError("Enter a positive offer amount.");
    }
    let selection: { templateId: string | null; body: string | null };
    try {
      selection = agreement.state.selection();
    } catch (cause) {
      return setError(cause instanceof Error ? cause.message : "Check the written agreement and try again.");
    }
    setBusy(true);
    setError(null);
    try {
      await onSend({ amountMinor: minor, duration, terms, templateId: selection.templateId, agreementBody: selection.body });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible={visible}
      title="Send a formal offer"
      onClose={onClose}
      footer={
        <Button
          title="Send offer to freelancer"
          loadingTitle={agreement.state.loading ? "Loading agreement…" : "Sending offer…"}
          loading={busy || agreement.state.loading}
          onPress={() => void send()}
        />
      }
    >
      <TextField
        label={`${hourly ? "Hourly rate" : "Fixed price for the task"} (${currency})`}
        value={amount}
        onChangeText={(value) => {
          setAmount(value);
          if (amountError) setAmountError(null);
        }}
        keyboardType="decimal-pad"
        error={amountError}
      />
      <TextField label="Estimated duration" value={duration} onChangeText={setDuration} maxLength={120} placeholder="For example, 3 weeks" />
      <TextField label="Offer terms" value={terms} onChangeText={setTerms} multiline maxLength={10000} placeholder="Scope, milestones, and expectations" />
      <OfferAgreementPicker
        proposalId={proposalId}
        agreement={agreement}
        offer={{ rateMinor: hourly ? validMinor : null, budgetMinor: hourly ? null : validMinor, duration }}
      />
      <Notice tone="error" message={error} />
    </Sheet>
  );
}

function InterviewForm({
  visible,
  onClose,
  onSchedule,
}: {
  visible: boolean;
  onClose: () => void;
  onSchedule: (values: { scheduledAt: string; durationMinutes: number; timezone: string; notes: string }) => Promise<void>;
}) {
  const [when, setWhen] = useState("");
  const [duration, setDuration] = useState("30");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function schedule() {
    const scheduledAt = fromLocalDateTimeInput(when);
    if (!scheduledAt) return setError("Choose a valid interview time in the future and try again.");
    setBusy(true);
    setError(null);
    try {
      await onSchedule({ scheduledAt, durationMinutes: Number(duration), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", notes });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet visible={visible} title="Schedule an in-platform screening call" onClose={onClose} footer={<Button title="Propose interview time" loading={busy} onPress={() => void schedule()} />}>
      <DateTimeField label="Date and time" value={when} onChange={setWhen} clearable={false} minimumDate={new Date()} />
      <SelectField
        label="Duration"
        value={duration}
        onChange={setDuration}
        options={["15", "30", "45", "60"].map((value) => ({ value, label: `${value} minutes` }))}
      />
      <TextField label="Notes for the freelancer" value={notes} onChangeText={setNotes} multiline maxLength={2000} placeholder="Topics you would like to cover" />
      <Notice tone="error" message={error} />
    </Sheet>
  );
}

