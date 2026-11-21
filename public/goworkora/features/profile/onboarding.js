import { MARKETPLACE_CATEGORIES } from "../../shared/categories.js";

export const CLIENT_ONBOARDING_STEPS = [
  "About you",
  "Hiring as",
  "What you need",
  "Billing and submit",
];

export const FREELANCER_ONBOARDING_STEPS = [
  "About you",
  "Expertise",
  "Your offer",
  "Proof of work",
  "Review and submit",
];

export const MIN_BIO_LENGTH = 100;
export const MIN_SKILLS = 3;
export const MAX_SKILLS = 15;
export const MAX_SPECIALTIES = 3;

// Hiring categories are the unified marketplace list (the skill categories).
export const HIRING_CATEGORIES = MARKETPLACE_CATEGORIES;

export const PROFILE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const PORTFOLIO_MAX_BYTES = 10 * 1024 * 1024;

const EMAIL_LIKE = /@/;
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function stepsForRole(role) {
  return role === "client" ? CLIENT_ONBOARDING_STEPS : FREELANCER_ONBOARDING_STEPS;
}

export function onboardingProgress(role, step, complete = false) {
  if (complete) return 100;
  const total = stepsForRole(role).length;
  return Math.max(0, Math.min(99, Math.round(((Math.max(1, step) - 1) / total) * 100)));
}

export function normalizeProfileSlug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export function validateProfileSlug(value) {
  const slug = normalizeProfileSlug(value);
  if (slug.length < 3) return "Choose a profile URL with at least three characters.";
  if (!SAFE_SLUG.test(slug)) return "Use letters, numbers, and single hyphens only.";
  return null;
}

// Mirrors public.text_contains_contact_details in the database: an email
// address, a web address or a run of nine or more digits (a phone number).
export function containsContactDetails(value) {
  const text = String(value ?? "");
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) return true;
  if (/(https?:\/\/|www\.)/i.test(text)) return true;
  if (/[a-z0-9-]+\.(com|org|info|biz|xyz|me|co\.uk|com\.au|co\.nz)([^a-z0-9]|$)/i.test(text)) return true;
  for (const match of text.matchAll(/\+?\(?[0-9][0-9 ().-]{7,}[0-9]/g)) {
    if (match[0].replace(/\D/g, "").length >= 9) return true;
  }
  return false;
}

export const CONTACT_DETAILS_MESSAGE = "Remove email addresses, phone numbers and web links. Clients contact you through GoWorkora messages.";

const filled = (value) => Boolean(String(value ?? "").trim());
const validHttpsUrl = (value, allowHttp = false) => {
  if (!filled(value)) return true;
  try {
    const url = new URL(String(value).trim());
    return url.protocol === "https:" || (allowHttp && url.protocol === "http:");
  } catch {
    return false;
  }
};

export function normalizeSpecialties(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  return [...new Set(list.map((item) => String(item).trim().replace(/\s+/g, " ")).filter(Boolean))];
}

export function validateClientStep(step, values) {
  if (step === 1) {
    if (!filled(values.firstName)) return "Enter your first name.";
    if (!filled(values.lastName)) return "Enter your last name.";
    if (!values.countryCode) return "Choose your country.";
    if (!values.timezone) return "Choose your timezone.";
    if (filled(values.phone) && !/^\+?[0-9 ()-]{6,24}$/.test(String(values.phone).trim())) return "Enter a phone number using digits, spaces and an optional +.";
  }
  if (step === 2) {
    if (values.independentClient === null || values.independentClient === undefined || values.independentClient === "") return "Choose whether you’re hiring as an individual or a company.";
    if (!values.independentClient) {
      if (!filled(values.companyName)) return "Enter your company name.";
      if (!values.companySize) return "Choose your company size.";
      if (!filled(values.industry)) return "Enter your industry.";
      if (!validHttpsUrl(values.companyWebsite, true)) return "Enter a website address that starts with https://.";
    }
  }
  if (step === 3) {
    if (!Array.isArray(values.hiringCategories) || values.hiringCategories.length < 1) return "Choose at least one category you hire for.";
    if (!values.typicalProjectSize) return "Choose your typical project size.";
    if (!values.preferredEngagementType) return "Choose how you prefer to work with freelancers.";
    if (!values.hiringUrgency) return "Choose how soon you need to hire.";
  }
  if (step === 4) {
    if (!values.billingCountry) return "Choose your billing country.";
    if (!values.preferredCurrency) return "Choose your billing currency.";
    if (!values.acceptedTerms || !values.acceptedPrivacy) return "Accept the GoWorkora Terms and Privacy Policy to submit your profile.";
  }
  return null;
}

export function validateFreelancerStep(step, values) {
  if (step === 1) {
    if (!filled(values.firstName)) return "Enter your first name.";
    if (!filled(values.lastName)) return "Enter your last name.";
    if (!values.countryCode) return "Choose your country.";
    if (!filled(values.city)) return "Enter your city.";
    if (!values.timezone) return "Choose your timezone.";
    if (!values.hasAvatar) return "Add a profile photo. Use a clear, recent photo of your face.";
    if (filled(values.phone) && !/^\+?[0-9 ()-]{6,24}$/.test(String(values.phone).trim())) return "Enter a phone number using digits, spaces and an optional +.";
  }
  if (step === 2) {
    const primaryCategory = String(values.primaryCategory ?? "").trim();
    if (!primaryCategory || primaryCategory.length > 100) return "Choose your main category.";
    if (Array.isArray(values.availableCategories) && !values.availableCategories.includes(primaryCategory)) {
      return "Choose a main category from the list.";
    }
    const specialties = normalizeSpecialties(values.specialties);
    if (specialties.length < 1) return "Add at least one specialty, for example “Brand identity”.";
    if (specialties.length > MAX_SPECIALTIES) return "Add up to three specialties.";
    if (specialties.some((item) => item.length > 60)) return "Keep each specialty under 60 characters.";
    if (String(values.professionalTitle ?? "").trim().length < 3) return "Enter your professional title.";
    if (containsContactDetails(values.professionalTitle)) return CONTACT_DETAILS_MESSAGE;
    if (!values.experienceLevel) return "Choose your experience level.";
    if (
      String(values.yearsExperience ?? "").trim() === ""
      || !Number.isFinite(Number(values.yearsExperience))
      || Number(values.yearsExperience) < 0
      || Number(values.yearsExperience) > 80
    ) {
      return "Enter your years of experience (0 to 80).";
    }
    const skillCount = Array.isArray(values.skillIds) ? values.skillIds.length : 0;
    if (skillCount < MIN_SKILLS) return "Choose at least three skills.";
    if (skillCount > MAX_SKILLS) return "Choose up to 15 skills.";
  }
  if (step === 3) {
    const bio = String(values.bio ?? "").trim();
    if (bio.length < MIN_BIO_LENGTH) return `Write a bio of at least ${MIN_BIO_LENGTH} characters (${bio.length} so far).`;
    if (containsContactDetails(bio)) return CONTACT_DETAILS_MESSAGE;
    if (!Number.isFinite(Number(values.hourlyRate)) || Number(values.hourlyRate) <= 0) return "Enter your hourly rate.";
    if (!values.currency) return "Choose your currency.";
    if (!Number.isFinite(Number(values.weeklyCapacity)) || Number(values.weeklyCapacity) < 1 || Number(values.weeklyCapacity) > 168) {
      return "Enter the hours you’re available each week (1 to 168).";
    }
    const languages = Array.isArray(values.languages) ? values.languages.filter((entry) => entry.code) : [];
    if (languages.length < 1) return "Add at least one language you work in.";
  }
  if (step === 4) {
    const links = values.links || {};
    for (const [key, label] of [["linkedin", "LinkedIn"], ["github", "GitHub"], ["behance", "Behance"]]) {
      if (!validHttpsUrl(links[key])) return `Enter a ${label} address that starts with https://.`;
    }
    if (!validHttpsUrl(links.website, true)) return "Enter a website address that starts with https://.";
  }
  if (step === 5 && (!values.acceptedTerms || !values.acceptedPrivacy)) {
    return "Accept the GoWorkora Terms and Privacy Policy to submit your profile.";
  }
  return null;
}

// Profile strength: each signal has a weight and a short "next best thing".
export function profileStrength(role, values) {
  const signals = role === "client"
    ? [
      [15, filled(values.firstName) && filled(values.lastName), "Add your first and last name"],
      [10, Boolean(values.countryCode && values.timezone), "Add your country and timezone"],
      [10, Boolean(values.hasAvatar), "Add a profile photo so freelancers know who they’re talking to"],
      [5, filled(values.jobTitle), "Add your job title"],
      [15, values.independentClient === true || (filled(values.companyName) && Boolean(values.companySize) && filled(values.industry)), "Tell freelancers who they’ll be working with"],
      [5, values.independentClient === true || filled(values.companyDescription), "Describe your company in a sentence or two"],
      [15, Array.isArray(values.hiringCategories) && values.hiringCategories.length > 0, "Choose the categories you hire for"],
      [10, Boolean(values.typicalProjectSize && values.preferredEngagementType), "Add your typical project size and engagement type"],
      [5, Boolean(values.hiringUrgency), "Say how soon you need to hire"],
      [10, Boolean(values.billingCountry && values.preferredCurrency), "Set your billing country and currency"],
    ]
    : [
      [8, filled(values.firstName) && filled(values.lastName), "Add your first and last name"],
      [12, Boolean(values.hasAvatar), "Add a clear photo of your face"],
      [6, Boolean(values.countryCode && filled(values.city) && values.timezone), "Add your country, city and timezone"],
      [10, filled(values.professionalTitle), "Add a specific professional title, such as “Senior product designer”"],
      [6, Boolean(values.primaryCategory) && normalizeSpecialties(values.specialties).length > 0, "Choose your main category and a specialty"],
      [12, (values.skillIds || []).length >= MIN_SKILLS, "Choose at least three skills"],
      [4, (values.skillIds || []).length >= 6, "Add a few more skills clients search for"],
      [14, String(values.bio ?? "").trim().length >= MIN_BIO_LENGTH && !containsContactDetails(values.bio), "Write a bio of at least 100 characters about the results you deliver"],
      [8, Number(values.hourlyRate) > 0, "Set your hourly rate"],
      [5, Number(values.weeklyCapacity) > 0, "Say how many hours a week you’re available"],
      [5, (values.languages || []).some((entry) => entry.code), "Add the languages you work in"],
      [4, Number(values.workCount || 0) > 0, "Add a recent role to your work history"],
      [2, Number(values.educationCount || 0) > 0, "Add education or training"],
      [4, Number(values.portfolioCount || 0) > 0, "Add a portfolio project with an image"],
      [2, Object.values(values.links || {}).some(filled), "Link to LinkedIn, GitHub, Behance or your website"],
    ];
  const total = signals.reduce((sum, [weight]) => sum + weight, 0);
  const earned = signals.reduce((sum, [weight, done]) => sum + (done ? weight : 0), 0);
  const next = signals.find(([, done]) => !done)?.[2] || null;
  return { percent: Math.round((earned / total) * 100), next };
}

export function detectTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function validateProfileUpload(file, kind = "avatar") {
  if (!file) return "Choose an image to upload.";
  if (!PROFILE_IMAGE_TYPES.includes(file.type)) return "Upload a JPG, PNG, or WebP image.";
  const maximum = kind === "portfolio" ? PORTFOLIO_MAX_BYTES : AVATAR_MAX_BYTES;
  if (!Number.isFinite(file.size) || file.size <= 0) return "The selected image is empty.";
  if (file.size > maximum) return `Choose an image smaller than ${kind === "portfolio" ? "10 MB" : "5 MB"}.`;
  return null;
}

export function safeAssetPath(userId, file, kind = "avatar", randomId) {
  if (!userId || EMAIL_LIKE.test(userId) || userId.includes("/")) throw new Error("A valid authenticated user ID is required.");
  const error = validateProfileUpload(file, kind);
  if (error) throw new Error(error);
  const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const generated = randomId ?? globalThis.crypto?.randomUUID?.();
  if (!generated) throw new Error("A secure filename could not be generated.");
  return `${userId}/${kind}-${generated}.${extension}`;
}

export function timezoneOverlapSummary(timezone, reference = new Date()) {
  if (!timezone) return "Timezone not shared";
  try {
    const value = new Intl.DateTimeFormat("en", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(reference);
    // Keep the hour:minute separator; joining individual parts dropped it ("08 52 AM").
    return `Local time ${value.replace(/\s+/g, " ").trim()}`;
  } catch {
    return "Timezone available on request";
  }
}

export function roleOnboardingDestination(role, complete) {
  if (role !== "client" && role !== "freelancer") return "#top";
  return complete ? `#dashboard/${role}` : `#onboarding/${role}`;
}

export function publicFreelancerDestination(slug) {
  const normalized = normalizeProfileSlug(slug);
  return normalized ? `#freelancers/${normalized}` : "#top";
}
