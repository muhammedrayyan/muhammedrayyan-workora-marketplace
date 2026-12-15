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
  serviceClient,
  type ServiceClient,
} from "../_shared/workora.ts";
import { aiEntitlement, requireAi } from "../_shared/ai-entitlements.ts";
import {
  ASSISTANT_MODEL,
  type Candidate,
  type CatalogSkill,
  type Draft,
  DRAFT_SCHEMA,
  DRAFT_SYSTEM,
  draftPrompt,
  followUpRounds,
  MATCH_SCHEMA,
  MATCH_SYSTEM,
  type MatchJob,
  matchPrompt,
  MAX_FOLLOW_UP_ROUNDS,
  EDITABLE,
  normaliseDraft,
  normaliseMatchSummary,
  rulesDraft,
  rulesMatchSummary,
  rulesTurn,
  threadTitle,
  type Turn,
  type TurnResult,
} from "../_shared/hiring-assistant.ts";

// The AI hiring assistant for clients. Actions:
//   chat      { threadId?, message }  -> follow-up question or job post draft
//   match     { jobId, threadId? }     -> ranked freelancers with three lenses
//   update_draft { threadId, draft }  -> saves sections the client edited on the card
//   link_job  { threadId, jobId, posted } -> records the job the client saved (and its brief)
//   discard   { threadId }             -> marks the draft as discarded
// Claude answers when ANTHROPIC_API_KEY is set and the daily AI allowance is
// not used up; the rule-based assistant answers otherwise, and every reply
// says which one it was (source). The job itself is created by the client
// through save_client_job, exactly like the job editor. The feature flag
// ai_hiring_assistant switches the whole function off.

const DAILY_AI_CHAT = 60;
const DAILY_AI_MATCH = 30;
const DAILY_MESSAGES = 150;
const DAILY_MATCH_RUNS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dayAgo = () => new Date(Date.now() - 86_400_000).toISOString();

type Body = { action?: string; threadId?: string; jobId?: string; message?: string; posted?: boolean; draft?: unknown };

async function aiAllowance(supabase: ServiceClient, userId: string, feature: string, limit: number) {
  const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("feature", feature).gte("created_at", dayAgo());
  return !recent.error && (recent.count ?? 0) < limit;
}

async function logAi(supabase: ServiceClient, userId: string, feature: string, response: { model?: string; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number } } | null) {
  await supabase.from("ai_requests").insert({
    user_id: userId, feature, model: response?.model || ASSISTANT_MODEL,
    status: !response ? "failed" : response.stop_reason === "refusal" ? "refused" : "succeeded",
    input_tokens: response?.usage?.input_tokens ?? 0, output_tokens: response?.usage?.output_tokens ?? 0,
  });
}

async function askClaude(apiKey: string, system: string, schema: Record<string, unknown>, prompt: string, { effort = "low", maxTokens = 6000 }: { effort?: "low" | "medium"; maxTokens?: number } = {}) {
  const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
  const response = await client.beta.messages.create({
    stream: false,
    model: ASSISTANT_MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort, format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: prompt }],
  });
  const block = response.content.find((item) => item.type === "text");
  const text = block && "text" in block ? block.text : "";
  const parsed = response.stop_reason === "end_turn" && text ? JSON.parse(text) : null;
  return { response, parsed };
}

async function ownThread(supabase: ServiceClient, threadId: unknown, userId: string) {
  if (typeof threadId !== "string" || !UUID.test(threadId)) throw new PublicError("Choose a chat.", 400, "thread_required");
  const thread = await supabase.from("ai_assistant_threads").select("*").eq("id", threadId).maybeSingle();
  if (thread.error) throw thread.error;
  if (!thread.data || thread.data.owner_user_id !== userId) throw new PublicError("This chat could not be found.", 404, "thread_missing");
  return thread.data;
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<Body>(request);
    const action = String(body.action || "chat");
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    const profile = await supabase.from("profiles").select("role, account_status").eq("id", user.id).maybeSingle();
    if (profile.error || profile.data?.account_status !== "active" || profile.data?.role !== "client") {
      throw new PublicError("The AI hiring assistant is for active client accounts.", 403, "role_not_allowed");
    }

    const flag = await supabase.from("feature_flags").select("enabled").eq("flag_key", "ai_hiring_assistant").maybeSingle();
    if (flag.error || !flag.data?.enabled) {
      throw new PublicError("The AI hiring assistant is switched off right now. You can still post a task with the form.", 403, "assistant_off");
    }
    // Ask as the client, so the database decides which jobs they may use.
    const asClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: request.headers.get("authorization") || "" } },
    });
    // The assistant is part of Pro and Team (or the free trial); Free clients post with the form.
    const entitlement = await aiEntitlement(supabase, user.id);
    if (action !== "discard") requireAi(entitlement, "The AI hiring assistant and AI task drafting");
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();

    if (action === "discard") {
      const thread = await ownThread(supabase, body.threadId, user.id);
      const saved = await supabase.from("ai_assistant_threads").update({ status: thread.job_id ? thread.status : "discarded", updated_at: new Date().toISOString() }).eq("id", thread.id).select("*").single();
      if (saved.error) throw saved.error;
      await supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "assistant", kind: "notice", content: "Draft discarded. Describe new work any time and I will start again.", source: "rules" });
      return jsonResponse(request, { thread: saved.data });
    }

    if (action === "update_draft") {
      // The client edited sections of the draft by hand on the card.
      const thread = await ownThread(supabase, body.threadId, user.id);
      if (thread.status !== "open" || !thread.draft) throw new PublicError("There is no open draft to edit in this chat.", 409, "no_open_draft");
      const changes = body.draft && typeof body.draft === "object" ? body.draft as Record<string, unknown> : null;
      if (!changes) throw new PublicError("Nothing to save.", 400, "draft_required");
      const skills = await supabase.from("skills").select("id, name, category").eq("is_active", true).order("name");
      if (skills.error) throw skills.error;
      const previous = thread.draft as Draft;
      const touched = Object.keys(changes).map((key) => (key.startsWith("budget") || key === "engagement_type" ? "budget" : key === "allowed_countries" || key === "location_type" ? "location" : key)).filter((key) => EDITABLE.includes(key));
      const draft = normaliseDraft({ ...previous, ...changes, edited: [...new Set([...(previous.edited || []), ...touched])] }, (skills.data || []) as CatalogSkill[], previous);
      const message = await supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "assistant", kind: "draft", content: "Saved your changes to the task post.", payload: { draft, edited: true }, source: "rules" }).select("*").single();
      if (message.error) throw message.error;
      const saved = await supabase.from("ai_assistant_threads").update({ draft, updated_at: new Date().toISOString(), title: draft.title.slice(0, 160) }).eq("id", thread.id).select("*").single();
      if (saved.error) throw saved.error;
      return jsonResponse(request, { thread: saved.data, messages: [message.data] });
    }

    if (action === "link_job") {
      const thread = await ownThread(supabase, body.threadId, user.id);
      if (typeof body.jobId !== "string" || !UUID.test(body.jobId)) throw new PublicError("Choose a task.", 400, "job_required");
      const manage = await asClient.rpc("can_manage_job", { p_job_id: body.jobId });
      if (manage.error || manage.data !== true) throw new PublicError("Only the hiring team for this task can link it.", 403, "not_job_team");
      const job = await supabase.from("jobs").select("id, title, slug, status").eq("id", body.jobId).single();
      if (job.error) throw job.error;
      const posted = Boolean(body.posted) && job.data.status === "published";
      // Keep the structured brief with the job: the contract plan and the
      // milestone checklists start from it once someone is hired.
      const draft = thread.draft as Draft | null;
      if (draft) {
        const brief = { project_type: draft.project_type, deliverables: draft.deliverables, must_have: draft.must_have, client_provides: draft.client_provides, out_of_scope: draft.out_of_scope, milestones: draft.milestones, done_means: draft.done_means, source: thread.draft_source || "rules" };
        const stored = await supabase.from("jobs").update({ ai_brief: brief }).eq("id", job.data.id);
        if (stored.error) console.error("ai-hiring-assistant: brief not stored", { code: stored.error.code });
      }
      const saved = await supabase.from("ai_assistant_threads").update({
        job_id: job.data.id, status: posted ? "posted" : "open", title: String(job.data.title).slice(0, 160), updated_at: new Date().toISOString(),
      }).eq("id", thread.id).select("*").single();
      if (saved.error) throw saved.error;
      if (posted) {
        await supabase.from("ai_assistant_messages").insert({
          thread_id: thread.id, role: "assistant", kind: "notice", source: "rules",
          content: "Your task is live in Find work. I am looking for freelancers who fit it now.",
          payload: { job_id: job.data.id, job_slug: job.data.slug, job_title: job.data.title },
        });
      }
      return jsonResponse(request, { thread: saved.data, job: job.data });
    }

    if (action === "chat") {
      const message = String(body.message || "").replace(/\s+\n/g, "\n").trim();
      if (message.length < 2) throw new PublicError("Tell me what you need first.", 400, "message_required");
      if (message.length > 3000) throw new PublicError("Keep the message under 3,000 characters.", 400, "message_too_long");
      const sent = await supabase.from("ai_assistant_messages").select("id, ai_assistant_threads!inner(owner_user_id)", { count: "exact", head: true })
        .eq("role", "user").eq("ai_assistant_threads.owner_user_id", user.id).gte("created_at", dayAgo());
      if (!sent.error && (sent.count ?? 0) >= DAILY_MESSAGES) throw new PublicError("You have reached today's limit for the assistant. Try again tomorrow.", 429, "assistant_daily_limit");

      let thread = body.threadId ? await ownThread(supabase, body.threadId, user.id) : null;
      if (!thread) {
        const created = await supabase.from("ai_assistant_threads").insert({ owner_user_id: user.id, title: threadTitle(message) }).select("*").single();
        if (created.error) throw created.error;
        thread = created.data;
      }
      const [history, skills] = await Promise.all([
        supabase.from("ai_assistant_messages").select("role, kind, content").eq("thread_id", thread.id).order("created_at").limit(60),
        supabase.from("skills").select("id, name, category").eq("is_active", true).order("name"),
      ]);
      if (history.error) throw history.error;
      if (skills.error) throw skills.error;
      const catalog = (skills.data || []) as CatalogSkill[];
      const turns = (history.data || []).filter((row) => row.kind !== "matches") as Turn[];
      // A discarded or posted chat starts a fresh draft; an open one is refined.
      const previous = thread.status === "open" && thread.draft ? thread.draft as Draft : null;
      const userMessage = await supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "user", kind: "chat", content: message }).select("*").single();
      if (userMessage.error) throw userMessage.error;

      const rules = rulesTurn({ turns, message, previous, catalog });
      let result: TurnResult = rules;
      let source: "ai" | "rules" = "rules";
      if (apiKey && await aiAllowance(supabase, user.id, "hiring_assistant", DAILY_AI_CHAT)) {
        try {
          const asked = followUpRounds(turns);
          const { response, parsed } = await askClaude(apiKey, DRAFT_SYSTEM, DRAFT_SCHEMA, draftPrompt({ turns, message, previous, catalog, followUpsAsked: asked }), { effort: "medium", maxTokens: 16000 });
          await logAi(supabase, user.id, "hiring_assistant", response);
          if (parsed) {
            const reply = String(parsed.reply || "").replace(/\s+/g, " ").trim().slice(0, 600);
            const questions = (Array.isArray(parsed.questions) ? parsed.questions : []).map((item: unknown) => String(item).replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean).slice(0, 2);
            if (parsed.needs_more_info && questions.length && !previous && asked < MAX_FOLLOW_UP_ROUNDS) {
              result = { kind: "question", reply: reply || "A quick question first:", questions };
            } else {
              // Anything Claude leaves out or gets wrong is filled from the rule-based draft.
              const baseDraft = rules.kind === "draft" ? rules.draft : rulesDraft([...turns.filter((turn) => turn.role === "user").map((turn) => turn.content), message].join("\n"), catalog);
              result = { kind: "draft", reply: reply || "Here is your draft task post.", draft: normaliseDraft(parsed.draft, catalog, baseDraft) };
            }
            source = "ai";
          }
        } catch (error) {
          if (error instanceof Anthropic.APIError) console.error("ai-hiring-assistant: Claude API error", { status: error.status, requestId: error.requestID });
          else console.error("ai-hiring-assistant: draft failed", String(error).slice(0, 200));
          await logAi(supabase, user.id, "hiring_assistant", null);
          result = rules;
        }
      }

      const content = result.kind === "question" ? [result.reply, ...result.questions.map((item) => `• ${item}`)].join("\n") : result.reply;
      const payload = result.kind === "draft" ? { draft: result.draft } : { questions: result.questions };
      const assistant = await supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "assistant", kind: result.kind, content, payload, source }).select("*").single();
      if (assistant.error) throw assistant.error;
      const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (result.kind === "draft") {
        update.draft = result.draft; update.draft_source = source;
        if (!previous) update.title = result.draft.title.slice(0, 160);
        if (thread.status !== "open") { update.status = "open"; update.job_id = null; }
      }
      const saved = await supabase.from("ai_assistant_threads").update(update).eq("id", thread.id).select("*").single();
      if (saved.error) throw saved.error;
      return jsonResponse(request, { thread: saved.data, messages: [userMessage.data, assistant.data], source, mode: apiKey ? "ai" : "rules" });
    }

    if (action === "match") {
      if (typeof body.jobId !== "string" || !UUID.test(body.jobId)) throw new PublicError("Choose a task to match.", 400, "job_required");
      const runs = await supabase.from("ai_talent_match_runs").select("id", { count: "exact", head: true }).eq("requested_by_user_id", user.id).gte("created_at", dayAgo());
      if (!runs.error && (runs.count ?? 0) >= DAILY_MATCH_RUNS) throw new PublicError("You have reached today's limit for talent matches. Try again tomorrow.", 429, "match_daily_limit");
      const matched = await asClient.rpc("match_talent_for_job", { p_job_id: body.jobId, p_limit: 12 });
      if (matched.error) throw new PublicError("Only the hiring team for this task can match talent to it.", 403, "not_job_team");
      const job = matched.data.job as MatchJob & { id: string; slug: string; status: string };
      const candidates = (matched.data.candidates || []) as (Candidate & Record<string, unknown>)[];
      let thread = body.threadId ? await ownThread(supabase, body.threadId, user.id) : null;
      if (!thread) {
        const created = await supabase.from("ai_assistant_threads").insert({ owner_user_id: user.id, title: `Talent for ${String(job.title).slice(0, 140)}`, status: "posted", job_id: job.id }).select("*").single();
        if (created.error) throw created.error;
        thread = created.data;
        await supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "user", kind: "chat", content: `Find freelancers for “${String(job.title).slice(0, 200)}”.` });
      }

      const rules = rulesMatchSummary(candidates, job);
      let summary = rules;
      let source: "ai" | "rules" = "rules";
      if (candidates.length && apiKey && await aiAllowance(supabase, user.id, "talent_match", DAILY_AI_MATCH)) {
        try {
          const { response, parsed } = await askClaude(apiKey, MATCH_SYSTEM, MATCH_SCHEMA, matchPrompt(job, candidates));
          await logAi(supabase, user.id, "talent_match", response);
          if (parsed) { summary = normaliseMatchSummary(parsed, candidates, rules); source = "ai"; }
        } catch (error) {
          if (error instanceof Anthropic.APIError) console.error("ai-hiring-assistant: Claude API error", { status: error.status, requestId: error.requestID });
          else console.error("ai-hiring-assistant: match failed", String(error).slice(0, 200));
          await logAi(supabase, user.id, "talent_match", null);
        }
      }
      const payload = { job: { id: job.id, title: job.title, slug: job.slug, status: job.status, engagement_type: job.engagement_type }, summary: summary.summary, top_pick: summary.top_pick, lenses: summary.lenses, candidates: candidates.slice(0, 15) };
      const [message] = await Promise.all([
        supabase.from("ai_assistant_messages").insert({ thread_id: thread.id, role: "assistant", kind: "matches", content: summary.summary, payload, source }).select("*").single(),
        supabase.from("ai_talent_match_runs").insert({
          job_id: job.id, requested_by_user_id: user.id, thread_id: thread.id, source, candidate_count: candidates.length,
          top_pick_user_id: summary.top_pick?.user_id ?? null, lens_picks: Object.fromEntries(summary.lenses.map((lens) => [lens.key, lens.user_id])),
        }),
        supabase.from("ai_assistant_threads").update({ updated_at: new Date().toISOString() }).eq("id", thread.id),
      ]);
      if (message.error) throw message.error;
      return jsonResponse(request, { thread, messages: [message.data], source, mode: apiKey ? "ai" : "rules" });
    }

    throw new PublicError("Unknown assistant action.", 400, "unknown_action");
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("ai-hiring-assistant failed", String(error).slice(0, 300));
    return publicFailure(request, error);
  }
});
