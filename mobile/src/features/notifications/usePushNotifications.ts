import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";

import { markNotificationRead } from "@/api/notifications";
import { useAuth } from "@/features/auth/AuthProvider";
import { announceUnreadChange } from "@/features/workspace/useUnreadCounts";
import { openWebsite } from "@/lib/website";

import { configureForegroundNotifications, registerThisDevice } from "./push";
import { notificationRoute, type NotificationRole } from "./route";

configureForegroundNotifications();

const handledResponses = new Set<string>();

/**
 * Mounted once by MemberServices while the workspace is open: registers this
 * phone for push and opens the right screen when a notification is tapped
 * (also when the tap launched the app).
 */
export function usePushNotifications(userId: string) {
  const router = useRouter();
  const { profile } = useAuth();
  const role: NotificationRole = profile?.role === "client" ? "client" : "freelancer";
  const roleRef = useRef<NotificationRole>(role);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  useEffect(() => {
    if (!userId) return;
    void registerThisDevice({ prompt: true });
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const key = response.notification.request.identifier;
      if (handledResponses.has(key)) return;
      handledResponses.add(key);
      const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
      const notificationId = typeof data.notification_id === "string" ? data.notification_id : null;
      if (notificationId) {
        void markNotificationRead(notificationId)
          .then(() => announceUnreadChange())
          .catch(() => undefined);
      }
      const target = notificationRoute({ action_url: data.action_url, notification_type: data.type, data }, roleRef.current);
      if (target.kind === "native") router.push(target.href as never, { withAnchor: true });
      else if (target.kind === "website") void openWebsite(target.path);
      else router.push("/notifications" as never);
    };
    open(Notifications.getLastNotificationResponse());
    Notifications.clearLastNotificationResponse();
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [router, userId]);
}
