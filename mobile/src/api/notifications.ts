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
