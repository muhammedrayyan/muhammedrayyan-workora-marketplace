import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { errorMessage } from "@/api/errors";
import { appliedJobIds, createJobInvitation, startTalentConversation, submitUserReport, talentKeys, type RecruitingJob } from "@/api/talent";
import { Sheet } from "@/features/client/components/Sheet";
import { Notice, SelectField } from "@/features/client/components/fields";
import { REPORT_CATEGORIES, REPORT_COPY, REPORT_DETAILS_MAX, validateReport } from "@/features/client/report";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Button, LoadingState, Text, TextField } from "@/ui";

import { INVITE_COPY, inviteProblem } from "./talentRules";

export type Person = { user_id: string; name: string; title?: string };

type InviteProps = { person: Person | null; jobs: RecruitingJob[]; onClose: () => void; onSent: (message: string) => void };

/** Invite a freelancer to an open job (web openInviteDialog), with the already-applied guard. */
export function InviteSheet(props: InviteProps) {
  return props.person ? <InviteForm key={props.person.user_id} {...props} person={props.person} /> : null;
}

function InviteForm({ person, jobs, onClose, onSent }: InviteProps & { person: Person }) {
  const { userId } = useWorkspace();
  const applied = useQuery({
    queryKey: talentKeys.applied(userId, person.user_id),
    queryFn: () => appliedJobIds(person.user_id, jobs),
  });
  const [chosenJobId, setJobId] = useState<string | null>(null);
  const [message, setMessage] = useState(() => INVITE_COPY.defaultMessage(person.name));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const appliedIds = applied.data ?? new Set<string>();
  // Default to the first job they have not applied to.
  const jobId = chosenJobId ?? (applied.data ? (jobs.find((job) => !appliedIds.has(job.id))?.id ?? null) : null);

  async function send() {
    const problem = inviteProblem({ jobId, message, appliedJobIds: appliedIds, name: person.name });
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await createJobInvitation(jobId!, person.user_id, message);
      onSent(INVITE_COPY.sent(person.name));
    } catch (cause) {
      setError(errorMessage(cause, INVITE_COPY.failed));
    } finally {
      setBusy(false);
    }
  }

  const available = jobs.filter((job) => !appliedIds.has(job.id));
  return (
    <Sheet
      visible
      kicker={INVITE_COPY.kicker}
      title={INVITE_COPY.title(person.name)}
      onClose={onClose}
      footer={<Button title={INVITE_COPY.send} loading={busy} disabled={!available.length || applied.isPending} onPress={() => void send()} />}
    >
      <Text tone="secondary">{INVITE_COPY.body}</Text>
      {applied.isPending ? (
        <LoadingState />
      ) : (
        <>
          <SelectField
            label="Job"
            value={jobId ?? ""}
            onChange={setJobId}
            placeholder={jobs.length ? "Choose a job" : INVITE_COPY.noJobs}
            options={jobs.map((job) => ({ value: job.id, label: `${job.title}${appliedIds.has(job.id) ? INVITE_COPY.appliedSuffix : ""}`, disabled: appliedIds.has(job.id) }))}
          />
          {appliedIds.size ? <Notice tone="info" message={INVITE_COPY.alreadyAppliedNote(person.name, appliedIds.size)} /> : null}
          <TextField label="Message" value={message} onChangeText={setMessage} multiline maxLength={2000} />
        </>
      )}
      <Notice tone="error" message={error} />
    </Sheet>
  );
}

type ContactProps = { person: Person | null; onClose: () => void; onStarted: (conversationId: string | null) => void };

/** "Message professional" (messaging/contact.js openTalentContactDialog). */
export function ContactSheet(props: ContactProps) {
  return props.person ? <ContactForm key={props.person.user_id} {...props} person={props.person} /> : null;
}

function ContactForm({ person, onClose, onStarted }: ContactProps & { person: Person }) {
  const [message, setMessage] = useState(
    () => `Hi ${person.name || "there"}, I found your GoWorkora profile and would like to discuss a project that may fit your experience.`,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function start() {
    if (message.trim().length < 20) return setError("The conversation could not be started. Confirm the profile is still public and try again.");
    setBusy(true);
    try {
      onStarted(await startTalentConversation(person.user_id, message));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      kicker="Client introduction"
      title={`Message ${person.name || "this professional"}`}
      onClose={onClose}
      footer={<Button title="Start conversation" loading={busy} loadingTitle="Starting…" onPress={() => void start()} />}
    >
      <Text tone="secondary">{`Introduce the work you have in mind. This private conversation will include only you and ${person.name || "the freelancer"}.`}</Text>
      {person.title ? <Text variant="small" tone="muted">{person.title}</Text> : null}
      <TextField label="Your message" value={message} onChangeText={setMessage} multiline maxLength={5000} />
      <Notice tone="error" message={error} />
    </Sheet>
  );
}

type Subject = { id: string; label: string; type: "freelancer" | "job" | "job_client" };

/** Report a profile to the safety team (shared/report-dialog.js). */
export function ReportSheet({ subject, onClose }: { subject: Subject | null; onClose: () => void }) {
  return subject ? <ReportForm key={subject.id} subject={subject} onClose={onClose} /> : null;
}

function ReportForm({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const [category, setCategory] = useState("");
  const [details, setDetails] = useState("");
  const [evidence, setEvidence] = useState("");
  const [status, setStatus] = useState<{ tone: "error" | "info"; message: string } | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function send() {
    const problem = validateReport({ category, details, evidenceUrl: evidence });
    if (problem) return setStatus({ tone: "error", message: problem });
    setBusy(true);
    setStatus({ tone: "info", message: REPORT_COPY.sending });
    try {
      await submitUserReport({ subjectType: subject.type, subjectId: subject.id, category, details, evidenceUrl: evidence });
      setSent(true);
      setStatus(null);
    } catch (cause) {
      setStatus({ tone: "error", message: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      title={REPORT_COPY.title(subject.label)}
      onClose={onClose}
      footer={sent ? <Button title="Close" onPress={onClose} /> : <Button title={REPORT_COPY.submit} variant="danger" loading={busy} onPress={() => void send()} />}
    >
      {sent ? (
        <Notice tone="success" message={REPORT_COPY.done} />
      ) : (
        <>
          <Text tone="secondary">{REPORT_COPY.intro}</Text>
          <SelectField
            label={REPORT_COPY.categoryLabel}
            value={category}
            onChange={setCategory}
            placeholder={REPORT_COPY.categoryPlaceholder}
            options={REPORT_CATEGORIES.map(([value, label]) => ({ value, label }))}
          />
          <TextField
            label={REPORT_COPY.detailsLabel}
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={REPORT_DETAILS_MAX}
            placeholder={REPORT_COPY.detailsPlaceholder}
            hint={`${details.trim().length} / ${REPORT_DETAILS_MAX}`}
          />
          <TextField label={REPORT_COPY.evidenceLabel} value={evidence} onChangeText={setEvidence} keyboardType="url" autoCapitalize="none" maxLength={500} placeholder="https://…" />
          {status ? <Notice tone={status.tone} message={status.message} /> : null}
        </>
      )}
    </Sheet>
  );
}
