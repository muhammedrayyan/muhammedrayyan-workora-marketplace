// Find Talent for clients — the same RPCs and tables as the website's
// features/talent/experience.js (renderDiscovery), features/talent/actions.js
// (save, invite, already-applied guard), features/profile/experience.js
// (mountPublicFreelancerProfile), messaging/contact.js and shared/report-dialog.js.

import { randomUUID } from "expo-crypto";

import { clientScopeFilter, type ClientAccess } from "@/features/client/access";
import { mappedError, unwrapWith } from "@/features/client/apiError";
import { reportErrorMessage } from "@/features/client/report";
import { ACTIVE_APPLICATION_STATUSES, safeTalentError, talentRpcArgs, type TalentFilters } from "@/features/client/talent/talentRules";
import { supabase } from "@/lib/supabase";

export const talentKeys = {
  search: (userId: string, filters: TalentFilters, savedOnly: boolean) => ["talent", userId, "search", savedOnly, filters] as const,
  saved: (userId: string) => ["talent", userId, "saved"] as const,
  skills: () => ["talent", "skills"] as const,
  recruitingJobs: (userId: string) => ["talent", userId, "recruiting-jobs"] as const,
  profile: (userId: string, slug: string) => ["talent", userId, "profile", slug] as const,
  applied: (userId: string, freelancerId: string) => ["talent", userId, "applied", freelancerId] as const,
};

export type TalentResult = {
  user_id: string;
  profile_slug: string;
  display_name: string | null;
  avatar_path: string | null;
  avatar_url: string | null;
  public_location: string | null;
  timezone_offset_minutes: number | null;
  professional_title: string | null;
  bio: string | null;
  hourly_rate_minor: number | null;
  currency: string;
  experience_level: string | null;
  availability_status: string | null;
  average_rating: number | null;
  completed_contracts_count: number | null;
  is_verified: boolean | null;
  skill_names: string[];
  total_count: number;
};

async function signAvatar(path: string | null): Promise<string | null> {
  if (!path) return null;
  const signed = await supabase.storage.from("profile-avatars").createSignedUrl(path, 3600);
  return signed.data?.signedUrl || null;
}

export async function searchFreelancers(filters: TalentFilters, savedOnly: boolean): Promise<{ rows: TalentResult[]; total: number }> {
  const data = unwrapWith(await supabase.rpc("search_freelancers", talentRpcArgs(filters, { savedOnly })), safeTalentError, "Talent search could not be loaded.") as TalentResult[];
  const rows = await Promise.all((data || []).map(async (item) => ({ ...item, skill_names: item.skill_names || [], avatar_url: await signAvatar(item.avatar_path) })));
  return { rows, total: Number(rows[0]?.total_count || 0) };
}

export type TalentSkill = { id: string; name: string; slug: string; category: string | null };

export async function listTalentSkills(): Promise<TalentSkill[]> {
  const result = await supabase.from("skills").select("id,name,slug,category").eq("is_active", true).order("category").order("name");
  return (result.data as TalentSkill[]) || [];
}

/** saved_freelancers rows the client can read (ids drive the heart buttons). */
export async function listSavedTalentIds(): Promise<Set<string>> {
  const result = await supabase.from("saved_freelancers").select("freelancer_user_id");
  return new Set(((result.data as { freelancer_user_id: string }[]) || []).map((item) => item.freelancer_user_id));
}

/** save_freelancer / unsave_freelancer (toggleSavedTalent). */
export async function toggleSavedTalent(freelancerUserId: string, isSaved: boolean): Promise<void> {
  const result = isSaved
    ? await supabase.rpc("unsave_freelancer", { p_freelancer_user_id: freelancerUserId })
    : await supabase.rpc("save_freelancer", { p_freelancer_user_id: freelancerUserId, p_collection_name: "Saved talent" });
  if (result.error) throw mappedError(result.error, safeTalentError, "Saved talent could not be updated.");
}

export type RecruitingJob = { id: string; title: string; status: string; application_deadline: string | null };

/** Open company jobs the client may invite talent to (loadRecruitingJobs). */
export async function loadRecruitingJobs(userId: string, access: ClientAccess): Promise<RecruitingJob[]> {
  if (!access.canRecruit) return [];
  const now = new Date().toISOString();
  const filter = clientScopeFilter(userId, access);
  const base = supabase.from("jobs").select("id,title,status,application_deadline");
  const scoped = filter ? base.or(filter) : base.eq("client_user_id", userId);
  const result = await scoped.eq("status", "published").or(`application_deadline.is.null,application_deadline.gt.${now}`).order("updated_at", { ascending: false });
  if (result.error) throw mappedError(result.error, safeTalentError, "Eligible company tasks could not be loaded, so invitations are temporarily unavailable.");
  return (result.data as RecruitingJob[]) || [];
}

/** Job ids the freelancer already applied to (only rows the client may read). */
export async function appliedJobIds(freelancerUserId: string, jobs: RecruitingJob[]): Promise<Set<string>> {
  if (!jobs.length) return new Set();
  const result = await supabase
    .from("proposals")
    .select("job_id")
    .eq("freelancer_user_id", freelancerUserId)
    .in(
      "job_id",
      jobs.map((job) => job.id),
    )
    .in("status", ACTIVE_APPLICATION_STATUSES);
  return new Set(((result.data as { job_id: string }[]) || []).map((row) => row.job_id));
}

export async function createJobInvitation(jobId: string, freelancerUserId: string, message: string): Promise<void> {
  const { error } = await supabase.rpc("create_job_invitation", { p_job_id: jobId, p_freelancer_user_id: freelancerUserId, p_message: message.trim() });
  if (error) throw mappedError(error, safeTalentError, "The invitation could not be sent.");
}

export type PublicFreelancerProfile = {
  user_id: string;
  profile_slug: string;
  display_name: string | null;
  professional_title: string | null;
  bio: string | null;
  avatar_path: string | null;
  avatarUrl: string | null;
  public_location: string | null;
  hourly_rate_minor: number | null;
  currency: string;
  availability_status: string | null;
  primary_category: string | null;
  years_experience: number | null;
  average_rating: number | null;
  completed_contracts_count: number | null;
  is_verified: boolean | null;
  is_demo: boolean | null;
  skills: string[];
  workHistory: { company_name: string; job_title: string; start_date: string | null; end_date: string | null; currently_working: boolean; description: string | null }[];
  languages: { language_name: string; proficiency_level: string | null }[];
  portfolio: { id: string; title: string; description: string | null; url: string | null }[];
};

/** mountPublicFreelancerProfile: approved public information only. */
export async function loadPublicFreelancerProfile(slug: string): Promise<PublicFreelancerProfile | null> {
  const { data, error } = await supabase.from("freelancer_public_profiles").select("*").eq("profile_slug", String(slug).trim().toLowerCase()).maybeSingle();
  if (error || !(data as { user_id?: string } | null)?.user_id) return null;
  const row = data as Omit<PublicFreelancerProfile, "skills" | "workHistory" | "languages" | "portfolio" | "avatarUrl">;
  const [links, items, workHistory, languages, avatarUrl] = await Promise.all([
    supabase.from("freelancer_skills").select("skill_id").eq("freelancer_user_id", row.user_id),
    supabase.from("portfolio_items").select("*").eq("freelancer_user_id", row.user_id).eq("is_published", true).order("display_order"),
    supabase
      .from("work_experience")
      .select("company_name,job_title,start_date,end_date,currently_working,description")
      .eq("freelancer_user_id", row.user_id)
      .order("start_date", { ascending: false }),
    supabase.from("freelancer_languages").select("language_name,proficiency_level").eq("freelancer_user_id", row.user_id).order("language_name"),
    signAvatar(row.avatar_path),
  ]);
  const ids = ((links.data as { skill_id: string }[]) || []).map((item) => item.skill_id);
  const skills = ids.length ? ((await supabase.from("skills").select("name").in("id", ids)).data as { name: string }[]) || [] : [];
  const portfolio = await Promise.all(
    ((items.data as { id: string; title: string; description: string | null; image_path: string | null }[]) || []).map(async (item) => {
      const signed = item.image_path ? await supabase.storage.from("portfolio-assets").createSignedUrl(item.image_path, 3600) : null;
      return { id: item.id, title: item.title, description: item.description, url: signed?.data?.signedUrl || null };
    }),
  );
  return {
    ...row,
    avatarUrl,
    skills: skills.map((skill) => skill.name),
    workHistory: (workHistory.data as PublicFreelancerProfile["workHistory"]) || [],
    languages: (languages.data as PublicFreelancerProfile["languages"]) || [],
    portfolio,
  };
}

/** start_talent_conversation (messaging/contact.js). */
export async function startTalentConversation(freelancerUserId: string, message: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("start_talent_conversation", {
    p_freelancer_user_id: freelancerUserId,
    p_message: message.trim(),
    p_client_generated_id: randomUUID(),
  });
  if (error) throw mappedError(error, () => "The conversation could not be started. Confirm the profile is still public and try again.");
  return (data as string | null) ?? null;
}

/** submit_user_report (shared/report-dialog.js). */
export async function submitUserReport({
  subjectType,
  subjectId,
  category,
  details,
  evidenceUrl,
}: {
  subjectType: "freelancer" | "job" | "job_client";
  subjectId: string;
  category: string;
  details: string;
  evidenceUrl: string;
}): Promise<void> {
  const { error } = await supabase.rpc("submit_user_report", {
    p_subject_type: subjectType,
    p_subject_id: subjectId,
    p_category: category,
    p_details: details.trim(),
    p_evidence_url: evidenceUrl.trim() || null,
  });
  if (error) throw mappedError(error, reportErrorMessage);
}
