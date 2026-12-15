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
  type ServiceClient,
  serviceClient,
} from "../_shared/workora.ts";
import { aiEntitlement, type Entitlement } from "../_shared/ai-entitlements.ts";
import { BRIEFING_MODEL, BRIEFING_SYSTEM, type BriefingFacts, briefingBody, briefingPrompt, briefingTitle, cleanSummary, ruleSummary } from "../_shared/briefing.ts";

// Ora's Monday Briefing (see 20261202100000_monday_briefing.sql).
// * Scheduled (pg_cron, hourly, with the worker secret): briefs every client
//   whose Monday morning has started and who has no briefing this week, and
//   raises a notification, which the email queue sends.
// * Signed-in client ({ action: "refresh" }): builds this week's briefing now,
//   without a notification. At most once every 10 minutes.
// The numbers come from client_briefing_facts(). Pro, Team and trial clients
// also get Ora's two-sentence summary; Free clients get the numbers.

const BATCH = 40;
const PARALLEL = 4;
const REFRESH_COOLDOWN_MS = 10 * 60 * 1000;

async function secureEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const a = new Uint8Array(leftHash);
  const b = new Uint8Array(rightHash);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) difference |= (a[index] || 0) ^ (b[index] || 0);
  return difference === 0;
}

async function workerAuthorized(supabase: ServiceClient, supplied: string) {
  if (!supplied) return false;
  const envSecret = Deno.env.get("WORKORA_BRIEFING_WORKER_SECRET")?.trim();
  if (envSecret && envSecret.length >= 32 && await secureEqual(supplied, envSecret)) return true;
  const { data, error } = await supabase.rpc("verify_worker_secret", { p_name: "goworkora_briefing_worker_secret", p_candidate: supplied });
  return !error && data === true;
}

async function briefingEnabled(supabase: ServiceClient) {
  const { data } = await supabase.from("feature_flags").select("enabled").eq("flag_key", "monday_briefing").maybeSingle();
  return data?.enabled === true;
}

/** Ora's summary, or null (then the rule-based sentence is used). Logged as client_briefing. */
async function oraSummary(supabase: ServiceClient, userId: string, facts: BriefingFacts) {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
  try {
    const response = await client.messages.create({
      model: BRIEFING_MODEL,
      // Room for the model's brief reasoning before its two sentences.
      max_tokens: 2000,
      system: BRIEFING_SYSTEM,
      messages: [{ role: "user", content: briefingPrompt(facts, new Date().toISOString().slice(0, 10)) }],
    });
    const refused = response.stop_reason === "refusal";
    await supabase.from("ai_requests").insert({
      user_id: userId, feature: "client_briefing", model: response.model || BRIEFING_MODEL, status: refused ? "refused" : "succeeded",
      input_tokens: response.usage?.input_tokens ?? 0, output_tokens: response.usage?.output_tokens ?? 0,
    });
    if (refused || response.stop_reason === "max_tokens") return null;
    const block = response.content.find((item) => item.type === "text");
    return cleanSummary(block && "text" in block ? block.text : "");
  } catch (error) {
    await supabase.from("ai_requests").insert({ user_id: userId, feature: "client_briefing", model: BRIEFING_MODEL, status: "failed" });
    if (error instanceof Anthropic.APIError) console.error("client-briefing: Claude API error", { status: error.status, requestId: error.requestID });
    else console.error("client-briefing: summary failed", String(error).slice(0, 160));
    return null;
  }
}

type Window = { week_start: string; period_from: string; period_to: string };

async function buildBriefing(supabase: ServiceClient, userId: string, window: Window, notify: boolean) {
  const factsResult = await supabase.rpc("client_briefing_facts", { p_user_id: userId, p_from: window.period_from, p_to: window.period_to });
  if (factsResult.error) throw factsResult.error;
  const facts = factsResult.data as BriefingFacts;
  const entitlement: Entitlement = await aiEntitlement(supabase, userId);
  const full = entitlement.allowed;
  const ai = full && !facts.quiet ? await oraSummary(supabase, userId, facts) : null;
  const summary = ai || (full ? ruleSummary(facts) : null);
  const saved = await supabase.rpc("save_client_briefing", {
    p_user_id: userId, p_week_start: window.week_start, p_from: window.period_from, p_to: window.period_to,
    // Why AI is on or off, so the page doesn't offer an upgrade to a client an admin switched off.
    p_facts: { ...facts, access: entitlement.source }, p_summary: summary, p_ai: Boolean(ai), p_plan: entitlement.plan, p_full: full,
    // A quiet week is saved (so it isn't recomputed every hour) but not announced.
    p_notify: notify && !facts.quiet, p_title: briefingTitle(facts), p_body: briefingBody(facts, ai),
  });
  if (saved.error) throw saved.error;
  return { id: saved.data as string, quiet: facts.quiet, ai: Boolean(ai) };
}

async function runScheduled(supabase: ServiceClient) {
  if (!await briefingEnabled(supabase)) return { briefed: 0, skipped: "disabled" };
  const due = await supabase.rpc("client_briefings_due", { p_limit: BATCH });
  if (due.error) throw due.error;
  const rows = (due.data || []) as (Window & { user_id: string })[];
  let briefed = 0, quiet = 0, ai = 0, failed = 0;
  for (let start = 0; start < rows.length; start += PARALLEL) {
    await Promise.all(rows.slice(start, start + PARALLEL).map(async (row) => {
      try {
        const result = await buildBriefing(supabase, row.user_id, row, true);
        if (result.quiet) quiet += 1; else briefed += 1;
        if (result.ai) ai += 1;
      } catch (error) {
        failed += 1;
        console.error("client-briefing: failed", row.user_id, String((error as { message?: string })?.message || error).slice(0, 160));
      }
    }));
  }
  return { briefed, quiet, ai, failed, more: rows.length === BATCH };
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  try {
    requirePost(request);
    const suppliedSecret = request.headers.get("x-workora-worker-secret") || "";
    if (suppliedSecret) {
      if (!await workerAuthorized(supabase, suppliedSecret)) throw new PublicError("Not authorised.", 401, "unauthorized");
      return jsonResponse(request, await runScheduled(supabase));
    }

    const body = await parseJson<{ action?: string }>(request);
    if (body.action !== "refresh") throw new PublicError("Unknown briefing action.", 400, "unknown_action");
    const user = await authenticatedUser(request, supabase);
    await requireProfileRole(supabase, user, ["client"]);
    if (!await briefingEnabled(supabase)) throw new PublicError("The Monday Briefing is switched off right now.", 503, "briefing_disabled");

    const window = await supabase.rpc("client_briefing_window", { p_user_id: user.id });
    if (window.error) throw window.error;
    const current = ((window.data || []) as Window[])[0];
    if (!current) throw new PublicError("Your briefing couldn't be prepared. Try again shortly.", 500, "briefing_window");
    const existing = await supabase.from("client_briefings").select("id, updated_at").eq("user_id", user.id).eq("week_start", current.week_start).maybeSingle();
    if (existing.data && Date.now() - new Date(existing.data.updated_at).getTime() < REFRESH_COOLDOWN_MS) {
      return jsonResponse(request, { id: existing.data.id, refreshed: false });
    }
    const result = await buildBriefing(supabase, user.id, current, false);
    return jsonResponse(request, { id: result.id, refreshed: true });
  } catch (error) {
    return publicFailure(request, error);
  }
});
