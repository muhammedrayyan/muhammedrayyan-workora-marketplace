import { useCallback, useState } from "react";

/**
 * Pull-to-refresh state that only spins while the member pulled. Using a
 * query's isRefetching would also spin for background refreshes (app focus,
 * realtime invalidation, member live updates), leaving a spinner on screen.
 */
export function usePullRefresh(refresh: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  }, [refresh]);
  return { refreshing, onRefresh };
}
