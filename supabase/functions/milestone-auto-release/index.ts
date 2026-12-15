import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";
import { releaseApprovedMilestone } from "../_shared/milestone-release.ts";
import { runDeliveryCheck } from "../_shared/delivery-check-run.ts";

// Scheduled worker (pg_cron every 15 minutes) for automatic milestone payouts.
// 1. run_milestone_auto_release: reminds clients two days before, approves
//    milestones whose review window passed (re-checking every condition), and
//    lists approved ones to pay.
// 2. Submissions nobody checked yet get their delivery check here.
// 3. Each approved milestone is paid through the same release path as a
//    client's "Release payment" (_shared/milestone-release.ts), then
//    finish_milestone_auto_release records it and tells the client.
// Authenticated like the notification workers: a secret stored in Vault.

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- service client generics are not generated for this project
async function workerAuthorized(supabase: SupabaseClient<any>, supplied: string) {
  if (!supplied) return false;
  const envSecret = Deno.env.get("WORKORA_AUTO_RELEASE_WORKER_SECRET")?.trim();
  if (envSecret && envSecret.length >= 32 && await secureEqual(supplied, envSecret)) return true;
  const { data, error } = await supabase.rpc("verify_worker_secret", {
    p_name: "goworkora_auto_release_worker_secret",
    p_candidate: supplied,
  });
  return !error && data === true;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  const supabase = createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const suppliedSecret = request.headers.get("x-workora-worker-secret") || "";
  if (!await workerAuthorized(supabase, suppliedSecret)) return response({ error: "unauthorized" }, 401);

  const run = await supabase.rpc("run_milestone_auto_release");
  if (run.error) {
    console.error("milestone-auto-release: run failed", run.error.code);
    return response({ error: "run_failed" }, 500);
  }
  const plan = run.data as { reminded: number; approved: number; held: number; release: { milestone_id: string; client_user_id: string }[]; checks: string[] };

  let checked = 0;
  for (const milestoneId of (plan.checks || []).slice(0, 20)) {
    try {
      await runDeliveryCheck(supabase, milestoneId, null);
      checked += 1;
    } catch (error) {
      console.error("milestone-auto-release: check failed", milestoneId, String(error).slice(0, 160));
    }
  }

  let released = 0;
  let failed = 0;
  for (const item of (plan.release || []).slice(0, 25)) {
    try {
      await releaseApprovedMilestone(supabase, item.client_user_id, item.milestone_id, `auto-release:${item.milestone_id}`);
      await supabase.rpc("finish_milestone_auto_release", { p_milestone_id: item.milestone_id, p_succeeded: true });
      released += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String((error as { message?: string })?.message || error);
      await supabase.rpc("finish_milestone_auto_release", { p_milestone_id: item.milestone_id, p_succeeded: false, p_error: message.slice(0, 300) });
    }
  }
  return response({ reminded: plan.reminded, approved: plan.approved, held: plan.held, checked, released, failed });
});
