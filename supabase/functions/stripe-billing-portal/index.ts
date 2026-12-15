import {
  authenticatedUser,
  jsonResponse,
  preflight,
  PublicError,
  publicFailure,
  requirePost,
  requireProfileRole,
  safeReturnUrl,
  serviceClient,
  stripeClient,
} from "../_shared/workora.ts";

// Opens Stripe's billing portal for the signed-in client's own Stripe
// customer: change plan or card, see invoices, cancel. Only a client who
// has paid before has a customer; the portal never shows anyone else's.
//   {} -> { portalUrl }

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  const supabase = serviceClient();
  try {
    requirePost(request);
    const user = await authenticatedUser(request, supabase);
    try {
      await requireProfileRole(supabase, user, ["client", "freelancer"]);
    } catch {
      throw new PublicError("Billing is for active client and freelancer accounts.", 403, "clients_only");
    }
    const customer = (await supabase.rpc("billing_customer_for", { p_user_id: user.id })).data as string | null;
    if (!customer) throw new PublicError("You don't have a paid plan yet. Choose Pro or Team to start one.", 404, "no_billing_account");
    const stripe = stripeClient();
    try {
      const session = await stripe.billingPortal.sessions.create({ customer, return_url: safeReturnUrl("/app/settings/billing") });
      return jsonResponse(request, { portalUrl: session.url, testMode: true });
    } catch (error) {
      // Stripe needs the portal saved once in the dashboard (Settings → Billing → Customer portal).
      console.error("stripe-billing-portal: portal unavailable", error instanceof Error ? error.message.slice(0, 200) : "unknown");
      throw new PublicError("Billing management isn't available right now. Try again later or contact GoWorkora support.", 503, "portal_unavailable");
    }
  } catch (error) {
    return publicFailure(request, error);
  }
});
