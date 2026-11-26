import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ACCOUNT_RESTRICTED_MESSAGE, errorMessage } from "@/api/errors";
import { loadJobPage, type JobClientSummary, type JobPage } from "@/api/jobs";
import { saveProposalDraft, submitProposal, withdrawProposal, type ProposalFormValues } from "@/api/proposals";
import { queryKeys } from "@/api/queryKeys";
import { profileReviewState } from "@/features/profile/review";
import { TabStackHeader } from "@/features/workspace/RoleTabs";
import { useInvalidateGoSparks } from "@/features/workspace/useGoSparks";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, ErrorState, Icon, LoadingState, Screen, StatusChip, Text, TextField, useConfirm, useToast } from "@/ui";
import { formatDate } from "@/utils/format";
import { ReportSheet, type ReportSubject } from "@/features/report/ReportSheet";

import { countryName, fileSize, isIsoDate, monthYear } from "../format";
import {
  applicationCost,
  compensation,
  countryNotice,
  isActiveProposal,
  isCountryRestricted,
  jobAvailabilityMessage,
  jobClosedReason,
  minorToMajor,
  proposalApprovalNotice,
  proposalCostNote,
  statusText,
  submitConfirmation,
  validateProposalDraft,
  WITHDRAW_CONFIRMATION,
} from "../jobs";
import { Fact, FactGrid, Notice, SaveButton, SectionHeader, SkillList, statusTone, useFreelancerLiveUpdates } from "../ui";
import { useToggleSavedJob } from "../useSavedJobs";

type Loaded = Extract<JobPage, { kind: "job" }>;

/** Job page with the proposal form (web renderDetail). */
export function JobDetailScreen({ slug }: { slug: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  useFreelancerLiveUpdates(userId);
  const query = useQuery({ queryKey: queryKeys.jobDetail(userId, slug), queryFn: () => loadJobPage(userId, slug), enabled: Boolean(userId && slug) });
  const back = () => (router.canGoBack() ? router.back() : router.navigate("/freelancer/find-work"));
  const header = <TabStackHeader title="Job details" kicker="Find work" onBack={back} />;

  if (query.isPending)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <LoadingState label="Checking visibility and retrieving details…" />
      </Screen>
    );
  if (query.isError)
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <ErrorState title="Job unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </Screen>
    );
  if (query.data.kind === "unavailable") {
    const copy = jobAvailabilityMessage(query.data.reason);
    return (
      <Screen edges={["left", "right"]} header={header} contentStyle={{ justifyContent: "center" }}>
        <ErrorState title={copy.title} message={copy.message} />
        <Button title="Browse jobs" variant="outline" onPress={() => router.navigate("/freelancer/find-work")} />
      </Screen>
    );
  }
  return <JobBody page={query.data} header={header} refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />;
}

function JobBody({ page, header, refreshing, onRefresh }: { page: Loaded; header: React.ReactNode; refreshing: boolean; onRefresh: () => void }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const { colors } = useTheme();
  const { toggle, pending } = useToggleSavedJob(userId);
  const { job, proposal, isFreelancer } = page;
  const closedReason = jobClosedReason(job);
  const hired = isFreelancer && proposal?.status === "accepted";
  const allowedCountries = (job.allowed_countries || []).map(countryName).join(", ");
  const cost = applicationCost(job, page.invited);
  const hasCredits = page.balance === null || page.balance >= cost;
  // web canReport: signed-in active client/freelancer, not restricted, not their own job.
  const canReport = ["client", "freelancer"].includes(String(page.profile?.role)) && !page.accountRestricted && job.client_user_id !== userId;
  const [reporting, setReporting] = useState<ReportSubject | null>(null);

  return (
    <Screen edges={["left", "right"]} header={header} keyboard refreshing={refreshing} onRefresh={onRefresh}>
      {hired ? (
        <Notice tone="accent" title="You were hired for this job" body={page.hiredContract ? `Your contract is ${statusText(page.hiredContract.status).toLowerCase()}.` : "Your contract will appear under Contracts."}>
          {page.hiredContract ? (
            <Button
              title="Open your contract"
              size="sm"
              fullWidth={false}
              onPress={() => router.push({ pathname: "/freelancer/contracts/[id]", params: { id: page.hiredContract?.id ?? "" } }, { withAnchor: true })}
            />
          ) : null}
        </Notice>
      ) : closedReason ? (
        <Notice tone="warning" title={jobAvailabilityMessage(closedReason).title} body={jobAvailabilityMessage(closedReason).message} />
      ) : null}

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            <StatusChip label={statusText(job.status)} tone={statusTone(job.status === "published" ? "active" : job.status)} />
            {job.is_demo ? <StatusChip label="Demo" tone="info" dot={false} /> : null}
          </View>
          {isFreelancer ? <SaveButton saved={page.saved} title={job.title} busy={pending.has(job.id)} onPress={() => toggle(job.id, !page.saved)} /> : null}
        </View>
        <Text variant="title" accessibilityRole="header">
          {job.title}
        </Text>
        <Text tone="secondary">{`${job.category ?? ""} · Published ${formatDate(job.published_at)}`}</Text>
        {job.is_demo ? (
          <Text variant="small" tone="warning">
            Demonstration opportunity — not a genuine paid job.
          </Text>
        ) : null}
        {canReport ? (
          <Button
            title="Report job"
            icon="flag"
            variant="ghost"
            size="sm"
            fullWidth={false}
            onPress={() => setReporting({ type: "job", id: job.id, label: "this job" })}
          />
        ) : null}
      </View>

      <Card>
        <FactGrid>
          <Fact label="Budget" value={compensation(job)} />
          <Fact label="Experience" value={statusText(job.experience_level)} />
          <Fact label="Duration" value={job.estimated_duration || "Not specified"} />
          <Fact label="Location" value={`${statusText(job.location_type)}${allowedCountries ? ` · ${allowedCountries}` : ""}`} />
        </FactGrid>
      </Card>

      <View style={{ gap: 8 }}>
        <SectionHeader title="About the work" />
        <Text tone="secondary">{job.description}</Text>
      </View>
      {page.skills.length ? (
        <View style={{ gap: 8 }}>
          <SectionHeader title="Required skills" />
          <SkillList skills={page.skills} limit={30} />
        </View>
      ) : null}
      {page.attachments.length ? (
        <View style={{ gap: 8 }}>
          <SectionHeader title="Attachments" />
          {page.attachments.map((file) => (
            <Pressable
              key={file.id}
              accessibilityRole="link"
              accessibilityLabel={`Open ${file.file_name}`}
              disabled={!file.url}
              onPress={() => file.url && void WebBrowser.openBrowserAsync(file.url)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: pressed ? colors.panelHover : colors.panel,
              })}
            >
              <Icon name="attachment" size={18} color={colors.text2} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" tone={file.url ? "accent" : "default"} numberOfLines={1}>
                  {file.file_name}
                </Text>
                <Text variant="small" tone="muted">
                  {fileSize(file.size_bytes)}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
      {page.questions.length ? (
        <View style={{ gap: 8 }}>
          <SectionHeader title="Screening questions" />
          {page.questions.map((question, index) => (
            <Text key={question.id} tone="secondary">
              {`${index + 1}. ${question.label}${question.required ? " (Required)" : ""}`}
            </Text>
          ))}
        </View>
      ) : null}

      <ClientSummaryCard
        summary={page.clientSummary}
        onReport={canReport ? () => setReporting({ type: "job_client", id: job.id, label: "this client" }) : undefined}
      />

      {isFreelancer && !closedReason ? (
        <Card>
          <Text variant="kicker" tone="muted">
            Proposal cost
          </Text>
          <Text variant="title" tone="accent">{`${cost} GoSparks`}</Text>
          <Text tone="secondary">{proposalCostNote(cost, page.balance)}</Text>
          {!hasCredits ? <Button title="Get more GoSparks" icon="sparks" variant="outline" size="sm" fullWidth={false} onPress={() => router.push("/freelancer/gosparks")} /> : null}
        </Card>
      ) : null}
      {job.application_deadline ? (
        <Card>
          <Text variant="kicker" tone="muted">
            Proposals close
          </Text>
          <Text variant="bodyStrong">{formatDate(job.application_deadline)}</Text>
        </Card>
      ) : null}

      {isFreelancer && !closedReason ? (
        <ProposalSection key={page.proposal?.id ?? "new"} page={page} cost={cost} hasCredits={hasCredits} allowedCountries={allowedCountries} />
      ) : page.accountRestricted ? (
        <Notice tone="warning" title="Proposals are unavailable for your account" body={ACCOUNT_RESTRICTED_MESSAGE} />
      ) : null}
      <ReportSheet subject={reporting} onClose={() => setReporting(null)} />
    </Screen>
  );
}

function ClientSummaryCard({ summary, onReport }: { summary: JobClientSummary | null; onReport?: () => void }) {
  if (!summary)
    return (
      <Card>
        <Text variant="kicker" tone="muted">
          About the client
        </Text>
        <Text variant="heading">GoWorkora client</Text>
        <Text tone="secondary">Private contact, billing, and moderation details are never exposed.</Text>
      </Card>
    );
  const reviews = Number(summary.review_count) || 0;
  const facts = [
    summary.country_code ? ["Location", countryName(summary.country_code)] : null,
    summary.member_since ? ["Member since", monthYear(summary.member_since)] : null,
    ["Jobs posted", String(Number(summary.jobs_posted) || 0)],
    ["Hires", String(Number(summary.hires) || 0)],
    reviews ? ["Rating", `★ ${Number(summary.review_average_rating || 0).toFixed(1)} (${reviews} review${reviews === 1 ? "" : "s"})`] : null,
  ].filter(Boolean) as [string, string][];
  return (
    <Card>
      <Text variant="kicker" tone="muted">
        About the client
      </Text>
      <Text variant="heading">{summary.company_name || "GoWorkora client"}</Text>
      {summary.company_verified ? (
        <StatusChip label="✓ Verified company" tone="success" dot={false} />
      ) : summary.client_approved ? (
        <StatusChip label="✓ Approved client" tone="neutral" dot={false} />
      ) : null}
      <FactGrid>
        {facts.map(([label, value]) => (
          <Fact key={label} label={label} value={value} />
        ))}
      </FactGrid>
      <Text variant="small" tone="muted">
        Contact and billing details stay private until you work together.
      </Text>
      {onReport ? <Button title="Report this client" icon="flag" variant="ghost" size="sm" fullWidth={false} onPress={onReport} /> : null}
    </Card>
  );
}

function ProposalSection({ page, cost, hasCredits, allowedCountries }: { page: Loaded; cost: number; hasCredits: boolean; allowedCountries: string }) {
  const { userId } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const invalidateGoSparks = useInvalidateGoSparks(userId);
  const { job, proposal } = page;
  const immutable = Boolean(proposal && proposal.status !== "draft");
  const review = page.profile ? profileReviewState({ role: "freelancer", profile_review_status: page.profile.profile_review_status }) : { status: "approved", locked: false };
  const countryBlocked = !page.invited && !proposal?.submitted_at && isCountryRestricted(job, page.profile?.country_code);
  const canSubmit = hasCredits && !review.locked && !countryBlocked;
  const approval = proposalApprovalNotice(review);
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState<"draft" | "submit" | "withdraw" | null>(null);
  const hourly = job.engagement_type === "hourly";

  const initial: ProposalFormValues = {
    coverLetter: proposal?.cover_letter || "",
    price: minorToMajor(hourly ? proposal?.proposed_rate_minor : proposal?.proposed_budget_minor),
    duration: proposal?.estimated_duration || "",
    availability: proposal?.availability_date || "",
    answers: { ...(proposal?.answers ?? {}) },
  };
  const [values, setValues] = useState<ProposalFormValues>(initial);
  const [dirty, setDirty] = useState(false);
  const update = (next: Partial<ProposalFormValues>) => {
    setDirty(true);
    setValues((current) => ({ ...current, ...next }));
  };
  useUnsavedGuard(dirty && !immutable, () => setDirty(false));

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.jobs(userId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.proposals(userId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.freelancerDashboard(userId) }),
    ]);
  };

  async function save(submit: boolean) {
    setAlert(null);
    // Validate first so the GoSparks confirmation only appears for a proposal that can be sent.
    const validation = validateProposalDraft(
      { coverLetter: values.coverLetter, rate: hourly ? values.price : "", budget: hourly ? "" : values.price, answers: values.answers },
      job,
      { forSubmit: submit },
    );
    if (values.availability && !isIsoDate(values.availability)) validation.availability = "Enter the date as YYYY-MM-DD.";
    const first = Object.values(validation)[0];
    if (first) {
      setAlert(first);
      return;
    }
    if (submit && !(await confirm(submitConfirmation(cost)))) return;
    setBusy(submit ? "submit" : "draft");
    try {
      const saved = await saveProposalDraft(userId, job, proposal, values);
      setDirty(false);
      if (submit) {
        await submitProposal(saved.id);
        void invalidateGoSparks();
      }
      toast.show(submit ? "Proposal submitted. The client has been notified." : "Draft saved. You can come back and finish it any time.");
    } catch (error) {
      setAlert(errorMessage(error));
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  async function withdraw() {
    if (!proposal || !(await confirm(WITHDRAW_CONFIRMATION))) return;
    setBusy("withdraw");
    try {
      await withdrawProposal(proposal.id);
      toast.show("Proposal withdrawn.");
    } catch (error) {
      setAlert(errorMessage(error));
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  // Shown next to the buttons so a validation or server message is seen where the member tapped.
  const alertCard = alert ? (
    <Card tone="danger">
      <Text accessibilityRole="alert">{alert}</Text>
    </Card>
  ) : null;

  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="kicker" tone="accent">
            Your proposal
          </Text>
          <Text variant="heading" accessibilityRole="header">
            {immutable && proposal ? `Proposal ${statusText(proposal.status)}` : proposal ? "Continue your draft" : "Apply for this job"}
          </Text>
        </View>
        {proposal ? <StatusChip label={statusText(proposal.status)} tone={statusTone(proposal.status)} /> : null}
      </View>
      {immutable && proposal ? (
        <View style={{ gap: 12 }}>
          <Text tone="secondary">{proposal.cover_letter}</Text>
          {alertCard}
          <Button title="View proposal" variant="outline" onPress={() => router.push({ pathname: "/freelancer/proposals/[id]", params: { id: proposal.id } }, { withAnchor: true })} />
          {isActiveProposal(proposal.status) ? (
            <Button title="Withdraw proposal" variant="danger" loading={busy === "withdraw"} onPress={() => void withdraw()} />
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          {approval ? (
            <Notice tone="warning" title={approval.title} body={approval.body}>
              {approval.showProfileLink ? (
                <Button title="Update my profile" icon="external" size="sm" variant="outline" fullWidth={false} onPress={() => void openWebsite("/app/profile/edit")} />
              ) : null}
            </Notice>
          ) : null}
          {countryBlocked ? <Notice tone="warning" title={countryNotice(allowedCountries).title} body={countryNotice(allowedCountries).body} /> : null}
          <TextField label="Cover letter" multiline value={values.coverLetter} onChangeText={(text) => update({ coverLetter: text })} style={{ minHeight: 160 }} />
          <TextField
            label={hourly ? "Your hourly rate" : "Your project price"}
            keyboardType="decimal-pad"
            value={values.price}
            onChangeText={(text) => update({ price: text })}
            hint={job.currency}
          />
          <TextField label="Estimated duration" value={values.duration} onChangeText={(text) => update({ duration: text })} />
          <TextField
            label="Available from"
            placeholder="YYYY-MM-DD"
            value={values.availability}
            autoCapitalize="none"
            onChangeText={(text) => update({ availability: text })}
          />
          {page.questions.map((question) => (
            <TextField
              key={question.id}
              label={`${question.label}${question.required ? " (required)" : ""}`}
              multiline
              value={values.answers[question.id] ?? ""}
              onChangeText={(text) => update({ answers: { ...values.answers, [question.id]: text } })}
            />
          ))}
          {alertCard}
          <View style={{ gap: 8 }}>
            <Button
              title={`Submit proposal · ${cost} GoSparks`}
              loading={busy === "submit"}
              loadingTitle="Submitting…"
              disabled={!canSubmit || busy !== null}
              onPress={() => void save(true)}
            />
            <Button title="Save draft" variant="outline" loading={busy === "draft"} disabled={countryBlocked || busy !== null} onPress={() => void save(false)} />
          </View>
          {!hasCredits && !review.locked && !countryBlocked ? (
            <Text variant="small" tone="warning">
              Save your draft now, then top up GoSparks before submitting.
            </Text>
          ) : null}
        </View>
      )}
    </Card>
  );
}

/** web unsaved-guard: leaving with unsaved proposal text asks first. */
function useUnsavedGuard(dirty: boolean, onLeave: () => void) {
  const navigation = useNavigation();
  const confirm = useConfirm();
  usePreventRemove(dirty, ({ data }) => {
    void confirm({
      title: "Leave without saving?",
      message: "Your proposal has unsaved changes. If you leave now they will be lost.",
      confirmLabel: "Leave",
      cancelLabel: "Keep editing",
      destructive: true,
    }).then((leave) => {
      if (!leave) return;
      onLeave();
      navigation.dispatch(data.action);
    });
  });
}
