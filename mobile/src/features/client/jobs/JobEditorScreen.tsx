import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { randomUUID } from "expo-crypto";
import { Stack, useNavigation, usePreventRemove, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import {
  clientJobKeys,
  listActiveSkills,
  loadJobAttachments,
  loadJobForEditor,
  removeJobAttachment,
  saveClientJob,
  type JobAttachment,
  type PickedFile,
} from "@/api/clientJobs";
import { errorMessage } from "@/api/errors";
import { Chip, DateTimeField, Notice, SectionTitle, SelectField, SwitchRow } from "@/features/client/components/fields";
import { useClientAccess } from "@/features/client/hooks";
import { clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Card, EmptyState, ErrorState, Icon, LoadingState, Screen, Text, TextField, useConfirm, useToast } from "@/ui";

import {
  JOB_CATEGORIES,
  JOB_CURRENCIES,
  UNSAVED_JOB,
  attachmentProblem,
  editorWording,
  fileSize,
  jobFormFromRow,
  jobPayloadFromForm,
  prioritiseSkillsByCategory,
  validateJobDraft,
  type JobForm,
  type JobRow,
} from "./jobRules";

const EXPERIENCE = [
  { value: "entry", label: "Entry" },
  { value: "intermediate", label: "Intermediate" },
  { value: "expert", label: "Expert" },
];
const ENGAGEMENT = [
  { value: "fixed", label: "Fixed" },
  { value: "hourly", label: "Hourly" },
  { value: "managed", label: "Managed" },
];
const LOCATION = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];
const VISIBILITY = [
  { value: "public", label: "Public — visible to all freelancers" },
  { value: "private", label: "Private — client only" },
  { value: "invite_only", label: "Invitation only — invited freelancers" },
];

/** New / edit job (web renderEditor). `slug` is null for a new job. */
export function JobEditorScreen({ slug }: { slug: string | null }) {
  const { userId } = useWorkspace();
  const access = useClientAccess();
  const editor = useQuery({
    queryKey: clientJobKeys.editor(userId, slug ?? "new"),
    queryFn: () => loadJobForEditor(slug),
    enabled: Boolean(access.data?.canManageJobs),
    staleTime: Infinity,
    gcTime: 0,
  });
  const skills = useQuery({ queryKey: clientJobKeys.skills(), queryFn: listActiveSkills, staleTime: 5 * 60_000, enabled: Boolean(access.data?.canManageJobs) });
  const title = slug ? "Edit job" : "Post a job";

  let body: React.ReactNode;
  if (access.error) body = <ErrorState title="Job editor unavailable" message={errorMessage(access.error)} onRetry={() => void access.refetch()} />;
  else if (access.data && !access.data.canManageJobs)
    body = <EmptyState icon="lock" title="Job manager access required" body="Only company owners, administrators and hiring managers can create or edit jobs." />;
  else if (editor.error || skills.error) body = <ErrorState title="Job editor unavailable" message={errorMessage(editor.error ?? skills.error)} onRetry={() => void editor.refetch()} />;
  else if (!editor.data || !skills.data) body = <LoadingState label="Restoring your saved job…" />;
  else if (slug && !editor.data.job) body = <EmptyState icon="work" title="Job unavailable" body="This job could not be opened for editing." />;

  if (body)
    return (
      <>
        <Stack.Screen options={{ title }} />
        <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
          {body}
        </Screen>
      </>
    );
  return <EditorForm key={editor.data!.job?.id ?? "new"} initialJob={editor.data!.job} initialSkillIds={editor.data!.skillIds} initialAttachments={editor.data!.attachments} skills={skills.data!} userId={userId} />;
}

function EditorForm({
  initialJob,
  initialSkillIds,
  initialAttachments,
  skills,
  userId,
}: {
  initialJob: JobRow | null;
  initialSkillIds: string[];
  initialAttachments: JobAttachment[];
  skills: { id: string; name: string; category: string | null }[];
  userId: string;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const { colors, radius } = useTheme();
  const [job, setJob] = useState<JobRow | null>(initialJob);
  const [form, setForm] = useState<JobForm>(() => jobFormFromRow(initialJob));
  const [skillIds, setSkillIds] = useState<string[]>(initialSkillIds);
  const [skillQuery, setSkillQuery] = useState("");
  const [attachments, setAttachments] = useState<JobAttachment[]>(initialAttachments);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState<"draft" | "publish" | null>(null);
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const words = editorWording(job);

  const update = <K extends keyof JobForm>(key: K, value: JobForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDirty(true);
  };

  usePreventRemove(dirty, ({ data }) => {
    void confirm({ ...UNSAVED_JOB, destructive: true }).then((leave) => {
      if (!leave) return;
      setDirty(false);
      // Let the guard re-render as "clean" before repeating the navigation.
      setTimeout(() => navigation.dispatch(data.action), 0);
    });
  });

  useEffect(() => () => void queryClient.removeQueries({ queryKey: clientJobKeys.editor(userId, initialJob?.slug ?? "new") }), [queryClient, userId, initialJob?.slug]);

  const visibleSkills = useMemo(() => {
    const query = skillQuery.trim().toLowerCase();
    const selected = skills.filter((skill) => skillIds.includes(skill.id));
    const others = prioritiseSkillsByCategory(
      skills.filter((skill) => !skillIds.includes(skill.id) && (!query || `${skill.name} ${skill.category ?? ""}`.toLowerCase().includes(query))),
      form.category,
    );
    return { selected, others: others.slice(0, query ? 40 : 18), more: Math.max(0, others.length - (query ? 40 : 18)) };
  }, [skills, skillIds, skillQuery, form.category]);

  async function pickFiles() {
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
      type: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/jpeg", "image/png", "image/webp"],
    });
    if (result.canceled) return;
    const picked = result.assets.map((asset) => ({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? null, size: asset.size ?? 0 }));
    const problems = picked.map(attachmentProblem).filter(Boolean);
    if (problems.length) setAlert({ tone: "error", message: `These files can’t be added: ${problems.join(" ")}` });
    setFiles((current) => [...current, ...picked.filter((file) => !attachmentProblem(file))]);
    setDirty(true);
  }

  async function removeAttachment(row: JobAttachment) {
    const ok = await confirm({
      title: "Remove this file?",
      message: `${row.file_name} will be removed from the job for everyone.`,
      confirmLabel: "Remove file",
      cancelLabel: "Keep file",
      destructive: true,
    });
    if (!ok) return;
    try {
      const { storageRemoved } = await removeJobAttachment(row);
      setAttachments((current) => current.filter((item) => item.id !== row.id));
      setAlert({ tone: "success", message: storageRemoved ? `${row.file_name} removed.` : `${row.file_name} was removed from the job.` });
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error, "This file could not be removed.") });
    }
  }

  async function submit(publish: boolean) {
    const validation = validateJobDraft(form, { forPublish: publish, skillIds });
    if (publish && Object.keys(validation).length === 0) {
      const ok = await confirm({
        title: "Publish this job?",
        message:
          form.visibility === "public"
            ? "Public jobs appear in Find Work and on freelancer dashboards straight away. You can pause or close the job at any time."
            : "Invited freelancers can see the job and send proposals straight away. You can pause or close the job at any time.",
        confirmLabel: "Publish job",
        cancelLabel: "Keep editing",
      });
      if (!ok) return;
    }
    const messages = Object.values(validation);
    setFieldErrors(validation as Record<string, string>);
    if (messages.length) {
      setAlert({ tone: "error", message: messages[0]! });
      return;
    }
    setSaving(publish ? "publish" : "draft");
    setAlert(null);
    try {
      const payload = jobPayloadFromForm(form, { publish, job });
      const result = await saveClientJob({ userId, jobId: job?.id ?? null, payload, skillIds, publish, draftVisibility: form.visibility, files });
      setJob(result.job);
      setFiles([]);
      if (files.length) setAttachments(await loadJobAttachments(result.job.id));
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: clientJobKeys.all(userId) });
      if (publish && !result.heldForApproval && !result.failedUploads.length) {
        toast.show(form.visibility === "public" ? "Job published. It now appears in Find Work." : "Job published.");
        setTimeout(() => (router.canGoBack() ? router.back() : router.replace(clientRoutes.jobs)), 0);
        return;
      }
      const uploadNote = result.failedUploads.length ? ` These files could not be uploaded, so try them again: ${result.failedUploads.join(", ")}.` : "";
      const saved = editorWording(result.job);
      if (result.heldForApproval) setAlert({ tone: "success", message: `Saved as a draft, not published. ${result.approvalMessage}${uploadNote}` });
      else if (result.failedUploads.length) setAlert({ tone: "error", message: `${publish ? "Job published." : saved.saved}${uploadNote}` });
      else {
        setAlert({ tone: "success", message: saved.saved });
        toast.show(saved.saved);
      }
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error) });
    } finally {
      setSaving(null);
    }
  }

  const hourly = form.engagementType === "hourly";
  const questions = form.screeningQuestions;

  return (
    <>
      <Stack.Screen options={{ title: job ? (words.isDraft ? "Edit draft" : "Edit job") : "Post a job" }} />
      <Screen edges={["left", "right", "bottom"]} keyboard>
        <View style={{ gap: 6 }}>
          <Text variant="kicker" tone="accent">
            {words.eyebrow}
          </Text>
          <Text variant="title">{job ? "Refine your job post." : "Create a clear job brief."}</Text>
          <Text tone="secondary">
            {words.isDraft
              ? "Save a draft at any time. When you publish, public jobs appear in Find Work and on freelancer dashboards straight away."
              : "Update the details freelancers see. Proposals you already received are not affected."}
          </Text>
        </View>
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}

        <Card>
          <SectionTitle kicker="01" title="Role and scope" body="Give freelancers enough context to assess the work." />
          <TextField label="Job title" value={form.title} onChangeText={(value) => update("title", value)} error={fieldErrors.title} maxLength={160} />
          <TextField
            label="Detailed description"
            value={form.description}
            onChangeText={(value) => update("description", value)}
            multiline
            style={{ minHeight: 170 }}
            error={fieldErrors.description}
            hint={`${form.description.trim().length} characters`}
          />
          <SelectField
            label="Category"
            value={form.category}
            placeholder="Choose category"
            options={JOB_CATEGORIES.map((item) => ({ value: item, label: item }))}
            onChange={(value) => update("category", value)}
            error={fieldErrors.category}
          />
          <SelectField label="Experience" value={form.experienceLevel} options={EXPERIENCE} onChange={(value) => update("experienceLevel", value)} />
        </Card>

        <Card>
          <SectionTitle kicker="02" title="Skills" body="Choose at least one required skill." />
          {fieldErrors.skills ? (
            <Text variant="small" tone="danger">
              {fieldErrors.skills}
            </Text>
          ) : null}
          {visibleSkills.selected.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {visibleSkills.selected.map((skill) => (
                <Chip
                  key={skill.id}
                  label={skill.name}
                  icon="check"
                  selected
                  onPress={() => {
                    setSkillIds((current) => current.filter((id) => id !== skill.id));
                    setDirty(true);
                  }}
                />
              ))}
            </View>
          ) : null}
          <TextField label="Search skills" value={skillQuery} onChangeText={setSkillQuery} placeholder="For example: React, copywriting" autoCorrect={false} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {visibleSkills.others.map((skill) => (
              <Chip
                key={skill.id}
                label={skill.name}
                onPress={() => {
                  setSkillIds((current) => [...current, skill.id]);
                  setDirty(true);
                }}
              />
            ))}
          </View>
          {visibleSkills.more ? (
            <Text variant="small" tone="muted">
              {visibleSkills.more} more — search to narrow the list.
            </Text>
          ) : null}
        </Card>

        <Card>
          <SectionTitle kicker="03" title="Engagement and budget" />
          <SelectField label="Engagement" value={form.engagementType} options={ENGAGEMENT} onChange={(value) => update("engagementType", value)} />
          <SelectField label="Currency" value={form.currency} options={JOB_CURRENCIES.map((item) => ({ value: item, label: item }))} onChange={(value) => update("currency", value)} />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField
                label={hourly ? "Minimum hourly rate" : "Minimum fixed budget"}
                value={hourly ? form.hourlyMin : form.budgetMin}
                onChangeText={(value) => update(hourly ? "hourlyMin" : "budgetMin", value)}
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flex: 1 }}>
              <TextField
                label={hourly ? "Maximum hourly rate" : "Maximum fixed budget"}
                value={hourly ? form.hourlyMax : form.budgetMax}
                onChangeText={(value) => update(hourly ? "hourlyMax" : "budgetMax", value)}
                keyboardType="decimal-pad"
              />
            </View>
          </View>
          {fieldErrors.compensation ? (
            <Text variant="small" tone="danger">
              {fieldErrors.compensation}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField label="Duration" value={form.estimatedDuration} onChangeText={(value) => update("estimatedDuration", value)} placeholder="For example, 3 weeks" />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Weekly hours" value={form.weeklyHours} onChangeText={(value) => update("weeklyHours", value.replace(/[^0-9]/g, ""))} keyboardType="number-pad" maxLength={3} />
            </View>
          </View>
        </Card>

        <Card>
          <SectionTitle kicker="04" title="Visibility and deadline" />
          <SelectField label="Location" value={form.locationType} options={LOCATION} onChange={(value) => update("locationType", value)} />
          <SelectField label="Visibility" value={form.visibility} options={VISIBILITY} onChange={(value) => update("visibility", value)} hint={words.isDraft ? "Publishing makes the job public." : null} />
          <TextField
            label="Allowed country codes"
            value={form.allowedCountries}
            onChangeText={(value) => update("allowedCountries", value)}
            autoCapitalize="characters"
            placeholder="For example: AU, NZ"
            hint="Leave empty to accept freelancers from anywhere."
          />
          <DateTimeField
            label="Proposal deadline"
            value={form.applicationDeadline}
            onChange={(value) => update("applicationDeadline", value)}
            error={fieldErrors.applicationDeadline}
            hint="Shown in your device’s time zone."
            minimumDate={new Date()}
          />
        </Card>

        <Card>
          <SectionTitle kicker="05" title="Attachments" body="PDF, DOCX, JPG, PNG, or WebP · 10 MB maximum." />
          {attachments.map((row) => (
            <View key={row.id} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.panel2, alignItems: "center", justifyContent: "center" }}>
                <Text variant="kicker" tone="muted">
                  {String(row.file_name.split(".").pop() || "file").slice(0, 4).toUpperCase()}
                </Text>
              </View>
              <Pressable style={{ flex: 1 }} disabled={!row.url} onPress={() => row.url && void WebBrowser.openBrowserAsync(row.url)} accessibilityRole="link">
                <Text variant="bodyStrong" numberOfLines={1} tone={row.url ? "accent" : "default"}>
                  {row.file_name}
                </Text>
                <Text variant="small" tone="muted">
                  {fileSize(row.size_bytes)}
                </Text>
              </Pressable>
              {row.uploaded_by_user_id === userId ? (
                <Button title="Remove" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Remove ${row.file_name}`} onPress={() => void removeAttachment(row)} />
              ) : (
                <Text variant="small" tone="muted">
                  Added by a teammate
                </Text>
              )}
            </View>
          ))}
          {files.map((file, index) => (
            <View key={`${file.uri}-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Icon name="attach" size={18} color={colors.text3} />
              <Text style={{ flex: 1 }} numberOfLines={1}>
                {file.name} · {fileSize(file.size)}
              </Text>
              <Button title="Remove" variant="ghost" size="sm" fullWidth={false} onPress={() => setFiles((current) => current.filter((_, at) => at !== index))} />
            </View>
          ))}
          <Button title="Choose job files" icon="attach" variant="outline" onPress={() => void pickFiles()} />
          <Text variant="small" tone="muted">
            {files.length ? `${files.length} file${files.length === 1 ? "" : "s"} selected · upload when you save.` : "Files upload when you save."}
          </Text>
        </Card>

        <Card>
          <SectionTitle kicker="06" title="Screening questions" body="Add up to ten structured questions for applicants." />
          {fieldErrors.screeningQuestions ? (
            <Text variant="small" tone="danger">
              {fieldErrors.screeningQuestions}
            </Text>
          ) : null}
          {questions.map((question, index) => (
            <View key={question.id} style={{ gap: 6, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line }}>
              <TextField
                label={`Screening question ${index + 1}`}
                value={question.label}
                placeholder={`Question ${index + 1}`}
                onChangeText={(value) => update("screeningQuestions", questions.map((item, at) => (at === index ? { ...item, label: value } : item)))}
              />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <SwitchRow
                    label="Required"
                    value={question.required}
                    onChange={(value) => update("screeningQuestions", questions.map((item, at) => (at === index ? { ...item, required: value } : item)))}
                  />
                </View>
                <Button title="Remove" variant="ghost" size="sm" fullWidth={false} onPress={() => update("screeningQuestions", questions.filter((_, at) => at !== index))} />
              </View>
            </View>
          ))}
          <Button
            title="+ Add question"
            variant="outline"
            disabled={questions.length >= 10}
            onPress={() => update("screeningQuestions", [...questions, { id: randomUUID(), label: "", required: true }])}
          />
        </Card>

        <View style={{ gap: 10, paddingBottom: 12 }}>
          <Text variant="small" tone="muted" align="center">
            {words.note}
          </Text>
          {words.isDraft ? <Button title="Publish job" loading={saving === "publish"} loadingTitle="Publishing…" disabled={Boolean(saving)} onPress={() => void submit(true)} /> : null}
          <Button title={words.save} variant="outline" loading={saving === "draft"} loadingTitle="Saving…" disabled={Boolean(saving)} onPress={() => void submit(false)} />
        </View>
      </Screen>
    </>
  );
}
