import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { AgreementText } from "@/features/agreements/AgreementText";
import { loadProposalDetail, respondToInterview, respondToOffer, withdrawProposal } from "@/api/proposals";
import { queryKeys } from "@/api/queryKeys";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, CheckRow, ErrorState, LoadingState, Screen, StatusChip, Text, useConfirm, useToast } from "@/ui";
import { formatDate, formatDateTime, formatMoney } from "@/utils/format";

import {
  isActiveProposal,
  normalizeScreeningQuestions,
  OFFER_ACCEPT_CONFIRMATION,
  OFFER_DECLINE_CONFIRMATION,
  offerHeading,
  proposalAmountLabel,
  rejectionNote,
  statusText,
  WITHDRAW_CONFIRMATION,
} from "../jobs";
import { AGREE_LABEL, AGREEMENT_ACCEPT_CONFIRMATION } from "../agreement";
import { Fact, FactGrid, SectionHeader, statusTone, useFreelancerLiveUpdates } from "../ui";

/** A submitted proposal with the client's decision, offer and screening call (web renderProposalDetail). */
export function ProposalDetailScreen({ proposalId }: { proposalId: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  useFreelancerLiveUpdates(userId);
  const [busy, setBusy] = useState<string | null>(null);
  // The agreement hash the freelancer ticked "I have read and agree" for.
  const [agreedHash, setAgreedHash] = useState<string | null>(null);
  const query = useQuery({ queryKey: queryKeys.proposalDetail(userId, proposalId), queryFn: () => loadProposalDetail(userId, proposalId), enabled: Boolean(userId) });
  const back = () => (router.canGoBack() ? router.back() : router.navigate("/freelancer/proposals"));
  const header = <TabStackHeader title="Proposal" kicker="Your applications" onBack={back} />;

  const run = async (key: string, action: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    try {
      const result = await action();
      if (success) toast.show(success);
      return result;
    } catch (error) {
      toast.show(errorMessage(error), "error");
      return undefined;
    } finally {
      setBusy(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.proposals(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.contracts(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.jobs(userId) }),
      ]);
    }
  };

  if (query.isPending)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Opening the submitted proposal…" />
      </Screen>
    );
  if (query.isError || !query.data)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <ErrorState
          title="Proposal unavailable"
          message={query.isError ? errorMessage(query.error) : "This proposal could not be found or is not available to your account."}
          onRetry={query.isError ? () => void query.refetch() : undefined}
        />
      </Screen>
    );

  const { proposal, job, offer, agreement, interview, contract } = query.data;
  const needsAgreement = Boolean(agreement && offer?.status === "pending");
  const agreed = !needsAgreement || (agreedHash !== null && agreedHash === agreement?.sha256);
  const hourly = job?.engagement_type === "hourly";
  const questions = normalizeScreeningQuestions(job?.screening_questions);
  const answers = proposal.answers && typeof proposal.answers === "object" ? proposal.answers : {};
  const answered = questions.filter((question) => String(answers[question.id] || "").trim());
  const note = rejectionNote(proposal);
  const offerAmount = offer ? (hourly ? offer.offered_rate_minor : offer.offered_budget_minor) : null;

  return (
    <Screen edges={["left", "right"]} header={header} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <View style={{ gap: 6 }}>
        <StatusChip label={statusText(proposal.status)} tone={statusTone(proposal.status)} />
        <Text variant="title" accessibilityRole="header">{`Proposal for ${job?.title ?? "this task"}`}</Text>
        <Text tone="secondary">{`${statusText(proposal.status)} · Submitted ${formatDate(proposal.submitted_at)}`}</Text>
      </View>

      <Card>
        <FactGrid>
          <Fact label="Proposal amount" value={proposalAmountLabel(proposal, job?.engagement_type)} />
          <Fact label="Duration" value={proposal.estimated_duration || "Not specified"} />
          <Fact label="Available from" value={formatDate(proposal.availability_date)} />
          <Fact label="Submitted" value={formatDate(proposal.submitted_at)} />
        </FactGrid>
      </Card>

      {note ? (
        <Card tone="warning">
          <Text variant="kicker" tone="muted">
            Note from the client
          </Text>
          <Text>{note}</Text>
        </Card>
      ) : null}

      <View style={{ gap: 8 }}>
        <SectionHeader title="Cover letter" />
        <Text tone="secondary">{proposal.cover_letter || "No cover letter was provided."}</Text>
      </View>

      {answered.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Screening answers" />
          {answered.map((question) => (
            <View key={question.id} style={{ gap: 2 }}>
              <Text variant="bodyStrong">{question.label}</Text>
              <Text tone="secondary">{answers[question.id]}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {interview ? (
        <Card>
          <Text variant="heading">{`Screening call · ${statusText(interview.status)}`}</Text>
          <Text tone="secondary">{`${formatDateTime(interview.scheduled_at)} · ${interview.duration_minutes} minutes`}</Text>
          {interview.notes ? <Text tone="secondary">{interview.notes}</Text> : null}
          {interview.status === "proposed" ? (
            <View style={{ gap: 8 }}>
              <Button title="Confirm time" loading={busy === "interview-confirm"} onPress={() => void run("interview-confirm", () => respondToInterview(interview.id, "confirmed"))} />
              <Button title="Decline time" variant="danger" loading={busy === "interview-decline"} onPress={() => void run("interview-decline", () => respondToInterview(interview.id, "declined"))} />
            </View>
          ) : null}
          {interview.status === "confirmed" ? (
            <>
              <Text variant="small" tone="muted">
                The call room opens 15 minutes before the scheduled start.
              </Text>
              <Button title="Open interview room" icon="external" variant="outline" onPress={() => void openWebsite(`/app/interviews/${interview.id}`)} />
            </>
          ) : null}
        </Card>
      ) : null}

      {offer ? (
        <Card tone={offer.status === "pending" ? "accent" : "panel"}>
          <Text variant="heading">{offerHeading(offer.status)}</Text>
          <Text variant="bodyStrong">{`${formatMoney(offerAmount, offer.currency)}${hourly ? "/hr" : ""}${offer.estimated_duration ? ` · ${offer.estimated_duration}` : ""}`}</Text>
          {offer.terms ? <Text tone="secondary">{offer.terms}</Text> : null}
          {agreement ? (
            <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 }}>
              <Text variant="kicker" tone="muted">
                {agreement.accepted_at ? "Signed agreement" : "Written agreement"}
              </Text>
              <Text variant="small" tone="muted">{`${agreement.template_name} · version ${agreement.template_version}${agreement.edited_for_offer ? " · edited for this offer" : ""}`}</Text>
              <AgreementText body={agreement.body} />
              {agreement.accepted_at ? (
                <Text variant="small" tone="muted">{`Accepted by ${agreement.accepted_by ?? "you"} · ${formatDateTime(agreement.accepted_at)} · SHA-256 ${agreement.sha256 ?? ""}`}</Text>
              ) : offer.status === "pending" ? (
                <>
                  <Text variant="small" tone="muted">
                    Your legal details from Settings → Legal details are filled in. The client sees them only if you accept.
                  </Text>
                  <Button title="Update your legal details" icon="edit" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push("/settings/legal")} />
                  <CheckRow label={AGREE_LABEL} checked={agreed} onChange={(checked) => setAgreedHash(checked ? agreement.sha256 : null)} />
                </>
              ) : null}
            </View>
          ) : null}
          {offer.status === "pending" ? (
            <View style={{ gap: 8 }}>
              <Button
                title="Accept offer"
                loading={busy === "offer-accept"}
                disabled={!agreed}
                onPress={async () => {
                  if (!agreed) {
                    toast.show(`Tick “${AGREE_LABEL}” before accepting.`, "error");
                    return;
                  }
                  if (!(await confirm(needsAgreement ? AGREEMENT_ACCEPT_CONFIRMATION : OFFER_ACCEPT_CONFIRMATION))) return;
                  const contractId = await run("offer-accept", () => respondToOffer(offer.id, "accepted", needsAgreement ? agreedHash : null));
                  if (typeof contractId === "string") router.push({ pathname: "/freelancer/contracts/[id]", params: { id: contractId } }, { withAnchor: true });
                }}
              />
              <Button
                title="Decline offer"
                variant="danger"
                loading={busy === "offer-decline"}
                onPress={async () => {
                  if (await confirm(OFFER_DECLINE_CONFIRMATION)) void run("offer-decline", () => respondToOffer(offer.id, "declined"));
                }}
              />
            </View>
          ) : null}
        </Card>
      ) : null}

      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 16 }}>
        {contract ? (
          <Button
            title={`Open contract · ${statusText(contract.status)}`}
            icon="contract"
            onPress={() => router.push({ pathname: "/freelancer/contracts/[id]", params: { id: contract.id } }, { withAnchor: true })}
          />
        ) : null}
        {job ? <Button title="View task" variant="outline" onPress={() => router.push({ pathname: "/freelancer/find-work/[slug]", params: { slug: job.slug } }, { withAnchor: true })} /> : null}
        {isActiveProposal(proposal.status) ? (
          <Button
            title="Withdraw proposal"
            variant="danger"
            loading={busy === "withdraw"}
            onPress={async () => {
              if (await confirm(WITHDRAW_CONFIRMATION)) void run("withdraw", () => withdrawProposal(proposal.id), "Proposal withdrawn.");
            }}
          />
        ) : null}
      </View>
    </Screen>
  );
}
