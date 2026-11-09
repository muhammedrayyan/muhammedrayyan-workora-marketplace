import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const text = (path) => readFile(new URL(path, import.meta.url), "utf8");
const MIGRATION = "../supabase/migrations/20261109150000_schedule_notification_workers.sql";

test("worker schedule keeps secrets in Vault and only lets the service role verify them", async () => {
  const sql = await text(MIGRATION);
  assert.match(sql, /vault\.create_secret\(\s*encode\(extensions\.gen_random_bytes\(32\), 'hex'\)/);
  assert.match(sql, /revoke all on function public\.verify_worker_secret\(text, text\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.verify_worker_secret\(text, text\) to service_role/);
  // Scheduled jobs read the secret from Vault at run time; no literal secret is committed.
  assert.doesNotMatch(sql, /x-workora-worker-secret',\s*'[^']+'/);
  assert.match(sql, /'goworkora-notification-push-worker',\s*'\* \* \* \* \*'/);
  assert.match(sql, /'goworkora-notification-email-worker',\s*'\*\/5 \* \* \* \*'/);
});

test("email worker leaves the queue untouched until email delivery is configured", async () => {
  const source = await text("../supabase/functions/notification-email-worker/index.ts");
  const guard = source.indexOf("email_not_configured");
  const claim = source.indexOf('rpc("claim_notification_email_queue"');
  assert.ok(guard > 0 && claim > 0, "guard and queue claim are both present");
  assert.ok(guard < claim, "the configuration guard runs before any queue row is claimed");
  assert.ok(source.indexOf("workerAuthorized(supabase, suppliedSecret)") < guard, "callers are authorised first");
});

test("both workers accept the Vault secret through the service-role check", async () => {
  for (const [path, name] of [
    ["../supabase/functions/notification-email-worker/index.ts", "goworkora_email_worker_secret"],
    ["../supabase/functions/notification-push-worker/index.ts", "goworkora_push_worker_secret"],
  ]) {
    const source = await text(path);
    assert.match(source, /rpc\("verify_worker_secret"/);
    assert.match(source, new RegExp(`p_name: "${name}"`));
    assert.match(source, /x-workora-worker-secret/);
  }
});
