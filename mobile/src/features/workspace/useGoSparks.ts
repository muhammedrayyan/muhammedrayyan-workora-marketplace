import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { getGoSparkWallet } from "@/api/gosparks";
import { queryKeys } from "@/api/queryKeys";

/** Freelancer GoSparks balance for the header chip (web: refreshGosparksBalance, 20 s freshness). */
export function useGoSparks(userId: string | null, enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.goSparkWallet(userId ?? ""),
    queryFn: getGoSparkWallet,
    enabled: Boolean(userId) && enabled,
    staleTime: 20_000,
  });
  return { balance: query.data ? query.data.balance : null, isError: query.isError };
}

/** Spending or buying GoSparks elsewhere asks for a fresh balance (web: goworkora:gosparks-changed). */
export function useInvalidateGoSparks(userId: string | null) {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries({ queryKey: queryKeys.goSparkWallet(userId ?? "") }), [queryClient, userId]);
}
