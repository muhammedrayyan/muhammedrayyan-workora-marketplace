import { useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";

import { queryKeys } from "@/api/queryKeys";
import { useAuth } from "@/features/auth/AuthProvider";
import { ProfileWizard } from "@/features/profile/ProfileWizard";
import { SUPPORT_ROUTE } from "@/features/profile/review";
import { Screen } from "@/ui";

/** Edit your own profile (web: /app/profile/edit), including resubmitting after changes were requested. */
export default function EditProfile() {
  const { user, profile, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const userId = user?.id ?? "";
  const home = profile?.role === "client" ? "/client" : "/freelancer";

  const leave = () => (router.canGoBack() ? router.back() : router.replace(home));

  async function refreshAll() {
    await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.profileDomain(userId) }), refreshProfile()]);
  }

  return (
    <Screen scroll={false} padded={false} keyboard edges={["left", "right"]}>
      <Stack.Screen options={{ title: "Edit profile" }} />
      <ProfileWizard
        userId={userId}
        mode="edit"
        onSubmitted={async () => {
          await refreshAll();
          router.replace(home);
        }}
        onSaved={() => {
          void refreshAll();
          leave();
        }}
        onNavigateSupport={() => router.push(SUPPORT_ROUTE as never)}
      />
    </Screen>
  );
}
