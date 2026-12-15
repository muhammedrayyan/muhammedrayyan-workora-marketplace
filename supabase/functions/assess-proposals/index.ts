import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  requireProfileRole,
  serviceClient,
} from "../_shared/workora.ts";
import { aiKeyFor, upgradeHint } from "../_shared/ai-entitlements.ts";
import {
  normaliseReviews,
  proposalHash,
  type Review,
  REVIEW_MODEL,
  REVIEW_SCHEMA,
  REVIEW_SYSTEM,
  reviewPrompt,
  type ReviewProposal,
  rulesReview,
} from "../_shared/proposal-review.ts";

// Ranks a job's proposals for its hiring team. New or edited proposals get a
// "tailored vs templated" signal (Claude when ANTHROPIC_API_KEY is set, the
// rule-based check otherwise), stored in proposal_ai_signals; the ranking
// itself comes from rank_job_proposals, called as the client so the
// database decides who may see it. Signals are never shown to freelancers.

const BATCH = 12;
const DAILY_AI_RUNS = 40;

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<{ jobId?: string }>(request);
    if (typeof body.jobId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.jobId)) {
      throw new PublicError("Choose a task to review.", 400, "job_required");
    }
    const jobId = body.jobId;
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    await requireProfileRole(supabase, user, ["client"]);

    // Ask as the client: the database refuses anyone outside the job's hiring team.
    const asClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: request.headers.get("authorization") || "" } },
    });
    const access = await asClient.rpc("rank_job_proposals", { p_job_id: jobId });
    if (access.error) {
      throw new PublicError("Only the hiring team for this task can review its proposals.", 403, "not_job_team");
    }

    const [job, skills, proposals, existing] = await Promise.all([
      supabase.from("jobs").select("title, description, screening_questions").eq("id", jobId).maybeSingle(),
      supabase.from("job_skills").select("skills(name)").eq("job_id", jobId),
      supabase.from("proposals").select("id, cover_letter, answers").eq("job_id", jobId).neq("status", "draft").not("submitted_at", "is", null),
      supabase.from("proposal_ai_signals").select("proposal_id, cover_letter_hash, source").eq("job_id", jobId),
    ]);
    for (const result of [job, skills, proposals, existing]) if (result.error) throw result.error;
    if (!job.data) throw new PublicError("This task could not be found.", 404, "job_missing");

    const reviewJob = {
      title: job.data.title || "",
      description: String(job.data.description || ""),
      skills: (skills.data || []).map((row) => (row as { skills?: { name?: string } | null }).skills?.name).filter((name): name is string => Boolean(name)),
      questions: (Array.isArray(job.data.screening_questions) ? job.data.screening_questions : [])
        .map((question: { id?: string; label?: string }) => ({ id: String(question.id || ""), label: String(question.label || "") }))
        .filter((question: { id: string; label: string }) => question.id && question.label),
    };
    // AI review is part of Pro and Team; Free clients get the rule-based ranking.
    const gate = await aiKeyFor(supabase, user.id);
    const apiKey = gate.apiKey;
    const known = new Map((existing.data || []).map((row) => [row.proposal_id, row]));
    const pending: { proposal: ReviewProposal; hash: string }[] = [];
    for (const row of proposals.data || []) {
      const proposal = { id: row.id, coverLetter: String(row.cover_letter || ""), answers: (row.answers && typeof row.answers === "object" ? row.answers : {}) as Record<string, string> };
      const hash = await proposalHash(proposal);
      const previous = known.get(row.id);
      // Re-check edited proposals, and rule-based ones once AI is switched on.
      if (!previous || previous.cover_letter_hash !== hash || (apiKey && previous.source === "rules")) pending.push({ proposal, hash });
    }

    let source: "ai" | "rules" = "rules";
    let reviews: Review[] = [];
    if (pending.length && apiKey) {
      const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).eq("feature", "proposal_review").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
      if (!recent.error && (recent.count ?? 0) < DAILY_AI_RUNS) {
        const client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
        try {
          for (let start = 0; start < pending.length; start += BATCH) {
            const batch = pending.slice(start, start + BATCH).map((item) => item.proposal);
            const response = await client.beta.messages.create({
              stream: false,
              model: REVIEW_MODEL,
              max_tokens: 8000,
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              system: REVIEW_SYSTEM,
              output_config: { effort: "low", format: { type: "json_schema", schema: REVIEW_SCHEMA } },
              messages: [{ role: "user", content: reviewPrompt(reviewJob, batch) }],
            });
            await supabase.from("ai_requests").insert({
              user_id: user.id, feature: "proposal_review", model: response.model || REVIEW_MODEL,
              status: response.stop_reason === "refusal" ? "refused" : "succeeded",
              input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
            });
            const block = response.content.find((item) => item.type === "text");
            const text = block && "text" in block ? block.text : "";
            if (response.stop_reason === "end_turn" && text) reviews.push(...normaliseReviews(JSON.parse(text), batch.map((item) => item.id)));
          }
          source = "ai";
        } catch (error) {
          // Fall back to the rule-based check rather than leaving the client without signals.
          if (error instanceof Anthropic.APIError) console.error("assess-proposals: Claude API error", { status: error.status, requestId: error.requestID });
          else console.error("assess-proposals: AI review failed", String(error).slice(0, 200));
          await supabase.from("ai_requests").insert({ user_id: user.id, feature: "proposal_review", model: REVIEW_MODEL, status: "failed" });
          reviews = [];
        }
      }
    }
    // Anything Claude did not cover gets the rule-based review.
    const covered = new Set(reviews.map((review) => review.proposal_id));
    const ruled = pending.filter((item) => !covered.has(item.proposal.id)).map((item) => rulesReview(reviewJob, item.proposal));
    const hashes = new Map(pending.map((item) => [item.proposal.id, item.hash]));
    const rows = [
      ...reviews.map((review) => ({ ...review, source })),
      ...ruled.map((review) => ({ ...review, source: "rules" as const })),
    ].map((review) => ({
      proposal_id: review.proposal_id, job_id: jobId, tailoring_score: review.tailoring_score, signal: review.signal,
      reasons: review.reasons, source: review.source, cover_letter_hash: hashes.get(review.proposal_id)!, assessed_at: new Date().toISOString(),
    }));
    if (rows.length) {
      const saved = await supabase.from("proposal_ai_signals").upsert(rows, { onConflict: "proposal_id" });
      if (saved.error) throw saved.error;
    }

    const ranking = await asClient.rpc("rank_job_proposals", { p_job_id: jobId });
    if (ranking.error) throw ranking.error;
    return jsonResponse(request, { ranking: ranking.data, reviewed: rows.length, mode: apiKey ? "ai" : "rules", ...upgradeHint(gate.entitlement) });
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("assess-proposals failed", String(error).slice(0, 300));
    return publicFailure(request, error);
  }
});
