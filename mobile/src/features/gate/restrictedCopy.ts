// Copy for the restricted screen, ported from restrictedAccountCopy in
// public/goworkora/pages/account-pages.js plus the access-denied wording in
// main.js, so members read the same explanation on the app and the website.

import type { RestrictedReason } from "./gate";

export type RestrictedCopy = { title: string; status: string; body: string };

export function restrictedAccountCopy(reason: RestrictedReason, lockEndsAt: string | null = null, locale = "en"): RestrictedCopy {
  if (reason === "deactivated") {
    return {
      title: "Your account is deactivated.",
      status: "Deactivated",
      body: "You asked us to close this account, so marketplace actions are switched off. Contact GoWorkora support if you want to use it again.",
    };
  }
  if (reason === "locked") {
    const until = lockEndsAt ? new Date(lockEndsAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "";
    return {
      title: "Your account is temporarily locked.",
      status: until ? `Locked until ${until}` : "Locked",
      body: "GoWorkora has paused access to this account while we look into it. You were notified by email. Contact GoWorkora support if you have questions.",
    };
  }
  if (reason === "suspended") {
    return {
      title: "Your account is currently restricted.",
      status: "Suspended",
      body: "Marketplace actions are unavailable while this status is active. Existing contract obligations may still require support-assisted resolution. Internal moderation evidence is not displayed here.",
    };
  }
  if (reason === "profile_recovery") {
    return {
      title: "Your account needs attention.",
      status: "Profile recovery required",
      body: "Your authenticated account needs profile recovery before protected areas can open. Contact GoWorkora support.",
    };
  }
  return {
    title: "Your account isn’t active yet.",
    status: "Pending verification",
    body: "Your verified active profile is required before protected areas can open. Contact GoWorkora support if this persists.",
  };
}
