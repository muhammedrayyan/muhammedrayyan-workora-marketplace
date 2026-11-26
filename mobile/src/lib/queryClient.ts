import { focusManager, QueryClient } from "@tanstack/react-query";
import { AppState, Platform, type AppStateStatus } from "react-native";

import { ApiError } from "@/api/errors";

const NO_RETRY = /permission|42501|row-level security|not authorized|PGRST301|JWT/i;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true, // "window focus" = app returns to the foreground (see below)
      refetchOnReconnect: true,
      retry: (failureCount, error) => {
        const text = error instanceof ApiError ? `${error.code ?? ""} ${String((error.original as { message?: string })?.message ?? "")}` : String(error);
        if (NO_RETRY.test(text)) return false;
        return failureCount < 2;
      },
    },
    mutations: { retry: false },
  },
});

/** React Query's "refetch on focus" for native: foregrounding the app counts as focus. */
export function bindQueryFocusToAppState() {
  const onChange = (status: AppStateStatus) => {
    if (Platform.OS !== "web") focusManager.setFocused(status === "active");
  };
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}
