import { useRouter } from "expo-router";

import { EmptyState, Screen } from "@/ui";

export default function NotFound() {
  const router = useRouter();
  return (
    <Screen scroll={false} contentStyle={{ justifyContent: "center" }}>
      <EmptyState
        title="This page isn’t in the app yet"
        body="It may only be available on the GoWorkora website for now."
        actionTitle="Go to my dashboard"
        onAction={() => router.replace("/")}
      />
    </Screen>
  );
}
