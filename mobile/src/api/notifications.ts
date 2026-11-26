import { supabase } from "@/lib/supabase";

import { unwrap } from "./errors";
import type { UnreadCounts } from "./types";

/** Normalises get_unread_counts() (row or single-row array) — same as shared/unread-badges.js. */
export function parseUnreadCounts(data: unknown): UnreadCounts {
  const row = (Array.isArray(data) ? data[0] : data) as { unread_messages?: unknown; unread_notifications?: unknown } | null | undefined;
  return {
    messages: Number(row?.unread_messages || 0),
    notifications: Number(row?.unread_notifications || 0),
  };
}

export async function getUnreadCounts(): Promise<UnreadCounts> {
  return parseUnreadCounts(unwrap(await supabase.rpc("get_unread_counts")));
}

/** "99+" keeps the badge narrow (web: badgeText). */
export function badgeText(count: unknown): string {
  const value = Math.max(0, Math.trunc(Number(count) || 0));
  return value > 99 ? "99+" : String(value);
}

const KIND_NOUN = { messages: "unread message", notifications: "unread notification" } as const;

/** Accessibility label suffix (web: badgeDescription). */
export function badgeDescription(kind: keyof typeof KIND_NOUN, count: unknown): string {
  const value = Math.max(0, Math.trunc(Number(count) || 0));
  return `${value} ${KIND_NOUN[kind]}${value === 1 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// Notifications list — same queries and RPCs as the website's notifications
// page (features/messaging/experience.js loadNotifications / mark read).

/** Same page size as the website (features/messaging/workflow.js NOTIFICATION_PAGE_SIZE). */
export const NOTIFICATION_PAGE_SIZE = 20;

/** public.notifications row as the app reads it. */
export type NotificationRow = {
  id: string;
  user_id: string;
  notification_type: string;
  title: string;
  body: string;
  action_url: string | null;
  data: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
};

/** One page of the member's notifications, newest first (web: loadNotifications). */
export async function listNotifications(userId: string, page = 0): Promise<NotificationRow[]> {
  const from = page * NOTIFICATION_PAGE_SIZE;
  const data = unwrap(
    await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(from, from + NOTIFICATION_PAGE_SIZE - 1),
    "Your notifications could not be loaded. Pull to refresh and try again.",
  );
  return (data ?? []) as NotificationRow[];
}

/** mark_notification_read(p_notification_id) */
export async function markNotificationRead(notificationId: string): Promise<void> {
  unwrap(await supabase.rpc("mark_notification_read", { p_notification_id: notificationId }));
}

/** mark_all_notifications_read() */
export async function markAllNotificationsRead(): Promise<void> {
  unwrap(await supabase.rpc("mark_all_notifications_read"));
}

/** web: features/messaging/workflow.js notificationCategory */
export function notificationCategory(type: unknown): string {
  const value = String(type || "");
  if (value.includes("interview")) return "Interviews";
  if (value.includes("offer")) return "Offers";
  if (value.includes("invitation")) return "Invitations";
  if (value.includes("proposal")) return "Proposals";
  if (value === "new_message") return "Messages";
  if (value.includes("contract")) return "Contracts";
  if (value.includes("milestone") || value.includes("work_") || value.includes("revision")) return "Milestones";
  if (value.includes("payment") || value.includes("payout") || value.includes("release")) return "Payments";
  if (value.includes("review")) return "Reviews";
  if (value.includes("dispute")) return "Disputes";
  return "GoWorkora";
}

/** web: shared/notification-text.js notificationDisplayText */
export function notificationDisplayText(value: unknown): string {
  return String(value || "")
    .replace(/\bWorkora\b/g, "GoWorkora")
    .replace(/\s+in (?:Stripe )?test mode(?=[.!]?\s*$|[.,;])/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export type NotificationFilter = "all" | "unread" | "messages" | "opportunities" | "work";

const OPPORTUNITY_TYPES = /job|proposal|invitation/;
const WORK_TYPES = /contract|milestone|payment|review|dispute/;

/** web: renderNotifications() filter + search. */
export function notificationMatches(
  item: Pick<NotificationRow, "notification_type" | "read_at" | "title" | "body">,
  filter: NotificationFilter,
  query = "",
): boolean {
  const type = String(item.notification_type || "").toLowerCase();
  const matchesView =
    filter === "all" ||
    (filter === "unread" && !item.read_at) ||
    (filter === "messages" && type === "new_message") ||
    (filter === "opportunities" && OPPORTUNITY_TYPES.test(type)) ||
    (filter === "work" && WORK_TYPES.test(type));
  const needle = query.trim().toLowerCase();
  const haystack = `${item.title || ""} ${item.body || ""} ${notificationCategory(item.notification_type)}`.toLowerCase();
  return matchesView && (!needle || haystack.includes(needle));
}

/** Filter labels with counts (web: the notification toolbar). */
export function notificationFilterSegments(items: Pick<NotificationRow, "notification_type">[], unreadCount: number) {
  const opportunityCount = items.filter((item) => OPPORTUNITY_TYPES.test(String(item.notification_type || "").toLowerCase())).length;
  const messageCount = items.filter((item) => item.notification_type === "new_message").length;
  return [
    { value: "all" as const, label: "All activity" },
    { value: "unread" as const, label: `Unread (${unreadCount})` },
    { value: "messages" as const, label: `Messages (${messageCount})` },
    { value: "opportunities" as const, label: `Opportunities (${opportunityCount})` },
    { value: "work" as const, label: "Work & payments" },
  ];
}
