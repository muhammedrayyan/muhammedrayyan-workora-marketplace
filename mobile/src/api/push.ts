// Phone push registration — supabase/migrations/20261127100000_mobile_push_tokens.sql.
// The website's equivalent is the push_subscriptions upsert in
// features/messaging/experience.js (browser push); phones register an Expo
// push token through an RPC instead so the database validates it.

import { supabase } from "@/lib/supabase";

import { unwrap } from "./errors";

export type PushPlatform = "ios" | "android";

/** mobile_push_tokens row (owner-only select). */
export type MobilePushDevice = {
  id: string;
  expo_push_token: string;
  platform: PushPlatform;
  device_name: string;
  app_version: string;
  last_seen_at: string;
  disabled_at: string | null;
};

const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/;

/** Same format check as the database (register_mobile_push_token). */
export function isExpoPushToken(value: unknown): value is string {
  return typeof value === "string" && EXPO_TOKEN.test(value.trim());
}

/** register_mobile_push_token(p_token, p_platform, p_device_name, p_app_version) */
export async function registerMobilePushToken(input: {
  token: string;
  platform: PushPlatform;
  deviceName?: string | null;
  appVersion?: string | null;
}): Promise<string> {
  return unwrap(
    await supabase.rpc("register_mobile_push_token", {
      p_token: input.token,
      p_platform: input.platform,
      p_device_name: String(input.deviceName || "").slice(0, 120),
      p_app_version: String(input.appVersion || "").slice(0, 40),
    }),
    "Notifications could not be turned on for this phone. Try again.",
  ) as string;
}

/** unregister_mobile_push_token(p_token) — true when this account owned the token. */
export async function unregisterMobilePushToken(token: string): Promise<boolean> {
  return Boolean(
    unwrap(await supabase.rpc("unregister_mobile_push_token", { p_token: token }), "Notifications could not be turned off for this phone."),
  );
}

/** The member's registered phones (settings: "Phones that get notifications"). */
export async function listMyPushDevices(userId: string): Promise<MobilePushDevice[]> {
  const data = unwrap(
    await supabase
      .from("mobile_push_tokens")
      .select("id, expo_push_token, platform, device_name, app_version, last_seen_at, disabled_at")
      .eq("user_id", userId)
      .order("last_seen_at", { ascending: false }),
  );
  return (data ?? []) as MobilePushDevice[];
}
