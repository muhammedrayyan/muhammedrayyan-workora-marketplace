import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { getUnreadCounts } from "@/api/notifications";
import { queryKeys } from "@/api/queryKeys";
import type { UnreadCounts } from "@/api/types";
import { supabase, uniqueChannelName } from "@/lib/supabase";

// Port of public/goworkora/shared/unread-badges.js. One get_unread_counts()
// call returns the Messages and Notifications totals. Counts refresh on
// realtime inserts/updates (messages, notifications), when the app returns to
// the foreground (React Query focus), when a screen calls
// announceUnreadChange(), and on a light 60 s poll as a fallback.

const POLL_MS = 60_000;
const DEBOUNCE_MS = 350;
const EMPTY: UnreadCounts = { messages: 0, notifications: 0 };

type Listener = (row: Record<string, unknown>) => void;
const notificationListeners = new Set<Listener>();

/** Feature phases subscribe here to react to new notification rows (web: NOTIFICATION_RECEIVED_EVENT). */
export function onNotificationReceived(listener: Listener) {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

let announce: (() => void) | null = null;
/** Call after marking messages or notifications read (web: announceUnreadChange). */
export function announceUnreadChange() {
  announce?.();
}

export function useUnreadCounts(userId: string | null): UnreadCounts {
  const queryClient = useQueryClient();
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const query = useQuery({
    queryKey: queryKeys.unreadCounts(userId ?? ""),
    queryFn: getUnreadCounts,
    enabled: Boolean(userId),
    refetchInterval: POLL_MS, // paused automatically while the app is in the background
    staleTime: 5_000,
    // Badges are a convenience; a failed refresh keeps the last known counts.
    retry: 1,
  });

  useEffect(() => {
    if (!userId) return;
    const key = queryKeys.unreadCounts(userId);
    const refresh = () => {
      if (debounce.current) clearTimeout(debounce.current);
      debounce.current = setTimeout(() => void queryClient.invalidateQueries({ queryKey: key }), DEBOUNCE_MS);
    };
    announce = refresh;
    const channel = supabase
      .channel(uniqueChannelName(`goworkora-unread-${userId}`))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        refresh();
        if (payload.eventType === "INSERT" && payload.new) {
          notificationListeners.forEach((listener) => listener(payload.new as Record<string, unknown>));
        }
      })
      .subscribe();
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
      if (announce === refresh) announce = null;
      void supabase.removeChannel(channel);
    };
  }, [queryClient, userId]);

  return query.data ?? EMPTY;
}
