import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { lockedMessage, upgradeHint } from "../supabase/functions/_shared/ai-plan-messages.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("plans: Free, Pro $29 and Team $79 (yearly two months free), and the order access is decided in", async () => {
  const sql = await read("supabase/migrations/20261201130000_client_plans.sql");
  assert.match(sql, /\('free', 'Free', 0, 0, 1, 0, false, 1\)/);
  assert.match(sql, /\('pro', 'Pro', 2900, 29000, 1, 1000, true, 2\)/);
  assert.match(sql, /\('team', 'Team', 7900, 79000, 5, 1000, true, 3\)/);
  // Precedence, in this order: switch off, not a client, admin off, admin on, own plan, team seat, trial, free.
  const order = ["source := 'not_enforced'", "source := 'not_client'", "source := 'admin_off'", "source := 'admin_on'", "source := 'subscription'", "source := 'team_seat'", "source := 'trial'", "source := 'free'"].map((text) => sql.indexOf(text));
  assert.ok(order.every((at) => at > 0), "every branch exists");
  assert.deepEqual([...order].sort((x, y) => x - y), order, "admin off beats a paid plan; the trial comes last");
  assert.match(sql, /sub\.status in \('active', 'trialing', 'past_due'\)/, "a failed renewal keeps access while Stripe retries");
  assert.match(sql, /'trial_days', 14/);
  assert.match(sql, /'ora_model', 'claude-sonnet-5-5'/);
  assert.match(sql, /p_ora_model not in \('claude-sonnet-5-5', 'claude-opus-5-5'\)/);
});

test("plans: only the webhook writes subscriptions, admins need permissions plus step-up, and the event can't blank a new row", async () => {
  const sql = await read("supabase/migrations/20261201130000_client_plans.sql");
  assert.match(sql, /revoke all on public\.billing_customers, public\.client_subscriptions, public\.subscription_webhook_events, public\.client_ai_access from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.process_subscription_webhook_event\(text, text, text, boolean, jsonb\) to service_role;/);
  assert.doesNotMatch(sql, /grant execute on function public\.client_ai_entitlement\(uuid\) to authenticated/, "clients only see their own, through my_ai_entitlement");
  assert.match(sql, /require_admin_permission\('finance\.adjust', true\);\n  perform public\.require_admin_step_up\('high'/);
  assert.match(sql, /require_admin_permission\('settings\.manage', true\)/);
  assert.match(sql, /append_admin_action\('client\.ai_access_updated'/);
  assert.match(sql, /append_admin_action\('ai_settings\.updated'/);
  assert.match(sql, /on conflict \(provider_event_id\) do nothing;\n  if not found then\n    return jsonb_build_object\('processed', false, 'duplicate', true/, "each Stripe event counts once");
  assert.match(sql, /if exists \(select 1 from public\.client_subscriptions where stripe_subscription_id = subscription_id\) then\n    select coalesce\(owner/, "a first event keeps its owner and plan");
  assert.match(sql, /role in \('owner', 'admin', 'billing'\)/, "Team plans belong to a company the payer manages");
  assert.match(sql, /my_ai_entitlement[\s\S]*?- 'ora_model'/, "clients don't see which model runs");
});

test("plans: every premium AI feature asks for the entitlement on the server", async () => {
  const ora = await read("supabase/functions/ask-ora/index.ts");
  assert.match(ora, /const entitlement = await aiEntitlement\(supabase, user\.id\);/);
  assert.match(ora, /if \(action === "send"\) \{\n      requireAi\(entitlement, "Ask Ora and the other AI features"\);/);
  assert.match(ora, /ora_monthly_limit/);
  assert.match(ora, /model: ai\.model/, "the admin's model choice is used");
  assert.match(ora, /cache_control: \{ type: "ephemeral" \}/, "the fixed prompt is cached");
  assert.match(ora, /cache_read_tokens: response\?\.usage\?\.cache_read_input_tokens/);
  const hiring = await read("supabase/functions/ai-hiring-assistant/index.ts");
  assert.match(hiring, /if \(action !== "discard"\) requireAi\(entitlement,/);
  for (const path of ["supabase/functions/assess-proposals/index.ts", "supabase/functions/ai-contract-plan/index.ts", "supabase/functions/ai-delivery-check/index.ts", "supabase/functions/_shared/delivery-check-run.ts"]) {
    assert.match(await read(path), /aiKeyFor\(supabase, /, path);
  }
  assert.match(await read("supabase/functions/_shared/delivery-check-run.ts"), /select\("client_user_id"\)[\s\S]{0,200}aiKeyFor\(supabase, contractRow\.data\?\.client_user_id/, "the contract's client pays for checks, whoever asks");
});

test("plans: checkout prices come from the database, the webhook reads the subscription from Stripe, and invoice payments aren't milestone fundings", async () => {
  const checkout = await read("supabase/functions/stripe-subscription-checkout/index.ts");
  assert.match(checkout, /mode: "subscription"/);
  assert.match(checkout, /from\("subscription_plans"\)/);
  assert.doesNotMatch(checkout, /body\.(amount|price)/, "the browser never sets the price");
  assert.match(checkout, /already_subscribed/);
  assert.match(checkout, /\["owner", "admin", "billing"\]\.includes\(member\.data\.role\)/);
  const webhook = await read("supabase/functions/stripe-webhook/index.ts");
  assert.match(webhook, /const subscription = await stripe\.subscriptions\.retrieve\(subscriptionId\);/);
  assert.match(webhook, /event\.type\.startsWith\("payment_intent\."\) && !payload\.workora_transaction_id && !payload\.goworkora_gospark_purchase_id/);
  assert.match(webhook, /\^goworkora_\(user_id\|company_id\|plan\|interval\|payment_type\)\$/, "only GoWorkora's metadata reaches the database");
});

test("plans: locked clients are told why, in plain words, with a way forward", () => {
  assert.match(lockedMessage({ source: "free" }, "Ask Ora"), /^Ask Ora are part of GoWorkora Pro\. Your free trial has ended — upgrade to keep using them, or carry on by hand on the Free plan\.$/);
  assert.match(lockedMessage({ source: "admin_off" }), /turned off for your account\. Contact GoWorkora support/);
  assert.match(lockedMessage({ source: "team_full" }), /all of its seats are in use/);
  assert.deepEqual(upgradeHint({ allowed: false, plan: "free", source: "free" }), { upgrade: { plan: "free", source: "free", href: "/app/settings/billing" } });
  assert.deepEqual(upgradeHint({ allowed: true, plan: "pro", source: "subscription" }), {});
  assert.deepEqual(upgradeHint(null), {});
});
