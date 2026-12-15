import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("a view-as session cannot sign the member out of their other devices", async () => {
  const sql = await read("supabase/migrations/20261129180000_admin_view_session_guard.sql");
  assert.match(sql, /after delete on auth\.sessions\nreferencing old table as old_sessions\nfor each statement/);
  assert.match(sql, /if session_user <> 'supabase_auth_admin' then\n    return null;/, "GoWorkora's own session clean-up is not affected");
  assert.match(sql, /elsif removed = 1 and current_query\(\) !~\* 'user_id' then\n      continue;/, "the member can still sign out one device");
  assert.match(sql, /continue when sessions_left > 0;/, "the member's own 'sign out other devices' still ends the view");
  assert.match(sql, /errcode = '42501', hint = 'workora_view_only'/);
  const main = await read("public/goworkora/main.js");
  assert.match(main, /else toast\(scope==='global'\?'We couldn’t sign out every device\. Try again in a few minutes\.':issue\.message,'error'\)/, "a refused sign-out is not silent");
});

test("finance administrators can refund a funded milestone from the admin panel", async () => {
  const admin = await read("public/goworkora/features/admin-control/experience.js");
  assert.match(admin, /section === 'milestones' && permissions\.includes\('finance\.adjust'\) && REFUNDABLE_MILESTONE\.has\(row\.status\)/, "only finance.adjust sees the button");
  assert.match(admin, /const REFUNDABLE_MILESTONE = new Set\(\['funded', 'in_progress', 'submitted', 'revision_requested', 'approved', 'disputed'\]\);/);
  assert.match(admin, /void onHighRisk\(async \(\) => \{\n      const \{ data: result, error \} = await supabase\.functions\.invoke\('stripe-refund-milestone', \{/, "a fresh authenticator check comes first");
  assert.match(admin, /body: \{ milestoneId: button\.dataset\.refundMilestone, reason: reason\.trim\(\), idempotencyKey: idempotencyKey\(/);
  const fn = await read("supabase/functions/stripe-refund-milestone/index.ts");
  assert.match(fn, /asAdmin\.rpc\("admin_authorize_milestone_refund", \{ p_milestone_id: body\.milestoneId, p_reason: reason \}\)/, "the database re-checks the permission and audits the reason");
});

test("local notification emails go to Mailpit, never on a hosted project", async () => {
  const worker = await read("supabase/functions/notification-email-worker/index.ts");
  assert.match(worker, /if \(Deno\.env\.get\("RESEND_API_KEY"\)\?\.trim\(\)\) return null;/, "Resend always wins when configured");
  assert.match(worker, /if \(!url \|\| \/\\\.supabase\\\.\(co\|com\|in\)\\b\/i\.test\(Deno\.env\.get\("SUPABASE_URL"\) \|\| ""\)\) return null;/);
  assert.match(worker, /new URL\("\/api\/v1\/send", url\)/);
  assert.match(worker, /await deliver\(email, content\.subject, content\.html\);/);
});
