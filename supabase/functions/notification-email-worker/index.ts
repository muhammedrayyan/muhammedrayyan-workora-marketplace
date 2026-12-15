import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";
import { emailMarkup } from "./email-template.ts";

type QueueRow = {
  id: string;
  user_id: string;
  notification_type: string;
  template_data: Record<string, unknown>;
  attempts: number;
};

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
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

// Scheduled database jobs authenticate with a secret that exists only in
// Supabase Vault; manual or GitHub Actions callers may still use the env secret.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- service client generics are not generated for this project
async function workerAuthorized(supabase: SupabaseClient<any>, supplied: string) {
  if (!supplied) return false;
  const envSecret = Deno.env.get("WORKORA_NOTIFICATION_WORKER_SECRET")?.trim();
  // Short env secrets are ignored so a misconfiguration cannot weaken the check.
  if (envSecret && envSecret.length >= 32 && await secureEqual(supplied, envSecret)) return true;
  const { data, error } = await supabase.rpc("verify_worker_secret", {
    p_name: "goworkora_email_worker_secret",
    p_candidate: supplied,
  });
  return !error && data === true;
}

// Local development only: with no Resend key, WORKORA_LOCAL_MAILPIT_URL sends
// the same emails to the local Mailpit inbox (its /api/v1/send endpoint), so
// notification emails can be tested end to end. Never used against a hosted
// project, even if the variable were set there by mistake.
function localMailpitUrl() {
  if (Deno.env.get("RESEND_API_KEY")?.trim()) return null;
  const url = Deno.env.get("WORKORA_LOCAL_MAILPIT_URL")?.trim();
  if (!url || /\.supabase\.(co|com|in)\b/i.test(Deno.env.get("SUPABASE_URL") || "")) return null;
  try {
    return new URL("/api/v1/send", url).toString();
  } catch {
    return null;
  }
}

async function deliver(to: string, subject: string, html: string) {
  const mailpit = localMailpitUrl();
  if (mailpit) {
    const from = Deno.env.get("WORKORA_EMAIL_FROM")?.trim() || "notifications@goworkora.test";
    const sender = from.match(/<([^>]+)>/)?.[1] || from;
    const sent = await fetch(mailpit, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ From: { Email: sender, Name: "GoWorkora" }, To: [{ Email: to }], Subject: subject, HTML: html, Tags: ["notification"] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!sent.ok) throw new Error(`Mailpit request failed (${sent.status})`);
    return;
  }
  const resend = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${requiredEnv("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: requiredEnv("WORKORA_EMAIL_FROM"), to: [to], subject, html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resend.ok) throw new Error(`Resend request failed (${resend.status})`);
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  const supabase = createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const suppliedSecret = request.headers.get("x-workora-worker-secret") || "";
  if (!await workerAuthorized(supabase, suppliedSecret)) {
    return response({ error: "unauthorized" }, 401);
  }

  // Leave the queue untouched until email delivery is configured; claiming rows
  // without a provider would burn their retry attempts and lose the emails.
  if (!localMailpitUrl() && (!Deno.env.get("RESEND_API_KEY")?.trim() || !Deno.env.get("WORKORA_EMAIL_FROM")?.trim())) {
    return response({ status: "email_not_configured", processed: 0, delivered: 0, failed: 0, suppressed: 0 });
  }

  const { data, error } = await supabase.rpc("claim_notification_email_queue", { p_limit: 25 });
  if (error) {
    console.error("Notification queue claim failed", { code: error.code });
    return response({ error: "queue_unavailable" }, 500);
  }

  let delivered = 0;
  let failed = 0;
  let suppressed = 0;
  for (const row of (data ?? []) as QueueRow[]) {
    try {
      const { data: userData, error: userError } = await supabase.auth.admin.getUserById(row.user_id);
      const email = userData.user?.email;
      if (userError || !email) {
        await supabase.from("notification_email_queue").update({ status: "suppressed", last_error: "Recipient unavailable", updated_at: new Date().toISOString() }).eq("id", row.id);
        suppressed += 1;
        continue;
      }
      const content = emailMarkup(row, requiredEnv("WORKORA_SITE_URL"));
      await deliver(email, content.subject, content.html);
      await supabase.from("notification_email_queue").update({ status: "delivered", delivered_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq("id", row.id);
      delivered += 1;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.slice(0, 300) : "Email delivery failed";
      const retryAt = new Date(Date.now() + Math.min(60, Math.max(1, row.attempts ** 2)) * 60_000).toISOString();
      await supabase.from("notification_email_queue").update({ status: "failed", last_error: message, available_at: retryAt, updated_at: new Date().toISOString() }).eq("id", row.id);
      failed += 1;
    }
  }
  return response({ processed: (data ?? []).length, delivered, failed, suppressed });
});
