// Own-profile overview rules, ported from features/profile/experience.js
// (freelancerProfileSignals / freelancerProfileStrength / freelancerStatusBadges).

import type { WizardState } from "@/api/profile";

import { hasEducationValue, hasLanguageValue, hasWorkValue } from "./onboarding";
import { profileReviewState } from "./review";

export function freelancerProfileSignals(state: WizardState): [string, boolean][] {
  const freelancer = state.freelancer;
  const workCount = state.workHistory.filter(hasWorkValue).length;
  const educationCount = state.educationHistory.filter(hasEducationValue).length;
  const languageCount = state.languages.filter(hasLanguageValue).length;
  return [
    ["Finish onboarding", Boolean(state.complete)],
    ["Add a professional title", Boolean(String(freelancer.professionalTitle || "").trim() && !String(freelancer.professionalTitle || "").includes("@"))],
    ["Write a bio of at least 100 characters", String(freelancer.bio || "").trim().length >= 100],
    ["Choose a primary category", Boolean(freelancer.primaryCategory)],
    ["Add years of experience", freelancer.yearsExperience !== "" && freelancer.yearsExperience != null],
    ["Set availability", Boolean(freelancer.availabilityStatus)],
    ["Set weekly capacity", Boolean(freelancer.weeklyCapacity)],
    ["Choose at least three skills", (freelancer.skillIds || []).length >= 3],
    ["Add a profile image", Boolean(state.shared.avatarPath)],
    ["Add work history", workCount > 0],
    ["Add education", educationCount > 0],
    ["Add a language", languageCount > 0],
    ["Publish a portfolio item", Number(state.portfolioCount || 0) > 0],
  ];
}

export function freelancerProfileStrength(state: WizardState): number {
  const signals = freelancerProfileSignals(state);
  return Math.round((signals.filter(([, complete]) => complete).length / signals.length) * 100);
}

export type ProfileBadge = { label: string; state: "ready" | "pending" | "attention" | "verified" | "neutral" };

export function freelancerStatusBadges(state: WizardState): ProfileBadge[] {
  const active = state.accountStatus === "active";
  const emailVerified = Boolean(state.emailVerifiedAt);
  const profileVisibility = state.shared.profileVisibility || "private";
  const marketplaceVisible = Boolean(
    state.complete && active && emailVerified && state.reviewStatus === "approved" && ["marketplace", "public"].includes(profileVisibility),
  );
  const verificationStatus = state.freelancer.verificationStatus || "unverified";
  const verificationLabel =
    verificationStatus === "verified"
      ? "Identity verified"
      : verificationStatus === "pending"
        ? "Identity verification pending"
        : verificationStatus === "rejected"
          ? "Identity verification needs attention"
          : "Identity not verified";
  const review = profileReviewState({ role: "freelancer", profile_review_status: state.reviewStatus });
  return [
    { label: review.badge || "Profile approved", state: review.locked ? "pending" : "ready" },
    { label: state.complete ? "Profile submitted" : "Profile setup in progress", state: state.complete ? "ready" : "attention" },
    { label: emailVerified ? "Email verified" : "Email not verified", state: emailVerified ? "ready" : "attention" },
    { label: active ? "Account active" : `Account ${String(state.accountStatus || "pending").replaceAll("_", " ")}`, state: active ? "ready" : "attention" },
    { label: marketplaceVisible ? "Visible in marketplace" : "Not visible in marketplace", state: marketplaceVisible ? "ready" : "attention" },
    { label: verificationLabel, state: verificationStatus === "verified" ? "verified" : verificationStatus === "pending" ? "pending" : "neutral" },
  ];
}

/** Public profile path on the website (web: "Preview public profile" → /find-talent/<slug>). */
export function publicProfilePath(slug: string | null | undefined): string | null {
  const value = String(slug || "").trim();
  return value ? `/find-talent/${encodeURIComponent(value)}` : null;
}
