import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Linking } from "react-native";

import { listMyPushDevices } from "@/api/push";
import { queryKeys } from "@/api/queryKeys";
import { pushStatusText, registerThisDevice, sendLocalTestNotification, usePushStatus } from "@/features/notifications/push";
import { Button, StatusChip, Text, useToast } from "@/ui";
import { formatRelative } from "@/utils/format";

import { Panel } from "./components";

/** "Push notifications on this phone" panel on the notification settings screen. */
export function PushStatusSection({ userId }: { userId: string }) {
  const toast = useToast();
  const status = usePushStatus();
  const [busy, setBusy] = useState(false);
  const devices = useQuery({
    queryKey: queryKeys.pushRegistration(userId),
    queryFn: () => listMyPushDevices(userId),
    enabled: Boolean(userId),
  });

  async function turnOn() {
    if (status.state === "denied") {
      await Linking.openSettings();
      return;
    }
    setBusy(true);
    await registerThisDevice({ prompt: true });
    setBusy(false);
    void devices.refetch();
  }

  async function sendTest() {
    const shown = await sendLocalTestNotification();
    if (shown) toast.show("Test notification sent");
    else toast.show("Allow notifications for GoWorkora in your phone settings, then try again.", "error");
  }

  const active = (devices.data ?? []).filter((device) => !device.disabled_at);
  const registered = status.state === "registered";
  return (
    <Panel kicker="This phone" title="Push notifications">
      <StatusChip
        label={registered ? "On for this phone" : status.state === "denied" ? "Turned off in phone settings" : "Not on for this phone"}
        tone={registered ? "success" : "warning"}
      />
      <Text variant="small" tone="secondary">
        {pushStatusText(status)}
      </Text>
      <Text variant="small" tone="muted">
        {active.length
          ? `${active.length} phone${active.length === 1 ? "" : "s"} registered on this account${active[0] ? ` · last seen ${formatRelative(active[0].last_seen_at)}` : ""}.`
          : devices.isError
            ? "Registered phones could not be loaded."
            : "No phone is registered for notifications on this account yet."}
      </Text>
      {!registered ? (
        <Button
          title={status.state === "denied" ? "Open phone settings" : "Turn on notifications"}
          variant="outline"
          size="sm"
          fullWidth={false}
          loading={busy || status.state === "working"}
          onPress={() => void turnOn()}
        />
      ) : null}
      <Button title="Send a test notification" variant="ghost" size="sm" icon="notifications" fullWidth={false} onPress={() => void sendTest()} />
    </Panel>
  );
}
