import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/api/queryKeys";
import { listSupportRequests } from "@/api/support";
import { useAuth } from "@/features/auth/AuthProvider";

/** my_support_requests for the signed-in member. Invalidated by member-live on support_request_* notifications. */
export function useSupportRequests() {
  const { user } = useAuth();
  const userId = user?.id ?? "";
  // Signed attachment links last 10 minutes; refresh well before they expire.
  return useQuery({
    queryKey: queryKeys.supportRequests(userId),
    queryFn: listSupportRequests,
    enabled: Boolean(userId),
    staleTime: 30_000,
    refetchInterval: 8 * 60_000,
  });
}
