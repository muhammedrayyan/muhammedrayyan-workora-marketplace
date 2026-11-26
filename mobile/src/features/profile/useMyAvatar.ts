import { useQuery } from "@tanstack/react-query";

import { loadMyAvatarUrl } from "@/api/profile";
import { queryKeys } from "@/api/queryKeys";

/**
 * The signed-in member's photo URL for headers, Home and More (QA N-8).
 * Signed URLs last an hour; refetch well before that.
 */
export function useMyAvatar(userId: string | null | undefined): string | null {
  const query = useQuery({
    queryKey: queryKeys.myAvatar(userId ?? ""),
    queryFn: () => loadMyAvatarUrl(userId ?? ""),
    enabled: Boolean(userId),
    staleTime: 30 * 60_000,
    refetchInterval: 45 * 60_000,
  });
  return query.data ?? null;
}
