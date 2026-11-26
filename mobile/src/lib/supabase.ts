import "react-native-url-polyfill/auto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppState, type AppStateStatus } from "react-native";

import { env, isConfigured } from "@/config/env";

import { secureSessionStorage } from "./secureStorage";

// One client for the whole app, talking to the same project, RPCs, tables,
// RLS policies, storage and realtime as the website. Never add a service-role
// key here: everything the app does runs as the signed-in member.
export const supabase: SupabaseClient = createClient(
  env.supabaseUrl || "http://127.0.0.1:54321",
  env.supabasePublishableKey || "missing-publishable-key",
  {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Native apps have no URL callback to parse; codes are typed in.
      detectSessionInUrl: false,
    },
  },
);

export { isConfigured };

// Refresh tokens only while the app is in the foreground (Supabase's guidance
// for React Native): a background app must not keep timers running.
function onAppStateChange(state: AppStateStatus) {
  if (state === "active") supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
}

let appStateBound = false;
export function bindAuthRefreshToAppState() {
  if (appStateBound) return () => undefined;
  appStateBound = true;
  if (AppState.currentState === "active") supabase.auth.startAutoRefresh();
  const subscription = AppState.addEventListener("change", onAppStateChange);
  return () => {
    appStateBound = false;
    subscription.remove();
    supabase.auth.stopAutoRefresh();
  };
}

let channelCounter = 0;
/**
 * A realtime topic unique to this subscription. supabase.channel(name) returns
 * the existing channel when the topic is already open, and adding listeners to
 * a subscribed channel throws — so two mounted copies of a screen (e.g. the
 * same conversation opened twice) must never share a name.
 */
export function uniqueChannelName(base: string): string {
  channelCounter += 1;
  return `${base}-${channelCounter}`;
}
