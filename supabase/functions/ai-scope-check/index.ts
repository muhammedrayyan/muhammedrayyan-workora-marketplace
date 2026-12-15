import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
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
import {
  normaliseScope,
  rulesScopeCheck,
  SCOPE_MODEL,
  SCOPE_SCHEMA,
  SCOPE_SYSTEM,
  type ScopeContext,
  scopePrompt,
  type ScopeResult,
} from "../_shared/scope-check.ts";

// Checks one message the client just sent in a contract conversation against
// the agreed milestones and done-means checklists (Claude when
// ANTHROPIC_API_KEY is set, the rule-based check otherwise). The result is
// stored in contract_scope_checks; when it may be new work the freelancer is
// told and sees a "send a change request" card. The client only gets
// { checked: true } back, never the verdict.

const HOURLY_CHECKS = 30;
const DAILY_AI_RUNS = 100;
const MAX_AGE_MS = 15 * 60 * 1000;
const OPEN_CONTRACT = new Set(["pending_funding", "active", "paused"]);

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<{ messageId?: string }>(request);
    if (typeof body.messageId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.messageId)) {
      throw new PublicError("Choose a message to check.", 400, "message_required");
    }
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    await requireProfileRole(supabase, user, ["client"]);

    const message = await supabase.from("messages").select("id, conversation_id, sender_user_id, body, message_type, created_at").eq("id", body.messageId).maybeSingle();
    if (message.error) throw message.error;
    if (!message.data || message.data.sender_user_id !== user.id) throw new PublicError("Only your own messages can be checked.", 403, "not_sender");
    if (message.data.message_type !== "text" || Date.now() - new Date(message.data.created_at).getTime() > MAX_AGE_MS) {
      return jsonResponse(request, { checked: false });
    }
    const existing = await supabase.from("contract_scope_checks").select("id").eq("message_id", message.data.id).maybeSingle();
    if (existing.data) return jsonResponse(request, { checked: true });

    const conversation = await supabase.from("conversations").select("contract_id").eq("id", message.data.conversation_id).maybeSingle();
    if (conversation.error) throw conversation.error;
    if (!conversation.data?.contract_id) return jsonResponse(request, { checked: false });
    const contract = await supabase.from("contracts").select("id, title, status, client_user_id, freelancer_user_id").eq("id", conversation.data.contract_id).maybeSingle();
    if (contract.error) throw contract.error;
    if (!contract.data || contract.data.client_user_id !== user.id || !OPEN_CONTRACT.has(contract.data.status)) return jsonResponse(request, { checked: false });

    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const recentChecks = await supabase.from("contract_scope_checks").select("id", { count: "exact", head: true }).eq("client_user_id", user.id).gte("created_at", hourAgo);
    if (!recentChecks.error && (recentChecks.count ?? 0) >= HOURLY_CHECKS) return jsonResponse(request, { checked: false, limited: true });

    const [milestones, offer, changes] = await Promise.all([
      supabase.from("milestones").select("title, description, acceptance_criteria, status").eq("contract_id", contract.data.id).not("status", "in", "(cancelled,refunded)").order("sequence"),
      supabase.from("contract_events").select("metadata").eq("contract_id", contract.data.id).eq("event_type", "contract_created").limit(1).maybeSingle(),
      supabase.from("contract_change_requests").select("title, status").eq("contract_id", contract.data.id).in("status", ["proposed", "accepted"]),
    ]);
    for (const result of [milestones, changes]) if (result.error) throw result.error;
    const context: ScopeContext = {
      contractTitle: contract.data.title || "",
      offerTerms: String((offer.data?.metadata as { offer_terms?: string } | null)?.offer_terms || ""),
      milestones: (milestones.data || []).map((item) => ({
        title: item.title || "", description: item.description || "", status: item.status || "",
        criteria: Array.isArray(item.acceptance_criteria) ? item.acceptance_criteria.map(String) : [],
      })),
      changeRequests: (changes.data || []).map((item) => item.title),
    };
    const text = String(message.data.body || "");

    let result: ScopeResult = rulesScopeCheck(context, text);
    let source: "ai" | "rules" = "rules";
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    if (apiKey && text.trim().length >= 12) {
      const recentAi = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).eq("feature", "scope_check").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
      if (!recentAi.error && (recentAi.count ?? 0) < DAILY_AI_RUNS) {
        try {
          const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
          const response = await client.beta.messages.create({
            stream: false,
            model: SCOPE_MODEL,
            max_tokens: 2000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system: SCOPE_SYSTEM,
            output_config: { effort: "low", format: { type: "json_schema", schema: SCOPE_SCHEMA } },
            messages: [{ role: "user", content: scopePrompt(context, text) }],
          });
          await supabase.from("ai_requests").insert({
            user_id: user.id, feature: "scope_check", contract_id: contract.data.id, model: response.model || SCOPE_MODEL,
            status: response.stop_reason === "refusal" ? "refused" : "succeeded",
            input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
          });
          const block = response.content.find((item) => item.type === "text");
          const parsed = response.stop_reason === "end_turn" && block && "text" in block ? normaliseScope(JSON.parse(block.text)) : null;
          if (parsed) { result = parsed; source = "ai"; }
        } catch (error) {
          // Keep the rule-based result rather than leaving the freelancer without a check.
          if (error instanceof Anthropic.APIError) console.error("ai-scope-check: Claude API error", { status: error.status, requestId: error.requestID });
          else console.error("ai-scope-check: AI check failed", String(error).slice(0, 200));
          await supabase.from("ai_requests").insert({ user_id: user.id, feature: "scope_check", contract_id: contract.data.id, model: SCOPE_MODEL, status: "failed" });
        }
      }
    }

    const saved = await supabase.from("contract_scope_checks").insert({
      message_id: message.data.id, conversation_id: message.data.conversation_id, contract_id: contract.data.id,
      client_user_id: user.id, freelancer_user_id: contract.data.freelancer_user_id,
      is_new_work: result.is_new_work, confidence: result.confidence, reasons: result.reasons, suggestion: result.suggestion, source,
    });
    if (saved.error && saved.error.code !== "23505") throw saved.error;
    if (!saved.error && result.is_new_work) {
      await supabase.from("notifications").insert({
        user_id: contract.data.freelancer_user_id,
        notification_type: "scope_change_suggested",
        title: "A message may ask for new work",
        body: `A new message on “${String(contract.data.title).slice(0, 120)}” may go beyond the agreed milestones. You can send a change request.`,
        action_url: `#messages/${message.data.conversation_id}`,
        data: { contract_id: contract.data.id, conversation_id: message.data.conversation_id, message_id: message.data.id },
      });
    }
    return jsonResponse(request, { checked: true });
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("ai-scope-check failed", String(error).slice(0, 300));
    return publicFailure(request, error);
  }
});
