import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import {
  listConversationMessages,
  listConversations,
  listFavoriteConversationIds,
  markConversationRead,
  setConversationFavorite,
  type MessagePage,
} from "@/api/messaging";
import { queryKeys } from "@/api/queryKeys";
import { announceUnreadChange } from "@/features/workspace/useUnreadCounts";
import { supabase, uniqueChannelName } from "@/lib/supabase";

import type { ConversationSummary } from "./workflow";

const REALTIME_DEBOUNCE_MS = 300;

/** Inbox rows (list_user_conversations). */
export function useConversations(userId: string) {
  return useQuery({
    queryKey: queryKeys.conversations(userId),
    queryFn: listConversations,
    enabled: Boolean(userId),
    staleTime: 10_000,
  });
}

function favoritesKey(userId: string) {
  return [...queryKeys.messaging(userId), "favorites"] as const;
}

export function useConversationFavorites(userId: string) {
  return useQuery({
    queryKey: favoritesKey(userId),
    queryFn: listFavoriteConversationIds,
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}

/** Star / unstar a conversation, updating the list at once and rolling back on failure. */
export function useToggleFavorite(userId: string) {
  const queryClient = useQueryClient();
  const key = favoritesKey(userId);
  return useMutation({
    mutationFn: ({ conversationId, favorite }: { conversationId: string; favorite: boolean }) => setConversationFavorite(conversationId, favorite),
    onMutate: async ({ conversationId, favorite }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Set<string>>(key);
      const next = new Set(previous ?? []);
      if (favorite) next.add(conversationId);
      else next.delete(conversationId);
      queryClient.setQueryData(key, next);
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
  });
}

/**
 * Realtime: any new message the member can see refreshes the inbox (and the
 * open thread, when `conversationId` matches). RLS limits the events to
 * conversations the member belongs to.
 */
export function useMessagingRealtime(userId: string, conversationId?: string | null, onThreadMessage?: () => void) {
  const queryClient = useQueryClient();
  const callback = useRef(onThreadMessage);
  useEffect(() => {
    callback.current = onThreadMessage;
  }, [onThreadMessage]);

  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(uniqueChannelName(`goworkora-messaging-${userId}-${conversationId ?? "inbox"}`))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const row = (payload.new ?? {}) as { conversation_id?: string };
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversations(userId) });
          if (conversationId && row.conversation_id === conversationId) {
            void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(userId, conversationId) });
            callback.current?.();
          }
        }, REALTIME_DEBOUNCE_MS);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [conversationId, queryClient, userId]);
}

/**
 * Latest page of a thread. Loading it marks the thread read (like the web's
 * loadMessages), then announces the change so the tab badge updates.
 */
export function useConversationMessages(userId: string, conversationId: string | null) {
  const queryClient = useQueryClient();
  return useQuery<MessagePage>({
    queryKey: queryKeys.conversationMessages(userId, conversationId ?? ""),
    enabled: Boolean(userId && conversationId),
    staleTime: 5_000,
    queryFn: async () => {
      const id = conversationId as string;
      const page = await listConversationMessages(id);
      await markConversationRead(id);
      announceUnreadChange();
      queryClient.setQueryData<ConversationSummary[]>(queryKeys.conversations(userId), (rows) =>
        rows?.map((row) => (row.conversation_id === id ? { ...row, unread_count: 0 } : row)),
      );
      return page;
    },
  });
}
