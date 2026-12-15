// Plans: which clients may use AI. Every AI function asks here (on the
// server) before calling Claude, so the paywall cannot be skipped from the
// browser. The rules live in one place, public.client_ai_entitlement() (see
// 20261201130000_client_plans.sql): enforcement switch, admin override,
// Pro or Team subscription, a Team seat, the free trial, otherwise Free.
//
// Free clients still do everything by hand: functions with a rule-based
// version keep working without AI and say that AI is a Pro feature; the
// AI-only ones (Ask Ora, the hiring assistant) answer 402 with an
// upgrade message the web app turns into an upgrade screen.
import { PublicError } from "./workora.ts";
import { lockedMessage, upgradeHint } from "./ai-plan-messages.ts";

export { lockedMessage, upgradeHint };

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Service = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message?: string; code?: string } | null }> };

export type Entitlement = {
  allowed: boolean;
  source: "not_enforced" | "not_client" | "admin_off" | "admin_on" | "subscription" | "team_seat" | "trial" | "free" | "team_full" | "unavailable";
  plan: "free" | "pro" | "team";
  trial_ends_at?: string;
  trial_days_left: number;
  ora_monthly_limit: number;
  ora_used_this_month: number;
  ora_model: string;
  override: "on" | "off" | null;
  subscription?: { plan: string; status: string; interval: string; current_period_end: string | null; cancel_at_period_end: boolean; payer: boolean; past_due: boolean } | null;
};

export const ORA_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"];
const LOCKED: Entitlement = { allowed: false, source: "unavailable", plan: "free", trial_days_left: 0, ora_monthly_limit: 0, ora_used_this_month: 0, ora_model: "claude-sonnet-5-5", override: null };

/** The client's entitlement. If it can't be read, AI stays off (the manual way still works). */
export async function aiEntitlement(service: Service, userId: string): Promise<Entitlement> {
  const result = await service.rpc("client_ai_entitlement", { p_user_id: userId });
  if (result.error || !result.data || typeof result.data !== "object") {
    console.error("ai-entitlements: unavailable", result.error?.code || "no data");
    return LOCKED;
  }
  const data = result.data as Entitlement;
  return { ...LOCKED, ...data, ora_model: ORA_MODELS.includes(data.ora_model) ? data.ora_model : LOCKED.ora_model };
}

/**
 * The Anthropic key to use for an AI call made for this client, or
 * undefined when AI isn't configured or their plan doesn't include it.
 * `locked` is true only when the plan is the reason.
 */
export async function aiKeyFor(service: Service, clientUserId: string | null | undefined) {
  const key = Deno.env.get("ANTHROPIC_API_KEY")?.trim() || undefined;
  if (!key || !clientUserId) return { apiKey: key && !clientUserId ? undefined : key, entitlement: null as Entitlement | null, locked: false };
  const entitlement = await aiEntitlement(service, clientUserId);
  return { apiKey: entitlement.allowed ? key : undefined, entitlement, locked: !entitlement.allowed };
}

/** 402 for features that only exist with AI (Ask Ora, the hiring assistant). */
export function requireAi(entitlement: Entitlement, feature: string) {
  if (!entitlement.allowed) throw new PublicError(lockedMessage(entitlement, feature), 402, entitlement.source === "admin_off" ? "ai_disabled_by_admin" : "ai_upgrade_required");
}
