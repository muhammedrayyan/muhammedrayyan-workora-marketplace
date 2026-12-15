// Profile approval states shared by the workspace chrome, dashboards, the
// onboarding wizard and the administrator approvals queue. The database is the
// source of truth (profiles.profile_review_status); these helpers only explain it.
import { taskWording } from "./server-text.js?v=fl-pages-20261129";

export const PROFILE_REVIEW_STATUSES = Object.freeze(["draft", "pending", "changes_requested", "approved", "rejected"]);

export const REVIEW_CHANGE_REASONS = Object.freeze([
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
]);

export const REVIEW_REJECT_REASONS = Object.freeze([
  ["incomplete", "Profile is incomplete"],
  ["misleading", "Information could not be confirmed"],
  ["duplicate_account", "Duplicate account"],
  ["prohibited_services", "Services are not allowed on GoWorkora"],
  ["category_oversupplied", "Category has enough professionals right now"],
  ["other", "Other"],
]);

const REASON_LABELS = new Map([...REVIEW_CHANGE_REASONS, ...REVIEW_REJECT_REASONS]);

// What the reviewer asks the member to do for each change reason.
const REASON_GUIDANCE = {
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

export const SUBMISSION_GAP_LABELS = Object.freeze({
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

export function reviewReasonLabel(reason) {
  return REASON_LABELS.get(reason) || String(reason || "").replaceAll("_", " ");
}

export function reviewReasonGuidance(reason) {
  return REASON_GUIDANCE[reason] || "";
}

export function submissionGapLabels(gaps) {
  return (Array.isArray(gaps) ? gaps : String(gaps || "").split(","))
    .map((gap) => String(gap).trim())
    .filter(Boolean)
    .map((gap) => SUBMISSION_GAP_LABELS[gap] || gap.replaceAll("_", " "));
}

/** Normalised approval state for a loaded profile row. */
export function profileReviewState(profile) {
  if (!profile || profile.role === "admin") return { status: "approved", locked: false, badge: null };
  // Unknown (for example the column could not be read): show nothing rather than guess.
  if (!PROFILE_REVIEW_STATUSES.includes(profile.profile_review_status)) return { status: "unknown", locked: false, badge: null };
  const status = profile.profile_review_status;
  const badge = {
    draft: "Profile not submitted",
    pending: "Profile approval pending",
    changes_requested: "Changes requested",
    approved: null,
    rejected: "Not approved",
  }[status];
  return { status, locked: status !== "approved", badge };
}

/** Sidebar / header badge. Empty for approved accounts. */
export function reviewBadgeMarkup(profile, escape) {
  const state = profileReviewState(profile);
  if (!state.badge) return "";
  const destination = state.status === "changes_requested" || state.status === "draft" ? "/app/profile/edit" : profile?.role === "client" ? "/app/client" : "/app/freelancer";
  return `<a class="profile-review-badge" data-review-status="${escape(state.status)}" href="${escape(destination)}" data-route="${escape(destination)}"><span aria-hidden="true"></span>${escape(state.badge)}</a>`;
}

function unlockedList(role) {
  return role === "client"
    ? ["Publish tasks", "Invite freelancers and send offers", "Contact freelancers directly", "Create and fund contracts"]
    : ["Submit proposals", "Appear in talent search", "Show your public profile to clients", "Receive invitations and contracts"];
}

function availableList(role) {
  return role === "client"
    ? ["Browse freelancers and save the ones you like", "Write draft tasks", "Edit your profile", "Message GoWorkora support"]
    : ["Browse and save tasks", "Edit your profile", "Message GoWorkora support", "Update your settings and notifications"];
}

/** Dashboard banner explaining the current approval state. */
export function reviewBannerMarkup(profile, escape) {
  const state = profileReviewState(profile);
  if (!state.locked) return "";
  const role = profile?.role === "client" ? "client" : "freelancer";
  const list = (items) => `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  if (state.status === "rejected") {
    const reasons = (profile.profile_review_reasons || []).map(reviewReasonLabel);
    return `<section class="profile-review-banner" data-review-status="rejected" role="status">
      <div class="profile-review-banner-head"><span class="profile-review-chip">Not approved</span><h2>Your profile was not approved</h2></div>
      <p>We reviewed your profile and can’t approve it on GoWorkora. You can still sign in, read your messages and contact our support team.</p>
      ${reasons.length ? `<p><strong>Reason:</strong> ${escape(reasons.join(", "))}</p>` : ""}
      ${profile.profile_review_note ? `<blockquote>${escape(profile.profile_review_note)}</blockquote>` : ""}
      <div class="profile-review-actions"><a class="profile-review-button" href="/app/support" data-route="/app/support">Contact support</a></div>
    </section>`;
  }
  if (state.status === "changes_requested") {
    const reasons = profile.profile_review_reasons || [];
    return `<section class="profile-review-banner" data-review-status="changes_requested" role="status">
      <div class="profile-review-banner-head"><span class="profile-review-chip">Changes requested</span><h2>A few changes are needed before we can approve your profile</h2></div>
      ${reasons.length ? `<ul class="profile-review-reasons">${reasons.map((reason) => `<li><strong>${escape(reviewReasonLabel(reason))}</strong><span>${escape(reviewReasonGuidance(reason))}</span></li>`).join("")}</ul>` : ""}
      ${profile.profile_review_note ? `<blockquote><span>Note from our team</span>${escape(profile.profile_review_note)}</blockquote>` : ""}
      <div class="profile-review-actions"><a class="profile-review-button primary" href="/app/profile/edit" data-route="/app/profile/edit">Fix and resubmit</a></div>
    </section>`;
  }
  if (state.status === "draft") {
    return `<section class="profile-review-banner" data-review-status="draft" role="status">
      <div class="profile-review-banner-head"><span class="profile-review-chip">Profile not submitted</span><h2>Finish your profile and submit it for approval</h2></div>
      <p>Once your profile is approved you can:</p>${list(unlockedList(role))}
      <div class="profile-review-actions"><a class="profile-review-button primary" href="/app/profile/edit" data-route="/app/profile/edit">Continue your profile</a></div>
    </section>`;
  }
  return `<section class="profile-review-banner" data-review-status="pending" role="status">
    <div class="profile-review-banner-head"><span class="profile-review-chip">Profile approval pending</span><h2>Thanks — your profile is with our team</h2></div>
    <p>Profiles are usually reviewed within 2 working days. We’ll send you a notification and an email when it’s done.</p>
    <div class="profile-review-columns"><div><h3>What you can do now</h3>${list(availableList(role))}</div><div><h3>After approval</h3>${list(unlockedList(role))}</div></div>
    <div class="profile-review-actions"><a class="profile-review-button" href="/app/profile/edit" data-route="/app/profile/edit">Review my profile</a></div>
  </section>`;
}

/** True for the friendly approval message raised by the database locks. */
export function isProfileApprovalError(message) {
  return /^Your profile (needs to be approved|was not approved)|other person.s profile is not approved|profile_approval_required/i.test(String(message ?? "").trim());
}

/** The database message is written for members; show it as-is (bounded). */
export function profileApprovalErrorMessage(error) {
  const message = String(error?.message ?? error ?? "").replace(/\s+/g, " ").trim();
  if (!isProfileApprovalError(message) && !isProfileApprovalError(error?.hint)) return null;
  if (/^Your profile|other person/i.test(message) && message.length <= 240 && !/[<>]/.test(message)) return taskWording(message);
  return "Your profile needs to be approved before you can do this. Profiles are usually reviewed within 2 working days.";
}
