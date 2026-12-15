// Profile approval states, ported from public/goworkora/shared/profile-review.js.
// The database is the source of truth (profiles.profile_review_status); these
// helpers only explain it. Keep wording identical to the website.

import type { AccountProfile } from "@/api/types";

export const PROFILE_REVIEW_STATUSES = ["draft", "pending", "changes_requested", "approved", "rejected"] as const;
export type ReviewStatus = (typeof PROFILE_REVIEW_STATUSES)[number];

export const REVIEW_CHANGE_REASONS = [
  ["photo", "Profile photo"],
  ["bio", "Bio or summary"],
  ["title", "Professional title"],
  ["skills", "Skills"],
  ["rate", "Hourly rate"],
  ["portfolio", "Portfolio"],
  ["work_history", "Work history"],
  ["contact_details", "Contact details in profile"],
  ["category_oversupplied", "Category has enough professionals right now"],
  ["other", "Other"],
] as const;

export const REVIEW_REJECT_REASONS = [
  ["incomplete", "Profile is incomplete"],
  ["misleading", "Information could not be confirmed"],
  ["duplicate_account", "Duplicate account"],
  ["prohibited_services", "Services are not allowed on GoWorkora"],
  ["category_oversupplied", "Category has enough professionals right now"],
  ["other", "Other"],
] as const;

const REASON_LABELS = new Map<string, string>([...REVIEW_CHANGE_REASONS, ...REVIEW_REJECT_REASONS]);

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

export const SUBMISSION_GAP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  first_name: "First name",
  last_name: "Last name",
  country: "Country",
  city: "City",
  timezone: "Timezone",
  photo: "Profile photo",
  category: "Main category",
  specialties: "At least one specialty",
  title: "Professional title",
  years_experience: "Years of experience",
  skills: "3 to 15 skills",
  bio: "Bio of at least 100 characters",
  bio_contact_details: "Bio without contact details",
  rate: "Hourly rate",
  availability: "Hours available per week",
  languages: "At least one language",
  terms: "Terms and Privacy Policy",
  hiring_as: "Company name, size and industry",
  hiring_categories: "Hiring categories",
  project_size: "Typical project size",
  engagement: "Engagement type",
  hiring_urgency: "How soon you need to hire",
  billing: "Billing country and currency",
});

export function reviewReasonLabel(reason: string): string {
  return REASON_LABELS.get(reason) || String(reason || "").replaceAll("_", " ");
}

export function reviewReasonGuidance(reason: string): string {
  return REASON_GUIDANCE[reason] || "";
}

export function submissionGapLabels(gaps: unknown): string[] {
  return (Array.isArray(gaps) ? gaps : String(gaps || "").split(","))
    .map((gap) => String(gap).trim())
    .filter(Boolean)
    .map((gap) => SUBMISSION_GAP_LABELS[gap] || gap.replaceAll("_", " "));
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

export function unlockedList(role: string): string[] {
  return role === "client"
    ? ["Publish tasks", "Invite freelancers and send offers", "Contact freelancers directly", "Create and fund contracts"]
    : ["Submit proposals", "Appear in talent search", "Show your public profile to clients", "Receive invitations and contracts"];
}

export function availableList(role: string): string[] {
  return role === "client"
    ? ["Browse freelancers and save the ones you like", "Write draft tasks", "Edit your profile", "Message GoWorkora support"]
    : ["Browse and save tasks", "Edit your profile", "Message GoWorkora support", "Update your settings and notifications"];
}

/** Native routes the banner opens (web: /app/profile/edit and /app/support). */
export const PROFILE_EDIT_ROUTE = "/profile/edit";
export const SUPPORT_ROUTE = "/support";

export type ReviewBanner = {
  status: ReviewStatus;
  chip: string;
  title: string;
  body?: string;
  list?: string[];
  /** Pending only: "What you can do now" / "After approval" columns. */
  columns?: { title: string; items: string[] }[];
  reasons?: { label: string; guidance: string }[];
  note?: string | null;
  /** Native route the banner's action opens. */
  action: { label: string; route: string; primary: boolean };
};

/** Data for the dashboard banner (web: reviewBannerMarkup). Null when approved/unknown. */
export function reviewBanner(profile: AccountProfile | null | undefined): ReviewBanner | null {
  const state = profileReviewState(profile);
  if (!state.locked || !profile || state.status === "unknown" || state.status === "approved") return null;
  const role = profile.role === "client" ? "client" : "freelancer";
  const reasons = profile.profile_review_reasons || [];
  if (state.status === "rejected") {
    return {
      status: "rejected",
      chip: "Not approved",
      title: "Your profile was not approved",
      body: "We reviewed your profile and can’t approve it on GoWorkora. You can still sign in, read your messages and contact our support team.",
      reasons: reasons.map((reason) => ({ label: reviewReasonLabel(reason), guidance: "" })),
      note: profile.profile_review_note ?? null,
      action: { label: "Contact support", route: SUPPORT_ROUTE, primary: false },
    };
  }
  if (state.status === "changes_requested") {
    return {
      status: "changes_requested",
      chip: "Changes requested",
      title: "A few changes are needed before we can approve your profile",
      reasons: reasons.map((reason) => ({ label: reviewReasonLabel(reason), guidance: reviewReasonGuidance(reason) })),
      note: profile.profile_review_note ?? null,
      action: { label: "Fix and resubmit", route: PROFILE_EDIT_ROUTE, primary: true },
    };
  }
  if (state.status === "draft") {
    return {
      status: "draft",
      chip: "Profile not submitted",
      title: "Finish your profile and submit it for approval",
      body: "Once your profile is approved you can:",
      list: unlockedList(role),
      action: { label: "Continue your profile", route: PROFILE_EDIT_ROUTE, primary: true },
    };
  }
  return {
    status: "pending",
    chip: "Profile approval pending",
    title: "Thanks — your profile is with our team",
    body: "Profiles are usually reviewed within 2 working days. We’ll send you a notification and an email when it’s done.",
    columns: [
      { title: "What you can do now", items: availableList(role) },
      { title: "After approval", items: unlockedList(role) },
    ],
    action: { label: "Review my profile", route: PROFILE_EDIT_ROUTE, primary: false },
  };
}

/**
 * Notice at the top of the profile editor (web: reviewNotice in
 * features/profile/experience.js). Null for draft/approved.
 */
export function reviewNotice(
  status: string | null | undefined,
  reasons: string[] = [],
  note: string | null = null,
): { status: ReviewStatus; kicker: string; title?: string; body?: string; reasons?: { label: string; guidance: string }[]; note?: string | null; supportLink?: boolean } | null {
  if (status === "changes_requested") {
    return {
      status,
      kicker: "Changes requested",
      title: "Update these items, then resubmit on the last step",
      reasons: reasons.map((reason) => ({ label: reviewReasonLabel(reason), guidance: reviewReasonGuidance(reason) })),
      note: note || null,
    };
  }
  if (status === "pending") {
    return {
      status,
      kicker: "Profile approval pending",
      body: "Your profile is with our team. You can keep improving it while you wait — saved changes are included in the review.",
    };
  }
  if (status === "rejected") {
    return {
      status,
      kicker: "Not approved",
      body: "Your profile was not approved. You can still update your details. Contact support if you have questions.",
      supportLink: true,
    };
  }
  return null;
}
