// Account settings, notification preferences, privacy and account requests —
// the same tables, columns and RPCs as the website's settings pages
// (public/goworkora/pages/account-pages.js). RLS and the RPCs enforce every
// rule; these functions only send what the web sends and explain errors.

import { supabase } from "@/lib/supabase";

import { ACCOUNT_RESTRICTED_MESSAGE, ApiError, isAccountRestrictionError, profileApprovalErrorMessage } from "./errors";

// ---------------------------------------------------------------------------
// Errors (web: friendlyError in account-pages.js). Order: approval ->
// restriction -> domain (recent authentication, active contract) ->
// permission -> network -> fallback. Wording copied from the web.

function rawMessage(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && "message" in error) return String((error as { message?: unknown }).message ?? "");
  return String(error);
}

export function accountSettingsError(error: unknown, fallback: string): string {
  const approvalMessage = profileApprovalErrorMessage(error);
  if (approvalMessage) return approvalMessage;
  const raw = rawMessage(error);
  if (isAccountRestrictionError(raw)) return ACCOUNT_RESTRICTED_MESSAGE;
  const message = raw.toLowerCase();
  if (message.includes("recent authentication")) return "Confirm it’s you to submit this request.";
  if (message.includes("active contract")) return "Active contract obligations must be resolved before this request can be completed.";
  if (message.includes("row-level security") || message.includes("permission")) return "Your account is not permitted to perform that action.";
  if (message.includes("network") || message.includes("fetch")) return "Check your connection and try again.";
  return fallback;
}

/** ApiError carrying the account-settings wording (used by settings + support). */
export function settingsApiError(cause: unknown, fallback: string): ApiError {
  const error = new ApiError(cause, fallback);
  error.message = accountSettingsError(cause, fallback);
  return error;
}

// ---------------------------------------------------------------------------
// Labels (web: ACCOUNT_STATUS_LABELS, VISIBILITY options)

export const ACCOUNT_STATUS_LABELS: Record<string, string> = {
  pending: "Pending verification",
  active: "Active",
  suspended: "Suspended",
  deactivated: "Deactivated",
};

export type ProfileVisibility = "public" | "marketplace" | "private";
export type LocationVisibility = "country" | "region" | "hidden";

/** Account settings select (Display name form). */
export const ACCOUNT_VISIBILITY_OPTIONS: { value: ProfileVisibility; label: string }[] = [
  { value: "public", label: "Public" },
  { value: "marketplace", label: "Marketplace members" },
  { value: "private", label: "Private" },
];

/** Privacy settings select. */
export const PRIVACY_VISIBILITY_OPTIONS: { value: ProfileVisibility; label: string }[] = [
  { value: "public", label: "Public and marketplace" },
  { value: "marketplace", label: "GoWorkora marketplace" },
  { value: "private", label: "Private" },
];

export const LOCATION_VISIBILITY_OPTIONS: { value: LocationVisibility; label: string }[] = [
  { value: "country", label: "Show country" },
  { value: "region", label: "Show region only" },
  { value: "hidden", label: "Hide location" },
];

export function privacyMarketplaceCopy(role: string): string {
  return role === "freelancer"
    ? "Marketplace visibility allows eligible clients to discover your completed professional profile."
    : role === "client"
      ? "Marketplace visibility controls the public-facing account summary; private tasks, proposals and company notes remain protected."
      : "Administrator account details are not published as marketplace profiles.";
}

// ---------------------------------------------------------------------------
// Account settings (profiles)

export type AccountSettings = {
  display_name: string | null;
  full_name: string | null;
  timezone: string | null;
  country_code: string | null;
  profile_visibility: ProfileVisibility | string | null;
  account_status: string | null;
};

export async function loadAccountSettings(userId: string): Promise<AccountSettings> {
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name, full_name, timezone, country_code, profile_visibility, account_status")
    .eq("id", userId)
    .single();
  if (error || !data) throw settingsApiError(error, "Your account details could not be loaded.");
  return data as AccountSettings;
}

export type AccountSettingsInput = { displayName: string; timezone: string; countryCode: string; profileVisibility: string };

/** Same check as the web form (minlength 2, timezone must be a real IANA zone). Returns an error or "". */
export function validateAccountSettings(input: AccountSettingsInput): string {
  if (input.displayName.trim().length < 2) return "Enter a display name of at least 2 characters.";
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timezone.trim() || "UTC" });
  } catch {
    return "Choose a timezone from the list.";
  }
  return "";
}

export async function saveAccountSettings(userId: string, input: AccountSettingsInput): Promise<void> {
  const name = input.displayName.trim();
  const { error } = await supabase
    .from("profiles")
    .update({
      display_name: name,
      full_name: name,
      timezone: input.timezone.trim() || "UTC",
      country_code: input.countryCode.trim().toUpperCase() || null,
      profile_visibility: input.profileVisibility || "marketplace",
    })
    .eq("id", userId);
  if (error) throw settingsApiError(error, "Your account settings could not be saved.");
}

// ---------------------------------------------------------------------------
// Notification preferences (notification_preferences)

export const DEFAULT_NOTIFICATION_PREFERENCES = {
  email_enabled: true,
  email_new_jobs: false,
  email_invitations: true,
  email_proposals: true,
  email_messages: true,
  email_contracts: true,
  email_milestones: true,
  email_payments: true,
  email_reviews: true,
  email_disputes: true,
  email_product_announcements: false,
  email_managed_services: true,
};

export type NotificationPreferenceKey = keyof typeof DEFAULT_NOTIFICATION_PREFERENCES;
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;
export type NotificationField = { name: NotificationPreferenceKey; title: string; description: string };

/** The choices the web shows, in the same order and wording, for a role. */
export function notificationFields(role: string): NotificationField[] {
  const fields: NotificationField[] = [
    { name: "email_new_jobs", title: "New tasks", description: "Tasks that match your skills and categories" },
    {
      name: "email_proposals",
      title: "Proposals",
      description: role === "client" ? "New proposals on your tasks and changes to them" : "When a client views, shortlists or responds to your proposal",
    },
    {
      name: "email_invitations",
      title: "Invitations",
      description: role === "client" ? "When a freelancer responds to your invitation" : "When a client invites you to apply",
    },
    { name: "email_messages", title: "Messages", description: "New messages, grouped so you are not emailed for every one" },
    { name: "email_contracts", title: "Contracts", description: "Offers, new contracts, pauses and completion" },
    { name: "email_milestones", title: "Milestones", description: "Funding, submitted work, revisions and approvals" },
    { name: "email_reviews", title: "Reviews", description: "Reminders to review a completed contract" },
    { name: "email_product_announcements", title: "Product news", description: "Occasional updates about new GoWorkora features" },
  ];
  if (role === "client") fields.push({ name: "email_managed_services", title: "Managed services", description: "Updates about GoWorkora managed teams" });
  return fields;
}

export const ALWAYS_SENT_NOTICE = "Emails about your account security, payments and disputes are always sent.";

export async function loadNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const { data, error } = await supabase.from("notification_preferences").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw settingsApiError(error, "Notification preferences could not be loaded.");
  const merged = { ...DEFAULT_NOTIFICATION_PREFERENCES } as NotificationPreferences;
  const row = (data ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(merged) as NotificationPreferenceKey[]) {
    if (typeof row[key] === "boolean") merged[key] = row[key] as boolean;
  }
  return merged;
}

/** Web parity: only the shown fields are written, plus email_enabled: true. */
export function notificationPreferencesPayload(userId: string, role: string, values: Partial<NotificationPreferences>) {
  const payload: Record<string, unknown> = { user_id: userId, email_enabled: true };
  for (const field of notificationFields(role)) payload[field.name] = Boolean(values[field.name]);
  return payload;
}

export async function saveNotificationPreferences(userId: string, role: string, values: Partial<NotificationPreferences>): Promise<void> {
  const { error } = await supabase
    .from("notification_preferences")
    .upsert(notificationPreferencesPayload(userId, role, values), { onConflict: "user_id" });
  if (error) throw settingsApiError(error, "Notification settings could not be saved.");
}

/**
 * notification_preferences.push_enabled (app only; migration 20261127100000):
 * false stops phone push for every phone on the account. Browser push and
 * emails are unaffected. Missing column (older database) reads as on.
 */
export async function loadPushEnabled(userId: string): Promise<boolean> {
  const { data, error } = await supabase.from("notification_preferences").select("push_enabled").eq("user_id", userId).maybeSingle();
  if (error) return true;
  return (data as { push_enabled?: boolean } | null)?.push_enabled !== false;
}

export async function savePushEnabled(userId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase.from("notification_preferences").upsert({ user_id: userId, push_enabled: enabled }, { onConflict: "user_id" });
  if (error) throw settingsApiError(error, "Notification settings could not be saved.");
}

// ---------------------------------------------------------------------------
// Privacy (profiles)

export type PrivacySettings = {
  profile_visibility: ProfileVisibility | string | null;
  location_visibility: LocationVisibility | string | null;
  country_code: string | null;
  region: string | null;
  privacy_accepted_at: string | null;
};

export async function loadPrivacySettings(userId: string): Promise<PrivacySettings> {
  const { data, error } = await supabase
    .from("profiles")
    .select("profile_visibility,location_visibility,country_code,region,privacy_accepted_at")
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) throw settingsApiError(error, "Your privacy controls could not be loaded.");
  return data as PrivacySettings;
}

export async function savePrivacySettings(userId: string, input: { profileVisibility: string; locationVisibility: string }): Promise<void> {
  const { error } = await supabase
    .from("profiles")
    .update({
      profile_visibility: input.profileVisibility || "private",
      location_visibility: input.locationVisibility || "hidden",
    })
    .eq("id", userId);
  if (error) throw settingsApiError(error, "Privacy settings could not be saved.");
}

/** Web: "Published location" row. */
export function publishedLocationLabel(settings: Pick<PrivacySettings, "location_visibility" | "region" | "country_code">): string {
  if (settings.location_visibility === "hidden") return "Hidden";
  return settings.location_visibility === "region" ? settings.region || "Region not set" : settings.country_code || "Country not set";
}

// ---------------------------------------------------------------------------
// Account requests (request_account_change) with in-place re-verification

export type AccountRequestType = "deactivation" | "deletion";
export type AccountRequestOutcome = { kind: "submitted"; message: string } | { kind: "needs_verification"; message: string };

export async function requestAccountChange(requestType: AccountRequestType, reason: string): Promise<AccountRequestOutcome> {
  const { error } = await supabase.rpc("request_account_change", { p_request_type: requestType, p_reason: reason.trim() });
  if (error && /recent authentication/i.test(String(error.message || ""))) {
    return { kind: "needs_verification", message: "Confirm it’s you to submit this request." };
  }
  if (error) throw settingsApiError(error, "The account request could not be submitted.");
  return { kind: "submitted", message: `Your ${requestType} request was submitted for review.` };
}

/** Re-verify with the account password (a fresh sign-in; the member stays signed in). */
export async function reverifyWithPassword(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw Object.assign(new ApiError(error), { message: "That password did not work. Try again, or use an emailed sign-in code." });
}

/** Emails a sign-in code for re-verification (existing accounts only). */
export async function sendSignInCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw settingsApiError(error, "The sign-in code could not be sent. Please wait a minute and try again.");
}

export async function reverifyWithCode(email: string, code: string): Promise<void> {
  const token = String(code || "").replace(/\D/g, "");
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) throw Object.assign(new ApiError(error), { message: "That code did not work. Check the latest email and try again." });
}

/** Ends every other session for this account (keeps this device signed in). */
export async function signOutOtherDevices(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) throw settingsApiError(error, "We couldn’t sign out your other devices. Please try again.");
}
