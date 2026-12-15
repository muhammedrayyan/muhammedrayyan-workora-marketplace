import type Stripe from "npm:stripe@18.5.0";
import {
  authenticatedUser,
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  requireProfileRole,
  safeReturnUrl,
  serviceClient,
  stripeClient,
  stripeIdempotencyKey,
} from "../_shared/workora.ts";
import { aiEntitlement } from "../_shared/ai-entitlements.ts";

// Starts a Stripe Checkout for GoWorkora Pro, Team or Freelancer Pro (monthly or yearly,
// USD, Stripe test mode). Prices come from public.subscription_plans, never
// from the browser. The subscription itself is recorded by stripe-webhook
// when Stripe confirms it (process_subscription_webhook_event), so a
// cancelled or failed checkout changes nothing.
//   { plan: "pro" | "team" | "freelancer_pro", interval: "month" | "year" } -> { checkoutUrl }
// Team plans belong to the client's company and need an owner, admin or
// billing role there; Pro is for the client alone; Freelancer Pro is for
// freelancers.

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  try {
    requirePost(request);
    const body = await parseJson<{ plan?: string; interval?: string }>(request);
    const plan = ["pro", "team", "freelancer_pro"].includes(String(body.plan)) ? String(body.plan) : "";
    const interval = body.interval === "year" ? "year" : body.interval === "month" ? "month" : "";
    if (!plan || !interval) throw new PublicError("Choose a plan, monthly or yearly.", 400, "plan_required");

    const user = await authenticatedUser(request, supabase);
    const forFreelancers = plan === "freelancer_pro";
    try {
      await requireProfileRole(supabase, user, [forFreelancers ? "freelancer" : "client"]);
    } catch {
      throw forFreelancers
        ? new PublicError("Freelancer Pro is for active freelancer accounts.", 403, "freelancers_only")
        : new PublicError("Plans are for active client accounts.", 403, "clients_only");
    }

    const current = await aiEntitlement(supabase, user.id);
    if (current.subscription && ["active", "trialing", "past_due"].includes(current.subscription.status)) {
      throw new PublicError(current.subscription.payer
        ? "You already have a plan. Change or cancel it from Manage billing."
        : "Your team's plan already covers you. Ask its billing admin to change it.", 409, "already_subscribed");
    }

    const [planRow, profile, client] = await Promise.all([
      supabase.from("subscription_plans").select("plan_code, name, monthly_price_minor, yearly_price_minor, seats").eq("plan_code", plan).maybeSingle(),
      supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
      supabase.from("client_profiles").select("company_id").eq("user_id", user.id).maybeSingle(),
    ]);
    if (planRow.error || !planRow.data) throw planRow.error || new Error("plan_missing");
    let companyId: string | null = null;
    if (plan === "team") {
      companyId = client.data?.company_id || null;
      if (!companyId) throw new PublicError("Team plans are for companies. Set up your company first, then choose Team.", 409, "company_required");
      const member = await supabase.from("company_members").select("role, status").eq("company_id", companyId).eq("user_id", user.id).maybeSingle();
      if (member.error) throw member.error;
      if (!member.data || member.data.status !== "active" || !["owner", "admin", "billing"].includes(member.data.role)) {
        throw new PublicError("Only your company's owner, an admin or a billing member can buy the Team plan.", 403, "team_role_required");
      }
    }

    const stripe = stripeClient();
    // One Stripe customer per client, reused for every checkout and the billing portal.
    let customer = (await supabase.rpc("billing_customer_for", { p_user_id: user.id })).data as string | null;
    if (!customer) {
      const created = await stripe.customers.create({
        email: user.email || undefined,
        name: profile.data?.display_name || undefined,
        metadata: { goworkora_user_id: user.id, environment: "test" },
      }, { idempotencyKey: `goworkora_customer_${user.id}` });
      customer = created.id;
      const saved = await supabase.from("billing_customers").insert({ user_id: user.id, stripe_customer_id: customer });
      if (saved.error && saved.error.code !== "23505") throw saved.error;
      if (saved.error) customer = (await supabase.rpc("billing_customer_for", { p_user_id: user.id })).data as string;
    }

    const amount = interval === "year" ? planRow.data.yearly_price_minor : planRow.data.monthly_price_minor;
    const metadata = {
      goworkora_payment_type: "subscription",
      goworkora_user_id: user.id,
      goworkora_plan: plan,
      goworkora_interval: interval,
      ...(companyId ? { goworkora_company_id: companyId } : {}),
      environment: "test",
    };
    const params: Stripe.Checkout.SessionCreateParams = {
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amount,
          recurring: { interval },
          product_data: {
            name: `GoWorkora ${planRow.data.name}`,
            description: plan === "team"
              ? `Every AI feature for up to ${planRow.data.seats} people in your company · Stripe test mode`
              : forFreelancers ? "Ask Ora for your proposals, contracts, hours and earnings · Stripe test mode" : "Ask Ora and every AI feature · Stripe test mode",
          },
        },
      }],
      metadata,
      subscription_data: { metadata },
      allow_promotion_codes: true,
      success_url: safeReturnUrl("/app/settings/billing?subscription=success"),
      cancel_url: safeReturnUrl("/app/settings/billing?subscription=cancelled"),
    };
    // The same choice on the same day reuses the session Stripe already made.
    const day = new Date().toISOString().slice(0, 10);
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey: await stripeIdempotencyKey(`goworkora_subscription_${user.id}_${plan}_${interval}_${day}`, params) });
    return jsonResponse(request, { status: "checkout_ready", checkoutUrl: session.url, testMode: true });
  } catch (error) {
    return publicFailure(request, error);
  }
});
