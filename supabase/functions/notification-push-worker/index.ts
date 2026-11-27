import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendNotification } from "npm:web-push@3.6.7";

import { deliverMobilePushes } from "./mobile.ts";

type QueueRow = { id: string; subscription_id: string; payload: Record<string, unknown>; attempts: number };
type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string };

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-workora-worker-secret",
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  try {
    const action = new URL(request.url).searchParams.get("action");
    if (request.method === "GET" && action === "public-key") {
      return response({ publicKey: requiredEnv("WORKORA_VAPID_PUBLIC_KEY") });
    }
    if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
    const body = await request.json().catch(() => ({}));
    if (body?.action === "public-key") return response({ publicKey: requiredEnv("WORKORA_VAPID_PUBLIC_KEY") });

    const supabase = createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // Scheduled database jobs use a Vault-only secret; the env secret still works
    // for manual or GitHub Actions callers.
    const suppliedSecret = request.headers.get("x-workora-worker-secret") || "";
    const envSecret = Deno.env.get("WORKORA_NOTIFICATION_PUSH_WORKER_SECRET")?.trim();
    // Short env secrets are ignored so a misconfiguration cannot weaken the check.
    let authorized = Boolean(suppliedSecret && envSecret && envSecret.length >= 32 && await secureEqual(suppliedSecret, envSecret));
    if (!authorized && suppliedSecret) {
      const { data: matches, error: verifyError } = await supabase.rpc("verify_worker_secret", {
        p_name: "goworkora_push_worker_secret",
        p_candidate: suppliedSecret,
      });
      authorized = !verifyError && matches === true;
    }
    if (!authorized) {
      return response({ error: "unauthorized" }, 401);
    }
    // Phones (Expo push) do not need the browser VAPID keys, so they are
    // delivered even while browser push is not configured.
    const vapidConfigured = ["WORKORA_VAPID_SUBJECT", "WORKORA_VAPID_PUBLIC_KEY", "WORKORA_VAPID_PRIVATE_KEY"]
      .every((name) => Boolean(Deno.env.get(name)?.trim()));
    const mobile = await deliverMobilePushes(supabase);
    if (!vapidConfigured) {
      return response({ processed: 0, delivered: 0, failed: 0, suppressed: 0, browser: "not_configured", mobile });
    }
    const vapidDetails = {
      subject: requiredEnv("WORKORA_VAPID_SUBJECT"),
      publicKey: requiredEnv("WORKORA_VAPID_PUBLIC_KEY"),
      privateKey: requiredEnv("WORKORA_VAPID_PRIVATE_KEY"),
    };
    const { data, error } = await supabase.rpc("claim_notification_push_queue", { p_limit: 50 });
    if (error) {
      console.error("Push queue claim failed", { code: error.code });
      return response({ error: "queue_unavailable", mobile }, 500);
    }

    let delivered = 0;
    let failed = 0;
    let suppressed = 0;
    for (const row of (data ?? []) as QueueRow[]) {
      try {
        const { data: subscription, error: subscriptionError } = await supabase
          .from("push_subscriptions").select("endpoint,p256dh,auth").eq("id", row.subscription_id).maybeSingle();
        if (subscriptionError) throw new Error("Push subscription lookup failed");
        if (!subscription) {
          await supabase.from("notification_push_queue").update({ status: "suppressed", last_error: "Subscription unavailable", updated_at: new Date().toISOString() }).eq("id", row.id);
          suppressed += 1;
          continue;
        }
        const endpoint = subscription as PushSubscriptionRow;
        await sendNotification({
          endpoint: endpoint.endpoint,
          keys: { p256dh: endpoint.p256dh, auth: endpoint.auth },
        }, JSON.stringify(row.payload), { TTL: 60, urgency: "normal", vapidDetails });
        await supabase.from("notification_push_queue").update({ status: "delivered", delivered_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq("id", row.id);
        delivered += 1;
      } catch (caught) {
        const statusCode = Number((caught as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", row.subscription_id);
          await supabase.from("notification_push_queue").update({ status: "suppressed", last_error: "Browser subscription expired", updated_at: new Date().toISOString() }).eq("id", row.id);
          suppressed += 1;
          continue;
        }
        const message = caught instanceof Error ? caught.message.slice(0, 300) : "Push delivery failed";
        const availableAt = new Date(Date.now() + Math.min(60, Math.max(1, row.attempts ** 2)) * 60_000).toISOString();
        await supabase.from("notification_push_queue").update({ status: "failed", last_error: message, available_at: availableAt, updated_at: new Date().toISOString() }).eq("id", row.id);
        failed += 1;
      }
    }
    return response({ processed: (data ?? []).length, delivered, failed, suppressed, mobile });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Push worker failed";
    console.error("Push worker configuration or request failed", message);
    return response({ error: "worker_unavailable" }, 500);
  }
});
