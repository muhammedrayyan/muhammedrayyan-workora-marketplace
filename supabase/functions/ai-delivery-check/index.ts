import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  serviceClient,
} from "../_shared/workora.ts";
import { aiKeyFor, upgradeHint } from "../_shared/ai-entitlements.ts";
import {
  CRITERIA_SCHEMA,
  CRITERIA_SYSTEM,
  criteriaPrompt,
  DELIVERY_MODEL,
  normaliseCriteria,
  rulesCriteria,
} from "../_shared/delivery-check.ts";
import { runDeliveryCheck } from "../_shared/delivery-check-run.ts";

// Verified delivery, for the two people on a contract:
//   action "suggest_criteria" (client): a draft "definition of done" for a
//     milestone being written by hand. Nothing is saved; the client edits it
//     and saves with set_milestone_criteria.
//   action "check" (client or freelancer): the advisory delivery check for the
//     milestone's latest submission, stored in milestone_delivery_checks.
// Claude does both when ANTHROPIC_API_KEY is set; otherwise the rule-based
// versions in _shared/delivery-check.ts answer, and the response says which.

const DAILY_SUGGESTIONS = 40;
const UUID = /^[0-9a-f-]{36}$/i;

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<{ action?: string; contractId?: string; milestoneId?: string; title?: string; description?: string }>(request);
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    // Suspended or closed accounts cannot run checks (other AI functions refuse them too).
    const profile = await supabase.from("profiles").select("account_status").eq("id", user.id).maybeSingle();
    if (profile.error || profile.data?.account_status !== "active") {
      throw new PublicError("Your GoWorkora account is not active.", 403, "account_not_active");
    }

    if (body.action === "suggest_criteria") {
      if (typeof body.contractId !== "string" || !UUID.test(body.contractId)) throw new PublicError("Choose a contract.", 400, "contract_required");
      const title = String(body.title || "").trim().slice(0, 180);
      const description = String(body.description || "").slice(0, 4000);
      if (title.length < 2) throw new PublicError("Give the milestone a title first.", 400, "title_required");
      const contract = await supabase.from("contracts").select("id, client_user_id, job_id, title, status").eq("id", body.contractId).maybeSingle();
      if (contract.error) throw contract.error;
      if (!contract.data || contract.data.client_user_id !== user.id) throw new PublicError("Only the client on this contract can plan its milestones.", 403, "not_contract_client");
      const [job, skills] = await Promise.all([
        supabase.from("jobs").select("title, description, ai_brief").eq("id", contract.data.job_id).maybeSingle(),
        supabase.from("job_skills").select("skills(name)").eq("job_id", contract.data.job_id),
      ]);
      const input = {
        title,
        description,
        jobTitle: job.data?.title || contract.data.title,
        jobDescription: String(job.data?.description || "").slice(0, 8000),
        skills: (skills.data || []).map((row) => (row as { skills?: { name?: string } | null }).skills?.name).filter((name): name is string => Boolean(name)),
      };
      // A milestone from the job post's plan keeps the checks posted with the job.
      const key = (value: unknown) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const planned = (Array.isArray(job.data?.ai_brief?.milestones) ? job.data.ai_brief.milestones : [])
        .find((step: { title?: string }) => { const a = key(step.title); const b = key(title); return a.length >= 4 && (a === b || a.includes(b) || b.includes(a)); });
      const plannedChecks = normaliseCriteria({ criteria: planned?.done_means || [] });
      if (plannedChecks.length >= 2) return jsonResponse(request, { criteria: plannedChecks, source: "plan" });
      // AI suggestions follow the client's plan (Pro, Team or trial); the checklist rules are free.
      const gate = await aiKeyFor(supabase, contract.data.client_user_id);
      const apiKey = gate.apiKey;
      if (apiKey) {
        const recent = await supabase.from("ai_requests").select("id", { count: "exact", head: true })
          .eq("user_id", user.id).eq("feature", "criteria_suggest").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
        if (!recent.error && (recent.count ?? 0) < DAILY_SUGGESTIONS) {
          try {
            const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
            const response = await client.beta.messages.create({
              stream: false,
              model: DELIVERY_MODEL,
              max_tokens: 2000,
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              system: CRITERIA_SYSTEM,
              output_config: { effort: "low", format: { type: "json_schema", schema: CRITERIA_SCHEMA } },
              messages: [{ role: "user", content: criteriaPrompt(input) }],
            });
            await supabase.from("ai_requests").insert({
              user_id: user.id, feature: "criteria_suggest", contract_id: contract.data.id, model: response.model || DELIVERY_MODEL,
              status: response.stop_reason === "refusal" ? "refused" : "succeeded",
              input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
            });
            const block = response.content.find((item) => item.type === "text");
            const text = block && "text" in block ? block.text : "";
            const criteria = response.stop_reason === "end_turn" && text ? normaliseCriteria(JSON.parse(text)) : [];
            if (criteria.length >= 2) return jsonResponse(request, { criteria, source: "ai" });
          } catch (error) {
            if (error instanceof Anthropic.APIError) console.error("ai-delivery-check: Claude API error", { status: error.status, requestId: error.requestID });
            await supabase.from("ai_requests").insert({ user_id: user.id, feature: "criteria_suggest", contract_id: contract.data.id, model: DELIVERY_MODEL, status: "failed" });
          }
        }
      }
      return jsonResponse(request, { criteria: rulesCriteria(input), source: "rules", ...upgradeHint(gate.entitlement) });
    }

    if (body.action === "check") {
      if (typeof body.milestoneId !== "string" || !UUID.test(body.milestoneId)) throw new PublicError("Choose a milestone.", 400, "milestone_required");
      const milestone = await supabase.from("milestones").select("id, contract_id, status").eq("id", body.milestoneId).maybeSingle();
      if (milestone.error) throw milestone.error;
      if (!milestone.data) throw new PublicError("This milestone could not be found.", 404, "milestone_missing");
      const contract = await supabase.from("contracts").select("client_user_id, freelancer_user_id").eq("id", milestone.data.contract_id).maybeSingle();
      if (contract.error) throw contract.error;
      if (!contract.data || ![contract.data.client_user_id, contract.data.freelancer_user_id].includes(user.id)) {
        throw new PublicError("Only the people on this contract can check its work.", 403, "not_contract_party");
      }
      if (!["submitted", "revision_requested", "approved", "released"].includes(milestone.data.status)) {
        throw new PublicError("There is no submitted work to check yet.", 409, "nothing_submitted");
      }
      const run = await runDeliveryCheck(supabase, body.milestoneId, user.id);
      return jsonResponse(request, { check: run.check, source: run.source, reused: run.reused, ai: run.source === "ai", ...(run.locked && user.id === contract.data.client_user_id ? upgradeHint(run.locked) : {}) });
    }

    throw new PublicError("Choose an action.", 400, "action_required");
  } catch (error) {
    if (userId && !(error instanceof PublicError)) console.error("ai-delivery-check failed", String(error).slice(0, 300));
    if (error instanceof Error && error.message === "nothing_submitted") {
      return publicFailure(request, new PublicError("There is no submitted work to check yet.", 409, "nothing_submitted"));
    }
    if (error && typeof error === "object" && /latest submission/i.test(String((error as { message?: string }).message))) {
      return publicFailure(request, new PublicError("A newer version was submitted. Refresh to check it.", 409, "stale_submission"));
    }
    return publicFailure(request, error);
  }
});
