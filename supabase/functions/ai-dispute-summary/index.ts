import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requireMfaSession,
  requirePost,
  serviceClient,
} from "../_shared/workora.ts";
import {
  type DisputeSummary,
  type Evidence,
  normaliseSummary,
  rulesDisputeSummary,
  SUMMARY_MODEL,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  summaryPrompt,
} from "../_shared/dispute-summary.ts";

// Internal case summary for the administrator handling a dispute. The
// database decides who may ask (trust.manage with a recent authenticator
// code, through admin_begin_dispute_summary, which also writes the audit
// record and returns the evidence). Claude writes the summary when
// ANTHROPIC_API_KEY is set; otherwise the factual rule-based summary is used.
// Summaries are stored in dispute_ai_summaries and never reach members.

const DAILY_AI_RUNS = 30;

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<{ disputeId?: string }>(request);
    if (typeof body.disputeId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.disputeId)) {
      throw new PublicError("Choose a dispute case.", 400, "dispute_required");
    }
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    requireMfaSession(request);

    const asAdmin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: request.headers.get("authorization") || "" } },
    });
    const begun = await asAdmin.rpc("admin_begin_dispute_summary", { p_dispute_id: body.disputeId });
    if (begun.error) {
      const mfa = /MFA|authenticator|verification/i.test(begun.error.message || "");
      throw new PublicError(mfa ? "Confirm your authenticator code, then try again." : "Only administrators who manage disputes can summarise a case.", 403, mfa ? "mfa_required" : "not_allowed");
    }
    const { evidence, admin_action_id: adminActionId } = begun.data as { evidence: Evidence; admin_action_id: string };

    let summary: DisputeSummary = rulesDisputeSummary(evidence);
    let source: "ai" | "rules" = "rules";
    let model: string | null = null;
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    if (apiKey) {
      const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).eq("feature", "dispute_summary").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
      if (!recent.error && (recent.count ?? 0) < DAILY_AI_RUNS) {
        try {
          const client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
          const response = await client.beta.messages.create({
            stream: false,
            model: SUMMARY_MODEL,
            max_tokens: 4000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system: SUMMARY_SYSTEM,
            output_config: { effort: "medium", format: { type: "json_schema", schema: SUMMARY_SCHEMA } },
            messages: [{ role: "user", content: summaryPrompt(evidence) }],
          });
          await supabase.from("ai_requests").insert({
            user_id: user.id, feature: "dispute_summary", model: response.model || SUMMARY_MODEL,
            status: response.stop_reason === "refusal" ? "refused" : "succeeded",
            input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
          });
          const block = response.content.find((item) => item.type === "text");
          const parsed = response.stop_reason === "end_turn" && block && "text" in block ? normaliseSummary(JSON.parse(block.text)) : null;
          if (parsed) { summary = parsed; source = "ai"; model = response.model || SUMMARY_MODEL; }
        } catch (error) {
          if (error instanceof Anthropic.APIError) console.error("ai-dispute-summary: Claude API error", { status: error.status, requestId: error.requestID });
          else console.error("ai-dispute-summary: AI summary failed", String(error).slice(0, 200));
          await supabase.from("ai_requests").insert({ user_id: user.id, feature: "dispute_summary", model: SUMMARY_MODEL, status: "failed" });
        }
      }
    }

    const saved = await supabase.from("dispute_ai_summaries").insert({
      dispute_id: body.disputeId, summary, source, model, requested_by_user_id: user.id, admin_action_id: adminActionId,
    }).select("id, created_at").single();
    if (saved.error) throw saved.error;
    return jsonResponse(request, { summary, source, id: saved.data.id, created_at: saved.data.created_at, mode: apiKey ? "ai" : "rules" });
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("ai-dispute-summary failed", String(error).slice(0, 300));
    return publicFailure(request, error);
  }
});
