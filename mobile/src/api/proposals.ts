// Freelancer proposals, offers, screening calls and job invitations — the
// same tables and RPCs as the website's features/jobs/experience.js
// (renderDetail, renderMyProposals, renderProposalDetail) and
// features/talent/experience.js (renderInvitations).

import { majorToMinor, type InvitationRow, type JobRow } from "@/features/freelancer/jobs";
import { supabase } from "@/lib/supabase";

import { ApiError, safeTalentError, unwrap } from "./errors";

export type ProposalRow = {
  id: string;
  job_id: string;
  freelancer_user_id: string;
  status: string;
  cover_letter: string | null;
  proposed_rate_minor: number | null;
  proposed_budget_minor: number | null;
  currency: string | null;
  estimated_duration: string | null;
  availability_date: string | null;
  answers: Record<string, string> | null;
  rejection_reason?: string | null;
  submitted_at: string | null;
  updated_at: string | null;
  created_at?: string | null;
};

export type ProposalWithJob = { proposal: ProposalRow; job: JobRow | null };

/** renderMyProposals: every proposal of the freelancer, newest activity first, with its job. */
export async function listMyProposals(userId: string): Promise<ProposalWithJob[]> {
  const proposals = (unwrap(await supabase.from("proposals").select("*").eq("freelancer_user_id", userId).order("updated_at", { ascending: false })) ??
    []) as ProposalRow[];
  const ids = [...new Set(proposals.map((item) => item.job_id))];
  const jobs = ids.length ? (((await supabase.from("jobs").select("*").in("id", ids)).data ?? []) as JobRow[]) : [];
  const jobMap = new Map(jobs.map((job) => [job.id, job]));
  return proposals.map((proposal) => ({ proposal, job: jobMap.get(proposal.job_id) ?? null }));
}

export type ProposalFormValues = {
  coverLetter: string;
  price: string;
  duration: string;
  availability: string;
  answers: Record<string, string>;
};

/** Saves the draft (update or insert, exactly as the web form does). Returns the saved row. */
export async function saveProposalDraft(
  userId: string,
  job: Pick<JobRow, "id" | "engagement_type" | "currency">,
  existing: ProposalRow | null,
  values: ProposalFormValues,
): Promise<ProposalRow> {
  const hourly = job.engagement_type === "hourly";
  const payload = {
    cover_letter: values.coverLetter || null,
    proposed_rate_minor: hourly ? majorToMinor(values.price) : null,
    proposed_budget_minor: hourly ? null : majorToMinor(values.price),
    currency: job.currency,
    estimated_duration: values.duration || null,
    availability_date: values.availability || null,
    answers: values.answers,
    updated_at: new Date().toISOString(),
  };
  const result = existing
    ? await supabase.from("proposals").update(payload).eq("id", existing.id).select("*").single()
    : await supabase
        .from("proposals")
        .insert({ ...payload, job_id: job.id, freelancer_user_id: userId, status: "draft", submitted_at: null })
        .select("*")
        .single();
  return unwrap(result) as ProposalRow;
}

/** submit_proposal: sends the draft and spends Sparks (free for invitations). */
export async function submitProposal(proposalId: string): Promise<void> {
  const result = await supabase.rpc("submit_proposal", { p_proposal_id: proposalId });
  if (result.error) {
    const error = new ApiError(result.error);
    throw Object.assign(error, { message: `${error.message} Your draft is saved.` });
  }
}

/** change_proposal_status → withdrawn (freelancers may only withdraw). Drafts can be withdrawn too. */
export async function withdrawProposal(proposalId: string): Promise<void> {
  unwrap(await supabase.rpc("change_proposal_status", { p_proposal_id: proposalId, p_new_status: "withdrawn" }));
}

// ---- Proposal detail (freelancer view) -------------------------------------

export type OfferRow = {
  id: string;
  status: string;
  offered_rate_minor: number | null;
  offered_budget_minor: number | null;
  currency: string;
  estimated_duration: string | null;
  terms: string | null;
};

export type InterviewRow = {
  id: string;
  status: string;
  scheduled_at: string;
  timezone: string | null;
  duration_minutes: number;
  notes: string | null;
};

/** get_offer_agreement: the written agreement sent with an offer (website features/contracts/agreements.js). */
export type OfferAgreement = {
  id: string;
  offer_id: string;
  offer_status: string;
  contract_id: string | null;
  template_name: string;
  template_version: number;
  edited_for_offer: boolean;
  /** The exact text: for a pending offer, filled with the freelancer's own legal details. */
  body: string;
  /** SHA-256 of body; sent back when accepting so the database knows which text was agreed. */
  sha256: string | null;
  sent_at: string;
  sent_by: string | null;
  accepted_at: string | null;
  accepted_by: string | null;
};

export type ProposalDetail = {
  proposal: ProposalRow;
  job: JobRow | null;
  offer: OfferRow | null;
  agreement: OfferAgreement | null;
  interview: InterviewRow | null;
  contract: { id: string; status: string } | null;
};

/** renderProposalDetail (freelancer): submitted proposals only; drafts open on the job page. */
export async function loadProposalDetail(userId: string, proposalId: string): Promise<ProposalDetail | null> {
  const proposal = unwrap(
    await supabase.from("proposals").select("*").eq("id", proposalId).neq("status", "draft").eq("freelancer_user_id", userId).maybeSingle(),
  ) as ProposalRow | null;
  if (!proposal) return null;
  const [jobResult, offerResult, interviewResult, contractResult] = await Promise.all([
    supabase.from("jobs").select("*").eq("id", proposal.job_id).maybeSingle(),
    supabase.from("proposal_offers").select("*").eq("proposal_id", proposal.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("proposal_interviews").select("*").eq("proposal_id", proposal.id).order("scheduled_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("contracts").select("id,status").eq("proposal_id", proposal.id).maybeSingle(),
  ]);
  const offer = (offerResult.data ?? null) as OfferRow | null;
  // An offer without a written agreement returns null.
  const agreementResult = offer ? await supabase.rpc("get_offer_agreement", { p_offer_id: offer.id }) : null;
  return {
    proposal,
    job: (jobResult.data ?? null) as JobRow | null,
    offer,
    agreement: (agreementResult && !agreementResult.error ? agreementResult.data ?? null : null) as OfferAgreement | null,
    interview: (interviewResult.data ?? null) as InterviewRow | null,
    contract: (contractResult.data ?? null) as { id: string; status: string } | null,
  };
}

/**
 * respond_to_proposal_offer: accepting creates the contract. Returns its id when one was created.
 * Offers with a written agreement need the SHA-256 of the text the freelancer agreed to.
 */
export async function respondToOffer(offerId: string, decision: "accepted" | "declined", agreementSha256: string | null = null): Promise<string | null> {
  const data = unwrap(
    await supabase.rpc("respond_to_proposal_offer", { p_offer_id: offerId, p_decision: decision, p_agreement_sha256: decision === "accepted" ? agreementSha256 : null }),
  ) as { contract_id?: string } | null;
  return data?.contract_id ?? null;
}

/** respond_to_proposal_interview: confirm or decline the proposed screening call time. */
export async function respondToInterview(interviewId: string, response: "confirmed" | "declined"): Promise<void> {
  unwrap(await supabase.rpc("respond_to_proposal_interview", { p_interview_id: interviewId, p_response: response }));
}

// ---- Invitations -----------------------------------------------------------

/** list_talent_invitations('received'): also expires overdue invitations server-side. */
export async function listInvitations(): Promise<InvitationRow[]> {
  return (unwrap(await supabase.rpc("list_talent_invitations", { p_scope: "received" }), "Your invitations could not be loaded.", safeTalentError) ??
    []) as InvitationRow[];
}

/** change_job_invitation_status. Returns the status the database actually stored. */
export async function changeInvitationStatus(invitationId: string, status: "viewed" | "accepted" | "declined"): Promise<string | null> {
  const data = unwrap(
    await supabase.rpc("change_job_invitation_status", { p_invitation_id: invitationId, p_new_status: status }),
    undefined,
    safeTalentError,
  ) as { status?: string } | null;
  return data?.status ?? null;
}
