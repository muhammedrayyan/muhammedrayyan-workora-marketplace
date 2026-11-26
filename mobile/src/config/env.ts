import { Platform } from "react-native";

// EXPO_PUBLIC_* values are inlined into the bundle at build time by Expo
// (from .env.development during `expo start`, from .env.production or EAS
// environment variables for release builds). They must be referenced
// literally (process.env.EXPO_PUBLIC_X) for the inlining to work.

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);
export const ANDROID_EMULATOR_HOST = "10.0.2.2";

/**
 * The Android emulator reaches the host machine at 10.0.2.2, not 127.0.0.1.
 * Rewrite loopback URLs in development only; release builds never point at
 * a loopback address.
 */
export function resolveDevHostUrl(
  value: string | undefined | null,
  { platform, isDev }: { platform: string; isDev: boolean },
): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (!isDev || platform !== "android") return raw.replace(/\/+$/, "");
  try {
    const url = new URL(raw);
    if (LOOPBACK_HOSTS.has(url.hostname)) url.hostname = ANDROID_EMULATOR_HOST;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return raw;
  }
}

const isDev = typeof __DEV__ !== "undefined" ? __DEV__ : false;
const context = { platform: Platform.OS, isDev };

export const env = {
  supabaseUrl: resolveDevHostUrl(process.env.EXPO_PUBLIC_SUPABASE_URL, context),
  supabasePublishableKey: String(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "").trim(),
  websiteUrl: resolveDevHostUrl(process.env.EXPO_PUBLIC_WEBSITE_URL || "https://www.goworkora.com", context),
};

/** False when a build was made without Supabase settings; the app shows a notice instead of crashing. */
export const isConfigured = Boolean(env.supabaseUrl && env.supabasePublishableKey);
