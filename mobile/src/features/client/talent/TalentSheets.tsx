import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { errorMessage } from "@/api/errors";
import { appliedJobIds, createJobInvitation, startTalentConversation, talentKeys, type RecruitingJob } from "@/api/talent";
import { Sheet } from "@/features/client/components/Sheet";
import { Notice, SelectField } from "@/features/client/components/fields";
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
            label="Task"
            value={jobId ?? ""}
            onChange={setJobId}
            placeholder={jobs.length ? "Choose a task" : INVITE_COPY.noJobs}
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

export { ReportSheet } from "@/features/report/ReportSheet";
