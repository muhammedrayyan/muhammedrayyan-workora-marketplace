// Phone push notifications (expo-notifications).
//
// After sign-in the app asks for permission once, gets this phone's Expo push
// token and registers it with register_mobile_push_token(). New notification
// rows are then pushed by the notification-push-worker Edge Function through
// the Expo push service. Everything here fails quietly: without push
// credentials (FCM on Android, APNs on iOS), an EAS project id, or on a
// simulator, the app works exactly the same, the in-app list and badges still
// update in realtime, and the Notifications settings explain the status.

import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications/build/NotificationChannelManager.types";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { registerMobilePushToken, unregisterMobilePushToken, type PushPlatform } from "@/api/push";

export type PushStatus =
  | { state: "idle" }
  | { state: "working" }
  /** Simulator / emulator without push support, or web. */
  | { state: "unsupported"; message: string }
  | { state: "denied"; message: string }
  /** The build has no push credentials or project id yet. */
  | { state: "unavailable"; message: string }
  | { state: "registered"; token: string }
  | { state: "error"; message: string };

let status: PushStatus = { state: "idle" };
let registeredToken: string | null = null;
const listeners = new Set<() => void>();

function setStatus(next: PushStatus) {
  status = next;
  listeners.forEach((listener) => listener());
}

/** Current push status for this phone (settings screen). */
export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
    () => status,
  );
}

export function pushStatusText(value: PushStatus): string {
  switch (value.state) {
    case "registered":
      return "This phone gets GoWorkora notifications.";
    case "working":
      return "Turning on notifications…";
    case "idle":
      return "Notifications are not turned on for this phone yet.";
    default:
      return value.message;
  }
}

/** Shows notifications while the app is open, too (the list also updates in realtime). */
export function configureForegroundNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

async function ensureAndroidChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("default", {
    name: "GoWorkora updates",
    importance: AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 120, 200],
    lightColor: "#ffb000",
  });
}

export function easProjectId(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  const id = fromExtra || Constants.easConfig?.projectId || null;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

/**
 * Asks for permission (only prompts when `prompt` is true or the system has
 * not asked yet), gets the Expo push token and registers it for the
 * signed-in member. Never throws.
 */
export async function registerThisDevice({ prompt = true }: { prompt?: boolean } = {}): Promise<PushStatus> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    setStatus({ state: "unsupported", message: "Push notifications are only available in the iPhone and Android apps." });
    return status;
  }
  setStatus({ state: "working" });
  try {
    await ensureAndroidChannel();
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain && prompt) {
      permission = await Notifications.requestPermissionsAsync();
    }
    if (!permission.granted) {
      setStatus({ state: "denied", message: "Notifications are turned off for GoWorkora in your phone settings." });
      return status;
    }
    if (!Device.isDevice && Platform.OS === "ios") {
      setStatus({ state: "unsupported", message: "The iOS simulator cannot receive push notifications. Use a real iPhone." });
      return status;
    }
    const projectId = easProjectId();
    if (!projectId) {
      setStatus({ state: "unavailable", message: "Push notifications are not set up for this build yet. Notifications still appear in the app." });
      return status;
    }
    let token: string;
    try {
      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    } catch {
      // Typically: no FCM credentials (google-services.json) in this Android build.
      setStatus({ state: "unavailable", message: "Push notifications are not set up for this build yet. Notifications still appear in the app." });
      return status;
    }
    await registerMobilePushToken({
      token,
      platform: Platform.OS as PushPlatform,
      deviceName: Device.deviceName || Device.modelName || "",
      appVersion: Application.nativeApplicationVersion || "",
    });
    registeredToken = token;
    setStatus({ state: "registered", token });
  } catch (cause) {
    setStatus({ state: "error", message: cause instanceof Error && cause.message ? cause.message : "Notifications could not be turned on for this phone. Try again." });
  }
  return status;
}

/** Removes this phone's token from the account (sign out, "turn off on this phone"). Never throws. */
export async function unregisterThisDevice(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  setStatus({ state: "idle" });
  if (!token) return;
  try {
    await unregisterMobilePushToken(token);
  } catch {
    // Signing out must never fail because of this; the worker disables stale tokens.
  }
}

/** Shows a local notification right away (settings: "Send a test notification"). */
export async function sendLocalTestNotification(): Promise<boolean> {
  try {
    await ensureAndroidChannel();
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return false;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "GoWorkora test notification",
        body: "Notifications are working on this phone.",
        data: { action_url: "#notifications", type: "test" },
      },
      trigger: null,
    });
    return true;
  } catch {
    return false;
  }
}
