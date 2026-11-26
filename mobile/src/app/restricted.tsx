import { View } from "react-native";

import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { restrictedAccountCopy } from "@/features/gate/restrictedCopy";
import { openWebsite } from "@/lib/website";
import { Button, Card, Icon, Screen, StatusChip, Text } from "@/ui";

/** Restricted / not-active account (web: /app/restricted and /app/access-denied). */
export default function Restricted() {
  const { gate, profile, refreshProfile } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const reason = gate.screen === "restricted" ? gate.reason : "not_active";
  const copy = restrictedAccountCopy(reason, profile?.lock_ends_at ?? null);
  return (
    <Screen onRefresh={() => void refreshProfile()} contentStyle={{ justifyContent: "center" }}>
      <Icon name="lock" size={32} />
      <Text variant="display" accessibilityRole="header">
        {copy.title}
      </Text>
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Text tone="secondary">Account status:</Text>
          <StatusChip label={copy.status} tone={reason === "not_active" ? "warning" : "danger"} />
        </View>
        <Text tone="secondary">{copy.body}</Text>
      </Card>
      <Button title="Contact support" icon="external" variant="outline" onPress={() => void openWebsite("/app/support")} />
      <Button title="Check again" variant="ghost" icon="refresh" onPress={() => void refreshProfile()} />
      <Button title="Sign out" variant="ghost" loading={signingOut} onPress={() => void signOut()} />
    </Screen>
  );
}
