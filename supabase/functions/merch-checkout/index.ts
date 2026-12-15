import type Stripe from "npm:stripe@18.5.0";
import {
  jsonResponse,
  parseJson,
  preflight,
  PublicError,
  publicFailure,
  requestOriginAllowed,
  requirePost,
  serviceClient,
  stripeClient,
  stripeIdempotencyKey,
  workoraSiteUrl,
} from "../_shared/workora.ts";

// Starts a Stripe Checkout for the merchandise shop (/merchandise). Open to
// anyone, signed in or not. The basket from the browser is only a list of
// product ids, sizes and quantities: names and prices come from
// public.merch_products. The order is saved as pending here and marked paid by
// stripe-webhook (process_merch_webhook_event) when Stripe confirms payment.
//   { items: [{ id, size?, quantity }] } -> { checkoutUrl, reference }
// Throttled per network like the contact form, and only from GoWorkora's own pages.

const MAX_LINES = 20;
const MAX_QUANTITY = 10;
const FREE_SHIPPING_FROM_MINOR = 7500;
const SHIPPING_COUNTRIES: Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[] = [
  "US", "CA", "GB", "IE", "AU", "NZ", "DE", "FR", "NL", "BE", "ES", "IT", "PT", "AT", "CH", "SE", "DK", "NO", "FI", "SG", "JP",
];

type Line = { id: string; size: string | null; quantity: number };
type Product = { id: string; name: string; price_minor: number; currency: string; sizes: string[] | null; active: boolean };

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fingerprint(request: Request) {
  const salt = Deno.env.get("WORKORA_PUBLIC_ACTION_SALT")?.trim() || "";
  if (salt.length < 32) throw new Error("WORKORA_PUBLIC_ACTION_SALT is not configured");
  const network = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown";
  return sha256(`${salt}:merch:${network.trim()}`);
}

/** Validates the basket's shape; prices are not taken from it. */
export function readBasket(value: unknown): Line[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_LINES) throw new PublicError("Your basket is empty or too large.", 400, "basket_invalid");
  const merged = new Map<string, Line>();
  for (const raw of value) {
    const id = typeof raw?.id === "string" ? raw.id.trim() : "";
    const size = typeof raw?.size === "string" && raw.size.trim() ? raw.size.trim().slice(0, 8) : null;
    const quantity = Number(raw?.quantity);
    if (!/^[a-z][a-z0-9-]{2,39}$/.test(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new PublicError("Something in your basket isn't valid. Refresh the page and try again.", 400, "basket_invalid");
    }
    const key = `${id}|${size || ""}`;
    const line = merged.get(key) || { id, size, quantity: 0 };
    line.quantity = Math.min(MAX_QUANTITY, line.quantity + quantity);
    merged.set(key, line);
  }
  return [...merged.values()];
}

/** Stripe returns buyers to the shop itself (safeReturnUrl only allows /app pages). */
function shopReturnUrl(order: string) {
  if (!/^(cancelled|GW-M-\d{8}-[A-Z0-9]{6})$/.test(order)) throw new Error("Unexpected shop return");
  return `${workoraSiteUrl()}/merchandise?order=${order}`;
}

function reference() {
  return `GW-M-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
}

Deno.serve(async (request) => {
  const options = preflight(request);
  if (options) return options;
  try {
    requirePost(request);
    if (!requestOriginAllowed(request)) throw new PublicError("Checkout is only available on GoWorkora.", 403, "origin_not_allowed");
    const body = await parseJson<{ items?: unknown }>(request);
    const lines = readBasket(body.items);
    const supabase = serviceClient();

    // A signed-in buyer is remembered on the order; signing in is optional.
    let buyer: { id: string; email: string | null } | null = null;
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
    if (token && token.split(".").length === 3) {
      const { data } = await supabase.auth.getUser(token);
      if (data?.user) buyer = { id: data.user.id, email: data.user.email || null };
    }

    const requestFingerprint = await fingerprint(request);
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const recent = await supabase.from("merch_orders").select("id", { count: "exact", head: true }).eq("request_fingerprint", requestFingerprint).gte("created_at", since);
    if (recent.error) throw recent.error;
    if ((recent.count ?? 0) >= 8) throw new PublicError("Too many checkouts were started from here. Wait a few minutes and try again.", 429, "merch_rate_limited");

    const ids = [...new Set(lines.map((line) => line.id))];
    const { data: products, error } = await supabase.from("merch_products").select("id, name, price_minor, currency, sizes, active").in("id", ids);
    if (error) throw error;
    const byId = new Map((products as Product[] || []).map((product) => [product.id, product]));
    const items = lines.map((line) => {
      const product = byId.get(line.id);
      if (!product || !product.active) throw new PublicError("An item in your basket is no longer available.", 409, "merch_unavailable");
      if (product.sizes ? !line.size || !product.sizes.includes(line.size) : line.size) throw new PublicError(`Choose a size for ${product.name}.`, 400, "merch_size_required");
      return { product_id: product.id, name: product.name, size: line.size, quantity: line.quantity, unit_minor: product.price_minor };
    });
    const subtotal = items.reduce((sum, item) => sum + item.unit_minor * item.quantity, 0);

    const orderReference = reference();
    const created = await supabase.from("merch_orders").insert({
      reference: orderReference,
      buyer_user_id: buyer?.id || null,
      email: buyer?.email || null,
      items,
      subtotal_minor: subtotal,
      request_fingerprint: requestFingerprint,
    }).select("id").single();
    if (created.error) throw created.error;
    const orderId = created.data.id as string;

    const metadata = { goworkora_merch_order_id: orderId, goworkora_payment_type: "merchandise", environment: "test" };
    const freeShipping = subtotal >= FREE_SHIPPING_FROM_MINOR;
    const params: Stripe.Checkout.SessionCreateParams = {
      mode: "payment",
      payment_method_types: ["card"],
      client_reference_id: orderId,
      customer_email: buyer?.email || undefined,
      line_items: items.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency: "usd",
          unit_amount: item.unit_minor,
          product_data: { name: item.size ? `${item.name} · ${item.size}` : item.name, metadata: { goworkora_product_id: item.product_id } },
        },
      })),
      shipping_address_collection: { allowed_countries: SHIPPING_COUNTRIES },
      shipping_options: [
        { shipping_rate_data: { display_name: freeShipping ? "Standard shipping (free over $75)" : "Standard shipping", type: "fixed_amount", fixed_amount: { amount: freeShipping ? 0 : 600, currency: "usd" }, delivery_estimate: { minimum: { unit: "business_day", value: 5 }, maximum: { unit: "business_day", value: 10 } } } },
        { shipping_rate_data: { display_name: "Express shipping", type: "fixed_amount", fixed_amount: { amount: 1500, currency: "usd" }, delivery_estimate: { minimum: { unit: "business_day", value: 2 }, maximum: { unit: "business_day", value: 4 } } } },
      ],
      metadata,
      payment_intent_data: { metadata },
      success_url: shopReturnUrl(orderReference),
      cancel_url: shopReturnUrl("cancelled"),
    };
    const stripe = stripeClient();
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey: await stripeIdempotencyKey(`goworkora_merch_${orderId}`, params) });
    const attached = await supabase.from("merch_orders").update({ stripe_checkout_session_id: session.id, updated_at: new Date().toISOString() }).eq("id", orderId);
    if (attached.error) throw attached.error;
    return jsonResponse(request, { checkoutUrl: session.url, reference: orderReference, testMode: true });
  } catch (error) {
    if (!(error instanceof PublicError)) console.error("merch-checkout failed", String((error as { message?: string })?.message || error).slice(0, 300));
    return publicFailure(request, error);
  }
});
