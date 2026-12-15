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
import { aiKeyFor, lockedMessage, upgradeHint } from "../_shared/ai-entitlements.ts";
import { type DraftPlan, normalisePlan, PLAN_MODEL, PLAN_SCHEMA, PLAN_SYSTEM, planFromBrief, planPrompt } from "../_shared/ai-plan.ts";

// Drafts a delivery plan for a fixed-price contract: milestones with amounts and
// due dates, a "done means" checklist for each, and tasks. Nothing is saved
// here; the client reviews the draft and applies it with apply_contract_plan.
// Without an AI key, a job written with "Hire with AI" (jobs.ai_brief) gives
// its own milestone plan instead (source "brief").

const DAILY_LIMIT = 20;
const PLANNABLE = new Set(["pending_funding", "active", "paused"]);
const CLOSED_MILESTONES = new Set(["cancelled", "refunded"]);

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  let userId: string | null = null;
  let contractId: string | null = null;
  try {
    requirePost(request);
    const body = await parseJson<{ contractId?: string }>(request);
    if (typeof body.contractId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.contractId)) {
      throw new PublicError("Choose a contract to plan.", 400, "contract_required");
    }
    contractId = body.contractId;
    const user = await authenticatedUser(request, supabase);
    userId = user.id;
    await requireProfileRole(supabase, user, ["client"]);

    const contract = await supabase.from("contracts").select("*").eq("id", contractId).maybeSingle();
    if (contract.error) throw contract.error;
    if (!contract.data || contract.data.client_user_id !== user.id) {
      throw new PublicError("Only the client on this contract can plan it.", 403, "not_contract_client");
    }
    if (!PLANNABLE.has(contract.data.status)) {
      throw new PublicError("This contract can no longer take new milestones.", 409, "contract_closed");
    }
    if (contract.data.contract_type !== "fixed" || !(Number(contract.data.total_value_minor) > 0)) {
      throw new PublicError("AI planning works on fixed-price contracts with a set value.", 409, "not_fixed_price");
    }

    const [milestones, job, skills, recent] = await Promise.all([
      supabase.from("milestones").select("title, amount_minor, status").eq("contract_id", contractId).order("sequence"),
      supabase.from("jobs").select("title, description, category, experience_level, estimated_duration, ai_brief").eq("id", contract.data.job_id).maybeSingle(),
      supabase.from("job_skills").select("skills(name)").eq("job_id", contract.data.job_id),
      supabase.from("ai_requests").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).eq("feature", "contract_plan")
        .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()),
    ]);
    for (const result of [milestones, job, skills, recent]) if (result.error) throw result.error;
    if ((recent.count ?? 0) >= DAILY_LIMIT) {
      throw new PublicError("You have reached today's limit for AI plans. Try again tomorrow.", 429, "ai_daily_limit");
    }
    const open = (milestones.data || []).filter((item) => !CLOSED_MILESTONES.has(item.status));
    const remainingMinor = Number(contract.data.total_value_minor) - open.reduce((sum, item) => sum + Number(item.amount_minor), 0);
    if (remainingMinor < 100) {
      throw new PublicError("The whole contract value is already planned in milestones.", 409, "fully_planned");
    }

    const now = new Date();
    const deadline = contract.data.deadline_at ? new Date(contract.data.deadline_at) : null;
    const prompt = planPrompt({
      jobTitle: job.data?.title || contract.data.title,
      jobDescription: String(job.data?.description || "").slice(0, 12000),
      category: job.data?.category ?? null,
      experienceLevel: job.data?.experience_level ?? null,
      estimatedDuration: job.data?.estimated_duration ?? null,
      skills: (skills.data || []).map((row) => (row as { skills?: { name?: string } | null }).skills?.name)
        .filter((name): name is string => Boolean(name)),
      contractTitle: contract.data.title,
      currency: contract.data.currency,
      remainingMinor,
      existingMilestones: open.map((item) => item.title),
      deadline: deadline ? deadline.toISOString().slice(0, 10) : null,
      today: now.toISOString().slice(0, 10),
    });

    // AI plans are part of Pro and Team (see _shared/ai-entitlements.ts).
    const gate = await aiKeyFor(supabase, user.id);
    const apiKey = gate.apiKey;
    if (!apiKey) {
      // Without AI, a job written with "Hire with AI" still has its own milestone plan.
      const fromBrief = planFromBrief(job.data?.ai_brief, { remainingMinor, now, deadline, existing: open.map((item) => item.title) });
      if (fromBrief) return jsonResponse(request, { plan: fromBrief, currency: contract.data.currency, remainingMinor, source: "brief", ...upgradeHint(gate.entitlement) });
      if (gate.locked) throw new PublicError(lockedMessage(gate.entitlement, "AI contract plans"), 402, "ai_upgrade_required");
      throw new PublicError("AI planning isn't switched on yet. You can add milestones by hand in the meantime.", 503, "ai_not_configured");
    }
    const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
    const response = await client.beta.messages.create({
      stream: false,
      model: PLAN_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: PLAN_SYSTEM,
      output_config: { effort: "medium", format: { type: "json_schema", schema: PLAN_SCHEMA } },
      messages: [{ role: "user", content: prompt }],
    });

    const refused = response.stop_reason === "refusal";
    await supabase.from("ai_requests").insert({
      user_id: user.id, feature: "contract_plan", contract_id: contractId, model: response.model || PLAN_MODEL,
      status: refused ? "refused" : "succeeded",
      input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
    });
    if (refused) throw new PublicError("The assistant could not plan this brief. Add milestones by hand instead.", 422, "ai_refused");
    if (response.stop_reason === "max_tokens") throw new PublicError("The plan came out too long. Try again.", 502, "ai_truncated");
    const block = response.content.find((item) => item.type === "text");
    const text = block && "text" in block ? block.text : "";
    const draft = JSON.parse(text || "{}") as DraftPlan;
    const plan = normalisePlan(draft, { remainingMinor, now, deadline });
    return jsonResponse(request, { plan, currency: contract.data.currency, remainingMinor, source: "ai" });
  } catch (error) {
    if (userId && !(error instanceof PublicError)) {
      await supabase.from("ai_requests").insert({ user_id: userId, feature: "contract_plan", contract_id: contractId, model: PLAN_MODEL, status: "failed" });
    }
    if (error instanceof Anthropic.APIError) {
      console.error("ai-contract-plan: Claude API error", { status: error.status, requestId: error.requestID });
    }
    if (error instanceof Anthropic.RateLimitError) {
      return publicFailure(request, new PublicError("The AI assistant is busy. Try again in a minute.", 503, "ai_busy"));
    }
    if (error instanceof Anthropic.APIError || error instanceof SyntaxError) {
      return publicFailure(request, new PublicError("The AI assistant could not draft a plan right now. Try again shortly.", 502, "ai_unavailable"));
    }
    return publicFailure(request, error);
  }
});
