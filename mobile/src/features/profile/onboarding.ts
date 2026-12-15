// Onboarding and profile-editing rules, ported from the website so members see
// the same steps, validation messages and profile strength on every surface:
//   features/profile/onboarding.js   steps, validation, strength, uploads
//   features/profile/experience.js   option lists, entry validators, save errors
//   shared/profile-format.js         human-readable values and date ranges
// Keep the wording identical (onboarding.test.ts checks it against the web).

import { MARKETPLACE_CATEGORIES } from "./categories";

export const CLIENT_ONBOARDING_STEPS = ["About you", "Hiring as", "What you need", "Billing and submit"] as const;
export const FREELANCER_ONBOARDING_STEPS = ["About you", "Expertise", "Your offer", "Proof of work", "Review and submit"] as const;

export const MIN_BIO_LENGTH = 100;
export const MIN_SKILLS = 3;
export const MAX_SKILLS = 15;
export const MAX_SPECIALTIES = 3;

export const HIRING_CATEGORIES = MARKETPLACE_CATEGORIES;

export const PROFILE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const PORTFOLIO_MAX_BYTES = 10 * 1024 * 1024;

const EMAIL_LIKE = /@/;
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type ProfileRole = "client" | "freelancer";
type Values = Record<string, unknown>;

export function stepsForRole(role: string): readonly string[] {
  return role === "client" ? CLIENT_ONBOARDING_STEPS : FREELANCER_ONBOARDING_STEPS;
}

export function onboardingProgress(role: string, step: number, complete = false): number {
  if (complete) return 100;
  const total = stepsForRole(role).length;
  return Math.max(0, Math.min(99, Math.round(((Math.max(1, step) - 1) / total) * 100)));
}

export function normalizeProfileSlug(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export function validateProfileSlug(value: unknown): string | null {
  const slug = normalizeProfileSlug(value);
  if (slug.length < 3) return "Choose a profile URL with at least three characters.";
  if (!SAFE_SLUG.test(slug)) return "Use letters, numbers, and single hyphens only.";
  return null;
}

/** Mirrors public.text_contains_contact_details: an email, a web address or 9+ digits. */
export function containsContactDetails(value: unknown): boolean {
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

const filled = (value: unknown) => Boolean(String(value ?? "").trim());
const validHttpsUrl = (value: unknown, allowHttp = false) => {
  if (!filled(value)) return true;
  try {
    const url = new URL(String(value).trim());
    return url.protocol === "https:" || (allowHttp && url.protocol === "http:");
  } catch {
    return false;
  }
};

export function normalizeSpecialties(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  return [...new Set(list.map((item) => String(item).trim().replace(/\s+/g, " ")).filter(Boolean))];
}

export function validateClientStep(step: number, values: Values): string | null {
  if (step === 1) {
    if (!filled(values.firstName)) return "Enter your first name.";
    if (!filled(values.lastName)) return "Enter your last name.";
    if (!values.countryCode) return "Choose your country.";
    if (!values.timezone) return "Choose your timezone.";
    if (filled(values.phone) && !/^\+?[0-9 ()-]{6,24}$/.test(String(values.phone).trim())) return "Enter a phone number using digits, spaces and an optional +.";
  }
  if (step === 2) {
    if (values.independentClient === null || values.independentClient === undefined || values.independentClient === "")
      return "Choose whether you’re hiring as an individual or a company.";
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

export function validateFreelancerStep(step: number, values: Values): string | null {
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
      String(values.yearsExperience ?? "").trim() === "" ||
      !Number.isFinite(Number(values.yearsExperience)) ||
      Number(values.yearsExperience) < 0 ||
      Number(values.yearsExperience) > 80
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
    const languages = Array.isArray(values.languages) ? (values.languages as { code?: string }[]).filter((entry) => entry.code) : [];
    if (languages.length < 1) return "Add at least one language you work in.";
  }
  if (step === 4) {
    const links = (values.links || {}) as Record<string, unknown>;
    for (const [key, label] of [
      ["linkedin", "LinkedIn"],
      ["github", "GitHub"],
      ["behance", "Behance"],
    ] as const) {
      if (!validHttpsUrl(links[key])) return `Enter a ${label} address that starts with https://.`;
    }
    if (!validHttpsUrl(links.website, true)) return "Enter a website address that starts with https://.";
  }
  if (step === 5 && (!values.acceptedTerms || !values.acceptedPrivacy)) {
    return "Accept the GoWorkora Terms and Privacy Policy to submit your profile.";
  }
  return null;
}

/** Profile strength: each signal has a weight and a short "next best thing". */
export function profileStrength(role: string, values: Values): { percent: number; next: string | null } {
  const skillIds = (values.skillIds as unknown[] | undefined) || [];
  const links = (values.links || {}) as Record<string, unknown>;
  const signals: [number, boolean, string][] =
    role === "client"
      ? [
          [15, filled(values.firstName) && filled(values.lastName), "Add your first and last name"],
          [10, Boolean(values.countryCode && values.timezone), "Add your country and timezone"],
          [10, Boolean(values.hasAvatar), "Add a profile photo so freelancers know who they’re talking to"],
          [5, filled(values.jobTitle), "Add your job title"],
          [
            15,
            values.independentClient === true || (filled(values.companyName) && Boolean(values.companySize) && filled(values.industry)),
            "Tell freelancers who they’ll be working with",
          ],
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
          [12, skillIds.length >= MIN_SKILLS, "Choose at least three skills"],
          [4, skillIds.length >= 6, "Add a few more skills clients search for"],
          [
            14,
            String(values.bio ?? "").trim().length >= MIN_BIO_LENGTH && !containsContactDetails(values.bio),
            "Write a bio of at least 100 characters about the results you deliver",
          ],
          [8, Number(values.hourlyRate) > 0, "Set your hourly rate"],
          [5, Number(values.weeklyCapacity) > 0, "Say how many hours a week you’re available"],
          [5, ((values.languages as { code?: string }[] | undefined) || []).some((entry) => entry.code), "Add the languages you work in"],
          [4, Number(values.workCount || 0) > 0, "Add a recent role to your work history"],
          [2, Number(values.educationCount || 0) > 0, "Add education or training"],
          [4, Number(values.portfolioCount || 0) > 0, "Add a portfolio project with an image"],
          [2, Object.values(links).some(filled), "Link to LinkedIn, GitHub, Behance or your website"],
        ];
  const total = signals.reduce((sum, [weight]) => sum + weight, 0);
  const earned = signals.reduce((sum, [weight, done]) => sum + (done ? weight : 0), 0);
  const next = signals.find(([, done]) => !done)?.[2] || null;
  return { percent: Math.round((earned / total) * 100), next };
}

export function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export type UploadCandidate = { type: string; size: number } | null | undefined;

export function validateProfileUpload(file: UploadCandidate, kind: "avatar" | "portfolio" = "avatar"): string | null {
  if (!file) return "Choose an image to upload.";
  if (!PROFILE_IMAGE_TYPES.includes(file.type)) return "Upload a JPG, PNG, or WebP image.";
  const maximum = kind === "portfolio" ? PORTFOLIO_MAX_BYTES : AVATAR_MAX_BYTES;
  if (!Number.isFinite(file.size) || file.size <= 0) return "The selected image is empty.";
  if (file.size > maximum) return `Choose an image smaller than ${kind === "portfolio" ? "10 MB" : "5 MB"}.`;
  return null;
}

/** `${userId}/${kind}-${uuid}.${ext}` — the storage path the website uses. */
export function safeAssetPath(userId: string, file: UploadCandidate, kind: "avatar" | "portfolio", randomId: string): string {
  if (!userId || EMAIL_LIKE.test(userId) || userId.includes("/")) throw new Error("A valid authenticated user ID is required.");
  const error = validateProfileUpload(file, kind);
  if (error) throw new Error(error);
  const extension = file!.type === "image/png" ? "png" : file!.type === "image/webp" ? "webp" : "jpg";
  if (!randomId) throw new Error("A secure filename could not be generated.");
  return `${userId}/${kind}-${randomId}.${extension}`;
}

/** Company logos: `${companyId}/${uuid}.${ext}` in the public company-logos bucket. */
export function companyLogoPath(companyId: string, type: string, randomId: string): string {
  const extension = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  return `${companyId}/${randomId}.${extension}`;
}

export function timezoneOverlapSummary(timezone: string | null | undefined, reference = new Date()): string {
  if (!timezone) return "Timezone not shared";
  try {
    const value = new Intl.DateTimeFormat("en", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(reference);
    return `Local time ${value.replace(/\s+/g, " ").trim()}`;
  } catch {
    return "Timezone available on request";
  }
}

// ---------------------------------------------------------------------------
// Option lists (features/profile/experience.js)

export type Option = readonly [value: string, label: string];

export const COUNTRIES: readonly Option[] = (
  [
    ["AE", "United Arab Emirates"],
    ["AU", "Australia"],
    ["BD", "Bangladesh"],
    ["BR", "Brazil"],
    ["CA", "Canada"],
    ["DE", "Germany"],
    ["EG", "Egypt"],
    ["ES", "Spain"],
    ["FR", "France"],
    ["GB", "United Kingdom"],
    ["IE", "Ireland"],
    ["IN", "India"],
    ["IT", "Italy"],
    ["JP", "Japan"],
    ["KE", "Kenya"],
    ["LK", "Sri Lanka"],
    ["MX", "Mexico"],
    ["MY", "Malaysia"],
    ["NG", "Nigeria"],
    ["NL", "Netherlands"],
    ["NZ", "New Zealand"],
    ["PH", "Philippines"],
    ["PK", "Pakistan"],
    ["SG", "Singapore"],
    ["US", "United States"],
    ["VN", "Vietnam"],
    ["ZA", "South Africa"],
  ] as Option[]
).sort((a, b) => a[1].localeCompare(b[1]));

/** The onboarding timezone list; a saved zone outside it is kept (web: locationFields). */
export const ONBOARDING_TIMEZONES = [
  "UTC",
  "Australia/Perth",
  "Australia/Adelaide",
  "Australia/Brisbane",
  "Australia/Melbourne",
  "Australia/Sydney",
  "America/Chicago",
  "America/Los_Angeles",
  "America/New_York",
  "America/Toronto",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Manila",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/Berlin",
  "Europe/London",
  "Europe/Paris",
  "Pacific/Auckland",
];

export function onboardingTimezones(current: string | null | undefined): string[] {
  return current && !ONBOARDING_TIMEZONES.includes(current) ? [current, ...ONBOARDING_TIMEZONES] : [...ONBOARDING_TIMEZONES];
}

// GoWorkora is USD-only (web: features/profile/experience.js currencies).
export const CURRENCIES = ["USD"];
export const COMPANY_SIZES: readonly Option[] = ["solo", "2-10", "11-50", "51-200", "201-500", "501-1000", "1001+"].map(
  (size) => [size, size === "solo" ? "Just me" : `${size} people`] as const,
);
export const COMPANY_ROLE_NAMES: Record<string, string> = {
  admin: "Company administrator",
  hiring_manager: "Hiring manager",
  recruiter: "Recruiter",
  viewer: "Viewer",
  billing: "Billing",
  member: "Member",
};
export const HIRING_URGENCIES: readonly Option[] = [
  ["now", "Right away"],
  ["within_month", "Within a month"],
  ["within_quarter", "In the next few months"],
  ["exploring", "Just exploring for now"],
];
export const LANGUAGES: readonly Option[] = [
  ["ar", "Arabic"],
  ["bn", "Bengali"],
  ["zh", "Chinese"],
  ["nl", "Dutch"],
  ["en", "English"],
  ["tl", "Filipino"],
  ["fr", "French"],
  ["de", "German"],
  ["hi", "Hindi"],
  ["id", "Indonesian"],
  ["it", "Italian"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["ms", "Malay"],
  ["pl", "Polish"],
  ["pt", "Portuguese"],
  ["pa", "Punjabi"],
  ["ru", "Russian"],
  ["es", "Spanish"],
  ["ta", "Tamil"],
  ["tr", "Turkish"],
  ["ur", "Urdu"],
  ["vi", "Vietnamese"],
];
export const LANGUAGE_LEVELS: readonly Option[] = [
  ["basic", "Basic"],
  ["conversational", "Conversational"],
  ["professional", "Professional"],
  ["native", "Native or bilingual"],
];
export const PROJECT_SIZES: readonly Option[] = [
  ["under-1k", "Under 1,000"],
  ["1k-5k", "1,000 to 5,000"],
  ["5k-25k", "5,000 to 25,000"],
  ["25k-plus", "More than 25,000"],
  ["ongoing", "Ongoing work"],
];
export const ENGAGEMENT_TYPES: readonly Option[] = [
  ["hourly", "Hourly"],
  ["fixed", "Fixed price"],
  ["managed", "Managed service"],
  ["flexible", "Flexible"],
];
export const EXPERIENCE_LEVELS: readonly Option[] = [
  ["entry", "Entry — building my portfolio"],
  ["intermediate", "Intermediate — several years of client work"],
  ["expert", "Expert — leading complex projects"],
];
export const AVAILABILITY_OPTIONS: readonly Option[] = [
  ["available", "Available now"],
  ["limited", "Limited availability"],
  ["unavailable", "Not taking work right now"],
];

export const languageName = (code: string) => (LANGUAGES.find(([value]) => value === code) || [code, code])[1];
export const optionLabel = (list: readonly Option[], value: string) => list.find(([key]) => key === value)?.[1] ?? value;

// ---------------------------------------------------------------------------
// Collections (features/profile/experience.js)

export type WorkEntry = {
  id: string | null;
  companyName: string;
  jobTitle: string;
  startDate: string;
  endDate: string;
  currentlyWorking: boolean;
  description: string;
};
export type EducationEntry = {
  id: string | null;
  institution: string;
  qualification: string;
  fieldOfStudy: string;
  startYear: string;
  endYear: string;
};
export type LanguageEntry = { originalCode: string | null; code: string; proficiency: string };

export const blankWorkEntry = (): WorkEntry => ({
  id: null,
  companyName: "",
  jobTitle: "",
  startDate: "",
  endDate: "",
  currentlyWorking: false,
  description: "",
});
export const blankEducationEntry = (): EducationEntry => ({ id: null, institution: "", qualification: "", fieldOfStudy: "", startYear: "", endYear: "" });
export const blankLanguageEntry = (): LanguageEntry => ({ originalCode: null, code: "", proficiency: "professional" });

export const hasWorkValue = (entry: WorkEntry) =>
  Boolean(entry.companyName || entry.jobTitle || entry.startDate || entry.endDate || entry.description || entry.currentlyWorking);
export const hasEducationValue = (entry: EducationEntry) =>
  Boolean(entry.institution || entry.qualification || entry.fieldOfStudy || entry.startYear || entry.endYear);
export const hasLanguageValue = (entry: { code?: string }) => Boolean(entry.code);

/** The website uses <input type="date">; on the phone dates are typed as YYYY-MM-DD. */
export const DATE_FORMAT_MESSAGE = "Enter dates as YYYY-MM-DD, for example 2024-03-01.";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateWorkHistoryEntry(entry: WorkEntry): string | null {
  if (!hasWorkValue(entry)) return null;
  if (!String(entry.companyName || "").trim()) return "Enter the company for each work-history entry.";
  if (!String(entry.jobTitle || "").trim()) return "Enter the job title for each work-history entry.";
  if (!entry.startDate) return "Choose a start date for each work-history entry.";
  if (!entry.currentlyWorking && !entry.endDate) return "Choose an end date or mark the role as current.";
  if (!ISO_DATE.test(entry.startDate) || (entry.endDate && !ISO_DATE.test(entry.endDate))) return DATE_FORMAT_MESSAGE;
  if (entry.endDate && entry.endDate < entry.startDate) return "A work-history end date cannot be before its start date.";
  return null;
}

export function validateEducationEntry(entry: EducationEntry): string | null {
  if (!hasEducationValue(entry)) return null;
  if (!String(entry.institution || "").trim()) return "Enter the institution for each education entry.";
  if (!String(entry.qualification || "").trim()) return "Enter the qualification for each education entry.";
  const startYear = entry.startYear === "" ? null : Number(entry.startYear);
  const endYear = entry.endYear === "" ? null : Number(entry.endYear);
  if (startYear !== null && (!Number.isInteger(startYear) || startYear < 1900 || startYear > 2200)) return "Enter a valid education start year.";
  if (endYear !== null && (!Number.isInteger(endYear) || endYear < 1900 || endYear > 2200)) return "Enter a valid education end year.";
  if (startYear !== null && endYear !== null && endYear < startYear) return "An education end year cannot be before its start year.";
  return null;
}

// ---------------------------------------------------------------------------
// Money (stored in minor units, edited as whole amounts)

export const moneyInput = (value: unknown) => (value == null ? "" : String(Number(value) / 100));
export const minorUnits = (value: unknown) => (Number.isFinite(Number(value)) && String(value ?? "").trim() !== "" ? Math.round(Number(value) * 100) : null);

// ---------------------------------------------------------------------------
// Submit button label (web: submitLabel)

export function submitLabel(state: { step: number; role: string; saving?: boolean; reviewStatus: string; complete: boolean }): string {
  const last = state.step === stepsForRole(state.role).length;
  if (state.saving) return "Saving…";
  if (!last) return "Save and continue";
  if (state.reviewStatus === "changes_requested") return "Resubmit for approval";
  if (!state.complete || state.reviewStatus === "draft") return "Submit for approval";
  return "Save profile";
}

// ---------------------------------------------------------------------------
// Human-readable values (shared/profile-format.js)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatMonthYear(value: unknown): string {
  const text = String(value ?? "").trim();
  const match = text.match(/^(\d{4})(?:-(\d{1,2}))?/);
  if (!match) return "";
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${match[1]}` : match[1]!;
}

export function formatDateRange(start: unknown, end: unknown, { current = false } = {}): string {
  const from = formatMonthYear(start);
  const to = current ? "Present" : formatMonthYear(end);
  if (from && to) return `${from} – ${to}`;
  return from || (to === "Present" ? "Present" : to) || "";
}

const LABELS: Record<string, Record<string, string>> = {
  availability: { available: "Available now", limited: "Limited availability", unavailable: "Not available" },
  experience: { entry: "Entry level", intermediate: "Intermediate", expert: "Expert" },
  proficiency: { basic: "Basic", conversational: "Conversational", professional: "Professional", native: "Native or bilingual", fluent: "Fluent" },
  visibility: { public: "Public", marketplace: "Marketplace members", private: "Private" },
  verification: { verified: "Verified", pending: "In review", rejected: "Needs attention", unverified: "Not verified" },
  account: { active: "Active", pending: "Pending verification", suspended: "Suspended" },
};

export function humanizeValue(value: unknown): string {
  const text = String(value ?? "").trim().replaceAll("_", " ").replaceAll("-", " ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

export function profileValueLabel(kind: keyof typeof LABELS | string, value: unknown, fallback = "Not set"): string {
  if (value === null || value === undefined || value === "") return fallback;
  return LABELS[kind]?.[String(value)] || humanizeValue(value);
}

// Public text guards (shared/public-privacy.js)
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?:^|\s)\+?\d[\d\s().-]{7,}\d(?:$|\s)/;
const URL_PATTERN = /(?:https?:\/\/|www\.)/i;

export function containsPrivateContact(value: unknown): boolean {
  const text = String(value || "").trim();
  return EMAIL_PATTERN.test(text) || PHONE_PATTERN.test(text) || URL_PATTERN.test(text);
}

export function safePublicProfessionalTitle(value: unknown, fallback = "Independent professional"): string {
  const text = String(value || "").trim();
  return text && !containsPrivateContact(text) ? text : fallback;
}

// Initials for the photo placeholder (web: profileInitials).
export function profileInitials(name: unknown): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0]![0]! + parts[parts.length - 1]![0]! : (parts[0] || "GW").slice(0, 2)).toUpperCase();
}
