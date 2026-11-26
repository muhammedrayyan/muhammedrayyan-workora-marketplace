import { useMemberLive } from "@/features/live/useMemberLive";
import { usePushNotifications } from "@/features/notifications/usePushNotifications";

/**
 * Background services for a signed-in member whose workspace is open
 * (mounted by the root layout when the gate says "workspace"):
 *  - push: registers this device's Expo push token and opens the right screen
 *    when a notification is tapped;
 *  - live: refreshes profile / company / support / account / GoSparks data
 *    when a matching notification arrives (web: shared/member-live.js).
 * Renders nothing.
 */
export function MemberServices({ userId }: { userId: string }) {
  usePushNotifications(userId);
  useMemberLive(userId);
  return null;
}
