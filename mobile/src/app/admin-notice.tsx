import { useAuth } from "@/features/auth/AuthProvider";
import { useSignOut } from "@/features/auth/useSignOut";
import { openWebsite } from "@/lib/website";
import { Button, Card, Screen, Text, Wordmark } from "@/ui";

/** Administrators keep using the website; the apps are for freelancers and clients. */
export default function AdminNotice() {
  const { profile } = useAuth();
  const { signOut, signingOut } = useSignOut();
  return (
    <Screen contentStyle={{ justifyContent: "center" }}>
      <Wordmark width={150} />
      <Text variant="kicker" tone="accent">
        Administrator account
      </Text>
      <Text variant="display" accessibilityRole="header">
        Use the GoWorkora website for the Control Centre
      </Text>
      <Card>
        <Text tone="secondary">
          Hi{profile?.full_name ? ` ${profile.full_name}` : ""}. The GoWorkora app is built for freelancers and clients. Approvals, disputes,
          payments and every other Control Centre tool stay on the website, where your authenticator check protects them.
        </Text>
      </Card>
      <Button title="Open the Control Centre" icon="external" onPress={() => void openWebsite("/app/admin")} />
      <Button title="Sign out" variant="ghost" loading={signingOut} onPress={() => void signOut()} />
    </Screen>
  );
}
