import { useQuery } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";

import { errorMessage } from "@/api/errors";
import { loadProfileWizard } from "@/api/profile";
import { queryKeys } from "@/api/queryKeys";
import { useAuth } from "@/features/auth/AuthProvider";
import { ProfileOverview } from "@/features/profile/ProfileOverview";
import { PROFILE_EDIT_ROUTE } from "@/features/profile/review";
import { ErrorState, LoadingState, Screen } from "@/ui";
import { usePullRefresh } from "@/lib/usePullRefresh";

/** Your own profile (web: /app/profile). Refreshes live when a review decision arrives. */
export default function MyProfile() {
  const { user, profile, refreshProfile } = useAuth();
  const router = useRouter();
  const userId = user?.id ?? "";
  const query = useQuery({ queryKey: queryKeys.ownProfile(userId), queryFn: () => loadProfileWizard(userId), enabled: Boolean(userId) });

  const pull = usePullRefresh(() => Promise.all([query.refetch(), refreshProfile()]));
  return (
    <Screen
      edges={["left", "right", "bottom"]}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
    >
      <Stack.Screen options={{ title: "Profile" }} />
      {query.data ? (
        <ProfileOverview state={query.data} account={profile} onEdit={() => router.push(PROFILE_EDIT_ROUTE as never)} />
      ) : query.isError ? (
        <ErrorState title="Profile unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : (
        <LoadingState label="Loading your profile" />
      )}
    </Screen>
  );
}
