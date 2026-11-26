// Phone push delivery for the native GoWorkora apps through the Expo push
// service (https://docs.expo.dev/push-notifications/sending-notifications/).
// Rows are queued by public.queue_notification_mobile_push() for every new
// notification (respecting notification_preferences.push_enabled) and claimed
// here with claim_notification_mobile_push_queue(), the same pattern as the
// browser queue. Expo forwards to FCM (Android) and APNs (iOS) with the
// credentials stored in the Expo project (eas credentials).

type SupabaseLike = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
  from(table: string): {
    update(values: Record<string, unknown>): { eq(column: string, value: string): PromiseLike<unknown> };
  };
};

export type MobileQueueRow = {
  id: string;
  notification_id: string;
  token_id: string;
  expo_push_token: string;
  payload: { title?: string; body?: string; data?: Record<string, unknown> };
  attempts: number;
};

type ExpoTicket = { status: "ok"; id?: string } | { status: "error"; message?: string; details?: { error?: string } };

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const BATCH_SIZE = 100; // Expo accepts at most 100 messages per request.

/** The Expo message for one queued push. `data` lets the app open the right screen. */
export function expoMessage(row: MobileQueueRow) {
  return {
    to: row.expo_push_token,
    title: String(row.payload?.title || "GoWorkora update").slice(0, 120),
    body: String(row.payload?.body || "There is a new update in your GoWorkora account.").slice(0, 240),
    data: { ...(row.payload?.data ?? {}), notification_id: row.notification_id },
    sound: "default",
    priority: "high",
    channelId: "default",
    ttl: 60 * 60 * 24,
  };
}

export function chunk<T>(items: T[], size = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/** Minutes until a failed push is retried (same back-off as the browser queue). */
export function retryDelayMinutes(attempts: number) {
  return Math.min(60, Math.max(1, attempts ** 2));
}

async function sendBatch(messages: ReturnType<typeof expoMessage>[], accessToken: string | undefined): Promise<ExpoTicket[]> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const result = await fetch(EXPO_PUSH_URL, { method: "POST", headers, body: JSON.stringify(messages) });
  if (!result.ok) throw Object.assign(new Error(`Expo push service returned ${result.status}`), { status: result.status });
  const body = await result.json().catch(() => ({}));
  const tickets = Array.isArray(body?.data) ? body.data as ExpoTicket[] : [];
  if (tickets.length !== messages.length) throw new Error("Expo push service returned an unexpected response");
  return tickets;
}

/** Claims and sends queued phone pushes. Never throws: failures are recorded on the rows. */
export async function deliverMobilePushes(supabase: SupabaseLike) {
  const summary = { processed: 0, delivered: 0, failed: 0, suppressed: 0 };
  const { data, error } = await supabase.rpc("claim_notification_mobile_push_queue", { p_limit: 300 });
  if (error) {
    // An older database without the mobile migration: nothing to do.
    console.error("Mobile push queue claim failed", { code: error.code });
    return { ...summary, error: "queue_unavailable" };
  }
  const rows = (data ?? []) as MobileQueueRow[];
  summary.processed = rows.length;
  const accessToken = Deno.env.get("EXPO_ACCESS_TOKEN")?.trim() || undefined;
  const now = () => new Date().toISOString();

  for (const batch of chunk(rows)) {
    let tickets: ExpoTicket[];
    try {
      tickets = await sendBatch(batch.map(expoMessage), accessToken);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.slice(0, 300) : "Phone push delivery failed";
      for (const row of batch) {
        const availableAt = new Date(Date.now() + retryDelayMinutes(row.attempts) * 60_000).toISOString();
        await supabase.from("notification_mobile_push_queue")
          .update({ status: "failed", last_error: message, available_at: availableAt, updated_at: now() }).eq("id", row.id);
        summary.failed += 1;
      }
      continue;
    }
    for (let index = 0; index < batch.length; index += 1) {
      const row = batch[index];
      const ticket = tickets[index];
      if (ticket.status === "ok") {
        await supabase.from("notification_mobile_push_queue")
          .update({ status: "delivered", delivered_at: now(), expo_ticket_id: ticket.id ?? null, last_error: null, updated_at: now() })
          .eq("id", row.id);
        summary.delivered += 1;
        continue;
      }
      const code = ticket.details?.error || "";
      const message = String(ticket.message || code || "Phone push delivery failed").slice(0, 300);
      if (code === "DeviceNotRegistered") {
        // The app was uninstalled or notifications were revoked: stop sending to it.
        await supabase.from("mobile_push_tokens")
          .update({ disabled_at: now(), last_error: "DeviceNotRegistered", updated_at: now() }).eq("id", row.token_id);
        await supabase.from("notification_mobile_push_queue")
          .update({ status: "suppressed", last_error: "Phone is no longer registered", updated_at: now() }).eq("id", row.id);
        summary.suppressed += 1;
        continue;
      }
      if (code === "MessageTooBig" || code === "InvalidCredentials") {
        // Not fixed by retrying (InvalidCredentials needs the FCM/APNs keys in Expo).
        await supabase.from("notification_mobile_push_queue")
          .update({ status: "failed", attempts: 5, last_error: message, updated_at: now() }).eq("id", row.id);
        summary.failed += 1;
        continue;
      }
      const availableAt = new Date(Date.now() + retryDelayMinutes(row.attempts) * 60_000).toISOString();
      await supabase.from("notification_mobile_push_queue")
        .update({ status: "failed", last_error: message, available_at: availableAt, updated_at: now() }).eq("id", row.id);
      summary.failed += 1;
    }
  }
  return summary;
}
