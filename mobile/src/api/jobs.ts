// Find Work, saved jobs and the job page for freelancers — the same queries
// and RPCs as the website's features/jobs/experience.js (renderDiscovery,
// renderDetail) and pages/account-pages.js (dashboard job feed).

import {
  CURRENT_PROPOSAL_STATUSES,
  jobKeyColumn,
  normalizeScreeningQuestions,
  type JobRow,
  type ScreeningQuestion,
} from "@/features/freelancer/jobs";
import { supabase } from "@/lib/supabase";

import { ApiError, unwrap } from "./errors";
import type { ProposalRow } from "./proposals";

const PUBLISHED_PAGE = 200;

/** loadPublishedJobs: every public, visible, published job (paged by 200). */
export async function listPublishedJobs(): Promise<JobRow[]> {
  const all: JobRow[] = [];
  for (let offset = 0; ; offset += PUBLISHED_PAGE) {
    const page = unwrap(
      await supabase
        .from("jobs")
        .select("*")
        .eq("status", "published")
        .eq("visibility", "public")
        .eq("moderation_status", "visible")
        .order("published_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + PUBLISHED_PAGE - 1),
    ) as JobRow[] | null;
    all.push(...(page ?? []));
    if ((page ?? []).length < PUBLISHED_PAGE) return all;
  }
}

/** list_saved_jobs: saved listings stay visible after they close, flagged by accepting_proposals. */
export async function listSavedJobs(): Promise<JobRow[]> {
  const rows = unwrap(await supabase.rpc("list_saved_jobs")) as (JobRow & { job_id: string })[] | null;
  return (rows ?? []).map((row) => ({ ...row, id: row.job_id }));
}

export async function listSavedJobIds(userId: string): Promise<Set<string>> {
  const rows = unwrap(await supabase.from("saved_jobs").select("job_id").eq("user_id", userId)) as { job_id: string }[] | null;
  return new Set((rows ?? []).map((row) => row.job_id));
}

/** Save / unsave (saved_jobs insert/delete, as the web save buttons do). */
export async function setJobSaved(userId: string, jobId: string, saved: boolean): Promise<void> {
  const result = saved
    ? await supabase.from("saved_jobs").insert({ user_id: userId, job_id: jobId })
    : await supabase.from("saved_jobs").delete().eq("user_id", userId).eq("job_id", jobId);
  unwrap(result);
}

/** Skill names per job (skills + job_skills in chunks of 100, like renderDiscovery). */
export async function loadJobSkillNames(jobIds: string[]): Promise<Record<string, string[]>> {
  if (!jobIds.length) return {};
  const skills = (await supabase.from("skills").select("id,name")).data as { id: string; name: string }[] | null;
  const names = new Map((skills ?? []).map((item) => [item.id, item.name]));
  const map: Record<string, string[]> = {};
  for (let offset = 0; offset < jobIds.length; offset += 100) {
    const result = await supabase.from("job_skills").select("job_id,skill_id").in("job_id", jobIds.slice(offset, offset + 100));
    for (const link of (result.data ?? []) as { job_id: string; skill_id: string }[]) {
      (map[link.job_id] ??= []).push(names.get(link.skill_id) || "Skill");
    }
  }
  return map;
}

export type FindWorkData = { jobs: JobRow[]; savedIds: string[] };

/** Everything the Find Work list needs: jobs (with skill names) and the saved ids. */
export async function loadFindWork(userId: string, savedOnly: boolean): Promise<FindWorkData> {
  const [jobs, savedIds] = await Promise.all([savedOnly ? listSavedJobs() : listPublishedJobs(), listSavedJobIds(userId)]);
  const skillMap = await loadJobSkillNames(jobs.map((job) => job.id));
  return { jobs: jobs.map((job) => ({ ...job, skillNames: skillMap[job.id] ?? [] })), savedIds: [...savedIds] };
}

const FEED_FIELDS =
  "id,title,slug,description,category,engagement_type,experience_level,estimated_duration,weekly_hours,location_type,currency,budget_min_minor,budget_max_minor,hourly_min_minor,hourly_max_minor,published_at,application_deadline,application_credit_cost";

/** Dashboard "jobs for you": get_freelancer_job_feed, falling back to the latest public jobs. */
export async function loadRecommendedJobs(limit = 12): Promise<JobRow[]> {
  const feed = await supabase.rpc("get_freelancer_job_feed", { p_limit: limit });
  if (!feed.error) return (feed.data ?? []) as JobRow[];
  if (!/get_freelancer_job_feed|schema cache|PGRST202/i.test(feed.error.message || "")) throw new ApiError(feed.error);
  const latest = unwrap(
    await supabase
      .from("jobs")
      .select(FEED_FIELDS)
      .eq("status", "published")
      .eq("visibility", "public")
      .eq("moderation_status", "visible")
      .order("published_at", { ascending: false })
      .limit(limit),
  );
  return (latest ?? []) as unknown as JobRow[];
}

// ---- Job page --------------------------------------------------------------

export type JobAttachment = {
  id: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number | null;
  url: string | null;
};

export type JobClientSummary = {
  company_name?: string | null;
  country_code?: string | null;
  member_since?: string | null;
  jobs_posted?: number | null;
  hires?: number | null;
  review_count?: number | null;
  review_average_rating?: number | null;
  company_verified?: boolean | null;
  client_approved?: boolean | null;
};

export type JobPage =
  | { kind: "unavailable"; reason: string }
  | {
      kind: "job";
      job: JobRow;
      skills: string[];
      questions: ScreeningQuestion[];
      attachments: JobAttachment[];
      clientSummary: JobClientSummary | null;
      /** The signed-in freelancer may use the proposal form (active and not restricted). */
      isFreelancer: boolean;
      accountRestricted: boolean;
      profile: { country_code: string | null; profile_review_status: string | null; account_status: string | null; role: string | null } | null;
      proposal: ProposalRow | null;
      saved: boolean;
      invited: boolean;
      /** null when the wallet could not be read (the database checks it on submit). */
      balance: number | null;
      hiredContract: { id: string; status: string } | null;
    };

/** Signed links for job files (job-attachments bucket, 1 hour, original file name). */
async function loadJobAttachments(jobId: string): Promise<JobAttachment[]> {
  const result = await supabase
    .from("job_attachments")
    .select("id,file_path,file_name,content_type,size_bytes,uploaded_by_user_id,created_at")
    .eq("job_id", jobId)
    .order("created_at", { ascending: true });
  if (result.error || !result.data?.length) return [];
  const rows = result.data as { id: string; file_path: string; file_name: string; content_type: string | null; size_bytes: number | null }[];
  const signed = await Promise.all(
    rows.map((row) => supabase.storage.from("job-attachments").createSignedUrl(row.file_path, 3600, { download: row.file_name || true })),
  );
  return rows.map((row, index) => ({
    id: row.id,
    file_name: row.file_name,
    content_type: row.content_type,
    size_bytes: row.size_bytes,
    url: signed[index]?.data?.signedUrl ?? null,
  }));
}

/** web renderDetail: the job, its client facts, files and the freelancer's own proposal state. */
export async function loadJobPage(userId: string, key: string): Promise<JobPage> {
  const { data: jobData, error } = await supabase.from("jobs").select("*").eq(jobKeyColumn(key), key).maybeSingle();
  if (error || !jobData) {
    // Filled and closed public jobs say why; private or missing jobs read as not found.
    const availability = error ? { data: null } : await supabase.rpc("get_job_availability", { p_job_key: String(key || "") });
    return { kind: "unavailable", reason: String(availability.data || "not_found") };
  }
  const job = jobData as JobRow;
  const [profileResult, restrictionResult] = await Promise.all([
    supabase.from("profiles").select("role,account_status,profile_review_status,country_code").eq("id", userId).maybeSingle(),
    supabase.rpc("account_has_restriction", { p_user_id: userId, p_scope: "proposal_submission" }),
  ]);
  const profile = (profileResult.data ?? null) as Extract<JobPage, { kind: "job" }>["profile"];
  const signedFreelancer = profile?.role === "freelancer";
  const accountRestricted = signedFreelancer && ((profile?.account_status && profile.account_status !== "active") || restrictionResult.data === true);
  const isFreelancer = signedFreelancer && !accountRestricted;

  const [linksResult, proposalResult, savedResult, walletResult, invitationResult, summaryResult, attachments] = await Promise.all([
    supabase.from("job_skills").select("skill_id").eq("job_id", job.id),
    isFreelancer
      ? supabase
          .from("proposals")
          .select("*")
          .eq("job_id", job.id)
          .eq("freelancer_user_id", userId)
          .in("status", [...CURRENT_PROPOSAL_STATUSES])
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isFreelancer ? supabase.from("saved_jobs").select("job_id").eq("user_id", userId).eq("job_id", job.id).maybeSingle() : Promise.resolve({ data: null }),
    isFreelancer ? supabase.rpc("get_gospark_wallet") : Promise.resolve({ data: null, error: null }),
    isFreelancer ? supabase.rpc("has_active_job_invitation", { p_job_id: job.id }) : Promise.resolve({ data: false }),
    supabase.rpc("get_job_client_summary", { p_job_id: job.id }),
    loadJobAttachments(job.id),
  ]);
  const links = (linksResult.data ?? []) as { skill_id: string }[];
  const skills = links.length
    ? (((await supabase.from("skills").select("*").in("id", links.map((item) => item.skill_id))).data ?? []) as { name: string }[]).map((skill) => skill.name)
    : [];
  if (isFreelancer) {
    // Recently viewed is a convenience; never block the page on it.
    void supabase
      .from("recently_viewed_jobs")
      .upsert({ user_id: userId, job_id: job.id, viewed_at: new Date().toISOString() }, { onConflict: "user_id,job_id" })
      .then(
        () => undefined,
        () => undefined,
      );
  }
  const proposal = (proposalResult.data ?? null) as ProposalRow | null;
  const hiredContract =
    isFreelancer && proposal?.status === "accepted"
      ? (((await supabase.from("contracts").select("id,status").eq("proposal_id", proposal.id).maybeSingle()).data ?? null) as { id: string; status: string } | null)
      : null;
  const wallet = walletResult.error ? null : (walletResult.data as { balance?: number } | null);
  return {
    kind: "job",
    job,
    skills,
    questions: normalizeScreeningQuestions(job.screening_questions),
    attachments,
    clientSummary: summaryResult.error ? null : ((summaryResult.data ?? null) as JobClientSummary | null),
    isFreelancer,
    accountRestricted: Boolean(accountRestricted),
    profile,
    proposal,
    saved: Boolean(savedResult.data),
    invited: Boolean(invitationResult.data),
    balance: walletResult.error || !isFreelancer ? null : Number(wallet?.balance ?? 0),
    hiredContract,
  };
}
