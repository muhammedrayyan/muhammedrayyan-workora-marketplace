import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";

import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import {
  LOCATION_VISIBILITY_OPTIONS,
  PRIVACY_VISIBILITY_OPTIONS,
  loadPrivacySettings,
  privacyMarketplaceCopy,
  publishedLocationLabel,
  savePrivacySettings,
} from "@/api/settings";
import { useAuth } from "@/features/auth/AuthProvider";
import { ChoiceField, DetailRows, Panel, StatusNote } from "@/features/settings/components";
import { useSeededForm } from "@/features/settings/useSeededForm";
import { openWebsite } from "@/lib/website";
import { Button, ErrorState, LoadingState, Screen, Text, useToast } from "@/ui";
import { usePullRefresh } from "@/lib/usePullRefresh";

/** Profile discovery and location detail (web: privacySettingsPage). */
export default function PrivacySettings() {
  const { user, profile } = useAuth();
  const userId = user?.id ?? "";
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = queryKeys.privacy(userId);
  const query = useQuery({ queryKey: key, queryFn: () => loadPrivacySettings(userId), enabled: Boolean(userId) });
  const { form, update } = useSeededForm(query.data, (data) => ({
    profileVisibility: String(data.profile_visibility || "private"),
    locationVisibility: String(data.location_visibility || "hidden"),
  }));
  const [status, setStatus] = useState<{ message: string; tone: "info" | "success" | "error" } | null>(null);

  const save = useMutation({
    mutationFn: () => savePrivacySettings(userId, form ?? { profileVisibility: "private", locationVisibility: "hidden" }),
    onMutate: () => setStatus({ message: "Saving privacy settings…", tone: "info" }),
    onSuccess: () => {
      setStatus({ message: "Privacy settings saved.", tone: "success" });
      toast.show("Privacy settings saved.");
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings(userId) });
    },
    onError: (cause) => setStatus({ message: errorMessage(cause, "Privacy settings could not be saved."), tone: "error" }),
  });

  const pull = usePullRefresh(query.refetch);
  if (query.isError && !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: "Privacy settings" }} />
        <ErrorState message={errorMessage(query.error, "Your privacy controls could not be loaded.")} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }
  if (!form || !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: "Privacy settings" }} />
        <LoadingState label="Loading privacy controls…" />
      </Screen>
    );
  }
  return (
    <Screen edges={["left", "right", "bottom"]} refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title: "Privacy settings" }} />
      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      <Panel kicker="Marketplace visibility" title="Profile discovery">
        <Text tone="secondary">{privacyMarketplaceCopy(profile?.role ?? "freelancer")}</Text>
        <ChoiceField
          label="Profile visibility"
          value={form.profileVisibility}
          choices={PRIVACY_VISIBILITY_OPTIONS}
          onChange={(profileVisibility) => update({ profileVisibility })}
        />
        <ChoiceField
          label="Location detail"
          value={form.locationVisibility}
          choices={LOCATION_VISIBILITY_OPTIONS}
          onChange={(locationVisibility) => update({ locationVisibility })}
        />
        <Text variant="small" tone="muted">
          Email, phone, exact address, authentication details, payment information, private proposals, messages and client notes are never added to the
          public profile.
        </Text>
        <Button title="Save privacy settings" loadingTitle="Saving…" loading={save.isPending} onPress={() => save.mutate()} />
      </Panel>
      <Panel title="Privacy acknowledgement">
        <DetailRows
          rows={[
            ["Privacy policy", query.data.privacy_accepted_at ? "Acknowledged" : "Required during onboarding"],
            ["Published location", publishedLocationLabel(query.data)],
          ]}
        />
        <Button title="Read the GoWorkora Privacy Policy" variant="ghost" icon="external" fullWidth={false} onPress={() => void openWebsite("/privacy")} />
      </Panel>
    </Screen>
  );
}
