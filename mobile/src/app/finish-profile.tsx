import { useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/api/queryKeys";
import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { ProfileWizard } from "@/features/profile/ProfileWizard";
import { openWebsite } from "@/lib/website";
import { Button, Screen } from "@/ui";

/**
 * Native onboarding (web: /app/onboarding — features/profile/experience.js).
 * Freelancers have 5 steps, clients 4; progress is saved after every step
 * (set_onboarding_step) and the last step submits the profile for approval
 * (finalize_profile_onboarding). Once profiles.onboarding_completed is true
 * the gate moves the member into their workspace.
 */
export default function FinishProfile() {
  const { user, refreshProfile } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const queryClient = useQueryClient();
  const userId = user?.id ?? "";

  async function submitted() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.profileDomain(userId) });
    await refreshProfile();
  }

  return (
    <Screen scroll={false} padded={false} keyboard edges={["top", "left", "right"]}>
      <ProfileWizard
        userId={userId}
        mode="onboarding"
        onSubmitted={submitted}
        footer={
          <>
            <Button title="Help Centre" variant="ghost" icon="help" onPress={() => void openWebsite("/help")} />
            <Button title="Sign out" variant="ghost" loading={signingOut} onPress={() => void signOut()} />
          </>
        }
      />
    </Screen>
  );
}
