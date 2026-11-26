import { View } from "react-native";

import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { openWebsite } from "@/lib/website";
import { Button, Card, Screen, Text } from "@/ui";

/**
 * Onboarding is not complete yet. Placeholder until the native onboarding
 * phase: it sends the member to the website's onboarding and lets them come
 * back and re-check (profiles.onboarding_completed is the source of truth).
 */
export default function FinishProfile() {
  const { gate, profile, refreshProfile } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const role = gate.screen === "finish_profile" ? gate.role : profile?.role === "client" ? "client" : "freelancer";
  const steps =
    role === "client"
      ? "Tell us about your company and what you hire for. It takes about 4 minutes."
      : "Add your title, skills, rate and a short bio. It takes about 8 minutes.";
  return (
    <Screen onRefresh={() => void refreshProfile()} contentStyle={{ justifyContent: "center" }}>
      <Text variant="kicker" tone="accent">
        {role === "client" ? "Client account" : "Freelancer account"}
      </Text>
      <Text variant="display" accessibilityRole="header">
        Finish your profile
      </Text>
      <Text tone="secondary">{steps} Your progress is saved after every step, so you can finish later.</Text>
      <Card>
        <Text variant="bodyStrong">Profile setup is on the website for now</Text>
        <Text tone="secondary">
          Open GoWorkora in the browser, sign in with the same email and finish the steps. Then come back here and tap “I’ve finished”.
        </Text>
      </Card>
      <View style={{ gap: 10 }}>
        <Button title="Continue on the website" icon="external" onPress={() => void openWebsite("/app/onboarding")} />
        <Button title="I’ve finished — check again" variant="outline" icon="refresh" onPress={() => void refreshProfile()} />
        <Button title="Sign out" variant="ghost" loading={signingOut} onPress={() => void signOut()} />
      </View>
    </Screen>
  );
}
