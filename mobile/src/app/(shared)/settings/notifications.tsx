import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";

import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import { ALWAYS_SENT_NOTICE, loadNotificationPreferences, notificationFields, saveNotificationPreferences } from "@/api/settings";
import { useAuth } from "@/features/auth/AuthProvider";
import { Panel, StatusNote, ToggleRow } from "@/features/settings/components";
import { PushStatusSection } from "@/features/settings/PushStatusSection";
import { useSeededForm } from "@/features/settings/useSeededForm";
import { Button, ErrorState, LoadingState, Screen, Text, useToast } from "@/ui";
import { usePullRefresh } from "@/lib/usePullRefresh";

/** Email choices (notification_preferences) + this device's push status (web: notificationPage). */
export default function NotificationSettings() {
  const { user, profile } = useAuth();
  const userId = user?.id ?? "";
  const role = profile?.role ?? "freelancer";
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = queryKeys.notificationPreferences(userId);
  const query = useQuery({ queryKey: key, queryFn: () => loadNotificationPreferences(userId), enabled: Boolean(userId) });
  const { form, update } = useSeededForm(query.data, (data) => ({ ...data }));
  const [status, setStatus] = useState<{ message: string; tone: "info" | "success" | "error" } | null>(null);
  const fields = notificationFields(role);

  const save = useMutation({
    mutationFn: () => saveNotificationPreferences(userId, role, form ?? {}),
    onMutate: () => setStatus({ message: "Saving your email choices…", tone: "info" }),
    onSuccess: () => {
      setStatus({ message: "Notification settings saved.", tone: "success" });
      toast.show("Notification settings saved.");
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (cause) => setStatus({ message: errorMessage(cause, "Notification settings could not be saved."), tone: "error" }),
  });

  const pull = usePullRefresh(query.refetch);
  return (
    <Screen edges={["left", "right", "bottom"]} refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title: "Notification settings" }} />
      <PushStatusSection userId={userId} />
      {query.isError && !query.data ? (
        <ErrorState message={errorMessage(query.error, "Notification preferences could not be loaded.")} onRetry={() => void query.refetch()} />
      ) : !form ? (
        <LoadingState label="Loading notification preferences…" />
      ) : (
        <>
          {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
          <Panel kicker="Communication preferences" title="Emails" padded={false}>
            {fields.map((field) => (
              <ToggleRow
                key={field.name}
                title={field.title}
                description={field.description}
                value={Boolean(form[field.name])}
                onChange={(value) => update({ [field.name]: value })}
              />
            ))}
          </Panel>
          <Text variant="small" tone="muted">
            {ALWAYS_SENT_NOTICE}
          </Text>
          <Button title="Save notification settings" loadingTitle="Saving…" loading={save.isPending} onPress={() => save.mutate()} />
        </>
      )}
    </Screen>
  );
}
