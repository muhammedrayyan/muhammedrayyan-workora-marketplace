// Profile approval states, ported from public/goworkora/shared/profile-review.js.
// The database is the source of truth (profiles.profile_review_status); these
// helpers only explain it. Keep wording identical to the website.

import type { AccountProfile } from "@/api/types";

export const PROFILE_REVIEW_STATUSES = ["draft", "pending", "changes_requested", "approved", "rejected"] as const;
export type ReviewStatus = (typeof PROFILE_REVIEW_STATUSES)[number];

const REASON_LABELS: Record<string, string> = {
  photo: "Profile photo",
  bio: "Bio or summary",
  title: "Professional title",
  skills: "Skills",
  rate: "Hourly rate",
  portfolio: "Portfolio",
  work_history: "Work history",
  contact_details: "Contact details in profile",
  category_oversupplied: "Category has enough professionals right now",
  other: "Other",
  incomplete: "Profile is incomplete",
  misleading: "Information could not be confirmed",
  duplicate_account: "Duplicate account",
  prohibited_services: "Services are not allowed on GoWorkora",
};

const REASON_GUIDANCE: Record<string, string> = {
  photo: "Upload a clear, recent photo of your face.",
  bio: "Expand your bio so clients understand what you do and how you work.",
  title: "Use a short, specific professional title.",
  skills: "Choose skills that match the work you offer.",
  rate: "Review your hourly rate for your experience and category.",
  portfolio: "Add or improve portfolio projects: a clear title, a short description of your part and an image or link.",
  work_history: "Complete your work history with job titles, companies and dates.",
  contact_details: "Remove email addresses, phone numbers and links from your profile text.",
  category_oversupplied: "Consider a different main category or specialty.",
  other: "See the note from our team below.",
};

export function reviewReasonLabel(reason: string): string {
  return REASON_LABELS[reason] || String(reason || "").replaceAll("_", " ");
}

export function reviewReasonGuidance(reason: string): string {
  return REASON_GUIDANCE[reason] || "";
}

export type ReviewState = { status: ReviewStatus | "unknown"; locked: boolean; badge: string | null };

export function profileReviewState(profile: Pick<AccountProfile, "role" | "profile_review_status"> | null | undefined): ReviewState {
  if (!profile || profile.role === "admin") return { status: "approved", locked: false, badge: null };
  // Unknown (for example the column could not be read): show nothing rather than guess.
  const status = profile.profile_review_status;
  if (!PROFILE_REVIEW_STATUSES.includes(status as ReviewStatus)) return { status: "unknown", locked: false, badge: null };
  const known = status as ReviewStatus;
  const badge: Record<ReviewStatus, string | null> = {
    draft: "Profile not submitted",
    pending: "Profile approval pending",
    changes_requested: "Changes requested",
    approved: null,
    rejected: "Not approved",
  };
  return { status: known, locked: known !== "approved", badge: badge[known] };
}

function unlockedList(role: string): string[] {
  return role === "client"
    ? ["Publish jobs", "Invite freelancers and send offers", "Contact freelancers directly", "Create and fund contracts"]
    : ["Submit proposals", "Appear in talent search", "Show your public profile to clients", "Receive invitations and contracts"];
}

export type ReviewBanner = {
  status: ReviewStatus;
  chip: string;
  title: string;
  body?: string;
  list?: string[];
  reasons?: { label: string; guidance: string }[];
  note?: string | null;
  /** Website path the banner's action opens (native profile editing comes in a later phase). */
  action: { label: string; path: string; primary: boolean };
};

/** Data for the dashboard banner (web: reviewBannerMarkup). Null when approved/unknown. */
export function reviewBanner(profile: AccountProfile | null | undefined): ReviewBanner | null {
  const state = profileReviewState(profile);
  if (!state.locked || !profile || state.status === "unknown" || state.status === "approved") return null;
  const reasons = profile.profile_review_reasons || [];
  if (state.status === "rejected") {
    return {
      status: "rejected",
      chip: "Not approved",
      title: "Your profile was not approved",
      body: "We reviewed your profile and can’t approve it on GoWorkora. You can still sign in, read your messages and contact our support team.",
      reasons: reasons.map((reason) => ({ label: reviewReasonLabel(reason), guidance: "" })),
      note: profile.profile_review_note ?? null,
      action: { label: "Contact support", path: "/app/support", primary: false },
    };
  }
  if (state.status === "changes_requested") {
    return {
      status: "changes_requested",
      chip: "Changes requested",
      title: "A few changes are needed before we can approve your profile",
      reasons: reasons.map((reason) => ({ label: reviewReasonLabel(reason), guidance: reviewReasonGuidance(reason) })),
      note: profile.profile_review_note ?? null,
      action: { label: "Fix and resubmit", path: "/app/profile/edit", primary: true },
    };
  }
  if (state.status === "draft") {
    return {
      status: "draft",
      chip: "Profile not submitted",
      title: "Finish your profile and submit it for approval",
      body: "Once your profile is approved you can:",
      list: unlockedList(profile.role),
      action: { label: "Continue your profile", path: "/app/profile/edit", primary: true },
    };
  }
  return {
    status: "pending",
    chip: "Profile approval pending",
    title: "Thanks — your profile is with our team",
    body: "Profiles are usually reviewed within 2 working days. We’ll send you a notification and an email when it’s done.",
    action: { label: "Review my profile", path: "/app/profile/edit", primary: false },
  };
}
