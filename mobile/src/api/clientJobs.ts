// Client jobs and proposal review — the same tables and RPCs as the website's
// features/jobs/experience.js (renderManage, renderEditor,
// renderClientProposalInbox, renderProposalManager, renderProposalDetail).

import { randomUUID } from "expo-crypto";

import { clientScopeFilter, type ClientAccess } from "@/features/client/access";
import { mappedError, unwrapWith } from "@/features/client/apiError";
import {
  clientJobRpcParams,
  jobsMarketplaceError,
  normalizeScreeningQuestions,
  type JobPayload,
  type JobRow,
  type ScreeningQuestion,
} from "@/features/client/jobs/jobRules";
import { profileApprovalErrorMessage } from "@/api/errors";
import type { OfferAgreement } from "@/api/proposals";
import { supabase } from "@/lib/supabase";

import { readFileBytes } from "./company";

export const clientJobKeys = {
  all: (userId: string) => ["client-jobs", userId] as const,
  list: (userId: string) => ["client-jobs", userId, "list"] as const,
  editor: (userId: string, slug: string) => ["client-jobs", userId, "editor", slug] as const,
  skills: () => ["client-jobs", "skills"] as const,
  proposals: (userId: string, slug: string) => ["client-jobs", userId, "proposals", slug] as const,
  inbox: (userId: string) => ["client-jobs", userId, "inbox"] as const,
  proposal: (userId: string, id: string) => ["client-jobs", userId, "proposal", id] as const,
  dashboard: (userId: string) => ["client-jobs", userId, "dashboard"] as const,
};

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** web: jobKeyColumn — a route key is an id or a slug. */
export const jobKeyColumn = (value: string) => (JOB_ID_PATTERN.test(String(value || "")) ? "id" : "slug");

/** scopeClientJobs: own jobs, plus company jobs when the member may view them (as one `or` filter). */
const scope = (userId: string, access: ClientAccess) => clientScopeFilter(userId, access) ?? `client_user_id.eq.${userId}`;

export type ManagedJob = JobRow & { proposalCount: number };

/** My jobs (renderManage): jobs in scope plus proposal counts for job managers. */
export async function listManagedJobs(userId: string, access: ClientAccess): Promise<ManagedJob[]> {
  const jobs = unwrapWith(await supabase.from("jobs").select("*").or(scope(userId, access)).order("updated_at", { ascending: false }), jobsMarketplaceError) as JobRow[];
  const ids = (jobs || []).map((job) => job.id);
  const counts: Record<string, number> = {};
  if (access.canManageJobs && ids.length) {
    const { data } = await supabase.from("proposals").select("job_id").in("job_id", ids);
    for (const row of (data as { job_id: string }[]) || []) counts[row.job_id] = (counts[row.job_id] || 0) + 1;
  }
  return (jobs || []).map((job) => ({ ...job, proposalCount: counts[job.id] || 0 }));
}

/** Publish / pause / close / reopen / cancel (renderManage data-state). */
export async function changeJobStatus(jobId: string, nextStatus: string): Promise<void> {
  if (nextStatus === "published") {
    const visibility = await supabase.from("jobs").update({ visibility: "public" }).eq("id", jobId);
    if (visibility.error) throw mappedError(visibility.error, jobsMarketplaceError);
  }
  const { error } = await supabase.rpc("change_job_status", { p_job_id: jobId, p_new_status: nextStatus });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

/** duplicate_job then the new draft's slug (to open its editor). */
export async function duplicateJob(jobId: string): Promise<string> {
  const id = unwrapWith(await supabase.rpc("duplicate_job", { p_job_id: jobId }), jobsMarketplaceError) as string;
  const result = await supabase.from("jobs").select("slug").eq("id", id).single();
  return (result.data as { slug?: string } | null)?.slug || id;
}

export type Skill = { id: string; name: string; slug: string; category: string | null };

export async function listActiveSkills(): Promise<Skill[]> {
  return (unwrapWith(await supabase.from("skills").select("id,name,slug,category").eq("is_active", true).order("name"), jobsMarketplaceError) as Skill[]) || [];
}

export type JobAttachment = {
  id: string;
  file_path: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number | null;
  uploaded_by_user_id: string;
  created_at: string;
  url: string | null;
};

/** Signed links for job files (loadJobAttachments). */
export async function loadJobAttachments(jobId: string): Promise<JobAttachment[]> {
  const result = await supabase
    .from("job_attachments")
    .select("id,file_path,file_name,content_type,size_bytes,uploaded_by_user_id,created_at")
    .eq("job_id", jobId)
    .order("created_at", { ascending: true });
  if (result.error) return [];
  const rows = (result.data as Omit<JobAttachment, "url">[]) || [];
  const signed = await Promise.all(rows.map((row) => supabase.storage.from("job-attachments").createSignedUrl(row.file_path, 3600, { download: row.file_name || true })));
  return rows.map((row, index) => ({ ...row, url: signed[index]?.data?.signedUrl || null }));
}

export type JobEditorData = { job: JobRow | null; skillIds: string[]; attachments: JobAttachment[] };

export async function loadJobForEditor(slug: string | null): Promise<JobEditorData> {
  if (!slug) return { job: null, skillIds: [], attachments: [] };
  const result = await supabase.from("jobs").select("*").eq(jobKeyColumn(slug), slug).maybeSingle();
  if (result.error) throw mappedError(result.error, jobsMarketplaceError);
  const job = result.data as JobRow | null;
  if (!job) return { job: null, skillIds: [], attachments: [] };
  const [links, attachments] = await Promise.all([supabase.from("job_skills").select("skill_id").eq("job_id", job.id), loadJobAttachments(job.id)]);
  return { job, skillIds: ((links.data as { skill_id: string }[]) || []).map((item) => item.skill_id), attachments };
}

export type PickedFile = { uri: string; name: string; mimeType: string | null; size: number };

export type SaveJobResult = {
  job: JobRow;
  /** Publishing was blocked by profile approval: saved as a private draft instead. */
  heldForApproval: boolean;
  approvalMessage: string | null;
  failedUploads: string[];
};

/**
 * save_client_job (+ the approval fallback to a draft), then attachment
 * uploads to job-attachments/<user>/<job>/<uuid>.<ext> with job_attachments rows.
 */
export async function saveClientJob({
  userId,
  jobId,
  payload,
  skillIds,
  publish,
  draftVisibility,
  files,
}: {
  userId: string;
  jobId: string | null;
  payload: JobPayload;
  skillIds: string[];
  publish: boolean;
  draftVisibility: string;
  files: PickedFile[];
}): Promise<SaveJobResult> {
  let result = await supabase.rpc("save_client_job", clientJobRpcParams({ jobId, payload, skillIds, publish }));
  const approvalMessage = publish && result.error ? profileApprovalErrorMessage(result.error) : null;
  let heldForApproval = false;
  if (approvalMessage) {
    const draft = await supabase.rpc("save_client_job", clientJobRpcParams({ jobId, payload: { ...payload, visibility: draftVisibility }, skillIds, publish: false }));
    if (!draft.error) {
      result = draft;
      heldForApproval = true;
    }
  }
  if (result.error) throw mappedError(result.error, jobsMarketplaceError);
  const saved = result.data as JobRow;
  const job: JobRow = { ...saved, slug: saved.slug || payload.slug };
  const failedUploads: string[] = [];
  for (const file of files) {
    const extension = file.name.split(".").pop()?.toLowerCase() || "bin";
    const path = `${userId}/${job.id}/${randomUUID()}.${extension}`;
    try {
      const bytes = await readFileBytes(file.uri);
      const upload = await supabase.storage.from("job-attachments").upload(path, bytes, { contentType: file.mimeType || undefined });
      if (upload.error) {
        failedUploads.push(file.name);
        continue;
      }
    } catch {
      failedUploads.push(file.name);
      continue;
    }
    const record = await supabase.from("job_attachments").insert({
      job_id: job.id,
      uploaded_by_user_id: userId,
      file_path: path,
      file_name: file.name,
      content_type: file.mimeType || "application/octet-stream",
      size_bytes: file.size,
    });
    if (record.error) {
      failedUploads.push(file.name);
      await supabase.storage.from("job-attachments").remove([path]);
    }
  }
  return { job, heldForApproval, approvalMessage, failedUploads };
}

/** Removes the row (RLS: own uploads only) then the stored file. Returns false if only the row went. */
export async function removeJobAttachment(row: Pick<JobAttachment, "id" | "file_path">): Promise<{ storageRemoved: boolean }> {
  const removed = await supabase.from("job_attachments").delete().eq("id", row.id).select("id");
  if (removed.error) throw mappedError(removed.error, jobsMarketplaceError);
  if (!(removed.data as unknown[] | null)?.length) throw mappedError("This file could not be removed.", () => "This file could not be removed.");
  const storage = await supabase.storage.from("job-attachments").remove([row.file_path]);
  return { storageRemoved: !storage.error };
}

// ---------------------------------------------------------------------------
// Proposals

export type ProposalRow = {
  id: string;
  job_id: string;
  freelancer_user_id: string;
  cover_letter: string | null;
  proposed_rate_minor: number | null;
  proposed_budget_minor: number | null;
  currency: string;
  estimated_duration: string | null;
  availability_date: string | null;
  answers: Record<string, string> | null;
  status: string;
  submitted_at: string | null;
  rejection_reason: string | null;
};

export type FreelancerPublicProfile = {
  user_id: string;
  display_name: string | null;
  professional_title: string | null;
  profile_slug: string | null;
  avatar_path: string | null;
};

export type ProposalJob = Pick<JobRow, "id" | "title" | "slug" | "engagement_type" | "currency" | "status" | "screening_questions">;

/** Signed profile photos for proposal cards (signedAvatarMap). */
export async function signedAvatarMap(profiles: Pick<FreelancerPublicProfile, "user_id" | "avatar_path">[]): Promise<Map<string, string>> {
  const rows = (profiles || []).filter((profile) => profile?.avatar_path);
  if (!rows.length) return new Map();
  const result = await supabase.storage.from("profile-avatars").createSignedUrls(
    rows.map((profile) => profile.avatar_path as string),
    3600,
  );
  const byPath = new Map(((result.data as { path: string | null; signedUrl: string }[]) || []).filter((item) => item.signedUrl).map((item) => [item.path, item.signedUrl]));
  return new Map(rows.filter((profile) => byPath.has(profile.avatar_path)).map((profile) => [profile.user_id, byPath.get(profile.avatar_path) as string]));
}

export type ProposalCard = {
  proposal: ProposalRow;
  job: ProposalJob | undefined;
  profile: FreelancerPublicProfile | undefined;
  avatarUrl: string | undefined;
};

async function withProfiles(proposals: ProposalRow[], jobs: Map<string, ProposalJob>): Promise<ProposalCard[]> {
  const ids = [...new Set(proposals.map((item) => item.freelancer_user_id))];
  const profiles = ids.length ? ((await supabase.from("freelancer_public_profiles").select("*").in("user_id", ids)).data as FreelancerPublicProfile[]) || [] : [];
  const profileMap = new Map(profiles.map((profile) => [profile.user_id, profile]));
  const avatars = await signedAvatarMap(profiles);
  return proposals.map((proposal) => ({
    proposal,
    job: jobs.get(proposal.job_id),
    profile: profileMap.get(proposal.freelancer_user_id),
    avatarUrl: avatars.get(proposal.freelancer_user_id),
  }));
}

/** All proposals across managed jobs (renderClientProposalInbox). */
export async function listProposalInbox(userId: string, access: ClientAccess): Promise<ProposalCard[]> {
  const jobs = unwrapWith(
    await supabase.from("jobs").select("id,title,slug,engagement_type,currency,status,screening_questions").or(scope(userId, access)).order("updated_at", { ascending: false }),
    jobsMarketplaceError,
  ) as ProposalJob[];
  const jobIds = (jobs || []).map((job) => job.id);
  if (!jobIds.length) return [];
  const proposals = unwrapWith(
    await supabase.from("proposals").select("*").in("job_id", jobIds).neq("status", "draft").order("submitted_at", { ascending: false }),
    jobsMarketplaceError,
  ) as ProposalRow[];
  return withProfiles(proposals || [], new Map(jobs.map((job) => [job.id, job])));
}

/** Proposals for one job (renderProposalManager). */
export async function listJobProposals(slug: string): Promise<{ job: JobRow; cards: ProposalCard[] }> {
  const jobResult = await supabase.from("jobs").select("*").eq(jobKeyColumn(slug), slug).maybeSingle();
  if (jobResult.error || !jobResult.data) throw mappedError(jobResult.error || "Task not found", jobsMarketplaceError);
  const job = jobResult.data as JobRow;
  const proposals = unwrapWith(
    await supabase.from("proposals").select("*").eq("job_id", job.id).neq("status", "draft").order("submitted_at", { ascending: false }),
    jobsMarketplaceError,
  ) as ProposalRow[];
  return { job, cards: await withProfiles(proposals || [], new Map([[job.id, job]])) };
}

export type ProposalOffer = {
  id: string;
  status: string;
  offered_rate_minor: number | null;
  offered_budget_minor: number | null;
  currency: string;
  estimated_duration: string | null;
  terms: string | null;
};

export type ProposalInterview = {
  id: string;
  status: string;
  scheduled_at: string;
  timezone: string | null;
  duration_minutes: number;
  notes: string | null;
};

export type ProposalDetail = {
  proposal: ProposalRow;
  job: ProposalJob;
  profile: FreelancerPublicProfile | null;
  avatarUrl: string | null;
  offer: ProposalOffer | null;
  /** The written agreement sent with the latest offer (get_offer_agreement), or null. */
  agreement: OfferAgreement | null;
  interview: ProposalInterview | null;
  contract: { id: string; status: string } | null;
  questions: ScreeningQuestion[];
};

/** renderProposalDetail (client): opening a submitted proposal marks it viewed. */
export async function loadProposalDetail(userId: string, access: ClientAccess, proposalId: string): Promise<ProposalDetail | null> {
  const jobs = unwrapWith(await supabase.from("jobs").select("id,title,slug,engagement_type,currency,status,screening_questions").or(scope(userId, access)), jobsMarketplaceError) as ProposalJob[];
  if (!jobs?.length) return null;
  const result = await supabase
    .from("proposals")
    .select("*")
    .eq("id", proposalId)
    .neq("status", "draft")
    .in(
      "job_id",
      jobs.map((job) => job.id),
    )
    .maybeSingle();
  if (result.error) throw mappedError(result.error, jobsMarketplaceError);
  const proposal = result.data as ProposalRow | null;
  if (!proposal) return null;
  const job = jobs.find((item) => item.id === proposal.job_id);
  if (!job) return null;
  if (proposal.status === "submitted") {
    const viewed = await supabase.rpc("change_proposal_status", { p_proposal_id: proposal.id, p_new_status: "viewed" });
    if (!viewed.error) proposal.status = (viewed.data as { status?: string } | null)?.status || "viewed";
  }
  const [profile, offer, interview, contract] = await Promise.all([
    supabase.from("freelancer_public_profiles").select("*").eq("user_id", proposal.freelancer_user_id).maybeSingle(),
    supabase.from("proposal_offers").select("*").eq("proposal_id", proposal.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("proposal_interviews").select("*").eq("proposal_id", proposal.id).order("scheduled_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("contracts").select("id,status").eq("proposal_id", proposal.id).maybeSingle(),
  ]);
  const profileRow = (profile.data as FreelancerPublicProfile | null) ?? null;
  const offerRow = (offer.data as ProposalOffer | null) ?? null;
  // An offer without a written agreement (or one this role cannot see) returns nothing.
  const [avatars, agreement] = await Promise.all([
    signedAvatarMap(profileRow ? [profileRow] : []),
    offerRow ? supabase.rpc("get_offer_agreement", { p_offer_id: offerRow.id }) : Promise.resolve(null),
  ]);
  return {
    proposal,
    job,
    profile: profileRow,
    avatarUrl: avatars.get(proposal.freelancer_user_id) ?? null,
    offer: offerRow,
    agreement: (agreement && !agreement.error ? agreement.data ?? null : null) as OfferAgreement | null,
    interview: (interview.data as ProposalInterview | null) ?? null,
    contract: (contract.data as { id: string; status: string } | null) ?? null,
    questions: normalizeScreeningQuestions(job.screening_questions),
  };
}

export async function shortlistProposal(proposalId: string): Promise<void> {
  const { error } = await supabase.rpc("change_proposal_status", { p_proposal_id: proposalId, p_new_status: "shortlisted" });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

/** reject_proposal with an optional reason the freelancer sees. */
export async function rejectProposal(proposalId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("reject_proposal", { p_proposal_id: proposalId, p_reason: reason.trim().slice(0, 1000) || null });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

/** start_job_conversation → conversation id. */
export async function startJobConversation(proposalId: string): Promise<string | null> {
  return (unwrapWith(await supabase.rpc("start_job_conversation", { p_proposal_id: proposalId }), jobsMarketplaceError) as string | null) ?? null;
}

export async function sendProposalOffer({
  proposalId,
  hourly,
  amountMinor,
  duration,
  terms,
  templateId = null,
  agreementBody = null,
}: {
  proposalId: string;
  hourly: boolean;
  amountMinor: number;
  duration: string;
  terms: string;
  /** Written agreement template, or null for platform terms only. */
  templateId?: string | null;
  /** The template text edited for this offer only, or null to use it as saved. */
  agreementBody?: string | null;
}): Promise<void> {
  const { error } = await supabase.rpc("send_proposal_offer", {
    p_proposal_id: proposalId,
    p_offered_rate_minor: hourly ? amountMinor : null,
    p_offered_budget_minor: hourly ? null : amountMinor,
    p_estimated_duration: duration.trim() || null,
    p_terms: terms.trim(),
    p_template_id: templateId,
    p_agreement_body: templateId ? agreementBody : null,
  });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

export async function withdrawProposalOffer(offerId: string): Promise<void> {
  const { error } = await supabase.rpc("withdraw_proposal_offer", { p_offer_id: offerId });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

export async function scheduleProposalInterview({
  proposalId,
  scheduledAt,
  durationMinutes,
  timezone,
  notes,
}: {
  proposalId: string;
  scheduledAt: string;
  durationMinutes: number;
  timezone: string;
  notes: string;
}): Promise<void> {
  const { error } = await supabase.rpc("schedule_proposal_interview", {
    p_proposal_id: proposalId,
    p_scheduled_at: scheduledAt,
    p_duration_minutes: durationMinutes,
    p_timezone: timezone,
    p_notes: notes,
  });
  if (error) throw mappedError(error, jobsMarketplaceError);
}

// ---------------------------------------------------------------------------
// Dashboard (features/client/workspace.js loadClientDashboardData, trimmed to what Home shows)

export type DashboardData = {
  jobs: Pick<JobRow, "id" | "title" | "slug" | "status" | "category" | "updated_at">[];
  proposals: (Pick<ProposalRow, "id" | "job_id" | "freelancer_user_id" | "status" | "submitted_at">)[];
  contracts: { id: string; title: string; status: string; currency: string; total_value_minor: number | null; hourly_rate_minor: number | null; updated_at: string }[];
  milestones: { id: string; contract_id: string; title: string; status: string; amount_minor: number; currency: string }[];
  profiles: Pick<FreelancerPublicProfile, "user_id" | "display_name" | "professional_title">[];
};

export async function loadClientDashboard(userId: string, access: ClientAccess): Promise<DashboardData> {
  const filter = access.companyId ? `client_user_id.eq.${userId},company_id.eq.${access.companyId}` : `client_user_id.eq.${userId}`;
  const jobs = unwrapWith(
    await supabase.from("jobs").select("id,title,slug,status,visibility,category,published_at,updated_at,application_deadline").or(filter).order("updated_at", { ascending: false }).limit(100),
    jobsMarketplaceError,
  ) as DashboardData["jobs"];
  const jobIds = (jobs || []).map((job) => job.id);
  const proposals =
    access.canManageJobs && jobIds.length
      ? (unwrapWith(
          await supabase
            .from("proposals")
            .select("id,job_id,freelancer_user_id,status,proposed_rate_minor,proposed_budget_minor,currency,submitted_at,updated_at")
            .in("job_id", jobIds)
            .neq("status", "draft")
            .order("updated_at", { ascending: false })
            .limit(100),
          jobsMarketplaceError,
        ) as DashboardData["proposals"])
      : [];
  const contracts = unwrapWith(
    await supabase
      .from("contracts")
      .select("id,job_id,freelancer_user_id,title,status,currency,total_value_minor,hourly_rate_minor,updated_at")
      .or(filter)
      .order("updated_at", { ascending: false })
      .limit(100),
    jobsMarketplaceError,
  ) as DashboardData["contracts"];
  const contractIds = (contracts || []).map((contract) => contract.id);
  const milestones = contractIds.length
    ? ((
        await supabase
          .from("milestones")
          .select("id,contract_id,title,status,amount_minor,currency,due_at,updated_at")
          .in("contract_id", contractIds)
          .order("updated_at", { ascending: false })
          .limit(100)
      ).data as DashboardData["milestones"]) || []
    : [];
  const freelancerIds = [...new Set((proposals || []).map((proposal) => proposal.freelancer_user_id).filter(Boolean))];
  const profiles = freelancerIds.length
    ? ((await supabase.from("freelancer_public_profiles").select("user_id,display_name,professional_title").in("user_id", freelancerIds)).data as DashboardData["profiles"]) || []
    : [];
  return { jobs: jobs || [], proposals: proposals || [], contracts: contracts || [], milestones, profiles };
}
